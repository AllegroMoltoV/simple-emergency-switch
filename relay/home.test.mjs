import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { wolfx } from '../tools/simulator.mjs';
import { start } from './local.mjs';
import { receive } from './receiver.mjs';
import { connect, until, disconnect } from '../tools/clients.mjs';
import { fixture } from '../tools/mock.mjs';

const heartbeat = { type: 'heartbeat', timestamp: Date.now() };
const event = () => wolfx('20260101000000');

test('single source, heartbeat expiry, warning filtering, reconnect and idle stop', async t => {
  const app = await start(18787, { heartbeatMs: 800, retryMs: 100 });
  t.after(() => app.close());
  const src = app.source;
  const send = m => [...src.clients][0].send(JSON.stringify(m));
  await sleep(350);
  assert.equal(src.stats.total, 0);
  const viewers = Array.from({length:30}, () => connect(18787));
  t.after(() => viewers.forEach(c => c.ws.terminate()));
  await until(() => src.clients.size && viewers.every(v => v.statuses.length));
  send(event());
  send(heartbeat);
  await until(() => viewers.every(v => v.ready));
  for (const patch of [{ isTraining:true }, { isTraining:undefined }, { isCancel:true },
    { isWarn:false }, { Issue:{Status:'試験'} }, { Serial:0 }, { type:'other' },
    { AnnouncedTime:fixture(1, 60000).issue.time }]) send({...event(), ...patch});
  send({...event(), EventID:'20260101000001'});
  send({...event(), EventID:'20260101000001', Serial:2});
  await until(() => viewers.every(v => v.warnings.length));
  await until(() => viewers.every(v => !v.ready));
  await until(() => src.stats.total === 2 && src.clients.size);
  send(heartbeat);
  await until(() => viewers.every(v => v.ready));
  send({...event(), EventID:'20260101000001'});
  send(event());
  await until(() => viewers.every(v => v.warnings.length >= 2));
  for (const v of viewers) assert.deepEqual(v.warnings.map(w => w.frame.event_id),
    ['20260101000001','20260101000000']);
  app.stop();
  await until(() => viewers.every(v => !v.ready) && !src.clients.size);
  const stop = app.launch();
  t.after(stop);
  await until(() => src.clients.size);
  const interval = setInterval(() => { if (src.clients.size) send(heartbeat); }, 300);
  t.after(() => clearInterval(interval));
  await until(() => viewers.every(v => v.ready));
  await disconnect(viewers);
  await until(() => !src.clients.size, 13000);
  assert.equal(src.stats.peak, 1);
  assert.equal(src.stats.total, 3);
});

test('429 blocks source retries even after renewed demand', async t => {
  const http = createServer();
  let attempts = 0;
  http.on('upgrade', (_, socket) => {
    attempts++;
    socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
  });
  http.listen(0,'127.0.0.1');
  await once(http, 'listening');
  t.after(() => http.close());
  const app = await start(18789, { source:'ws://127.0.0.1:' + http.address().port, retryMs:20 });
  t.after(() => app.close());
  const c = connect(18789);
  t.after(() => c.ws.terminate());
  await until(() => attempts > 0);
  await sleep(10500);
  assert.equal(attempts, 1);
  assert.deepEqual([...new Set(c.statuses)], [false]);
});

test('silent relay drops source and reconnects', async t => {
  const server = new WebSocketServer({ host:'127.0.0.1', port:0 });
  await once(server,'listening');
  const url = 'ws://127.0.0.1:' + server.address().port;
  let feeds = 0, sources = 0;
  server.on('connection', (ws, req) => {
    if (req.url === '/feed') {
      feeds++;
      ws.send(JSON.stringify({type:'demand', active:true}));
    } else {
      sources++;
      assert.equal(req.headers.authorization, undefined);
      ws.send(JSON.stringify(heartbeat));
    }
  });
  const stop = receive({ feed:url+'/feed', source:url, token:'x'.repeat(32), ackTimeoutMs:450, retryMs:50 });
  t.after(() => { stop(); server.close(); });
  await until(() => feeds === 2 && sources === 2);
});
