import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { start } from '../relay/local.mjs';
import { fixture } from './mock.mjs';

const interval = 60000;
export function wolfx(id, serial = 1, kind = 'warning') {
  return { type: 'jma_eew', Issue: { Status: kind === 'cancel' ? '取り消し' : '通常' },
    EventID: id, AnnouncedTime: fixture(id).issue.time, Serial: serial,
    isWarn: !['forecast', 'cancel'].includes(kind), isTraining: kind === 'training',
    isCancel: kind === 'cancel' };
}

export async function simulator(port = 8787, log = console.log, external = false) {
  const html = readFileSync(new URL('./simulator.html', import.meta.url));
  const origin = 'http://127.0.0.1:' + (port+2);
  const app = await start(port, { log }, true, external);
  const { clients, server, stats } = app.source;
  const history = [];
  let seq = Date.now()*10, current, serial = 0, quiet = false, lastBeat, timer;
  function record(action, event) {
    const entry = { at: Date.now(), action, id: event?.EventID, serial: event?.Serial };
    history.unshift(entry);
    history.length = Math.min(history.length, 20);
    log(entry.at, action, entry.id ?? '-', entry.serial ?? '-');
  }
  function send(data) {
    for (const socket of clients) if (socket.readyState === 1) socket.send(JSON.stringify(data));
  }
  function heartbeat() {
    clearTimeout(timer);
    if (quiet || stats.offline || !clients.size) return;
    lastBeat = Date.now();
    send({ type: 'heartbeat', timestamp: lastBeat });
    timer = setTimeout(heartbeat, interval);
  }
  server.on('connection', ws => {
    ws.on('close', () => { if (!clients.size) clearTimeout(timer); });
    heartbeat();
  });

  async function snapshot() {
    const { viewers, ready } = await app.status();
    const enabled = [];
    if (stats.offline) enabled.push('restore');
    else {
      if (viewers && ready && clients.size && !quiet) {
        enabled.push('warning', 'forecast', 'training');
        if (current) enabled.push('repeat', 'cancel');
      }
      enabled.push('disconnect', quiet ? 'resume' : 'pause');
    }
    return { viewers, ready, quiet, offline: !!stats.offline, lastBeat, history, enabled };
  }

  async function command(action) {
    if (!(await snapshot()).enabled.includes(action)) return false;
    let event;
    switch (action) {
      case 'disconnect':
        stats.offline = true;
        quiet = false;
        for (const ws of clients) ws.terminate();
        break;
      case 'restore': stats.offline = false; break;
      case 'pause': quiet = true; clearTimeout(timer); break;
      case 'resume': quiet = false; heartbeat(); break;
      default: {
        if (action === 'warning') { current = String(++seq); serial = 1; }
        const update = action === 'repeat' || action === 'cancel';
        event = action === 'training' || action === 'forecast'
          ? wolfx(String(++seq), 1, action)
          : wolfx(current, update ? ++serial : serial, action);
        if (action === 'cancel') current = undefined;
        send(event);
      }
    }
    record(action, event);
    return true;
  }

  const http = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if ('http://' + req.headers.host !== origin ||
          (req.headers.origin && req.headers.origin !== origin)) return res.writeHead(403).end();
      if (req.method === 'GET' && req.url === '/')
        return res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end(html);
      if (req.method === 'POST') {
        if (req.headers.origin !== origin || req.headers['x-local-mock'] !== '1')
          return res.writeHead(403).end();
        if (!await command(req.url.slice(1))) return res.writeHead(409).end();
      } else if (req.method !== 'GET' || req.url !== '/state') return res.writeHead(404).end();
      res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(await snapshot()));
    } catch (e) {
      log('simulator', e.message);
      res.writeHead(503).end();
    }
  });
  async function close() {
    clearTimeout(timer);
    http.close();
    await app.close();
  }
  try {
    http.listen(port+2, '127.0.0.1');
    await once(http, 'listening');
    await snapshot();
  } catch (e) { await close(); throw e; }
  return { origin, close, app };
}

if (import.meta.main) {
  const app = await simulator();
  console.log('Ready', app.origin);
  process.once('SIGINT', app.close);
  process.once('SIGTERM', app.close);
}
