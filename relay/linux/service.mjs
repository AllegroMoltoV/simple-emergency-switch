import { execFileSync } from 'node:child_process';
import { lstatSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { receive } from '../receiver.mjs';

function synchronized() {
  try {
    return execFileSync('/usr/bin/timedatectl', ['show', '-p', 'NTPSynchronized', '--value'],
      { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'yes';
  } catch {
    return false;
  }
}

export async function run(settings, clock = synchronized) {
  const blocked = join(process.env.STATE_DIRECTORY, 'receiver.log.blocked');
  if (lstatSync(blocked, { throwIfNoEntry: false })) {
    console.error('blocked: operator review required');
    return;
  }
  if (!clock()) {
    console.log('waiting for time synchronization');
    do { await sleep(2000); } while (!clock());
  }
  const options = await settings();
  if (!/^[a-f0-9]{64}$/.test(options.token ?? '')) {
    console.error('invalid credential');
    process.exitCode = 78;
    return;
  }
  console.log('clock synchronized, starting receiver');
  const stop = receive({
    ...options,
    onBlock(name, status) {
      try {
        writeFileSync(blocked, JSON.stringify({ at: new Date().toISOString(), name, status }),
          { flag: 'wx', mode: 0o600, flush: true });
        console.error(name, status, 'blocked');
      } catch {
        console.error('cannot persist block: operator intervention required');
        process.exitCode = 78;
      }
      stop();
    },
  });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
