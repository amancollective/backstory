# Contributing to Backstory

Thanks for helping. Backstory is for sales reps with back-to-back calls. Changes that keep briefs short, sourced and about people's work, never their private lives, are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Backstory uses only what comes with Node.

```bash
npm run dev     # the app at http://localhost:8080
npm test        # run the tests (calendar files, briefs and the server, with pretend AI, search and email services)
npm run build   # after changing src/, copy it into the demo's engine
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the app, its API, and the background work that fetches your calendar and writes briefs. |
| `src/ics.js` | Reads calendar files (.ics), including repeating meetings and time zones. |
| `src/meetings.js` | Works out which meetings are with people outside your company, and who they are. |
| `src/brief.js` | What a brief holds, what the AI is asked, and how its answer is checked against the sources. |
| `src/search.js` | Looks people and companies up with Brave Search or Tavily, with your key. |
| `src/ai.js` | Asks Claude or OpenAI, with your key. |
| `src/mail.js` | Emails a brief through Resend, if you set it up. |
| `src/store.js` | Meetings, briefs and settings, kept in the data folder. |
| `src/api.js` | The app's JSON API, shared by the server and the demo. |
| `site/app/` | The app. Also the demo. |
| `test/` | Tests using Node's built-in test runner and pretend services. |

## Guidelines

- **Sourced.** Every fact in a brief comes from a search result it links to. Nothing guessed.
- **Work only.** Briefs are about people's jobs and companies, never their private lives.
- **One page.** Readable in the minute before the call.
- **No dependencies.** The server uses only Node; the pages use only the browser.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [MIT licence](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
