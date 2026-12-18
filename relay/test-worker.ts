import { DurableObject } from 'cloudflare:workers';
import { Hub, worker, type Env } from './hub.ts';

interface TestEnv extends Env {
  TEST_TOKEN: string;
  MOCK_AT?: string;
  SOURCE: DurableObjectNamespace;
}

const route = worker('https:');
export default {
  fetch(req, env, ctx) {
    if (!env.TEST_TOKEN || req.headers.get('Authorization') !== 'Bearer ' + env.TEST_TOKEN)
      return new Response(null, { status: 403 });
    return route.fetch!(req, env, ctx);
  },
} satisfies ExportedHandler<TestEnv>;

export class TestRelay extends Hub<TestEnv> {
  protected dial(init: RequestInit) {
    return this.env.SOURCE.getByName('silent').fetch('https://internal/ws', init);
  }
}

const SILENCE_MS = 16 * 60 * 1000;

export class MockSource extends DurableObject<TestEnv> {
  async fetch() {
    const [client, socket] = Object.values(new WebSocketPair());
    socket.accept();
    // A fixed deadline survives upstream reconnects during the silence test.
    const remaining = Date.parse(this.env.MOCK_AT ?? '') - Date.now();
    const delay = remaining > 0 ? remaining : SILENCE_MS;
    const timer = setTimeout(() => {
      const now = Date.now();
      const time = new Date(now + 9 * 3600000).toISOString().slice(0, 19)
        .replaceAll('-', '/').replace('T', ' ');
      socket.send(JSON.stringify({
        code: 556, id: String(now), cancelled: false, time: time + '.000',
        issue: { time, serial: '1', eventId: String(now * 10) },
      }));
      socket.close(1000, 'simulation complete');
    }, delay);
    socket.addEventListener('close', () => clearTimeout(timer));
    socket.addEventListener('error', () => clearTimeout(timer));
    return new Response(null, { status: 101, webSocket: client });
  }
}
