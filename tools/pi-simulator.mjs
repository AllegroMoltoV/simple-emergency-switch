import { createServer } from 'node:http';
import { simulator } from './simulator.mjs';

const { app, close } = await simulator(8787, console.log, true);
// Only a disposable Miniflare credential. Exclude browsers and DNS rebinding.
const key = createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/' || req.headers.host !== '127.0.0.1:18789'
      || req.headers.origin || req.headers['sec-fetch-site']) return res.writeHead(403).end();
  res.writeHead(200, { 'Cache-Control': 'no-store' }).end(app.token);
});
key.listen(8790, '127.0.0.1');
let state = '';
const interval = setInterval(async () => {
  const {viewers, ready} = await app.status();
  const entry = JSON.stringify({viewers,ready,active:app.source.clients.size,...app.source.stats});
  if (entry !== state) console.log(Date.now(),state=entry);
}, 500);
console.log('Ready');
process.once('SIGINT', async () => {
  clearInterval(interval);
  key.close();
  await close();
});
