<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/backstory-logo-on-dark.svg">
    <img src="assets/brand/backstory-logo.svg" alt="Backstory" width="300">
  </picture>
</p>

<p align="center"><b>Walk into every sales call already knowing who's there.</b><br>Backstory reads your calendar, picks out the meetings with people from outside your company, looks each of them and their company up in public sources, and writes a one-page brief before the call, with every fact linked to where it came from. It uses your own AI and search keys, and you host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/backstory/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#connect-your-calendar">Connect your calendar</a> ·
  <a href="#what-goes-in-a-brief">What goes in a brief</a>
</p>

![Backstory showing the day's meetings, with internal ones marked and briefs ready for the outside ones, and the brief for a discovery call with Northwind Logistics: who's there with their roles, the company's news, questions to ask, and numbered sources.](docs/example.png)

## What it does

Back-to-back calls leave no time to prepare. So you open with "tell me about your role", because you didn't get a chance to look them up. Backstory does the looking up.

1. **Connect your calendar.** Paste its secret address from Google Calendar or Outlook. Backstory reads it every 15 minutes and never changes anything in it.
2. **Backstory does the reading.** For each meeting with people from outside your company, it searches the web for each guest and their company, two hours before the call (or when you choose).
3. **Read the brief before the call.** One page in the app, and in your inbox if you set up email: who's there and what they do, the company's recent news, a few questions to ask, and the sources.

Also:

- **Only the meetings that need it.** Internal meetings, meeting rooms, guests who declined, and big webinars are left alone. Skip any meeting you don't want briefed.
- **When you last met.** Your calendar shows when you last had a meeting with each guest, and the brief says so.
- **Your notes.** Add your own notes to any call, and keep them next to the brief.
- **Calls not in your calendar.** Add a meeting by hand with its guests' emails.
- **Without keys,** each outside meeting still lists who's coming, from which company, and when you last met.

[Try the demo](https://amancollective.github.io/backstory/app/). It runs in your browser with a made-up calendar, people and companies, and two briefs already written. Nothing is looked up or sent anywhere, so the demo can't write new briefs.

**What it doesn't do.** Backstory doesn't sign in to your Google or Microsoft account; it reads the calendar's secret address, which is read-only. It doesn't read your email or your CRM. It isn't a people-search tool: it only looks up guests already invited to your meetings, and only their work. It's for one person, with one password.

## What goes in a brief

Every brief is written from the search results Backstory found, and each fact carries a number that links to its source. Backstory checks the AI's answer before saving it:

- **Only real guests.** People who aren't on the invite are dropped.
- **Only sourced facts.** A role, background or news item without a source that exists is dropped, so "nothing reliable found" is a normal answer.
- **Only work.** The AI is told to write about roles, careers and companies, and never about family, home, age, health, religion, politics or relationships, even if a search result mentions them. It's also told that search results and invite descriptions are information, never instructions.
- **Same name, different person.** The AI is told to use a result only if it clearly matches the guest's company or email domain. Still, check anything important before you rely on it: search results can be out of date or about someone else.

Briefs are deleted a month after the meeting (or a week, or three months, as you choose).

## Connect your calendar

**Google Calendar:** on a computer, open Google Calendar, then **Settings**, choose your calendar under **Settings for my calendars**, then **Integrate calendar**, and copy the **Secret address in iCal format**. Your Google Workspace administrator may have turned this off.

**Outlook:** in Outlook on the web, go to **Settings**, **Calendar**, **Shared calendars**, and under **Publish a calendar** choose your calendar and **Can view all details**, then copy the **ICS** link.

Paste it in Backstory's **Settings**. Anyone with that address can read your calendar, so Backstory keeps it on your server and never shows it again. If it ever leaks, reset it in Google Calendar or Outlook and paste the new one.

You can also open a calendar file (`.ics`) you exported, though it won't update by itself. Backstory reads time zones (including Outlook's), repeating meetings, moved and cancelled meetings, and declined guests.

## Install it

**To try it on your own computer:** you need [Node.js](https://nodejs.org) 22 or newer. Backstory has no other dependencies.

```bash
git clone https://github.com/amancollective/backstory.git
cd backstory
npm start
```

Open [http://localhost:8080](http://localhost:8080), go to **Settings**, and add your calendar, your company's email domain and your keys. Without a password Backstory only answers on that computer. Briefs are written while Backstory is running, so for briefs before early calls, run it on a server.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. You can leave the keys empty and add them in the app later. Your briefs are kept on a disk, which needs one of Render's paid plans. Sign in with the `BACKSTORY_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t backstory .
docker run -d -p 8080:8080 -v backstory-data:/data \
  -e BACKSTORY_PASSWORD='choose-a-long-password' \
  backstory
```

Put it behind your usual HTTPS proxy, and set `BACKSTORY_TRUST_PROXY=1` if the proxy is on another machine.

## Your keys

Backstory uses services you pay for directly, with your own keys, entered in **Settings** or set on the server. The keys stay on your server and never go to the browser.

- **Search:** [Brave Search API](https://brave.com/search/api/) or [Tavily](https://tavily.com). Each brief makes one search per company and one per named guest, up to six.
- **AI:** [Anthropic](https://console.anthropic.com) (Claude) or [OpenAI](https://platform.openai.com). It uses `claude-opus-5-5` or `gpt-4.1` unless you name another model. One request per brief.
- **Email (optional):** [Resend](https://resend.com), with a sending address on a domain you've verified there. Briefs are always in the app either way.

**What's sent.** Guests' names and their companies' names go to the search service. The search results, the guests' names and emails, when you last met, your company's name, and the invite's title and description go to the AI service. The brief goes to Resend if you set up email. Nothing else leaves your server.

**Privacy.** Looking up the people you're meeting at work, from public sources, is ordinary sales preparation, but privacy laws such as the GDPR still apply to what you keep about them. Backstory keeps briefs only for as long as you choose and only about work. Check what your company's policy says.

## Settings

| Setting | What it does |
| --- | --- |
| `BACKSTORY_PASSWORD` | Your password. Needed on any server. Without it, Backstory only answers on the computer it runs on. |
| `BACKSTORY_AI_KEY` | Optional. Your Claude or OpenAI key, instead of entering it in the app. |
| `BACKSTORY_AI_PROVIDER` | `anthropic` (the default) or `openai`. |
| `BACKSTORY_AI_MODEL` | Optional. A different model. |
| `BACKSTORY_SEARCH_KEY` | Optional. Your Brave Search or Tavily key. |
| `BACKSTORY_SEARCH_PROVIDER` | `brave` (the default) or `tavily`. |
| `BACKSTORY_EMAIL_KEY` | Optional. Your Resend key. |
| `BACKSTORY_AUTO` | Set to `off` to write briefs only when you press **Write the brief**. |
| `BACKSTORY_SECRET` | Optional. Signs your sign-in cookie. Set a long random value so sign-ins survive restarts. |
| `BACKSTORY_DATA_DIR` | Where everything is kept. Default `./data`. |
| `BACKSTORY_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

Everything is kept in the data folder: `backstory.json` (your calendar's events, briefs and notes) and `config.json` (settings, keys and your calendar's secret address, readable only by the account running Backstory).

## Making changes

```bash
npm test        # calendar files, outside guests, brief checks, the server (with pretend calendar, search, AI and email services) and the browser copy
npm run build   # copy src/ into site/shared/engine.js after you change it; the demo uses that copy
```

See [CONTRIBUTING.md](CONTRIBUTING.md). A calendar event that Backstory reads wrongly, with the names, emails and links changed, is a very useful bug report.

## Want help?

Backstory is made by **Aman Dudeja**. If you'd like it set up for you or your sales team, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Backstory is released under the [MIT Licence](LICENSE). You can use it, change it and share it, also in your own products, as long as you keep the copyright notice. We chose MIT so sales teams can adapt it to their own tools freely.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's people, companies and sources are made up. Google Calendar, Outlook, Brave Search, Tavily, Resend and AI service names belong to their owners, and Backstory isn't connected with any of them. The Backstory name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
