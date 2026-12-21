// Reads calendar files (.ics): the secret address Google Calendar and Outlook give you, or a file you
// export. Handles time zones (including Outlook's Windows names), repeating meetings, moved and
// cancelled instances, and attendees.

const WINDOWS = {
  'Pacific Standard Time': 'America/Los_Angeles', 'Mountain Standard Time': 'America/Denver', 'US Mountain Standard Time': 'America/Phoenix',
  'Central Standard Time': 'America/Chicago', 'Eastern Standard Time': 'America/New_York', 'Atlantic Standard Time': 'America/Halifax',
  'Alaskan Standard Time': 'America/Anchorage', 'Hawaiian Standard Time': 'Pacific/Honolulu', 'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik', 'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris',
  'Central Europe Standard Time': 'Europe/Budapest', 'Central European Standard Time': 'Europe/Warsaw', 'E. Europe Standard Time': 'Europe/Chisinau',
  'FLE Standard Time': 'Europe/Kiev', 'GTB Standard Time': 'Europe/Bucharest', 'Russian Standard Time': 'Europe/Moscow', 'Israel Standard Time': 'Asia/Jerusalem',
  'Arabian Standard Time': 'Asia/Dubai', 'India Standard Time': 'Asia/Kolkata', 'Singapore Standard Time': 'Asia/Singapore', 'China Standard Time': 'Asia/Shanghai',
  'Tokyo Standard Time': 'Asia/Tokyo', 'Korea Standard Time': 'Asia/Seoul', 'AUS Eastern Standard Time': 'Australia/Sydney', 'E. Australia Standard Time': 'Australia/Brisbane',
  'W. Australia Standard Time': 'Australia/Perth', 'New Zealand Standard Time': 'Pacific/Auckland', 'SA Pacific Standard Time': 'America/Bogota',
  'E. South America Standard Time': 'America/Sao_Paulo', 'Argentina Standard Time': 'America/Argentina/Buenos_Aires', 'South Africa Standard Time': 'Africa/Johannesburg',
  'W. Central Africa Standard Time': 'Africa/Lagos', 'UTC': 'UTC', 'Coordinated Universal Time': 'UTC',
};
const validZone = (tz) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };
export function zoneName(tzid, fallback) {
  const t = String(tzid ?? '').replace(/^"|"$/g, '').replace(/^\/[^/]+\/[^/]+\//, ''); // drops prefixes like /mozilla.org/20050126_1/
  if (WINDOWS[t]) return WINDOWS[t];
  return validZone(t) ? t : fallback;
}

/** The UTC offset in minutes of a time zone at a moment. */
export function zoneOffset(ms, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]));
  return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60000;
}
/** A wall-clock time (in ms as if UTC) in a time zone, as a real moment. */
export function wallToUtc(wall, tz) {
  let utc = wall - zoneOffset(wall, tz) * 60000;
  utc = wall - zoneOffset(utc, tz) * 60000;
  return utc;
}
const utcToWall = (ms, tz) => ms + zoneOffset(ms, tz) * 60000;

function unfold(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}
function parseLine(line) {
  let q = false, i = 0;
  for (; i < line.length; i++) { const c = line[i]; if (c === '"') q = !q; else if (c === ':' && !q) break; }
  if (i >= line.length) return null;
  const head = line.slice(0, i), value = line.slice(i + 1);
  const parts = head.match(/(?:[^;"]|"[^"]*")+/g) ?? [];
  const name = (parts.shift() ?? '').toUpperCase();
  const params = {};
  for (const p of parts) { const j = p.indexOf('='); if (j > 0) params[p.slice(0, j).toUpperCase()] = p.slice(j + 1).replace(/^"|"$/g, ''); }
  return { name, params, value };
}
const unescapeText = (v) => v.replace(/\\[nN]/g, '\n').replace(/\\([,;\\])/g, '$1');

/** A DTSTART-style value as { ms, allDay } (ms is the real moment; all-day dates are midnight UTC). */
export function readTime(value, params, tz) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(value).trim());
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  if (!m[4] || params.VALUE === 'DATE') return { ms: wall, allDay: true, zone: 'UTC' };
  if (m[7]) return { ms: wall, allDay: false, zone: 'UTC' };
  const zone = zoneName(params.TZID, tz);
  return { ms: wallToUtc(wall, zone), allDay: false, zone };
}
const mailto = (v) => String(v).replace(/^mailto:/i, '').trim().toLowerCase();

/** The events in a calendar file. tz is used for times with no zone. */
export function parseIcs(text, { tz = 'UTC' } = {}) {
  const lines = unfold(text);
  if (!lines.some((l) => /^BEGIN:VCALENDAR/i.test(l))) throw new Error('That isn\'t a calendar file.');
  const events = [];
  let cur = null, depth = 0;
  for (const raw of lines) {
    const l = parseLine(raw);
    if (!l) continue;
    if (l.name === 'BEGIN' && l.value.toUpperCase() === 'VEVENT') { cur = { attendees: [], exdates: [] }; depth = 0; continue; }
    if (!cur) continue;
    if (l.name === 'BEGIN') { depth++; continue; } // a VALARM inside the event
    if (l.name === 'END' && depth) { depth--; continue; }
    if (l.name === 'END' && l.value.toUpperCase() === 'VEVENT') { if (cur.start) events.push(cur); cur = null; continue; }
    if (depth) continue;
    switch (l.name) {
      case 'UID': cur.uid = l.value.trim(); break;
      case 'SUMMARY': cur.title = unescapeText(l.value).trim(); break;
      case 'DESCRIPTION': cur.description = unescapeText(l.value).trim(); break;
      case 'LOCATION': cur.location = unescapeText(l.value).trim(); break;
      case 'STATUS': cur.status = l.value.trim().toUpperCase(); break;
      case 'DTSTART': cur.start = readTime(l.value, l.params, tz); break;
      case 'DTEND': cur.end = readTime(l.value, l.params, tz); break;
      case 'DURATION': cur.duration = l.value.trim(); break;
      case 'RRULE': cur.rrule = Object.fromEntries(l.value.split(';').map((p) => p.split('=')).filter((p) => p.length === 2).map(([k, v]) => [k.toUpperCase(), v])); break;
      case 'EXDATE': for (const v of l.value.split(',')) { const t = readTime(v, l.params, tz); if (t) cur.exdates.push(t.ms); } break;
      case 'RECURRENCE-ID': cur.recurrenceId = readTime(l.value, l.params, tz); break;
      case 'ORGANIZER': cur.organizer = { email: mailto(l.value), name: (l.params.CN ?? '').trim() }; break;
      case 'ATTENDEE': {
        const email = mailto(l.value);
        if (email.includes('@')) cur.attendees.push({ email, name: (l.params.CN ?? '').trim(), status: (l.params.PARTSTAT ?? '').toLowerCase(), resource: /RESOURCE|ROOM/i.test(l.params.CUTYPE ?? '') });
        break;
      }
      default: break;
    }
  }
  return events;
}

function durationMs(d) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(d ?? ''));
  if (!m) return 0;
  return ((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 86400 + +(m[4] ?? 0) * 3600 + +(m[5] ?? 0) * 60 + +(m[6] ?? 0)) * 1000;
}
const DAY = 864e5;
const BYDAY = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 0 };

/** Start moments of a repeating event between from and to (ms), in its own time zone so summer time is right. */
function occurrences(ev, from, to) {
  const r = ev.rrule;
  const zone = ev.start.zone;
  const first = utcToWall(ev.start.ms, zone);
  const interval = Math.max(1, Number(r.INTERVAL) || 1);
  const count = Number(r.COUNT) || Infinity;
  const until = r.UNTIL ? readTime(r.UNTIL, {}, zone)?.ms ?? Infinity : Infinity;
  const days = r.BYDAY ? r.BYDAY.split(',').map((d) => BYDAY[d.replace(/^[+-]?\d+/, '')]).filter((d) => d !== undefined) : null;
  const out = [];
  let n = 0;
  const push = (wall) => {
    const ms = zone === 'UTC' ? wall : wallToUtc(wall, zone);
    if (ms < ev.start.ms) return true;
    if (ms > until || n >= count) return false;
    n++;
    if (ms >= from && ms <= to && !ev.exdates.includes(ms)) out.push(ms);
    return ms <= to;
  };
  if (r.FREQ === 'DAILY') {
    for (let w = first; ; w += interval * DAY) if (!push(w)) break;
  } else if (r.FREQ === 'WEEKLY') {
    const firstDay = new Date(first).getUTCDay();
    const weekStart = first - (first % DAY) - ((firstDay + 6) % 7) * DAY; // midnight on the Monday of the first week
    const want = (days ?? [firstDay]).slice().sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    outer: for (let wk = weekStart; ; wk += interval * 7 * DAY) {
      for (const d of want) { const w = wk + ((d + 6) % 7) * DAY + (first % DAY); if (!push(w)) break outer; }
      if (wk > to + 8 * DAY) break;
    }
  } else if (r.FREQ === 'MONTHLY') {
    const d0 = new Date(first);
    for (let i = 0; i < 600; i += interval) {
      const w = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + i, d0.getUTCDate(), d0.getUTCHours(), d0.getUTCMinutes());
      if (new Date(w).getUTCDate() !== d0.getUTCDate()) continue; // no 31st this month
      if (!push(w)) break;
    }
  } else if (ev.start.ms >= from && ev.start.ms <= to) out.push(ev.start.ms);
  return out;
}

/** Every meeting between from and to (ms), with repeats expanded and cancelled ones left out. */
export function expand(events, from, to) {
  const moved = new Map();
  for (const e of events) if (e.recurrenceId) moved.set(`${e.uid}|${e.recurrenceId.ms}`, e);
  const out = [];
  for (const e of events) {
    if (e.recurrenceId) continue;
    const len = e.end ? e.end.ms - e.start.ms : e.duration ? durationMs(e.duration) : e.start.allDay ? DAY : 0;
    const starts = e.rrule ? occurrences(e, from - len, to) : e.start.ms + len >= from && e.start.ms <= to ? [e.start.ms] : [];
    for (const s of starts) {
      const ov = moved.get(`${e.uid}|${s}`);
      const src = ov ?? e;
      const start = ov ? ov.start.ms : s;
      const end = ov ? (ov.end ? ov.end.ms : start + len) : s + len;
      if (src.status === 'CANCELLED' || start > to || end < from) continue;
      out.push({ uid: e.uid ?? '', start, end, allDay: e.start.allDay, title: src.title ?? '', description: src.description ?? '', location: src.location ?? '', organizer: src.organizer ?? e.organizer ?? null, attendees: (src.attendees.length ? src.attendees : e.attendees) });
    }
  }
  // A repeat moved into this window from a date outside it.
  for (const ov of moved.values()) {
    const parent = events.find((e) => e.uid === ov.uid && !e.recurrenceId);
    const len = parent?.end ? parent.end.ms - parent.start.ms : 0;
    if (!parent || ov.status === 'CANCELLED' || (ov.recurrenceId.ms >= from - len && ov.recurrenceId.ms <= to)) continue;
    const end = ov.end ? ov.end.ms : ov.start.ms + len;
    if (ov.start.ms <= to && end >= from) out.push({ uid: ov.uid ?? '', start: ov.start.ms, end, allDay: ov.start.allDay, title: ov.title ?? parent.title ?? '', description: ov.description ?? '', location: ov.location ?? '', organizer: ov.organizer ?? parent.organizer ?? null, attendees: ov.attendees.length ? ov.attendees : parent.attendees });
  }
  return out.sort((a, b) => a.start - b.start);
}
