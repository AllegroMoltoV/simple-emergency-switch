import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from './service.mjs';

await run(() => ({
  feed: 'wss://eew.a11v.dev/feed',
  token: readFileSync(join(process.env.CREDENTIALS_DIRECTORY, 'feed'), 'utf8').trim(),
}));
