import { createRequire, stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { mock } from './mock.mjs';

const { Miniflare, convertV4MiniflareOptions } = createRequire(new URL('../relay/package.json', import.meta.url))('miniflare');

export async function start(port = 8787) {
  const source = mock(port + 1);
  await once(source.http, 'listening');
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: 'simple-emergency-switch-test', host: '127.0.0.1', port,
    compatibilityDate: '2026-10-01', durableObjects: { HUB: 'TestRelay' },
    modules: [{
      type: 'ESModule', path: 'local.js',
      contents: `import { Hub, worker } from './hub.ts';
        export class TestRelay extends Hub { dial(init) { return fetch('http://127.0.0.1:${port+1}/ws', init); } }
        export default worker('http:');`,
    }, ...['hub.ts', 'warning.ts'].map(path => ({
      type: 'ESModule', path,
      contents: stripTypeScriptTypes(readFileSync(new URL('../relay/' + path, import.meta.url), 'utf8')),
    }))],
  }));
  try { await mf.ready; }
  catch (err) { source.close(); await mf.dispose(); throw err; }
  return { source, mf, async close() { source.close(); await mf.dispose(); } };
}

if (import.meta.main) {
  const app = await start();
  console.log('Ready ws://127.0.0.1:8787/ws');
  process.once('SIGINT', () => app.close());
}
