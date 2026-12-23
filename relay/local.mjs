import { createRequire, stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { mock } from '../tools/mock.mjs';
import { randomBytes } from 'node:crypto';
import { receive } from './receiver.mjs';

const { Miniflare, convertV4MiniflareOptions } = createRequire(new URL('../relay/package.json', import.meta.url))('miniflare');

export async function start(port = 8787, options = {}, simulation = false, external = false) {
  const source = mock(port + 1, simulation);
  await once(source.http, 'listening');
  const token = randomBytes(32).toString('hex');
  const feed = 'ws://127.0.0.1:' + port + '/feed';
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: 'simple-emergency-switch-test', host: '127.0.0.1', port,
    compatibilityDate: '2026-10-01', durableObjects: { HUB: { className: 'HomeRelay', useSQLite: true } },
    bindings: { FEED_TOKEN: token, TEST_TOKEN: randomBytes(32).toString('hex') },
    modules: [{
      type: 'ESModule', path: 'local.js',
      contents: `import { gateway, HomeRelay as Base } from './home.ts';
        export class HomeRelay extends Base {
          async fetch(request) {
            if (request.url === 'https://internal/status')
              return Response.json({ viewers: this.viewers.length, ready: this.ready() });
            return super.fetch(request);
          }
        }
        export default gateway('local');`,
    }, ...['home.ts', 'hub.ts', 'warning.ts'].map(path => ({
      type: 'ESModule', path,
      contents: stripTypeScriptTypes(readFileSync(new URL('../relay/' + path, import.meta.url), 'utf8')),
    }))],
  }));
  try { await mf.ready; }
  catch (err) { source.close(); await mf.dispose(); throw err; }
  const launch = () => receive({ feed, token, source: 'ws://127.0.0.1:' + (port+1) + '/ws', ...options });
  const stop = external ? () => {} : launch();
  async function status() {
    const hub = await mf.getDurableObjectNamespace('HUB');
    return (await hub.get(hub.idFromName('national')).fetch('https://internal/status')).json();
  }
  return { source, mf, stop, launch, status, feed, token, async close() { stop(); source.close(); await mf.dispose(); } };
}
