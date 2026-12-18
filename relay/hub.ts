import { DurableObject } from 'cloudflare:workers';
import { warning } from './warning.ts';

export interface Env { HUB: DurableObjectNamespace }

export function worker(protocol: string): ExportedHandler<Env> {
  return {
    fetch(req, env) {
      const url = new URL(req.url);
      if (url.protocol !== protocol || url.pathname !== '/ws' || url.search)
        return new Response(null, { status: 404 });
      if (req.method !== 'GET' || req.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
        return new Response(null, { status: 426 });
      return env.HUB.getByName('national', { locationHint: 'apac' }).fetch(req.url, { headers: { Upgrade: 'websocket' } });
    },
  };
}

const CAPACITY = 100;
const HEARTBEAT_MS = 20000;
const GRACE_MS = 10000;

export abstract class Audience<E extends Env = Env> extends DurableObject<E> {
  protected abstract start(): void;
  protected abstract stop(): void;
  protected abstract ready(): boolean;
  private heartbeat?: number;
  private idle?: number;
  protected clients = new Set<WebSocket>();
  protected seen = new Map<string, number>();
  async fetch(_request?: Request) {
    if (this.clients.size >= CAPACITY) return new Response(null, { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    clearTimeout(this.idle ?? null);
    this.clients.add(server);
    const drop = () => this.remove(server);
    server.addEventListener('close', drop);
    server.addEventListener('error', drop);
    server.addEventListener('message', () => {
      server.close(1008, 'receive only');
      drop();
    });
    this.send(server, this.status());
    this.heartbeat ??= setInterval(() => this.broadcast(this.status()), HEARTBEAT_MS);
    this.start();
    return new Response(null, { status: 101, webSocket: client });
  }

  private remove(client: WebSocket) {
    if (!this.clients.delete(client) || this.clients.size) return;
    this.idle = setTimeout(() => {
      if (this.clients.size) return;
      clearInterval(this.heartbeat ?? null);
      this.heartbeat = undefined;
      this.stop();
    }, GRACE_MS);
  }

  protected status() {
    return JSON.stringify({ version: 1, type: 'status', ready: this.ready() });
  }

  private send(client: WebSocket, text: string) {
    try { client.send(text); }
    catch { this.remove(client); }
  }

  protected broadcast(text: string) {
    for (const client of this.clients) this.send(client, text);
  }
}

export abstract class Hub<E extends Env = Env> extends Audience<E> {
  protected abstract dial(init: RequestInit): Promise<Response>;
  private socket?: WebSocket;
  private connecting?: AbortController;
  private retry?: number;
  private failures = 0;
  private connectedAt = 0;

  protected ready() { return !!this.socket; }
  protected start() { void this.openUpstream(); }
  protected stop() {
    clearTimeout(this.retry ?? null);
    this.retry = undefined;
    this.connecting?.abort();
    const old = this.socket;
    this.socket = undefined;
    old?.close(1000);
  }

  private reconnect() {
    if (!this.clients.size || this.retry !== undefined) return;
    const wait = Math.min(60000, 2000 * 2 ** Math.min(5, this.failures++));
    this.retry = setTimeout(() => {
      this.retry = undefined;
      void this.openUpstream();
    }, wait * (0.5 + Math.random() / 2));
  }

  private async openUpstream() {
    if (!this.clients.size || this.connecting || this.socket || this.retry !== undefined) return;
    const controller = this.connecting = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await this.dial({
        headers: { Upgrade: 'websocket' }, redirect: 'manual', signal: controller.signal,
      });
      const ws = response.webSocket;
      if (!ws || response.status !== 101) {
        await response.body?.cancel();
        throw new Error('upgrade failed');
      }
      ws.accept();
      if (controller.signal.aborted) {
        ws.close(1000);
        this.reconnect();
        return;
      }
      this.socket = ws;
      this.connectedAt = Date.now();
      const lost = () => {
        if (this.socket !== ws) return;
        this.socket = undefined;
        if (Date.now() - this.connectedAt >= 60000) this.failures = 0;
        this.broadcast(this.status());
        this.reconnect();
      };
      ws.addEventListener('close', lost);
      ws.addEventListener('error', lost);
      ws.addEventListener('message', event => {
        if (this.socket !== ws) return;
        const message = warning(event.data, Date.now(), this.seen);
        if (message && this.clients.size) this.broadcast(JSON.stringify(message));
      });
      this.broadcast(this.status());
    } catch {
      this.reconnect();
    } finally {
      clearTimeout(timeout);
      this.connecting = undefined;
    }
  }
}
