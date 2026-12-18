import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';

const { WebSocket } = createRequire(new URL('../relay/package.json', import.meta.url))('ws');

export async function until(check, timeout = 10000) {
  const end = Date.now() + timeout;
  while (!check()) {
    if (Date.now() >= end) throw Error('condition timed out: ' + check);
    await sleep(10);
  }
}

export function connect(port) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws');
  const state = { ws, ready: false, warnings: [], statuses: [], closed: false };
  ws.on('message', data => {
    const t3 = Date.now();
    const frame = JSON.parse(data);
    if (frame.type === 'status') {
      state.ready = frame.ready;
      state.statuses.push(frame.ready);
    } else state.warnings.push({ frame, t3 });
  });
  ws.on('unexpected-response', (_req, response) => {
    state.rejected = response.statusCode;
    response.resume();
    ws.terminate();
  });
  ws.on('error', err => state.error = err.message);
  ws.on('close', code => state.closed = code);
  return state;
}

export async function group(port, count) {
  const members = Array.from({ length: count }, () => connect(port));
  await until(() => members.every(c => c.ready));
  return members;
}

export async function disconnect(members) {
  for (const c of members) c.ws.close();
  await until(() => members.every(c => c.closed));
}

export function summarize(members) {
  const times = members.flatMap(c => c.warnings.map(({ frame, t3 }) => t3 - Date.parse(frame.received_at)));
  times.sort((a, b) => a - b);
  return { clients: members.length, deliveries: times.length, p95_T1_T3_ms: times[Math.ceil(times.length * .95) - 1] };
}
