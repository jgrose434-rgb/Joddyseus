# Deploy

The site is one Node process. It serves the pages, the PDF, Sonia, and a SQLite file.
You need three things: a host, the keys, and a disk for the SQLite file.

## Host: Render

Use Render. It gives a free HTTPS link, it builds the `Dockerfile`, and it can mount a disk.
The free plan does not offer a disk, so choose the **Starter** plan (about $7 a month) plus a
1 GB disk (about $0.25 a month).

Steps:

1. Put this folder in a GitHub repository. Keep `.env` and `data/` out of it (`.gitignore` does this).
2. Check that `profile.json` is in the repository. It holds the facts that Sonia uses.
3. On Render, choose **New → Blueprint** and pick the repository. Render reads `render.yaml`.
4. Render asks for six secret values: `NUANCE_API_KEY`, `NVIDIA_API_KEY`, `SIMLI_API_KEY`,
   `ELEVENLABS_API_KEY`, `HQ_PASSCODE` and `RESEND_API_KEY`. Paste them from your local `.env`.
   Leave `RESEND_API_KEY` empty for now if you have not made the Resend account yet.
5. Wait for the first build. The link is `https://<service-name>.onrender.com`.
6. Open `/api/health`. It must say `{"ok":true}`.
7. Open `/resume.pdf` and `/sonia` to check the two main paths.
8. Open `/hq` and type your `HQ_PASSCODE`. Your messages and bookings are there.

Railway and Fly.io also work: a Docker image, port 3000, and a volume at `/var/data`.

## Keys

Set these in the host. They are the same names as in `.env.example`.

| Key | What it does |
| --- | --- |
| `NUANCE_API_KEY` | The live voice call. |
| `NVIDIA_API_KEY` | The text assistant and the Fit Check scorer. |
| `SIMLI_API_KEY` | Sonia's face. |
| `ELEVENLABS_API_KEY` | Sonia's voice. |
| `HQ_PASSCODE` | The lock on the private `/hq` inbox. Use a long random value. |
| `RESEND_API_KEY` | Email alerts for new messages and bookings. Leave it empty to turn alerts off. |
| `ALERT_TO` | Where the alerts go. Defaults to the email in `profile.json`. Set for you in `render.yaml`. |
| `TRUST_PROXY` | Set to `true` on Render. The site then reads the real visitor address, so the limits are per visitor and the `/hq` cookie is marked `Secure`. |

Optional: `NUANCE_API_URL`, `NVIDIA_MODEL`, `NVIDIA_API_URL`, `NVIDIA_THINKING`, `SIMLI_FACE_ID`,
`SIMLI_MAX_SECONDS`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL`. Each one has a working default.

### Email alerts

Sonia sends one email for each new message, booking and escalation. It uses Resend:

1. Make a free account at resend.com and create an API key.
2. Put the key in `RESEND_API_KEY`.
3. Put your address in `ALERT_TO` (already set to `jgrose434@gmail.com` in `render.yaml`).

Alerts are capped, so a stranger cannot flood your inbox: 10 an hour and 30 a day by default
(`ALERT_MAX_PER_HOUR`, `ALERT_MAX_PER_DAY`). Every message is still saved, and the `/hq` inbox
holds the full list. Each email request stops after 8 seconds (`ALERT_TIMEOUT_MS`).

The free `onboarding@resend.dev` sender only sends to the address that owns the Resend
account. To send anywhere else, verify a domain and set `ALERT_FROM` to that domain.
If the key is empty, the site works as before and only the `/hq` inbox holds the messages.

## Storage

The SQLite file holds conversations, call notes, interviews and job offers.
On the host it must live on the disk, not in the container, or every deploy erases it.

- `DB_PATH=/var/data/app.db` (the `Dockerfile` and `render.yaml` both set this)
- `DATA_DIR` also works. `DB_PATH` wins when both are set.

To move your local messages to the host, copy `data/app.db` to the disk once. Stop the local
server first, so the file is complete.

## Check the live site

Run the smoke test after every deploy. It takes about ten seconds and calls only free routes.

```
node scripts/smoke.mjs https://your-site.onrender.com
HQ_PASSCODE=yourpass node scripts/smoke.mjs https://your-site.onrender.com
```

It checks the health path, every page, the resume and its PDF, the Fit Check route, Sonia's tools,
the lock on `/hq`, and `robots.txt`. The second line also checks your passcode. Every check prints
`PASS` or `FAIL`, and the script exits with 1 if any check fails.

## What the server does on a host

- It listens on `0.0.0.0` and on the port the host gives it (`PORT`).
- It marks the `/hq` cookie `Secure` when the request comes over HTTPS and `TRUST_PROXY=true`.
- It limits each visitor on each paid route to a small number of calls a minute, so a bot cannot
  burn your keys: 10 a minute for a Sonia call, 20 for the Fit Check, 30 for the text chat.
  The limit counts the address the host's proxy saw, so a caller cannot invent a new address.
- It closes the database cleanly when the host sends `SIGTERM`.
- It starts even when `NUANCE_API_KEY` is missing. The pages load, and Sonia says she is not set up.
