import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

test('only authenticated clients can reach the separate simulation', { timeout: 10000 }, async t => {
  const token = randomUUID();
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: 'simple-emergency-switch-test', host: '127.0.0.1', port: 0,
    compatibilityDate: '2026-10-01', durableObjects: { HUB: 'TestRelay', SOURCE: 'MockSource' },
    bindings: { TEST_TOKEN: token },
    modules: ['test-worker.ts', 'hub.ts', 'warning.ts'].map(path => ({
      type: 'ESModule', path, contents: stripTypeScriptTypes(readFileSync(path, 'utf8')),
    })),
  }));
  t.after(() => mf.dispose());
  const upgrade = authorization => mf.dispatchFetch('https://test.example/ws', {
    headers: { Upgrade: 'websocket', Authorization: authorization },
  });
  assert.equal((await upgrade('')).status, 403);
  assert.equal((await upgrade('Bearer wrong')).status, 403);
  const response = await upgrade('Bearer ' + token);
  assert.equal(response.status, 101);
  const socket = response.webSocket;
  await new Promise(resolve => {
    socket.addEventListener('message', e => {
      if (JSON.parse(e.data).ready) resolve();
    });
    socket.accept();
  });
  socket.close(1000);
});
