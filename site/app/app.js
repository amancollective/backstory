/* Backstory's app: your meetings for the next two weeks, the brief for each meeting with people
   outside your company, and settings. On GitHub Pages (or with #demo) it runs a demo with a made-up
   calendar: the same code as the server, on a pretend disk in this browser tab. Nothing is looked up. */
(function () {
  'use strict';
  var E = window.BackstoryEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('backstory-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('backstory-demo') === '1'; } catch (e) { return false; } })();
  var S = null;
  var route = { view: 'meetings', arg: null };
  var ui = { busy: '', earlier: false, add: null };
  var $ = function (id) { return document.getElementById(id); };

  /* ------------------------------------------------------------ small helpers */
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(text) {
    var t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, 5000);
  }
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var dayKey = function (ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  var time = function (ms) { return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); };
  function dayName(ms) {
    var k = dayKey(ms), t = dayKey(Date.now()), tm = dayKey(Date.now() + 864e5), y = dayKey(Date.now() - 864e5);
    var long = new Date(ms).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    return k === t ? 'Today, ' + long : k === tm ? 'Tomorrow, ' + long : k === y ? 'Yesterday, ' + long : long;
  }
  function head(title, acts) { return el('div', { class: 'head' }, [el('h1', { text: title }), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  var meeting = function (id) { return S.meetings.filter(function (m) { return m.id === id; })[0] || null; };
  var ready = function () { return S.settings.ai.hasKey && S.settings.search.hasKey; };
  var initials = function (p) { var n = (p.name || p.email).replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean); return ((n[0] || '?')[0] + (n[1] ? n[1][0] : '')).toUpperCase(); };
  function safeUrl(u) { return /^https:\/\//.test(String(u)) ? u : null; }
  function download(name, text, type) {
    var a = el('a', { href: URL.createObjectURL(new Blob([text], { type: type })), download: name });
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* ------------------------------------------------------------ talking to the server, or the demo */
  async function api(method, path, body) {
    if (DEMO) return demo(method, path, body);
    var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Backstory': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
    var data = {};
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (res.status === 401) { showLogin(data.passwordSet); throw new Error(data.error || 'Please sign in.'); }
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
    if (data.meetings) S = data;
    return data;
  }
  async function act(method, path, body, done) {
    try { var r = await api(method, path, body); if (done) toast(done); render(); return r; } catch (e) { toast(e.message); render(); return null; }
  }
  async function busy(what, fn) { ui.busy = what; render(); try { await fn(); } catch (e) { toast(e.message); } ui.busy = ''; render(); }

  /* ------------------------------------------------------------ the demo */
  var D = null;
  function demoState() { return JSON.parse(JSON.stringify(E.appState(D, { passwordSet: true, demo: true }))); }
  async function demo(method, path, body) {
    var route = path.split('?')[0];
    var data = {};
    if (/\/write$/.test(route)) throw new Error('In the demo, nothing is looked up or sent to an AI, so new briefs can\'t be written. With your own keys, a brief takes about half a minute.');
    if (/\/email$/.test(route)) throw new Error('In the demo, nothing is emailed. With Resend set up, the brief arrives in your inbox before the call.');
    if (route === '/api/calendar/refresh') throw new Error('In the demo, there\'s no calendar to read. With yours connected, Backstory reads it every 15 minutes.');
    if (route !== '/api/state') { var r = E.handle(D, method, route, body); if (!r) throw new Error('Not found.'); data = r.data; }
    S = Object.assign(demoState(), data);
    return S;
  }
  function demoSeed() {
    D = new E.Store('demo');
    D.setSettings({ mine: 'acme-software.com', me: 'sam@acme-software.com', yourCompany: 'Acme Software', hoursBefore: 2, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' });
    // Meetings start from the next hour, so the demo always has a day ahead, whatever the time.
    var base = new Date(); base.setMinutes(0, 0, 0); base = base.getTime() + 3600e3;
    var stamp = function (ms) { return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''); };
    var ev = function (uid, hours, mins, title, guests, desc) {
      var start = base + hours * 3600e3;
      return ['BEGIN:VEVENT', 'UID:' + uid, 'DTSTART:' + stamp(start), 'DTEND:' + stamp(start + mins * 60000), 'SUMMARY:' + title, desc ? 'DESCRIPTION:' + desc : null, 'ORGANIZER;CN=Sam Lee:mailto:sam@acme-software.com'].concat(guests.map(function (g) { return 'ATTENDEE;CN=' + g[0] + ':mailto:' + g[1]; })).concat(['END:VEVENT']).filter(Boolean).join('\r\n');
    };
    var team = [['Lee Park', 'lee@acme-software.com'], ['Ava Stone', 'ava@acme-software.com']];
    var ics = ['BEGIN:VCALENDAR', 'VERSION:2.0',
      ev('intro', -9 * 24, 30, 'Intro call: Northwind', [['Dana Whitfield', 'dana@northwind-logistics.com']]),
      ev('standup', -1, 15, 'Team standup', team),
      ev('nw', 0, 45, 'Discovery call: Northwind', [['Dana Whitfield', 'dana@northwind-logistics.com'], ['Raj Patel', 'raj.patel@northwind-logistics.com']], 'Agenda: their dispatch process and current tools.'),
      ev('hf', 1.5, 60, 'Demo: Halcyon Freight', [['Mia Chen', 'mia.chen@halcyon-freight.com']]),
      ev('pipe', 3, 30, 'Pipeline review', team),
      ev('orbit', 4, 30, 'Pricing call: Orbit Labs', [['Tomás Silva', 'tomas@orbitlabs.io'], ['Jo Reed', 'jo@orbitlabs.io']]),
      ev('kp', 24.5, 30, 'Follow-up: Keel & Pine', [['Ola Bakare', 'ola@keelandpine.com']]),
      ev('lunch', 26.5, 60, 'Lunch with Ava', team.slice(1)),
      'END:VCALENDAR'].join('\r\n');
    D.setCalendar(ics, 'file');
    var ms = D.meetings();
    var find = function (t) { return ms.filter(function (m) { return m.title.indexOf(t) === 0; })[0]; };
    var nw = find('Discovery call: Northwind');
    D.saveBrief(nw.id, nw, {
      summary: 'Northwind is growing fast after opening a second warehouse, and Dana is new in the job, so dispatch is likely a priority.',
      people: [{ email: 'dana@northwind-logistics.com', role: 'VP Operations, Northwind Logistics', background: 'Joined four months ago from a freight software company, after eight years in operations roles.', sources: [2] }, { email: 'raj.patel@northwind-logistics.com', role: 'IT lead, Northwind Logistics', background: 'Wrote recently about replacing spreadsheets for dispatch planning.', sources: [3] }],
      companies: [{ domain: 'northwind-logistics.com', about: 'A regional logistics company running warehousing and same-day delivery.', news: [{ text: 'Opened a second warehouse last month and is hiring 12 drivers.', sources: [1] }] }],
      askAbout: ['How did the new warehouse change dispatch?', 'What do the spreadsheets do today that a new tool would have to keep?', 'Who else is involved in choosing a tool?'],
    }, [{ title: 'Northwind Logistics opens second warehouse (example)', url: 'https://example.com/northwind-warehouse' }, { title: 'Dana Whitfield, VP Operations (example)', url: 'https://example.com/dana-whitfield' }, { title: 'Raj Patel on dispatch spreadsheets (example)', url: 'https://example.com/raj-patel' }]);
    D.emailed(nw.id);
    var hf = find('Demo: Halcyon');
    D.saveBrief(hf.id, hf, {
      summary: 'Mia runs customer operations at a freight broker that has just raised money to expand.',
      people: [{ email: 'mia.chen@halcyon-freight.com', role: 'Head of Customer Operations, Halcyon Freight', background: 'Spoke at a logistics conference this year about tracking updates for customers.', sources: [2] }],
      companies: [{ domain: 'halcyon-freight.com', about: 'A freight broker for small manufacturers.', news: [{ text: 'Raised a funding round in the autumn to expand into two new regions.', sources: [1] }] }],
      askAbout: ['Which part of expanding worries the team most?', 'How do customers get tracking updates today?'],
    }, [{ title: 'Halcyon Freight raises funding (example)', url: 'https://example.com/halcyon-funding' }, { title: 'Conference talk: tracking that customers trust (example)', url: 'https://example.com/mia-chen-talk' }]);
    D.setNotes(nw.id, 'Bring the dispatch case study. Raj asked about exports last time.');
  }

  /* ------------------------------------------------------------ meetings */
  function status(m) {
    if (!m.external) return el('span', { class: 'badge', text: m.reason === 'Internal' ? 'Internal' : m.reason ? 'No brief' : 'No brief' });
    if (m.skipped) return el('span', { class: 'badge', text: 'Skipped' });
    if (m.status === 'ready') return el('span', { class: 'badge ready', text: m.emailedAt ? 'Brief ready · emailed' : 'Brief ready' });
    if (m.status === 'researching') return el('span', { class: 'badge out', text: 'Researching…' });
    if (m.status === 'failed') return el('span', { class: 'badge bad', text: 'Brief failed' });
    if (m.start < Date.now()) return el('span', { class: 'badge', text: 'No brief' });
    var h = S.settings.hoursBefore;
    return el('span', { class: 'badge out', text: !h || !ready() ? 'Not written yet' : 'Brief at ' + time(m.start - h * 3600e3) });
  }
  function setupNotes() {
    var out = [];
    if (!S.settings.mine.length) out.push(el('section', { class: 'card notice' }, [el('p', { text: 'Add your company\'s email domain, so Backstory can tell which guests are from outside.' }), el('a', { class: 'btn small', href: '#/settings', text: 'Open Settings' })]));
    if (!S.calendar.source && !S.calendar.hasUrl) out.push(el('section', { class: 'card notice' }, [el('p', { text: 'Connect your calendar with its secret address, or open a calendar file, to see your meetings here.' }), el('a', { class: 'btn small', href: '#/settings', text: 'Connect a calendar' })]));
    if (S.calendar.error) out.push(el('section', { class: 'card notice bad' }, [el('p', { text: S.calendar.error })]));
    if (S.settings.mine.length && !ready()) out.push(el('section', { class: 'card notice' }, [el('p', { text: 'Without AI and search keys, each meeting lists who\'s coming and when you last met. Add your keys in Settings for researched briefs.' })]));
    return out;
  }
  function viewMeetings() {
    var now = Date.now();
    var up = S.meetings.filter(function (m) { return m.end >= now - 3600e3; });
    var past = S.meetings.filter(function (m) { return m.end < now - 3600e3; }).reverse();
    var groups = [], last = null;
    up.forEach(function (m) { var k = dayKey(m.start); if (k !== last) { groups.push({ k: k, ms: m.start, list: [] }); last = k; } groups[groups.length - 1].list.push(m); });
    var outside = up.filter(function (m) { return m.external && !m.skipped && m.start > now; }).length;
    var row = function (m) {
      return el('a', { class: 'mrow' + (m.external ? '' : ' internal'), href: '#/m/' + m.id }, [
        el('span', { class: 'when', text: time(m.start) }),
        el('span', {}, [el('b', { text: m.title }), el('span', { class: 'sub', text: m.external ? m.companies.map(function (c) { return c.name; }).concat(m.guests.filter(function (g) { return !m.companies.some(function (c) { return c.domain === g.domain; }); }).map(function (g) { return g.name || g.email; })).join(', ') + ' · ' + m.guests.length + (m.guests.length === 1 ? ' guest' : ' guests') : (m.people.length ? m.people.length + ' people' : '') })]),
        status(m),
      ]);
    };
    return [
      head('Meetings', [S.calendar.hasUrl ? el('button', { class: 'btn small', type: 'button', disabled: Boolean(ui.busy), text: ui.busy === 'cal' ? 'Reading…' : 'Read calendar now', onclick: function () { busy('cal', function () { return api('POST', '/api/calendar/refresh').then(function () { toast('Calendar read.'); }); }); } }) : null, el('a', { class: 'btn small', href: '#/new', text: 'Add a meeting' })]),
      el('p', { class: 'mute', text: outside ? outside + ' coming ' + (outside === 1 ? 'meeting is' : 'meetings are') + ' with people outside your company.' + (S.calendar.fetchedAt ? ' Calendar read ' + new Date(S.calendar.fetchedAt).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) + '.' : '') : 'No coming meetings with people outside your company.' }),
    ].concat(setupNotes()).concat(groups.map(function (g) { return el('section', {}, [el('h2', { class: 'day', text: dayName(g.ms) }), el('div', { class: 'mlist' }, g.list.map(row))]); })).concat([
      past.length ? el('section', {}, [el('button', { class: 'link', type: 'button', text: ui.earlier ? 'Hide earlier meetings' : 'Show earlier meetings (' + past.length + ')', onclick: function () { ui.earlier = !ui.earlier; render(); } }), ui.earlier ? el('div', { class: 'mlist' }, past.map(row)) : null]) : null,
    ]);
  }

  /* ------------------------------------------------------------ one meeting's brief */
  function cites(list, b) {
    return (list || []).map(function (n) { var s = b.sources[n - 1]; var u = s && safeUrl(s.url); return u ? el('a', { class: 'cite', href: u, target: '_blank', rel: 'noopener noreferrer', title: s.title, text: '[' + n + ']' }) : null; });
  }
  function viewMeeting(m) {
    if (!m) return [head('Meeting'), el('p', { class: 'mute', text: 'That meeting isn\'t in your calendar any more.' })];
    var b = m.brief;
    var top = [
      el('p', { class: 'eyebrow', text: dayName(m.start) + ' · ' + time(m.start) + '–' + time(m.end) }),
      head(m.title, m.external ? [
        el('button', { class: 'btn' + (m.status === 'ready' ? ' small' : ' primary'), type: 'button', disabled: Boolean(ui.busy), onclick: function () { busy('write', function () { return api('POST', '/api/meetings/' + m.id + '/write').then(function () { toast('Brief ready.'); }); }); } }, [ui.busy === 'write' ? el('span', { class: 'spin' }) : null, ui.busy === 'write' ? 'Researching…' : m.status === 'ready' ? 'Write it again' : 'Write the brief']),
        m.status === 'ready' ? el('button', { class: 'btn small', type: 'button', disabled: Boolean(ui.busy), text: 'Email it to me', onclick: function () { busy('mail', function () { return api('POST', '/api/meetings/' + m.id + '/email').then(function () { toast('Sent to ' + S.settings.email.to + '.'); }); }); } }) : null,
        m.status === 'ready' ? el('button', { class: 'btn small', type: 'button', text: 'Download', onclick: function () { if (DEMO) download('brief.txt', E.brief.briefText(m, b, { tz: S.settings.timeZone }), 'text/plain'); else location.href = '/api/meetings/' + m.id + '/brief.txt'; } }) : null,
      ] : []),
    ];
    if (!m.external) return top.concat([el('section', { class: 'card' }, [el('p', { text: m.reason === 'Internal' ? 'Everyone in this meeting is from your company, so there\'s no brief.' : m.reason || 'This meeting has no guests from outside your company.' }), el('p', { class: 'hint', text: m.people.map(function (p) { return p.name || p.email; }).join(', ') })])]);
    var notes = el('textarea', { rows: '3', value: m.notes, placeholder: 'Your own notes for this call. Only you see them.', 'aria-label': 'Your notes' });
    var parts = [];
    if (m.status === 'failed') parts.push(el('section', { class: 'card notice bad' }, [el('p', { text: m.error })]));
    if (b.by !== 'ai') parts.push(el('section', { class: 'card notice' }, [el('p', { text: ready() ? 'Not researched yet. ' + (S.settings.hoursBefore ? 'Backstory writes the brief ' + S.settings.hoursBefore + ' hour' + (S.settings.hoursBefore === 1 ? '' : 's') + ' before the call, or press Write the brief now.' : 'Press Write the brief.') : 'This is what your calendar shows. Add AI and search keys in Settings for a researched brief.' })]));
    parts.push(el('section', { class: 'card brief' }, [
      b.summary ? el('p', { class: 'summary', text: b.summary }) : null,
      el('h2', { text: 'Who\'s there' }),
      el('ul', { class: 'people' }, b.people.map(function (p) {
        return el('li', {}, [el('span', { class: 'avatar', 'aria-hidden': 'true', text: initials(p) }), el('div', {}, [
          el('b', { text: p.name || p.email }), p.role ? el('span', { class: 'role', text: ', ' + p.role }) : null, el('span', {}, cites(p.sources, b)),
          el('div', { class: 'hint', text: p.email }),
          p.background ? el('p', { text: p.background }) : (b.by === 'ai' ? el('p', { class: 'mute', text: 'Nothing reliable found.' }) : null),
        ])]);
      })),
    ].concat(b.companies.filter(function (c) { return c.about || c.news.length; }).reduce(function (a, c) {
      return a.concat([el('h2', { text: c.name }), c.about ? el('p', { text: c.about }) : null, c.news.length ? el('ul', { class: 'news' }, c.news.map(function (n) { return el('li', {}, [n.text].concat(cites(n.sources, b))); })) : null]);
    }, [])).concat(b.askAbout.length ? [el('h2', { text: 'Ask about' }), el('ul', { class: 'ask' }, b.askAbout.map(function (q) { return el('li', { text: q }); }))] : [])
      .concat(m.description ? [el('h3', { text: 'From the invite' }), el('p', { class: 'hint', text: m.description.slice(0, 600) })] : [])
      .concat(b.sources.length ? [el('h3', { text: 'Sources' }), el('ol', { class: 'sources' }, b.sources.map(function (s) { var u = safeUrl(s.url); return el('li', {}, [u ? el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: s.title || u }) : s.title]); })), el('p', { class: 'hint', text: 'Written by AI from these public sources' + (m.at ? ' on ' + new Date(m.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '') + '. Check anything important before you rely on it.' })] : [])));
    parts.push(el('section', { class: 'card form' }, [el('h2', { text: 'Your notes' }), notes, el('div', { class: 'acts' }, [
      el('button', { class: 'btn small', type: 'button', text: 'Save notes', onclick: function () { act('PUT', '/api/meetings/' + m.id + '/notes', { notes: notes.value }, 'Saved.'); } }),
      el('button', { class: 'link', type: 'button', text: m.skipped ? 'Brief this meeting after all' : 'Don\'t brief this meeting', onclick: function () { act('PUT', '/api/meetings/' + m.id + '/skip', { skipped: !m.skipped }, m.skipped ? 'This meeting will get a brief.' : 'No brief for this meeting.'); } }),
      m.manual ? el('button', { class: 'link', type: 'button', text: 'Remove this meeting', onclick: async function () { if (confirm('Remove this meeting?')) { var r = await act('DELETE', '/api/meetings/' + m.id, undefined, 'Removed.'); if (r) location.hash = '#/'; } } }) : null,
    ])]));
    return top.concat(parts);
  }

  /* ------------------------------------------------------------ adding a meeting */
  function viewNew() {
    var f = ui.add || (ui.add = { title: '', start: '', minutes: '30', guests: '', description: '' });
    return [
      head('Add a meeting'),
      el('p', { class: 'mute', text: 'For a call that isn\'t in your calendar yet. It gets a brief like any other.' }),
      el('section', { class: 'card form' }, [
        field('Meeting', el('input', { value: f.title, maxlength: '120', placeholder: 'Discovery call: Northwind', oninput: function (ev) { f.title = ev.target.value; } })),
        el('div', { class: 'two' }, [
          field('Starts', el('input', { type: 'datetime-local', value: f.start, onchange: function (ev) { f.start = ev.target.value; } })),
          field('Minutes', el('select', { onchange: function (ev) { f.minutes = ev.target.value; } }, ['15', '30', '45', '60', '90'].map(function (v) { return el('option', { value: v, selected: f.minutes === v, text: v }); }))),
        ]),
        field('Guests', el('textarea', { rows: '3', value: f.guests, placeholder: 'Dana Whitfield <dana@northwind-logistics.com>\nraj.patel@northwind-logistics.com', oninput: function (ev) { f.guests = ev.target.value; } }), 'One per line, with their work email address.'),
        field('What it\'s about', el('textarea', { rows: '2', value: f.description, placeholder: 'Optional', oninput: function (ev) { f.description = ev.target.value; } })),
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Add', onclick: async function () {
          if (!f.start) { toast('Choose when the meeting starts.'); return; }
          var r = await act('POST', '/api/meetings', { title: f.title, start: new Date(f.start).toISOString(), minutes: Number(f.minutes), guests: f.guests, description: f.description }, 'Added.');
          if (r) { ui.add = null; location.hash = '#/m/' + r.id; }
        } })]),
      ]),
    ];
  }

  /* ------------------------------------------------------------ settings */
  function viewSettings() {
    var s = S.settings;
    var url = el('input', { type: 'password', autocomplete: 'off', placeholder: S.calendar.hasUrl ? 'An address is saved. Paste a new one to replace it.' : 'https://calendar.google.com/calendar/ical/…/basic.ics' });
    var zones = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];
    var tz = zones.length ? el('select', {}, zones.map(function (z) { return el('option', { value: z, selected: z === s.timeZone, text: z.replace(/_/g, ' ') }); })) : el('input', { value: s.timeZone });
    var mine = el('input', { value: s.mine.join(', '), placeholder: 'yourcompany.com' });
    var me = el('input', { value: s.me, placeholder: 'you@yourcompany.com' });
    var company = el('input', { value: s.yourCompany, maxlength: '80', placeholder: 'Optional' });
    var hours = el('select', {}, [[0, 'Only when I press Write'], [1, '1 hour before'], [2, '2 hours before'], [4, '4 hours before'], [12, '12 hours before'], [24, 'The day before']].map(function (o) { return el('option', { value: String(o[0]), selected: o[0] === s.hoursBefore, text: o[1] }); }));
    var keep = el('select', {}, [[7, 'A week'], [30, 'A month'], [90, 'Three months']].map(function (o) { return el('option', { value: String(o[0]), selected: o[0] === s.keepDays, text: o[1] }); }));
    var aiP = el('select', { disabled: s.ai.keyFromServer }, [el('option', { value: 'anthropic', selected: s.ai.provider === 'anthropic', text: 'Claude (Anthropic)' }), el('option', { value: 'openai', selected: s.ai.provider === 'openai', text: 'OpenAI' })]);
    var aiK = el('input', { type: 'password', autocomplete: 'off', placeholder: s.ai.hasKey ? 'A key is saved. Type a new one to replace it.' : 'Paste your API key', disabled: s.ai.keyFromServer });
    var aiM = el('input', { value: s.ai.model, maxlength: '80', placeholder: 'Leave it empty for the default' });
    var seP = el('select', { disabled: s.search.keyFromServer }, [el('option', { value: 'brave', selected: s.search.provider === 'brave', text: 'Brave Search' }), el('option', { value: 'tavily', selected: s.search.provider === 'tavily', text: 'Tavily' })]);
    var seK = el('input', { type: 'password', autocomplete: 'off', placeholder: s.search.hasKey ? 'A key is saved. Type a new one to replace it.' : 'Paste your API key', disabled: s.search.keyFromServer });
    var mTo = el('input', { value: s.email.to, placeholder: 'you@yourcompany.com' });
    var mFrom = el('input', { value: s.email.from, placeholder: 'Backstory <briefs@yourcompany.com>' });
    var mKey = el('input', { type: 'password', autocomplete: 'off', placeholder: s.email.hasKey ? 'A key is saved. Type a new one to replace it.' : 'Your Resend API key' });
    var file = el('input', { type: 'file', accept: '.ics,text/calendar', class: 'visually-hidden', id: 'ics', onchange: async function (ev) { var f = ev.target.files[0]; if (f) await act('POST', '/api/calendar/file', { text: await f.text() }, 'Calendar read.'); } });
    var save = function (b, msg) { return act('PUT', '/api/settings', b, msg || 'Saved.'); };
    return [
      head('Settings'),
      el('section', { class: 'card form' }, [el('h2', { text: 'Your calendar' }),
        el('p', { class: 'mute', text: 'Paste your calendar\'s secret address. Backstory reads it every 15 minutes and never changes your calendar. In Google Calendar it\'s under Settings, your calendar, Integrate calendar, "Secret address in iCal format". In Outlook, publish your calendar and copy the ICS link.' }),
        field('Secret address', url, 'Kept on your server. Anyone with it can read your calendar, so don\'t share it.'),
        field('Your time zone', tz, 'Used for times in a calendar that doesn\'t say its zone, and in emails.'),
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: async function () { var b = { timeZone: tz.value }; if (url.value) b.calendarUrl = url.value; var r = await save(b); if (r && url.value && !DEMO) busy('cal', function () { return api('POST', '/api/calendar/refresh').then(function () { toast('Calendar read.'); }); }); } }),
          file, el('label', { class: 'btn', for: 'ics', text: 'Or open a calendar file' }),
          S.calendar.hasUrl ? el('button', { class: 'link', type: 'button', text: 'Remove the address', onclick: function () { if (confirm('Stop reading this calendar?')) save({ calendarUrl: '' }, 'Removed.'); } }) : null]),
        S.calendar.fetchedAt ? el('p', { class: 'hint', text: 'Last read ' + new Date(S.calendar.fetchedAt).toLocaleString() + (S.calendar.count ? ', ' + S.calendar.count + ' events.' : '.') }) : null]),
      el('section', { class: 'card form' }, [el('h2', { text: 'Who\'s outside' }),
        field('Your company\'s email domains', mine, 'Guests with any other address get a brief. Separate several with commas.'),
        el('div', { class: 'two' }, [field('Your email', me, 'You\'re never looked up.'), field('Your company', company, 'Helps the brief suggest relevant questions.')]),
        el('div', { class: 'two' }, [field('Write briefs', hours), field('Keep briefs for', keep, 'Older briefs are deleted.')]),
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: function () { save({ mine: mine.value, me: me.value, yourCompany: company.value, hoursBefore: Number(hours.value), keepDays: Number(keep.value) }); } })])]),
      el('section', { class: 'card form' }, [el('h2', { text: 'Research' }),
        el('p', { class: 'mute', text: 'Backstory searches the web for each outside guest and company, then asks an AI to write the brief from what it found. Both use your own keys.' }),
        el('div', { class: 'two' }, [field('Search', seP), field('Search key', seK)]),
        el('div', { class: 'two' }, [field('AI', aiP), field('AI key', aiK)]),
        field('AI model', aiM, 'Optional.'),
        el('p', { class: 'hint', text: 'Guests\' names and company names go to the search service. The search results, guests\' names and emails, and the invite\'s description go to the AI service.' }),
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: function () { var b = { ai: { model: aiM.value } }; if (!s.ai.keyFromServer) { b.ai.provider = aiP.value; if (aiK.value) b.ai.key = aiK.value; } if (!s.search.keyFromServer) { b.search = { provider: seP.value }; if (seK.value) b.search.key = seK.value; } save(b); } })])]),
      el('section', { class: 'card form' }, [el('h2', { text: 'Email' }),
        el('p', { class: 'mute', text: 'Optional. Briefs are always here in the app. To get them by email too, use a Resend account with a sending address on a domain you\'ve verified there.' }),
        el('div', { class: 'two' }, [field('Send briefs to', mTo), field('Send from', mFrom)]),
        field('Resend key', mKey),
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: function () { var b = { email: { to: mTo.value, from: mFrom.value } }; if (mKey.value) b.email.key = mKey.value; save(b); } })])]),
      DEMO ? null : el('section', { class: 'card' }, [el('h2', { text: 'Sign out' }), el('button', { class: 'btn', type: 'button', text: 'Sign out', onclick: async function () { await fetch('/api/logout', { method: 'POST', headers: { 'X-Backstory': '1' } }); location.reload(); } })]),
    ];
  }

  /* ------------------------------------------------------------ sign-in and routing */
  function showLogin(passwordSet) {
    $('shell').hidden = true;
    $('login').hidden = false;
    $('login-error').textContent = passwordSet === false ? 'Backstory only opens on the computer it runs on until you set BACKSTORY_PASSWORD.' : '';
    $('login-password').focus();
  }
  $('login-form').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Backstory': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = {};
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    boot();
  });
  function readRoute() {
    var parts = location.hash.replace(/^#\/?/, '').split('/');
    if (parts[0] === 'm' && /^[a-f0-9]{16}$/.test(parts[1] || '')) route = { view: 'm', arg: parts[1] };
    else route = { view: ['new', 'settings'].indexOf(parts[0]) >= 0 ? parts[0] : 'meetings', arg: null };
  }
  function render() {
    if (!S) return;
    var main = $('main');
    var views = route.view === 'm' ? viewMeeting(meeting(route.arg)) : route.view === 'new' ? viewNew() : route.view === 'settings' ? viewSettings() : viewMeetings();
    main.replaceChildren.apply(main, views.filter(Boolean));
    var nav = route.view === 'm' ? 'meetings' : route.view;
    document.querySelectorAll('[data-nav]').forEach(function (a) { if (a.dataset.nav === nav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  }
  window.addEventListener('hashchange', function () { readRoute(); render(); window.scrollTo(0, 0); $('main').focus({ preventScroll: true }); });
  // Every few minutes, show what the server has done since: a calendar read, a brief written.
  setInterval(function () { if (!DEMO && S && !ui.busy && !(document.activeElement && document.activeElement.matches('input, textarea, select'))) api('GET', '/api/state').then(render).catch(function () {}); }, 120000);

  async function boot() {
    if (DEMO) { $('demo-bar').hidden = false; demoSeed(); S = demoState(); }
    else await api('GET', '/api/state');
    $('login').hidden = true;
    $('shell').hidden = false;
    readRoute();
    render();
  }
  boot().catch(function (e) { if (!$('login').hidden) return; document.body.appendChild(el('p', { class: 'error pad', text: e.message })); });
})();
