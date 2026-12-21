// Which meetings are with people outside your company, and who those people are. A meeting gets a
// brief when at least one guest's email address is outside your own domains. Meeting rooms and
// calendar resources don't count, and neither does a meeting you've only been invited to as one of
// many (a webinar).

export const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'yahoo.co.uk', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.de', 'web.de', 'mail.com', 'zoho.com', 'yandex.com', 'hey.com', 'fastmail.com']);
const NOT_PEOPLE = /(^|\.)(resource\.calendar\.google\.com|group\.calendar\.google\.com|calendar\.google\.com)$/;
const MAX_GUESTS = 15;

export const domainOf = (email) => String(email ?? '').toLowerCase().split('@')[1] ?? '';
const SUFFIXES = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu']);
/** "northwind-logistics.com" → "Northwind Logistics"; "mail.orbitlabs.co.uk" → "Orbitlabs". */
export function companyName(domain) {
  const parts = String(domain).toLowerCase().split('.').filter(Boolean);
  while (parts.length > 1 && (SUFFIXES.has(parts[parts.length - 1]) || parts[parts.length - 1].length <= 3)) { parts.pop(); if (parts.length > 1 && SUFFIXES.has(parts[parts.length - 1])) parts.pop(); break; }
  const core = parts[parts.length - 1] ?? domain;
  return core.split(/[-_]/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}
/** A name from an email address when the calendar gives none: "dana.whitfield@" → "Dana Whitfield". */
export function nameFromEmail(email) {
  const local = String(email).split('@')[0].replace(/\+.*$/, '');
  if (!/[._-]/.test(local) || /\d{3,}/.test(local)) return '';
  return local.split(/[._-]+/).filter((w) => w.length > 1).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

export function cleanDomains(list) {
  return [...new Set(String(Array.isArray(list) ? list.join(',') : list ?? '').split(/[\s,;]+/).map((d) => d.trim().toLowerCase().replace(/^@/, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter((d) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)))].slice(0, 20);
}

/**
 * Meetings from calendar events, with the people outside your company picked out.
 * mine: your own domains. me: your email (so you're never researched).
 */
export function classify(events, { mine = [], me = '' } = {}) {
  const own = new Set(mine);
  const isOwn = (d) => own.has(d) || [...own].some((o) => d.endsWith(`.${o}`));
  return events.filter((e) => !e.allDay).map((e) => {
    const people = [];
    const seen = new Set();
    for (const a of [e.organizer, ...e.attendees].filter(Boolean)) {
      const email = String(a.email ?? '').toLowerCase();
      if (!email.includes('@') || seen.has(email) || a.resource || NOT_PEOPLE.test(domainOf(email))) continue;
      seen.add(email);
      people.push({ email, name: a.name && a.name.toLowerCase() !== email ? a.name : nameFromEmail(email), status: a.status ?? '', domain: domainOf(email) });
    }
    const outside = people.filter((p) => p.email !== me && !isOwn(p.domain));
    const declined = (p) => p.status === 'declined';
    const guests = outside.filter((p) => !declined(p));
    const companies = [...new Set(guests.map((p) => p.domain).filter((d) => !FREE_MAIL.has(d)))].map((d) => ({ domain: d, name: companyName(d) }));
    let reason = '';
    if (!own.size) reason = 'Add your company\'s email domain in Settings so Backstory can tell who\'s outside it.';
    else if (!guests.length) reason = 'Internal';
    else if (people.length > MAX_GUESTS) reason = 'Too many guests to brief';
    return {
      key: `${e.uid}|${e.start}`, uid: e.uid, start: e.start, end: e.end, title: e.title || 'Meeting', location: e.location, description: String(e.description ?? '').slice(0, 2000),
      people, guests, companies, external: Boolean(own.size) && guests.length > 0 && people.length <= MAX_GUESTS, reason,
    };
  });
}

/** When you last met each outside guest, from meetings before `before`. */
export function lastMet(meetings, before) {
  const out = {};
  for (const m of meetings) if (m.start < before) for (const p of m.guests) if (!out[p.email] || out[p.email].start < m.start) out[p.email] = { start: m.start, title: m.title };
  return out;
}
