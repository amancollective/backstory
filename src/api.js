/* The app's JSON API, apart from sign-in, fetching the calendar, research and email. The server uses
   it, and so does the demo on GitHub Pages, which runs this same code in the browser. */
import { InputError } from './store.js';

const R = (s) => new RegExp(`^${s.replace(/:id/g, '([a-f0-9]{16})')}$`);

export function appState(store, extra = {}) {
  const s = store.settings;
  const env = extra.env ?? {};
  return {
    meetings: store.meetings(),
    calendar: { ...store.calendar, hasUrl: Boolean(s.calendarUrl) },
    settings: {
      timeZone: s.timeZone, mine: s.mine, me: s.me, yourCompany: s.yourCompany, hoursBefore: s.hoursBefore, keepDays: s.keepDays,
      email: { to: s.email.to, from: s.email.from, hasKey: Boolean(env.emailKey ?? s.email.key) },
      ai: { provider: env.aiProvider ?? s.ai.provider, model: s.ai.model, hasKey: Boolean(env.aiKey ?? s.ai.key), keyFromServer: Boolean(env.aiKey) },
      search: { provider: env.searchProvider ?? s.search.provider, hasKey: Boolean(env.searchKey ?? s.search.key), keyFromServer: Boolean(env.searchKey) },
    },
    setup: { passwordSet: Boolean(extra.passwordSet), demo: Boolean(extra.demo) },
  };
}

/** Runs one API call. Returns { status, data }, or null if no route matches. */
export function handle(store, method, route, body) {
  let m;
  const is = (verb, pattern) => method === verb && (m = route.match(R(pattern)));
  const ok = (status = 200, data = {}) => ({ status, data });
  const b = body ?? {};
  if (is('PUT', '/api/settings')) { store.setSettings(b); return ok(); }
  if (is('POST', '/api/calendar/file')) { store.setCalendar(b.text, 'file'); return ok(); }
  if (is('POST', '/api/meetings')) return ok(201, { id: store.addMeeting(b) });
  if (is('DELETE', '/api/meetings/:id')) { store.removeMeeting(m[1]); return ok(); }
  if (is('PUT', '/api/meetings/:id/notes')) { store.setNotes(m[1], b.notes); return ok(); }
  if (is('PUT', '/api/meetings/:id/skip')) { store.setSkipped(m[1], b.skipped); return ok(); }
  return null;
}

export { InputError };
