import { createServer } from 'node:http';
import { createRequire } from 'node:module';
const { WebSocketServer } = createRequire(new URL('../relay/package.json', import.meta.url))('ws');

export function fixture(seq, lag = 0) {
  const time = new Date(Date.now() + 9 * 3600000 - lag).toISOString().slice(0, 19)
    .replaceAll('-', '/').replace('T', ' ');
  return { code: 556, id: String(seq), time: time + '.000', cancelled: false,
    user_agent: 'jmaxml-seis-parser-go, relay, register-api', ver: '20220813',
    issue: { eventId: String(seq), serial: '1', time } };
}

export function mock(port, simulation = false) {
  let seq = Date.now() * 10;
  const stats = { total: 0, peak: 0, failures: 0 };
  const http = createServer((req, res) => {
    if (simulation) return res.writeHead(404).end();
    if (req.method !== 'POST' || req.headers.origin || req.headers['x-local-mock'] !== '1'
      || req.headers.host !== '127.0.0.1:' + port) return res.writeHead(403).end();
    const command = req.url.slice(1);
    const frame = fixture(command === 'repeat' ? seq : ++seq, command === 'old' ? 60000 : 0);
    switch (command) {
      case 'repeat': frame.issue.serial = '2'; frame.id += '-2'; break;
      case 'cancel': frame.cancelled = true; break;
      case 'test': frame.test = true; break;
      case 'quake': frame.code = 551; break;
      case 'failure': stats.failures = 2; break;
      case 'warning': case 'disconnect': case 'invalid': break;
      default: return res.writeHead(400).end('unknown command');
    }
    for (const ws of clients) {
      if (command === 'disconnect' || command === 'failure') ws.close();
      else ws.send(command === 'invalid' ? '{' : JSON.stringify(frame));
    }
    res.writeHead(clients.size ? 200 : 503).end(JSON.stringify({ command, connected: clients.size, ...stats }));
  });
  const server = new WebSocketServer({ noServer: true });
  const { clients } = server;
  http.on('upgrade', (req, socket, head) => {
    if (req.url !== '/ws' || req.headers.origin) return socket.destroy();
    if (stats.offline || stats.failures > 0) {
      if (stats.failures > 0) --stats.failures;
      return socket.end('HTTP/1.1 503 Unavailable\r\nConnection: close\r\n\r\n');
    }
    server.handleUpgrade(req, socket, head, ws => {
      ws.on('error', () => {});
      stats.total++;
      stats.peak = Math.max(stats.peak, clients.size);
      server.emit('connection', ws);
    });
  });
  http.listen(port, '127.0.0.1');
  return { clients, stats, http, server, close() {
    for (const ws of clients) ws.terminate();
    server.close();
    http.close();
  }};
}
