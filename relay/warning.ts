const JST = 9 * 3600000;
const MAX_AGE = 30000;
const FUTURE_SKEW = 5000;
const DEDUP_MS = 24 * 3600000;
const MAX_BYTES = 65536;
const FIELDS = new Set(['id', 'code', 'time', 'test', 'cancelled', 'earthquake', 'issue', 'areas', 'user_agent', 'ver']);
const ISSUE_FIELDS = new Set(['eventId', 'time', 'serial']);

export function warning(data: unknown, now: number, seen: Map<string, number>) {
  if (typeof data !== 'string' || data.length > MAX_BYTES ||
      new TextEncoder().encode(data).length > MAX_BYTES) return;
  let frame;
  try { frame = JSON.parse(data); } catch { return; }
  if (frame?.code !== 556 || frame.cancelled !== false ||
      ('test' in frame && frame.test !== false) ||
      typeof frame.id !== 'string' || !frame.id || typeof frame.time !== 'string' || !frame.time ||
      Object.keys(frame).some(key => !FIELDS.has(key)) ||
      !frame.issue || typeof frame.issue !== 'object' ||
      Object.keys(frame.issue).some(key => !ISSUE_FIELDS.has(key))) return;
  return eventWarning(frame.issue.eventId, frame.issue.time, frame.issue.serial, now, seen);
}

export function eventWarning(eventId: unknown, time: unknown, serial: unknown,
                             now: number, seen: Map<string, number>) {
  if (typeof eventId !== 'string' || !/^\d{14}$/.test(eventId) ||
      typeof serial !== 'string' || !/^[1-9]\d*$/.test(serial) ||
      typeof time !== 'string' || !/^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d$/.test(time)) return;
  const local = time.replaceAll('/', '-').replace(' ', 'T');
  const stamp = Date.parse(local + 'Z');
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 19) !== local) return;
  const issued = stamp - JST;
  if (now - issued > MAX_AGE || issued - now > FUTURE_SKEW) return;
  for (const [id, expiry] of seen) if (now >= expiry) seen.delete(id);
  if (seen.has(eventId)) return;
  seen.set(eventId, now + DEDUP_MS);
  return {
    version: 1, type: 'eew_warning', event_id: eventId,
    issued_at: new Date(issued).toISOString(), received_at: new Date(now).toISOString(),
    sent_at: new Date().toISOString(),
  };
}
