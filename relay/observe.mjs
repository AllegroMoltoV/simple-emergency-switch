import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { observe, receive } from './receiver.mjs';

export function monitor(file, source, token) {
  const blocked = file + '.blocked';
  const log = (name, result, fields) =>
    appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), name, result, ...fields }) + '\n');
  if (existsSync(blocked)) {
    log('observer', 'blocked');
    return;
  }
  log(token ? 'publisher' : 'observer', 'start', { pid: process.pid });
  const callbacks = { log, onBlock(name, status) {
    writeFileSync(blocked, JSON.stringify({ at: new Date().toISOString(), name, status }), { flag: 'wx' });
  }};
  if (token) return receive({ ...callbacks, feed: 'wss://eew.a11v.dev/feed', token });
  return observe({ ...callbacks, source });
}

if (import.meta.main) {
  if (!process.argv[2]) throw Error('missing log file');
  const publish = process.argv[3] === '--publish';
  if (process.argv.length !== (publish ? 4 : 3)) throw Error('unexpected argument');
  const token = publish ? process.env.FEED_TOKEN : undefined;
  if (publish && !/^[a-f0-9]{64}$/.test(token ?? '')) throw Error('invalid feed credential');
  const stop = monitor(resolve(process.argv[2]), undefined, token);
  if (stop) {
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  }
}
