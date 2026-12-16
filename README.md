# Bulk WhatsApp Messenger: backend and dashboard

A Node.js backend for sending one message to a list of people from a CSV or Excel file, with the safety features a real tool needs: cleaning and validation, personalisation, opt-out handling, human-like sending, daily limits, pause/resume/retry, restart safety, reports and analytics.

## Quick start (Windows PowerShell)

```powershell
cd bulk-whatsapp-backend
npm install
copy .env.example .env      # then open .env and set API_KEY (any long random text, 16+ characters)
npm start
```

The API is now at `http://127.0.0.1:4000`. To try everything **without WhatsApp**, set `PROVIDER=mock` in `.env`. Nothing is really sent, and you can see all the features working.

To use your own WhatsApp (unofficial, WhatsApp Web), keep `PROVIDER=webjs`, start the server, then open `GET /api/whatsapp/status` and scan the `qr` image with WhatsApp on your phone (Linked devices). The session is saved in `data/wa-session`, so you scan only once. The first install downloads Chromium for `whatsapp-web.js`; if that fails set `PUPPETEER_EXECUTABLE_PATH` in `.env` to your Chrome.

Run the automated tests: `npm test`

After `npm start`, open **http://localhost:4000** in your browser. That is the dashboard (upload wizard, live campaign view, contacts, templates, settings, WhatsApp connection). If you set an `API_KEY`, the dashboard asks for it once. It is plain HTML, CSS and JavaScript in the `public/` folder, so there is nothing extra to build. To use it from your phone on the same Wi-Fi, set `HOST=0.0.0.0` in `.env` and open `http://<your-computer-ip>:4000` (only do this with an `API_KEY` set).

**Contact lists can also be a PDF or a photo.** A PDF with real text is read directly. A picture (.png, .jpg) goes through text recognition (OCR, built in, works offline). Reading is never perfect, so the app shows a "check these numbers" warning and the usual number check before anything is imported. Scanned PDFs have no text: take a screenshot of the page and upload that instead.

## Important: read before sending to real people

- **WhatsApp Web automation is unofficial.** It can get the number restricted or banned. Use a spare number.
- Only message people who expect to hear from you (club members, registered participants). Every message gets a "Reply STOP to opt out" line, and anyone who replies STOP is blocked automatically.
- The defaults are deliberately slow: 8 to 20 seconds between messages, a 1 to 3 minute break every 25 messages, 100 messages a day. The minimum delay of 5 seconds cannot be lowered for WhatsApp Web.
- For large lists or people who have not agreed to hear from you, use the **official Cloud API** (`PROVIDER=cloud`). It needs a Meta business account and approved message templates, and costs money per message.

## What it does

| Area | Features |
| --- | --- |
| Import | CSV and Excel (any sheet), automatic column detection, manual column mapping, preview before saving, phone cleaning (+91, spaces, Excel numbers like 9.19E+11), invalid and duplicate detection, downloadable problem rows |
| Contacts | Search, tags and segments, custom columns as fields, opt-out and opt-in, bulk actions, CSV export |
| Messages | `{name}`, `{first_name}`, any column like `{city}`, defaults `{name\|there}`, spintax `{{Hi\|Hello}}`, several variations per campaign, preview for real contacts, image and PDF attachments (file type checked by content) |
| Sending | One worker, random delays, batch breaks, daily cap (global and per campaign), allowed sending hours, retry of temporary errors, auto-pause after repeated failures or rate limits |
| Control | Start, pause, resume, cancel, retry failed, duplicate campaign, schedule, campaign queue |
| Safety | Duplicate campaign blocking, "already messaged in the last 24 h" skip, opt-out by reply, restart recovery that never re-sends a message that may have gone out |
| Reports | Per-campaign CSV and Excel (Summary, Messages, Failed sheets), failed list CSV, activity log |
| Analytics | Overview (30 day chart data, success, delivery and read rates, top problems), per-campaign timeline and throughput |
| Live | Server-Sent Events stream for connection status, QR code and progress |
| Security | API key on every route, helmet, CORS allow-list, rate limiting, upload limits, zod validation, phone numbers masked in logs, session folder created private |

## Typical flow

1. `POST /api/imports` with the file (multipart field `file`) returns `id`, `headers`, `suggestedMapping`, `sample`
2. `POST /api/imports/:id/preview` with `{ "mapping": { "name": "Student Name", "phone": "Mobile Number" } }` shows valid, invalid and duplicate counts
3. `POST /api/imports/:id/commit` with `{ "mapping": {...}, "tags": ["club"] }` saves the contacts
4. `POST /api/campaigns/preview` with `{ "body": "Hi {name}!", "audience": { "tags": ["club"] } }` shows the real messages
5. `POST /api/campaigns` with `{ "name": "Event", "body": "Hi {name}!", "audience": { "importId": "..." }, "startNow": true }`
6. Watch `GET /api/campaigns/:id` (or the `/api/events` stream), then download `GET /api/campaigns/:id/report.xlsx`

Send the API key as the `x-api-key` header (`?key=` also works on GET requests for downloads and the event stream).

## API reference

All routes are under `/api`. Errors look like `{ "error": { "code": "...", "message": "...", "details": ... } }`.

**System** `GET /health` · `GET /status` · `GET /events` (SSE) · `GET|PUT /settings`
**WhatsApp** `GET /whatsapp/status` (includes `qr`) · `POST /whatsapp/connect` · `POST /whatsapp/logout`
**Imports** `POST /imports` · `GET /imports/:id` · `POST /imports/:id/preview` · `POST /imports/:id/commit` · `GET /imports/:id/problems.csv` · `DELETE /imports/:id`
**Contacts** `GET /contacts?search=&tag=&optedOut=&importId=&page=&pageSize=&sort=&order=` · `POST /contacts` · `GET|PATCH|DELETE /contacts/:id` · `POST /contacts/:id/opt-out|opt-in` · `POST /contacts/bulk` (`addTags`, `removeTags`, `delete`, `optOut`, `optIn`) · `GET /contacts/tags` · `GET /contacts/export.csv`
**Templates** `GET|POST /templates` · `GET|PUT|DELETE /templates/:id`
**Attachments** `POST /attachments` (field `file`, JPG, PNG, WEBP, PDF up to 16 MB)
**Campaigns** `POST /campaigns/preview` · `GET|POST /campaigns` · `GET|DELETE /campaigns/:id` · `GET /campaigns/:id/messages?status=&reason=&search=` · `GET /campaigns/:id/activity` · `POST /campaigns/:id/start|pause|resume|cancel|duplicate` · `POST /campaigns/:id/retry` (`includePermanent`, `includeInterrupted`) · `POST /campaigns/:id/schedule` (`scheduledAt` or `null`)
**Reports** `GET /campaigns/:id/report.csv?status=` · `report.xlsx` · `failed.csv`
**Analytics** `GET /analytics/overview` · `GET /analytics/campaigns/:id`
**Webhooks (Cloud API)** `GET|POST /webhooks/whatsapp`

### Create a campaign

```json
{
  "name": "Code Clash reminder",
  "body": "{{Hi|Hello}} {name|there}, registrations for {event} close on 20 Dec.",
  "variations": ["Hey {name}! Don't forget to register for {event}."],
  "audience": { "tags": ["club"] },
  "attachmentId": "uuid-from-/attachments",
  "scheduledAt": "2026-12-18T09:00:00+05:30",
  "delayMinSec": 10,
  "delayMaxSec": 25,
  "dailyCap": 80
}
```

Audience is exactly one of `{ "all": true }`, `{ "importId": "..." }`, `{ "tags": [...] }`, `{ "contactIds": [...] }`. Use `startNow: true` to queue immediately, `scheduledAt` to schedule, or neither to keep a draft.

### Campaign states

`draft → queued → running → completed`, with `scheduled`, `paused` and `cancelled` along the way. A running campaign shows a `statusReason` when it is waiting: `whatsapp_not_connected`, `daily_cap_reached`, `outside_send_window`, `batch_break`, or when paused: `paused_by_user`, `too_many_consecutive_failures`, `rate_limited_or_blocked`, `server_restarted`.

### Message results

`sent`, `failed`, `skipped`, `pending`. Failure and skip reasons: `not_on_whatsapp`, `rejected`, `network_error`, `send_error`, `interrupted`, `opted_out`, `duplicate_recent`, `missing_field:<name>`, `campaign_cancelled`.

## Project layout

`public/` holds the dashboard: `index.html`, `styles.css`, `js/` (shared helpers) and `views/` (one file per page).


```
src/
  server.js              start, graceful shutdown
  app.js                 builds the services and the Express app
  config.js              environment settings, checked with zod
  db/index.js            SQLite (WAL) schema and migrations
  providers/             webjs (WhatsApp Web), cloud (official API), mock
  services/engine.js     the sending worker
  services/campaigns.js  campaign planning and the state machine
  services/importer.js   CSV/Excel parsing, mapping, preview, commit
  services/*.js          contacts, templates, settings, inbound (opt-outs), analytics, reports, events
  routes/                API and webhook routes
  utils/                 phone cleaning, templates, CSV, time helpers
test/e2e.test.js         full workflow test with the mock provider
```

## Honest limits

- The automated tests use the **mock provider**. The WhatsApp Web and Cloud API providers are written against those libraries' documented behaviour, but have not been exercised against a real WhatsApp account in the build environment, so test with a few of your own numbers first.
- WhatsApp Web can only message numbers that are on WhatsApp, and `whatsapp-web.js` may need an update when WhatsApp changes its web app.
- Cloud API has no "is this number on WhatsApp" lookup, so those failures show up when sending.
- Settings are global for the whole app. There are no user accounts: the API key protects a single-owner tool.
