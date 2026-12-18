import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from '../tools/dev.mjs';
import { fixture } from '../tools/mock.mjs';
import { until, connect, group, disconnect, summarize } from '../tools/clients.mjs';
import { warning } from './warning.ts';

test('differentiate late, future and malformed warnings at the time boundaries', () => {
  const base = fixture(Date.now() * 10);
  const now = Date.parse(base.issue.time.replaceAll('/', '-').replace(' ', 'T') + '+09:00');
  const parse = (data, time = now) => warning(JSON.stringify(data), time, new Map());
  assert.equal(parse(base, now + 30000).issued_at, new Date(now).toISOString());
  assert.ok(parse({ ...base, test: false }, now - 5000));
  assert.equal(parse(base, now + 30001), undefined);
  assert.equal(parse(base, now - 5001), undefined);
  for (const fields of [{ id: null }, { cancelled: 'false' }, { test: 0 },
    { issue: { ...base.issue, serial: 1 } }, { issue: { ...base.issue, eventId: 'unknown' } },
    { issue: { ...base.issue, time: '2026/02/31 12:00:00' } }]) {
    assert.equal(parse({ ...base, ...fields }), undefined);
  }
});

test('isolated workerd relay', { timeout: 90000 }, async t => {
  const port = 18887;
  const app = await start(port);
  t.after(() => app.close());
  const { clients, stats } = app.source;
  const send = data => {
    assert.equal(clients.size, 1);
    for (const ws of clients) ws.send(typeof data === 'string' ? data : JSON.stringify(data));
  };
  const url = 'http://127.0.0.1:' + port;
  assert.equal((await fetch(url + '/ws?upstream=other')).status, 404);
  assert.equal((await fetch(url + '/ws', { method: 'POST' })).status, 426);
  assert.equal((await fetch(url + '/warning', { method: 'POST' })).status, 404);
  let seq = Date.now() * 10;
  for (const count of [1, 10, 30, 100]) {
    const members = await group(port, count);
    assert.equal(stats.total, 1);
    if (count === 100) {
      const extra = connect(port);
      await until(() => extra.rejected);
      assert.equal(extra.rejected, 503);
    }
    const base = fixture(++seq);
    send('{');
    send({ ...base, id: 'あ'.repeat(30000) });
    send({ ...base, training: true });
    send({ ...base, issue: { ...base.issue, training: true } });
    for (const code of [551, 554, 561]) send({ ...base, code });
    send({ ...base, test: true });
    send({ ...base, cancelled: true });
    send(fixture(seq, 60000));
    const first = { ...base, issue: { ...base.issue, serial: '2' } };
    send(first);
    send(first);
    send({ ...base, id: 'followup', issue: { ...base.issue, serial: '3' } });
    const second = { ...fixture(++seq), test: false };
    send(second);
    await until(() => members.every(c => c.warnings.at(-1)?.frame.event_id === second.issue.eventId));
    for (const c of members) {
      assert.deepEqual(c.warnings.map(w => w.frame.event_id), [base.issue.eventId, second.issue.eventId]);
      assert.deepEqual(Object.keys(c.warnings[0].frame).sort(),
        ['event_id', 'issued_at', 'received_at', 'sent_at', 'type', 'version']);
    }
    console.log({ ...summarize(members), upstream: stats.total });
    await disconnect(members);
  }
  const [monitor, rogue] = await group(port, 2);
  rogue.ws.send(JSON.stringify(fixture(++seq)));
  await until(() => rogue.closed);
  assert.equal(rogue.closed, 1008);
  assert.equal(monitor.warnings.length, 0);
  stats.failures = 1;
  for (const ws of clients) ws.terminate();
  await until(() => !monitor.ready);
  await until(() => monitor.ready);
  assert.equal(stats.total, 2);
  for (const ws of clients) ws.close(1000);
  await until(() => !monitor.ready);
  await until(() => monitor.ready);
  assert.equal(stats.total, 3);
  const beats = monitor.statuses.length;
  await until(() => monitor.statuses.length > beats, 22000);
  assert.ok(monitor.ready);
  await disconnect([monitor]);
  await until(() => clients.size === 0, 13000);
  const again = await group(port, 1);
  assert.equal(stats.total, 4);
  assert.equal(stats.peak, 1);
  await disconnect(again);
});
