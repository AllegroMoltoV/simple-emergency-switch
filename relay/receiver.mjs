import WebSocket from 'ws';

const SOURCE = 'wss://ws-api.wolfx.jp/jma_eew';
const HEARTBEAT_MS = 60000;
const STATE_MS = 20000;
const ACK_TIMEOUT_MS = 30000;
const GRACE_MS = 10000;

function parse(raw) {
  try { return JSON.parse(raw); } catch { return null; }
}

function channel(name, url, timeout, headers, onFrame, lost, { log, retryMs, onBlock }) {
  let ws, deadline, timer, retry, blocked = false, failures = 0;
  function stop() {
    clearTimeout(timer);
    clearTimeout(retry);
    retry = undefined;
    const old = ws;
    ws = undefined;
    old?.terminate();
  }
  function open() {
    if (blocked || ws || retry) return;
    const conn = ws = new WebSocket(url, { headers, handshakeTimeout: 10000,
      followRedirects: false, perMessageDeflate: false, maxPayload: 65536 });
    function drop(reason) {
      if (ws !== conn) return;
      stop();
      log(name, reason);
      lost();
      if (!blocked) {
        const wait = Math.min(60000, retryMs * 2 ** Math.min(5, failures++));
        retry = setTimeout(() => { retry = undefined; open(); }, wait * (0.5 + Math.random()/2));
      }
    }
    function refresh() {
      clearTimeout(timer);
      deadline = Date.now() + timeout;
      timer = setTimeout(() => drop('timeout'), timeout);
    }
    conn.on('unexpected-response', (_, response) => {
      if (conn !== ws) return response.destroy();
      response.resume();
      blocked = [401, 403, 429].includes(response.statusCode);
      if (blocked) onBlock?.(name, response.statusCode);
      drop('HTTP ' + response.statusCode + (blocked ? ' stopped' : ''));
    });
    conn.on('error', err => drop(err.code ?? 'error'));
    conn.on('close', code => drop('closed ' + code));
    conn.on('open', () => { if (conn === ws) refresh(); });
    conn.on('message', (raw, binary) => {
      if (conn !== ws) return;
      if (Date.now() >= deadline) return drop('expired');
      if (!binary && onFrame(parse(raw))) {
        failures = 0;
        refresh();
      }
    });
  }
  return { open, stop, send(frame) {
    if (ws?.readyState === WebSocket.OPEN && Date.now() < deadline)
      ws.send(JSON.stringify(frame));
  }};
}

function heartbeat(m) {
  return m?.type === 'heartbeat' && ['number','string'].includes(typeof m.timestamp)
    && Number.isFinite(Number(m.timestamp)) && Number(m.timestamp) > 0;
}

export function classify(m) {
  if (m?.type !== 'jma_eew') return 'other';
  if (m.isTraining === true) return 'training';
  if (m.isCancel === true) return 'cancel';
  if (m.Issue?.Status !== '通常' || m.isTraining !== false || m.isCancel !== false ||
      typeof m.isWarn !== 'boolean' || !Number.isSafeInteger(m.Serial) || m.Serial < 1 ||
      typeof m.EventID !== 'string' || !/^\d{14}$/.test(m.EventID) ||
      typeof m.AnnouncedTime !== 'string' || !/^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d$/.test(m.AnnouncedTime))
    return 'invalid';
  return m.isWarn ? 'warning' : 'forecast';
}

// Observation has no relay socket and cannot forward warnings.
export function observe({ source = SOURCE, log, onBlock, retryMs = 2000 }) {
  const upstream = channel('source', source, 2 * HEARTBEAT_MS, {}, m => {
    if (heartbeat(m)) {
      log('source', 'heartbeat');
      return true;
    }
    const flag = value => typeof value === 'boolean' ? value : 'unknown';
    const format = typeof m?.AnnouncedTime === 'string' &&
      /^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d$/.test(m.AnnouncedTime);
    log('event', classify(m), {
      normal: m?.Issue?.Status === '通常', training: flag(m?.isTraining),
      cancel: flag(m?.isCancel), warning: flag(m?.isWarn),
      issued: format ? m.AnnouncedTime : null,
      serial: Number.isSafeInteger(m?.Serial) ? m.Serial : null,
    });
    return false;
  }, () => {}, { log, retryMs, onBlock });
  upstream.open();
  return upstream.stop;
}

export function receive({ feed, token, source = SOURCE, log = console.log,
  heartbeatMs = HEARTBEAT_MS, ackTimeoutMs = ACK_TIMEOUT_MS, retryMs = 2000, onBlock }) {
  if (!token || token.length < 32) throw Error('missing feed credential');
  let ready = false, pulse, idle;
  function state(value) {
    ready = value;
    relay.send({ type: 'state', ready });
  }
  const upstream = channel('source', source, 2 * heartbeatMs, {}, m => {
    if (heartbeat(m)) {
      log('source', 'heartbeat');
      if (!ready) state(true);
      return true;
    }
    if (ready && classify(m) === 'warning')
      relay.send({ type: 'warning', id: m.EventID, time: m.AnnouncedTime, serial: String(m.Serial) });
    return false;
  }, () => state(false), { log, retryMs, onBlock });

  function reset() {
    clearInterval(pulse);
    clearTimeout(idle);
    pulse = idle = undefined;
    ready = false;
    upstream.stop();
  }
  const relay = channel('relay', feed, ackTimeoutMs, { Authorization: 'Bearer ' + token }, m => {
    if (m?.type !== 'demand' || typeof m.active !== 'boolean') return false;
    if (!pulse) pulse = setInterval(() => state(ready), STATE_MS);
    if (m.active) {
      clearTimeout(idle);
      idle = undefined;
      upstream.open();
    } else if (!idle) {
      idle = setTimeout(() => {
        upstream.stop();
        if (ready) state(false);
      }, GRACE_MS);
    }
    return true;
  }, reset, { log, retryMs, onBlock });
  relay.open();
  return () => { relay.stop(); reset(); };
}

if (import.meta.main) {
  const { WORKERS_SUBDOMAIN: sub, FEED_TOKEN: token } = process.env;
  if (!sub || !/^[a-z0-9-]+$/.test(sub)) throw Error('invalid WORKERS_SUBDOMAIN');
  const stop = receive({ feed: 'wss://simple-emergency-switch-test.' + sub + '.workers.dev/feed', token });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
