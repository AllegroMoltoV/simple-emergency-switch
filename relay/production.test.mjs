import { until } from '../tools/clients.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));

function setup(t) {
  const key = randomBytes(32).toString('hex');
  const options = {
    name: config.name, host: '127.0.0.1', port: 0,
    compatibilityDate: config.compatibility_date, durableObjects: { HUB: { className: 'Relay', useSQLite: true } },
    bindings: { ...config.vars, FEED_TOKEN: key },
    ratelimits: Object.fromEntries(config.ratelimits.map(({ name, ...rule }) => [name, rule])),
    modules: ['index.ts', 'home.ts', 'hub.ts', 'warning.ts'].map(path => ({
      type: 'ESModule', path, contents: stripTypeScriptTypes(readFileSync(path, 'utf8')),
    })),
  };
  const mf = new Miniflare(convertV4MiniflareOptions(options));
  t.after(() => mf.dispose());
  const upgrade = (path, headers = {}, host = 'eew.a11v.dev') =>
    mf.dispatchFetch('https://' + host + path, { headers: {
      Upgrade: 'websocket', 'CF-Connecting-IP': '192.0.2.1', ...headers,
    } });
  const connect = async (path, headers) => {
    const r = await upgrade(path, headers);
    assert.equal(r.status, 101);
    const ws = r.webSocket;
    ws.accept();
    t.after(() => { if (ws.readyState === 1) ws.close(); });
    return ws;
  };
  const restart = (bindings = options.bindings) =>
    mf.setOptions(convertV4MiniflareOptions({ ...options, bindings: { ...config.vars, ...bindings } }));
  return { upgrade, connect, key, restart };
}

test('shared address cannot occupy other viewers’ slots and can reconnect after close', async t => {
  const { connect, upgrade } = setup(t);
  const a = await connect('/ws');
  const b = await connect('/ws');
  for (let i = 2; i < 5; ++i) await connect('/ws');
  assert.equal((await upgrade('/ws', { 'X-Viewer': 'other', 'X-Forwarded-For': '192.0.2.2' })).status, 429);
  await connect('/ws', { 'CF-Connecting-IP': '192.0.2.2' });
  const closed = new Promise(resolve => a.addEventListener('close', resolve));
  a.close(1000);
  await closed;
  await connect('/ws');
  assert.equal(b.readyState, 1);
});

test('burst limit protects new connections without disconnecting a viewer or the publisher', async t => {
  const { key, upgrade, connect } = setup(t);
  // Miniflare resets its counter on wall-clock boundaries. Leave time for the burst.
  const period = 10_000;
  await until(() => Date.now() % period < period / 2);
  const first = await connect('/ws');
  for (let i = 1; i < 25; ++i) {
    const next = await connect('/ws');
    const closed = new Promise(resolve => next.addEventListener('close', resolve));
    next.close(1000);
    await closed;
  }
  assert.equal((await upgrade('/ws')).status, 429);
  await connect('/ws', { 'CF-Connecting-IP': '192.0.2.2' });
  await connect('/feed', { Authorization: 'Bearer ' + key });
  assert.equal(first.readyState, 1);
});

test('removing or rotating the publisher secret rejects stale authorization', async t => {
  const { key, connect, upgrade, restart } = setup(t);
  const original = { Authorization: 'Bearer ' + key };
  await connect('/feed', original);
  await restart({});
  assert.equal((await upgrade('/ws')).status, 403);
  assert.equal((await upgrade('/feed', original)).status, 403);
  const replacement = randomBytes(32).toString('hex');
  await restart({ FEED_TOKEN: replacement });
  assert.equal((await upgrade('/feed', original)).status, 403);
  await connect('/feed', { Authorization: 'Bearer ' + replacement });
});

test('only the authenticated publisher can trigger an OBS switch', { timeout: 12000 }, async t => {
  const { upgrade, connect, key } = setup(t);
  assert.equal((await upgrade('/feed')).status, 403);
  assert.equal((await upgrade('/feed', { Authorization: 'Bearer ' + 'a'.repeat(64) })).status, 403);
  assert.equal((await upgrade('/ws', { Origin: 'https://example.org' })).status, 403);
  assert.equal((await upgrade('/ws', {}, 'test.example')).status, 404);
  const app = await connect('/ws');
  const rogue = await connect('/ws');
  const closed = new Promise(resolve => rogue.addEventListener('close', e => resolve(e.code)));
  rogue.send('{"type":"warning"}');
  assert.equal(await closed, 1008);
  const auth = { Authorization: 'Bearer ' + key };
  const feed = await connect('/feed', auth);
  assert.equal((await upgrade('/feed', auth)).status, 409);
  const result = new Promise(resolve => app.addEventListener('message', e => {
    const frame = JSON.parse(e.data);
    if (frame.type === 'eew_warning') resolve(frame);
  }));
  feed.send('{"type":"state","ready":true}');
  const time = new Date(Date.now()+32400000).toISOString().slice(0,19).replaceAll('-','/').replace('T',' ');
  feed.send(JSON.stringify({type:'warning',id:'20260101000000',serial:'1',time}));
  assert.equal((await result).event_id,'20260101000000');
});


test('restart keeps the previous warning suppressed and silence revokes publishing', { timeout: 48000 }, async t => {
  const { connect, key, restart } = setup(t);
  const subscribe = async () => {
    const app = await connect('/ws');
    const feed = await connect('/feed', { Authorization: 'Bearer ' + key });
    const frames = [];
    app.addEventListener('message', event => frames.push(JSON.parse(event.data)));
    feed.send('{"type":"state","ready":true}');
    return { app, feed, frames, send(id, serial) {
      const time = new Date(Date.now() + 32400000).toISOString().slice(0, 19).replaceAll('-', '/').replace('T', ' ');
      feed.send(JSON.stringify({ type: 'warning', id, serial, time }));
    }};
  };
  const id = '20260101000000', next = '20260101000001';
  const first = await subscribe();
  first.send(id, '1');
  await until(() => first.frames.some(f => f.event_id === id));
  first.app.close();
  first.feed.close();
  await restart();
  const second = await subscribe();
  second.send(id, '2');
  second.send(next, '1');
  await until(() => second.frames.some(f => f.event_id === next));
  assert.deepEqual(second.frames.filter(f => f.type === 'eew_warning').map(f => f.event_id), [next]);
  const closed = new Promise(resolve => second.feed.addEventListener('close', e => resolve(e.code)));
  const delivered = second.frames.length;
  await until(() => second.frames.slice(delivered).some(f => f.type === 'status' && !f.ready), 37000);
  assert.equal(await closed, 1008);
  assert.equal(second.app.readyState, 1);
});
