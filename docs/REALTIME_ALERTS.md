# Real-time staff alerts & sounds

Guest requests and new orders reach staff screens instantly over a WebSocket, ring a loud alert, and can be switched
on/off per branch by a manager.

## What rings where

| Event (guest / POS)                              | Category  | Who is alerted                                   | Sound                          |
|--------------------------------------------------|-----------|--------------------------------------------------|--------------------------------|
| Call waiter, Order through the waiter, Water     | waiter    | every waiter, manager and owner on shift | `service-alert` — at least 3 s |
| Clean the table (new guest button)               | cleaning  | same                                             | `service-alert` — at least 3 s |
| Request bill                                     | billing   | same                                             | `service-alert` — at least 3 s |
| New order with kitchen items                     | kitchen   | chef on any page; others while on the Kitchen screen | `kitchen-order` — distinct bell |

Every waiter hears new guest requests and sees them in Service tasks; whoever is free acknowledges and takes it
(the toast names the assigned waiter). A repeated request ("Remind") re-alerts as "Asked again"; a request reassigned
after a missed acknowledgement rings the new waiter and managers.

## Table cleaning → clean & free

Waiters and managers both can free a table. Completing a "Clean the table" request on a table whose bill is settled
closes the session, so the table shows **free**; mid-meal it only completes the request. Tables in the "cleaning"
state also have **Mark clean & free** on the Waiter page and the Floor map. Freeing an unpaid table still needs a
manager PIN and a reason.

## Sound on/off and volume (per device)

The header sound button (and Settings → Alerts & sounds → This device) has an on/off switch, a volume slider and test
buttons. Settings are stored on that device, since each tablet or phone has its own speaker. Waiter and kitchen screens
show a full-screen **Turn on sound alerts** prompt after a page load until someone taps, because browsers require one tap.

## Manager switches

**Settings → Alerts & sounds** (owner, manager — `tasks.manage`): Waiter calling, Table cleaning, Billing requests,
Kitchen new-order alerts. Saved per branch (`branches.alert_*`, migration `c3e8f1a2b9d4`) and pushed live to every
open staff screen; switched-off events are not sent at all. The page also has **Test sound** buttons.

## Sound files — where to put them

```
frontend/public/sounds/
  service-alert.mp3   (or service-alert.wav)   waiter call · cleaning · bill   — played for ≥ 3 s
  kitchen-order.mp3   (or kitchen-order.wav)   new order on the kitchen display
```

* Keep these exact names. `.mp3` is used if present, otherwise `.wav`.
* Default `.wav` files are included (self-generated tones, no licensing issues). Drop your own in to replace them.
* A file shorter than 3 s is looped for the service alert so it always lasts at least 3 s.
* If no file loads, a built-in synthesized alert plays instead, so alerts never go silent.
* After replacing a file, rebuild/redeploy the frontend (Render: push to `main`). Browsers cache it, so a hard
  refresh may be needed on staff devices.

## Browser autoplay

Browsers block sound until the user interacts with the page. On staff screens the first tap, click or key press
anywhere unlocks audio. Until then the header shows an **Enable alert sound** button. Each page reload needs one tap
again (a browser rule). Keep the staff device's volume up; on phones, silent mode may still mute web audio.

## How it works

* `GET /api/ws` — WebSocket. The client sends `{"type":"auth","token":"<staff JWT>"}` as its first message (the token is
  never in the URL), gets `hello` + current switches, then `task.new`, `order.new`, `prefs` and `ping` (every 25 s).
  Close code `4401` = sign in again.
* Events are queued on the DB session and sent only **after commit** (`app/core/realtime.py`), filtered by tenant,
  branch and permission.
* `GET/PUT /api/alerts/prefs` — read (all staff) / change (owner, manager) the switches.
* Frontend: `src/lib/realtime.js` (shared socket, auto-reconnect), `src/lib/alertSound.js` (unlock, playback),
  `components/TaskAlerts.jsx` (guest-request alerts), `pages/Kitchen.jsx` (order alerts).
* Fallback: screens keep polling (tasks every 8 s while the socket is down, 30 s while live; kitchen every 4 s), so
  nothing is lost if the connection drops.
* Delivery is in-process: run a single web worker (Render default `WEB_CONCURRENCY=1`). Several workers would need a
  shared broker (e.g. Redis pub/sub). Polling still covers that case, just slower.

# Email (SMTP)

Set in `backend/.env` locally and in the **Render dashboard → Environment** for production (never commit them):
`SMTP_HOST`, `SMTP_PORT` (587 STARTTLS or 465 SSL), `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_TLS`.
`SMTP_FROM` must be a sender address verified with your provider (e.g. Brevo → Senders). Owners can check delivery in
**Settings → Notifications → Send a test email**. Messages to reserved demo domains (`example.com`, `.test`, …) are
never sent, so demo data does not burn your quota. After SMTP works on Render you can set `OTP_DEV_MODE=false`.
