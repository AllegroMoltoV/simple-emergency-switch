import { simulator } from '../tools/simulator.mjs';
import { connect, until } from '../tools/clients.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import test from 'node:test';

test('local simulator separates repeated warnings, outages and idle viewers', { timeout: 35000 }, async t => {
  const port = 18811;
  const app = await simulator(port);
  t.after(() => app.close());
  const post = (action, origin = app.origin) => fetch(app.origin + '/' + action, {
    method:'POST', headers:{ origin, 'x-local-mock':'1' }
  });
  const run = async action => {
    const res = await post(action);
    assert.equal(res.status, 200, action);
    return res.json();
  };
  assert.equal((await post('warning')).status,409);
  const v = connect(port);
  t.after(() => v.ws.terminate());
  await until(() => v.ready);
  assert.equal((await post('warning','https://other.example')).status,403);
  assert.equal((await fetch(app.origin+'/warning')).status,404);
  assert.equal((await post('repeat')).status,409);
  const first = (await run('warning')).history[0];
  await until(() => v.warnings.length === 1);
  await run('forecast');
  await run('training');
  const next = (await run('repeat')).history[0];
  assert.equal(next.id,first.id);
  assert.equal(next.serial,2);
  await run('pause');
  assert.equal(v.ready,true);
  assert.equal((await post('warning')).status,409);
  await run('resume');
  await run('disconnect');
  await until(() => !v.ready);
  await sleep(2600);
  assert.equal(v.ready,false);
  await run('restore');
  await until(() => v.ready);
  await run('repeat');
  await run('cancel');
  assert.equal((await post('repeat')).status,409);
  const second = (await run('warning')).history[0];
  await until(() => v.warnings.length >= 2);
  assert.deepEqual(v.warnings.map(w=>w.frame.event_id), [first.id, second.id]);
  v.ws.close();
  await until(() => v.closed);
  await sleep(100);
  assert.equal((await post('warning')).status,409);
});
