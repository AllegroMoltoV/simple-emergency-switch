// Only installed in the isolated trial. Neither URL can point at a live service.
import { run } from './service.mjs';

await run(async () => {
  const response = await fetch('http://127.0.0.1:18789/', {
    redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error('simulator unavailable');
  return {
    feed: 'ws://127.0.0.1:18787/feed', source: 'ws://127.0.0.1:18788/ws',
    token: await response.text(),
  };
});
