// Your calendar, the briefs and your settings, kept in the data folder: backstory.json for the
// calendar and briefs, config.json for settings, keys and your calendar's secret address.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseIcs, expand, zoneName } from './ics.js';
import { classify, cleanDomains, lastMet } from './meetings.js';
import { builtInBrief, readBrief } from './brief.js';

export class InputError extends Error {}
const line = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const para = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);
const DAY = 864e5;
/** A short, stable id for a meeting, safe in a web address. */
export function idOf(key) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < key.length; i++) { const c = key.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ c, 2246822519) >>> 0; }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function writeJson(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
const validEmail = (e) => /^[^\s@<>"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(String(e ?? ''));

export const DEFAULT_SETTINGS = { calendarUrl: '', timeZone: 'UTC', mine: [], me: '', yourCompany: '', hoursBefore: 2, keepDays: 30, email: { to: '', from: '', key: '' }, ai: { provider: 'anthropic', key: '', model: '' }, search: { provider: 'brave', key: '' } };

export class Store {
  constructor(dir, { now = () => Date.now() } = {}) {
    this.dir = dir;
    this.now = now;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'backstory.json');
    this.configFile = path.join(dir, 'config.json');
    const d = readJson(this.file, {});
    this.events = d.events ?? [];
    this.manual = d.manual ?? [];
    this.calendar = d.calendar ?? { source: '', fetchedAt: null, error: '' };
    this.briefs = d.briefs ?? {};
    const c = readJson(this.configFile, {});
    this.settings = { ...DEFAULT_SETTINGS, ...c, email: { ...DEFAULT_SETTINGS.email, ...c.email }, ai: { ...DEFAULT_SETTINGS.ai, ...c.ai }, search: { ...DEFAULT_SETTINGS.search, ...c.search } };
  }
  save() { writeJson(this.file, { events: this.events, manual: this.manual, calendar: this.calendar, briefs: this.briefs }); }
  saveConfig() { writeJson(this.configFile, this.settings, 0o600); }

  /* ---------------------------------------------------------------- the calendar */
  /** Reads a calendar file's text and keeps its events. */
  setCalendar(text, source) {
    let events;
    try { events = parseIcs(text, { tz: this.settings.timeZone }); } catch (e) { throw new InputError(e.message); }
    // Keep only what can matter: events with a repeat, or within a year either side of now.
    const now = this.now();
    this.events = events.filter((e) => e.rrule || Math.abs(e.start.ms - now) < 366 * DAY).slice(0, 20000);
    this.calendar = { source, fetchedAt: new Date(now).toISOString(), error: '', count: this.events.length };
    this.save();
  }
  calendarFailed(message) { this.calendar = { ...this.calendar, error: line(message, 300), triedAt: new Date(this.now()).toISOString() }; this.save(); }

  addMeeting(b = {}) {
    const title = line(b.title, 120);
    if (!title) throw new InputError('Give the meeting a name.');
    const start = Date.parse(String(b.start ?? ''));
    if (Number.isNaN(start)) throw new InputError('Choose when the meeting starts.');
    const minutes = Math.min(600, Math.max(5, Number(b.minutes) || 30));
    const guests = String(b.guests ?? '').split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean).map((s) => {
      const m = /^(.*?)\s*<([^>]+)>$/.exec(s);
      const email = (m ? m[2] : s).trim().toLowerCase();
      if (!validEmail(email)) throw new InputError(`"${line(s, 60)}" isn't an email address. Write guests like Dana Whitfield <dana@northwind.com>.`);
      return { email, name: m ? line(m[1].replace(/^"|"$/g, ''), 80) : '', status: '' };
    }).slice(0, 15);
    if (!guests.length) throw new InputError('Add at least one guest\'s email address.');
    const uid = `manual-${crypto.randomBytes(6).toString('hex')}`;
    this.manual.push({ uid, title, start: { ms: start, allDay: false, zone: 'UTC' }, end: { ms: start + minutes * 60000, allDay: false, zone: 'UTC' }, attendees: guests, exdates: [], description: para(b.description, 2000) });
    this.save();
    return idOf(`${uid}|${start}`);
  }
  removeMeeting(id) {
    const before = this.manual.length;
    this.manual = this.manual.filter((e) => idOf(`${e.uid}|${e.start.ms}`) !== id);
    if (this.manual.length === before) throw new InputError('Only meetings you added here can be removed. Others come from your calendar.');
    delete this.briefs[id];
    this.save();
  }

  /** Meetings from a week ago to two weeks ahead, with who's outside your company and each one's brief. */
  meetings({ back = 7, ahead = 14 } = {}) {
    const now = this.now();
    const s = this.settings;
    const all = classify(expand(this.events.concat(this.manual), now - 60 * DAY, now + ahead * DAY), { mine: s.mine, me: s.me });
    const met = lastMet(all, now);
    const manualIds = new Set(this.manual.map((e) => `${e.uid}|${e.start.ms}`));
    return all.filter((m) => m.end >= now - back * DAY).map((m) => {
      const id = idOf(m.key);
      const b = this.briefs[id];
      return { ...m, id, manual: manualIds.has(m.key), brief: b?.brief ?? (m.external ? builtInBrief(m, { lastMet: met }) : null), status: b?.status ?? (m.external ? 'waiting' : 'none'), error: b?.error ?? '', at: b?.at ?? null, emailedAt: b?.emailedAt ?? null, notes: b?.notes ?? '', skipped: Boolean(b?.skipped) };
    });
  }
  meeting(id) { const m = this.meetings({ back: 60 }).find((x) => x.id === id); if (!m) throw new InputError('That meeting isn\'t in your calendar any more.'); return m; }
  /** When each guest was last met, for the AI. */
  history() { const now = this.now(); return lastMet(classify(expand(this.events.concat(this.manual), now - 60 * DAY, now), { mine: this.settings.mine, me: this.settings.me }), now); }

  /* ---------------------------------------------------------------- briefs */
  entry(id) { return (this.briefs[id] ??= { status: 'waiting' }); }
  briefStarted(id, start) { Object.assign(this.entry(id), { status: 'researching', error: '', start }); this.save(); }
  saveBrief(id, meeting, raw, sources) {
    const b = readBrief(raw, meeting, sources);
    Object.assign(this.entry(id), { status: 'ready', brief: b, at: new Date(this.now()).toISOString(), error: '', start: meeting.start });
    this.save();
    return b;
  }
  briefFailed(id, message) { Object.assign(this.entry(id), { status: 'failed', error: line(message, 400) || 'Something went wrong.' }); this.save(); }
  emailed(id) { this.entry(id).emailedAt = new Date(this.now()).toISOString(); this.save(); }
  setNotes(id, notes) { this.meeting(id); this.entry(id).notes = para(notes, 4000); this.entry(id).start ??= this.meeting(id).start; this.save(); }
  setSkipped(id, skipped) { const m = this.meeting(id); Object.assign(this.entry(id), { skipped: Boolean(skipped), start: m.start }); this.save(); }
  /** Forgets briefs for meetings more than keepDays ago. */
  tidy() {
    const cut = this.now() - this.settings.keepDays * DAY;
    let changed = false;
    for (const [id, b] of Object.entries(this.briefs)) if (b.start && b.start < cut) { delete this.briefs[id]; changed = true; }
    if (changed) this.save();
  }

  /* ---------------------------------------------------------------- settings */
  setSettings(b = {}) {
    const s = this.settings;
    const key = (k) => { const v = String(k).trim(); if (v && !/^[A-Za-z0-9_\-.]{16,300}$/.test(v)) throw new InputError('That doesn\'t look like an API key.'); return v; };
    if (b.calendarUrl !== undefined) {
      let u = String(b.calendarUrl).trim().replace(/^webcals?:\/\//i, 'https://');
      if (u) { try { const url = new URL(u); if (url.protocol !== 'https:') throw new Error(); } catch { throw new InputError('Paste the calendar\'s secret address. It starts with https:// or webcal://.'); } }
      if (u !== s.calendarUrl) { s.calendarUrl = u; this.calendar = { source: u ? 'url' : this.calendar.source, fetchedAt: null, error: '' }; this.save(); }
    }
    if (b.timeZone !== undefined) { const z = zoneName(b.timeZone, null); if (!z) throw new InputError('Choose your time zone.'); s.timeZone = z; }
    if (b.mine !== undefined) s.mine = cleanDomains(b.mine);
    if (b.me !== undefined) { const e = String(b.me).trim().toLowerCase(); if (e && !validEmail(e)) throw new InputError('That isn\'t an email address.'); s.me = e; }
    if (b.yourCompany !== undefined) s.yourCompany = line(b.yourCompany, 80);
    if (b.hoursBefore !== undefined) { const h = Number(b.hoursBefore); if (![0, 1, 2, 4, 12, 24].includes(h)) throw new InputError('Choose when briefs are written.'); s.hoursBefore = h; }
    if (b.keepDays !== undefined) { const k = Number(b.keepDays); if (![7, 30, 90].includes(k)) throw new InputError('Choose how long briefs are kept.'); s.keepDays = k; }
    if (b.email) {
      if (b.email.to !== undefined) { const e = String(b.email.to).trim(); if (e && !validEmail(e)) throw new InputError('Add the email address briefs go to.'); s.email.to = e; }
      if (b.email.from !== undefined) { const f = line(b.email.from, 120); if (f && !validEmail(f.replace(/^.*<([^>]+)>$/, '$1'))) throw new InputError('Write the sending address like Backstory <briefs@yourcompany.com>.'); s.email.from = f; }
      if (b.email.key !== undefined) s.email.key = key(b.email.key);
    }
    if (b.ai) {
      if (b.ai.provider !== undefined) { if (!['anthropic', 'openai'].includes(b.ai.provider)) throw new InputError('Choose Claude or OpenAI.'); s.ai.provider = b.ai.provider; }
      if (b.ai.model !== undefined) s.ai.model = line(b.ai.model, 80);
      if (b.ai.key !== undefined) s.ai.key = key(b.ai.key);
    }
    if (b.search) {
      if (b.search.provider !== undefined) { if (!['brave', 'tavily'].includes(b.search.provider)) throw new InputError('Choose Brave Search or Tavily.'); s.search.provider = b.search.provider; }
      if (b.search.key !== undefined) s.search.key = key(b.search.key);
    }
    this.saveConfig();
  }
}
