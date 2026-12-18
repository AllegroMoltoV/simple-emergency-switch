import { DurableObject } from 'cloudflare:workers';
import type { Env } from './hub.ts';
import { eventWarning } from './warning.ts';

interface HomeEnv extends Env {
  FEED_TOKEN: string;
  TEST_TOKEN?: string;
  VIEWER_RATE?: RateLimit;
  VIEWERS_PER_SOURCE?: string;
}

function configured(env: HomeEnv) {
  return /^[a-f0-9]{64}$/.test(env.FEED_TOKEN ?? '') && env.FEED_TOKEN !== env.TEST_TOKEN;
}

async function credentialTag(key: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return 'credential:' + btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

// Cloudflare supplies the address. Do not retain the address in socket tags or logs.
async function sourceTag(ip: string, secret: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const hash = await crypto.subtle.sign('HMAC', key, encoder.encode('viewer:' + ip));
  return 'src:' + btoa(String.fromCharCode(...new Uint8Array(hash)));
}

function authorized(req: Request, key?: string) {
  if (!key || key.length < 32) return false;
  const encoder = new TextEncoder();
  const actual = encoder.encode(req.headers.get('Authorization') ?? '');
  const expected = encoder.encode('Bearer ' + key);
  return actual.length === expected.length && crypto.subtle.timingSafeEqual(actual, expected);
}

export function gateway(mode: 'local' | 'test' | 'production'): ExportedHandler<HomeEnv> {
  return {
    async fetch(req, env) {
      const url = new URL(req.url);
      const protocol = mode === 'local' ? 'http:' : 'https:';
      if ((mode === 'production' && url.host !== 'eew.a11v.dev') ||
          (mode === 'local' && url.hostname !== '127.0.0.1') ||
          url.protocol !== protocol || url.search || !['/feed', '/ws'].includes(url.pathname))
        return new Response(null, { status: 404 });
      const feed = url.pathname === '/feed';
      if (req.headers.has('Origin') || !configured(env) ||
          (feed && !authorized(req, env.FEED_TOKEN)) ||
          (!feed && mode === 'test' && !authorized(req, env.TEST_TOKEN)))
        return new Response(null, { status: 403 });
      if (req.method !== 'GET' || req.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
        return new Response(null, { status: 426 });
      const headers = new Headers({ Upgrade: 'websocket' });
      if (feed) {
        headers.set('X-Publisher', await credentialTag(env.FEED_TOKEN));
      } else if (mode !== 'local') {
        const ip = req.headers.get('CF-Connecting-IP');
        if (!ip || !env.VIEWER_RATE) return new Response(null, { status: 503 });
        const key = await sourceTag(ip, env.FEED_TOKEN);
        if (!(await env.VIEWER_RATE.limit({ key })).success)
          return new Response(null, { status: 429 });
        headers.set('X-Viewer', key);
      }
      return env.HUB.getByName('national', { locationHint: 'apac' })
        .fetch('https://internal' + url.pathname, { headers });
    },
  };
}

export default gateway('test');

const CAPACITY = 100;
const STALE_MS = 30000;
const OFFLINE_MS = 20000;

export class HomeRelay extends DurableObject<HomeEnv> {
  private credential = '';

  constructor(ctx: DurableObjectState, env: HomeEnv) {
    super(ctx, env);
    // Hibernated sockets may survive a deployment. Check them before processing any event.
    ctx.blockConcurrencyWhile(async () => {
      if (!configured(env)) {
        for (const ws of ctx.getWebSockets()) ws.close(1008, 'disabled');
        await ctx.storage.deleteAlarm();
        return;
      }
      this.credential = await credentialTag(env.FEED_TOKEN);
      for (const ws of ctx.getWebSockets('feed')) {
        if (!ctx.getTags(ws).includes(this.credential)) {
          ws.close(1008, 'revoked');
          this.broadcast(this.status());
        }
      }
    });
  }

  private get feed() {
    return this.ctx.getWebSockets('feed').find(w => w.readyState === WebSocket.OPEN);
  }

  protected get viewers() {
    return this.ctx.getWebSockets('view').filter(w => w.readyState === WebSocket.OPEN);
  }

  protected ready() {
    const state = this.feed?.deserializeAttachment();
    return state?.ready === true && Date.now() < state.expires;
  }

  private status() {
    return JSON.stringify({ version: 1, type: 'status', ready: this.ready() });
  }

  private broadcast(text: string) {
    for (const ws of this.viewers) {
      try { ws.send(text); } catch { ws.close(1011, 'send failed'); }
    }
  }

  private demand() {
    this.feed?.send(JSON.stringify({ type: 'demand', active: this.viewers.length > 0 }));
  }

  async fetch(req: Request) {
    const publisher = new URL(req.url).pathname === '/feed';
    if (!this.credential || (publisher && req.headers.get('X-Publisher') !== this.credential))
      return new Response(null, { status: 403 });
    if (publisher && this.feed) return new Response(null, { status: 409 });
    if (!publisher && this.viewers.length >= CAPACITY) return new Response(null, { status: 503 });
    const source = req.headers.get('X-Viewer');
    if (!publisher && source) {
      const cap = Number(this.env.VIEWERS_PER_SOURCE);
      if (!Number.isInteger(cap) || cap < 1 || cap > CAPACITY)
        return new Response(null, { status: 503 });
      const active = this.ctx.getWebSockets(source).filter(ws => ws.readyState === WebSocket.OPEN);
      if (active.length >= cap) return new Response(null, { status: 429 });
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, publisher ? ['feed', this.credential] : source ? ['view', source] : ['view']);
    if (publisher) {
      await this.update(server, false);
    } else {
      server.send(this.status());
      if (this.viewers.length === 1) {
        if (this.feed) this.demand();
        else await this.ctx.storage.setAlarm(Date.now() + OFFLINE_MS);
      }
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  private async update(ws: WebSocket, ready: boolean) {
    const expires = Date.now() + STALE_MS;
    ws.serializeAttachment({ ready, expires });
    await this.ctx.storage.setAlarm(expires);
    this.demand();
    this.broadcast(this.status());
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (ws !== this.feed || typeof raw !== 'string' || raw.length > 512)
      return ws.close(1008, 'invalid sender');
    if (Date.now() >= ws.deserializeAttachment().expires) return ws.close(1008, 'expired');
    let m;
    try { m = JSON.parse(raw); } catch { return ws.close(1008, 'invalid JSON'); }
    if (m?.type === 'state' && typeof m.ready === 'boolean') return this.update(ws, m.ready);
    if (m?.type !== 'warning') return ws.close(1008, 'invalid frame');
    if (!this.ready() || !this.viewers.length) return;
    const seen = new Map(await this.ctx.storage.get<[string, number][]>('seen'));
    const frame = eventWarning(m.id, m.time, m.serial, Date.now(), seen);
    if (!frame) return;
    await this.ctx.storage.put('seen', [...seen]);
    this.broadcast(JSON.stringify(frame));
  }

  async alarm() {
    if (!this.credential) return;
    const feed = this.feed;
    if (feed) {
      const { expires } = feed.deserializeAttachment();
      if (Date.now() < expires) return this.ctx.storage.setAlarm(expires);
      feed.close(1008, 'expired');
    }
    if (this.viewers.length) {
      this.broadcast(this.status());
      await this.ctx.storage.setAlarm(Date.now() + OFFLINE_MS);
    }
  }

  async webSocketClose(ws: WebSocket) {
    ws.close(1000, 'closed');
    if (!this.credential) return;
    if (this.ctx.getTags(ws).includes('feed')) {
      if (!this.feed && this.viewers.length) {
        this.broadcast(this.status());
        await this.ctx.storage.setAlarm(Date.now() + OFFLINE_MS);
      }
    } else if (!this.viewers.length) this.demand();
  }

  webSocketError(ws: WebSocket) {
    ws.close(1011, 'connection failed');
    return this.webSocketClose(ws);
  }
}
