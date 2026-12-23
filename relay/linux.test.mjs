import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { until } from '../tools/clients.mjs';
import { run } from './linux/service.mjs';

test('Linux publisher waits for sync, persists refusals and checks the block before accessing credentials', async t => {
  const prior = process.env.STATE_DIRECTORY;
  t.after(() => {
    if (prior === undefined) delete process.env.STATE_DIRECTORY;
    else process.env.STATE_DIRECTORY = prior;
  });
  for (const [name, status] of [['relay',401], ['relay',403], ['source',429]]) {
    const dir = mkdtempSync(join(tmpdir(), 'ses-'));
    t.after(() => rmSync(dir, { recursive: true }));
    process.env.STATE_DIRECTORY = dir;
    let requests = 0, loaded = 0, synced = status !== 401;
    const http = createServer();
    const relay = new WebSocketServer({ noServer:true });
    http.on('upgrade', (req, socket, head) => {
      if (name === 'source' && req.url === '/feed') {
        relay.handleUpgrade(req, socket, head, ws => {
          ws.send(JSON.stringify({ type: 'demand', active: true }));
        });
      } else {
        requests++;
        if (name === 'source') assert.equal(req.headers.authorization, undefined);
        socket.end('HTTP/1.1 ' + status + ' Refused\r\nConnection: close\r\n\r\n');
      }
    });
    http.listen(0,'127.0.0.1');
    await once(http, 'listening');
    t.after(() => { relay.close(); http.close(); });
    const url = 'ws://127.0.0.1:' + http.address().port;
    const settings = () => {
      assert.ok(synced);
      loaded++;
      return { feed:url+'/feed', source:url+'/ws', token:'a'.repeat(64) };
    };
    const started = run(settings, () => synced);
    if (!synced) {
      assert.equal(loaded, 0);
      synced = true;
    }
    await started;
    await until(() => {
      try { return !!readFileSync(join(dir,'receiver.log.blocked'),'utf8'); }
      catch (e) { if (e.code !== 'ENOENT') throw e; return false; }
    });
    const record = JSON.parse(readFileSync(join(dir,'receiver.log.blocked'),'utf8'));
    assert.deepEqual([record.name,record.status],[name,status]);
    await run(settings, () => true);
    assert.equal(loaded, 1);
    assert.equal(requests, 1);
    await until(() => relay.clients.size === 0);
  }
});
