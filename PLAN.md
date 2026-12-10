# AI Receptionist — Design Plan (v1)

Status: **built and running** (see section 13). The voice channel replaced the chat channel, because you gave me a Nuance Labs key.
Owner: you. Builder: Buffy.

---

## 1. What this system does

Your receptionist has two jobs.

**Inbound (it answers for you):**
- Greets a recruiter, a company, or a caller on a chat page.
- Answers questions about you from a fixed fact file (your skills, notice period, salary range, location, work permit).
- Books an interview or a call in your calendar.
- Takes a message when it cannot answer.
- Tells you when a human must step in.

**Outbound (it searches for you):**
- Keeps a list of open roles that match your profile.
- Tracks each one through stages: found → contacted → screening → interview → offer → closed.
- Reminds you of follow-ups.

**Assumption I made:** one user (you), one business (your job search), English, web chat first. If you want to sell this to other people later, that is Phase 5 and it changes the data model. See section 11.

---

## 2. Scope of the first version (Phase 1)

**In scope**
1. One web page with a chat window. Works on a phone browser.
2. A server that sends the chat to a language model and returns the answer.
3. Tool calls, so the model can do real work: save a lead, book an interview, take a message, list upcoming interviews.
4. A local database that stores every conversation, lead, interview and message.
5. An admin page (plain list, no login) that shows leads, interviews and messages.
6. A fact file `profile.json` with your true details. The model may not invent facts that are not in it.

**Not in scope in Phase 1 (deliberate)**
- Phone calls and voice.
- Automatic job applications.
- Sending email.
- Calendar sync.
- Multi-user login, billing, or a public launch.

The point of Phase 1 is a working brain plus a working memory. Voice, email and calendar are thin layers on top of that same brain.

---

## 3. Architecture

```
                 Browser (chat page + admin page)
                          |  fetch /api/chat  (JSON)
                          v
        Node + TypeScript server (Express, one process)
        ├── persona.ts      system prompt built from profile.json
        ├── agent.ts        model call + tool loop (Vercel AI SDK)
        ├── tools/          save_lead, book_interview, take_message, ...
        └── db.ts           SQLite (better-sqlite3)
                          |
                          v
                    SQLite file: data/app.db
```

**Why these choices**
- **Node + TypeScript**: one language for the page and the server. You already asked for a web chat.
- **Express**: small, well known, few lines of setup. No framework needed for one chat page.
- **Vercel AI SDK** (`ai` package): one interface for tool calling and streaming. It works with OpenAI, Anthropic, Google, Groq and others, so the model provider is a config value, not a rewrite. It gives first-class support for tools, streaming and structured output.
- **SQLite via better-sqlite3**: a single file on disk. No server to run, no account, no cost. Easy to inspect and easy to move to Postgres later.
- **Plain HTML + vanilla JS** for the chat page: no build step for the UI.
- **Voice later, not now**: voice needs speech-to-text, text-to-speech and a phone number. The natural options are OpenAI Realtime for the audio, or LiveKit for the agent and telephony plumbing. Both sit on this same server and the same tools. Do not build it in Phase 1.

---

## 4. Data model (SQLite)

```
profile            (file, not a table: profile.json — your facts, editable by you)

conversations      id, channel ('web'|'email'|'phone'), started_at, summary
messages           id, conversation_id, role, content, tool_name, created_at
leads              id, company, role_title, contact_name, contact_email, contact_phone,
                   source, url, stage, salary_range, notes, created_at, updated_at
interviews         id, lead_id, starts_at (ISO with timezone), duration_min,
                   location, join_link, status ('proposed'|'confirmed'|'cancelled')
call_notes         id, caller_name, caller_contact, reason, urgency, callback_when, created_at
followups          id, lead_id, due_at, note, done (0/1)
```

Rules:
- All times are stored in UTC plus the timezone in `profile.json`. The model never guesses a timezone.
- Every state change by the model goes through a tool, so it is logged in `messages`.
- Nothing is deleted. A cancelled interview is a status, not a delete.

---

## 5. The tools the model can call

These are the only actions the model can take. It cannot touch the database directly.

| Tool | Input | What it does | Guard |
|---|---|---|---|
| `get_profile` | — | Returns your facts and the FAQ. | Read only. |
| `save_lead` | company, role_title, contact, source, url, notes | Adds or updates a lead. | Duplicate check on company + role. |
| `set_stage` | lead_id, stage | Moves a lead through stages. | Stage must be in the allowed list. |
| `book_interview` | lead_id, starts_at, duration_min, location or link | Creates an interview as `proposed` or `confirmed`. | Must have a valid ISO time and a lead. Refuses a time in the past. |
| `list_interviews` | from, to | Returns upcoming interviews. | Read only. |
| `take_message` | caller_name, contact, reason, urgency | Saves a call note. | Reason is required. |
| `add_followup` | lead_id, due_at, note | Sets a reminder. | Must have a lead. |
| `escalate` | reason, summary | Marks the conversation for your attention and tells the caller a human will reply. | Always allowed. |

Design rule: **write tools confirm before they act.** The model asks the caller for the missing field, repeats the information back, and only then calls the tool. For a booking it reads the date, time and timezone back to the caller first.

---

## 6. How the receptionist must behave (persona and guardrails)

Put these in the system prompt, and also enforce the hard ones in code.

1. **Never invent.** No claim about your experience, salary, availability or visa that is not in `profile.json`. If the answer is not there, say so and use `escalate`.
2. **Never promise.** No "you will get the job", no salary commitment, no start date without your confirmation.
3. **Always confirm before writing.** Read back name, date, time, timezone and contact before `book_interview` or `take_message`.
4. **Short answers.** Two or three sentences. Ask one question at a time.
5. **Know the limits.** If the caller asks for something outside the tool list, take a message.
6. **Privacy.** Do not give out your phone number, home address or references unless they are in `profile.json` and marked shareable.
7. **Say it is an assistant.** Openers state that this is your assistant. No pretending to be you.

---

## 7. Configuration

`profile.json` (you edit this, no code change needed):
- name, role you want, locations, work type (remote/hybrid/on-site)
- skills, years of experience, notice period
- salary range and currency
- work permit status
- shareable contact details
- FAQ: answers to the ten questions recruiters ask most

`.env` (never committed):
```
LLM_PROVIDER=openai            # or anthropic, google, groq
LLM_MODEL=<model name>
OPENAI_API_KEY=...             # only the key for the provider you pick
TIMEZONE=Europe/London
PORT=3000
```

Any one LLM key is enough for Phase 1. Tell me which provider you already have and I will wire that one. If you have none, the cheapest reliable start is a small fast model from OpenAI or Google.

---

## 8. Build order and checks

Each step ends with something you can open and try.

| Step | What you get | How you check it |
|---|---|---|
| M1 | Server, chat page, model answers with no memory | Type "hello" in the browser and get a sensible reply |
| M2 | SQLite, conversations and messages saved | Restart the server, the same conversation still loads |
| M3 | Tools: `save_lead`, `book_interview`, `take_message`, `list_interviews` | Chat "book me an interview with Acme on Friday 10am" and see the row in the database |
| M4 | Admin page: leads, interviews, call notes | Open `/admin` and see what the chat created |
| M5 | `profile.json` + guardrail tests (a small script with 10 fixed prompts) | The script passes: no invented facts, no booking without confirmation |
| M6 | Job search: import roles from a CSV or RSS feed into leads | Paste a feed URL, leads appear with stage `found` |
| M7 | Email: read recruiter mail, draft replies for your approval | Drafts appear, nothing sends without your click |
| M8 | Calendar sync: interviews in your real calendar | A booked interview shows in Google Calendar |
| M9 | Phone: a number that answers, same brain and same tools | Call the number, book an interview by voice |

M1 to M5 is the useful first product. Everything after that makes it more real.

---

## 9. Job search: what is possible and what is not

Honest limits:
- Big job boards (LinkedIn, Indeed) do not allow scraping. Their terms forbid it, and they block it.
- Good legal sources: official job board APIs, RSS feeds, company career pages, and public job feeds such as Adzuna, Arbeitnow, Remotive and Greenhouse/Lever board feeds.
- The safe pattern: **collect and rank, do not auto-apply.** The receptionist finds and ranks roles, drafts the message to the recruiter, and you press send.
- Auto-apply can get your account banned and can look like spam to recruiters. I advise against it.

So M6 means: one or two feeds you choose, a match score against `profile.json`, and a shortlist for you.

---

## 10. Cost and effort

- Hosting: free while you run it on your own computer (`npm run dev`). Later a small VPS or a platform like Render/Railway, a few dollars a month.
- Model: pay per use. A chat conversation of a few messages costs a fraction of a cent with a small model. Expect well under $10 a month for personal use.
- Phone (later): a phone number and per-minute voice costs. Typical small numbers, but check the provider's price sheet first.
- Effort: M1–M5 is the bulk of the work. M6–M9 each stand alone.

---

## 11. Open questions (answer these before I write code)

1. **Provider:** which LLM key do you have or want — OpenAI, Anthropic, Google, or none yet?
2. **For you only, or to sell?** If you plan to sell it to other job seekers, I build multi-user from the start (a `users` table and a login). If it is for you, no login in Phase 1.
3. **Region:** which country and city? It sets the job feeds and the timezone.
4. **Auto-send:** may it send email to recruiters on its own, or must you approve every message? My advice: approve every message at first.

---

## 12. Folder layout when we start coding

```
Reseptionist/
├── PLAN.md
├── package.json
├── tsconfig.json
├── .env.example
├── .gitignore
├── profile.json            # your facts
├── public/
│   ├── index.html          # chat page
│   └── admin.html          # leads, interviews, notes
├── src/
│   ├── server.ts           # Express app, routes
│   ├── agent.ts            # model call + tool loop
│   ├── persona.ts          # system prompt from profile.json
│   ├── db.ts               # schema + queries
│   └── tools/index.ts      # the tools in section 5
└── data/app.db             # created on first run
```

---

## 13. What is built now

Phase 1 is done, on the voice channel instead of chat. Nuance Live gives the receptionist a face and a voice in the browser, and its tools run in this project.

**Run it**
```bash
npm start
```
Then open http://127.0.0.1:3000 and press Start. The admin view is http://127.0.0.1:3000/admin.

**What works**
- A voice call with the receptionist in the browser. No phone number needed.
- Eight tools: `get_profile`, `save_lead`, `set_stage`, `book_interview`, `list_interviews`, `take_message`, `add_followup`, `escalate`.
- Every lead, interview, message and follow-up goes into `data/app.db` (SQLite).
- The page shows the transcript and the live lists. The admin page shows all rows.
- Guardrails in code: a booking in the past is refused, a stage must be in the list, a lead must exist, and a tool result never carries a phone number.
- `book_interview` and `take_message` ask the caller to confirm before they run.

**What is not built**
- Job feeds (M6), email (M7), calendar sync (M8) and a real phone number (M9).
- Login. The page is for your computer only, on 127.0.0.1.

**Your plan limits** (from `GET /usage`): 1 conversation at a time, 10 credits a day, 60 conversations an hour.

**Before you use it**
1. Fill in `profile.json`. Every `EDIT_ME` is a fact the receptionist will say it does not know.
2. Keep phone numbers out of `profile.json` and out of tool results. Nuance ends a call that contains one.
3. Set `rules.timezone` to your zone. It is `Europe/London` now.
