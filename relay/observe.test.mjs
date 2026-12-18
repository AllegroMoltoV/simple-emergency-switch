import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { until } from '../tools/clients.mjs';
import { monitor } from './observe.mjs';

test('observer stops on 429 across restarts until an operator clears the block', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ses-observer-'));
  const file = join(dir, 'sample.log');
  const server = createServer();
  let attempts = 0;
  server.on('upgrade', (_, socket) => {
    attempts++;
    socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    unlinkSync(file);
    unlinkSync(file + '.blocked');
    rmdirSync(dir);
  });
  const start = () => monitor(file, 'ws://127.0.0.1:' + server.address().port);
  const first = start();
  await until(() => readFileSync(file, 'utf8').includes('429 stopped'));
  first();
  assert.equal(start(), undefined);
  assert.equal(attempts, 1);
  unlinkSync(file + '.blocked');
  const second = start();
  await until(() => readFileSync(file, 'utf8').split('429 stopped').length === 3);
  second();
  assert.equal(attempts, 2);
});
