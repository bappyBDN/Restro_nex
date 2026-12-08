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
anywhere unlocks audio. Until then the header shows an **Enable alert sound** button; waiter and kitchen screens get
the full-screen prompt, while owners/managers get a non-blocking banner at the top of the page.

* The unlock listeners stay armed until audio really runs. If the browser suspends or interrupts audio later (screen
  sleep, another app, iOS Safari), they re-arm automatically and the next tap wakes sound again — no reload needed.
* An alert that arrives while audio is still locked is **queued and replayed on the next tap**, so a request is never
  silently lost.
* **Later** on the prompt/banner hides it for 10 minutes, then it comes back (a prompt hidden forever is how devices
  end up missing alerts). The old permanent skip is migrated to the same 10-minute rule.
* If a second alert of the same kind arrives while the first is still ringing, it is queued (up to 4) instead of being
  dropped.
* Keep the staff device's volume up; on phones, silent mode may still mute web audio.

## Diagnostics

**Settings → Alerts & sounds → Diagnostics** (owner, manager) shows the current state on that device:

| Row             | What it tells you                                                        |
|-----------------|--------------------------------------------------------------------------|
| Live updates    | Connected or reconnecting, plus how long ago the last message arrived.   |
| Browser audio   | `running` (ready) or `suspended`/`interrupted` (blocked until a tap).      |
| Last alert      | When the last alert rang here, and which kind; **Test alert sound** rings. |
| Queued alerts   | Alerts waiting for the next tap (from before audio was unlocked).          |

The same events are logged to the browser console as `[alerts] …` lines (audio state/unlock, play, queued, WebSocket
open/live/closed/reconnect), which makes a staff device easy to check from the field.

## How it works

* `GET /api/ws` — WebSocket. The client sends `{"type":"auth","token":"<staff JWT>"}` as its first message (the token is
  never in the URL), gets `hello` + current switches, then `task.new`, `order.new`, `prefs` and `ping` (every 25 s).
  Close code `4401` = sign in again.
* Events are queued on the DB session and sent only **after commit** (`app/core/realtime.py`), filtered by tenant,
  branch and permission.
* `GET/PUT /api/alerts/prefs` — read (all staff) / change (owner, manager) the switches.
* Frontend: `src/lib/realtime.js` (shared socket, watchdog, auto-reconnect), `src/lib/alertSound.js` (unlock, queued
  playback), `components/TaskAlerts.jsx` (guest-request alerts), `pages/Kitchen.jsx` (order alerts).
* **Watchdog:** a half-open socket (phone slept, Wi-Fi roamed) never fires `close`, so after 60 s without a message —
  or 15 s stuck connecting — the client drops it and reconnects. Waking the tab or regaining network also re-checks
  the connection immediately.
* **Catch-up on reconnect:** when `hello` arrives again, guest-request and kitchen polls run at once and fetch what
  was missed while offline. The first poll after sign-in seeds requests that already existed, so old alerts are not
  replayed; requests created after start-up still ring.
* Fallback: screens keep polling (tasks every 8 s while the socket is down, 10 s while live; kitchen every 4 s), so
  nothing is lost if the connection drops.
* Signing out clears the "already announced" task/order memory, so the next sign-in starts clean.
* Delivery is in-process: run a single web worker (Render default `WEB_CONCURRENCY=1`). Several workers would need a
  shared broker (e.g. Redis pub/sub). Polling still covers that case, just slower.

# Email (SMTP)

Set in `backend/.env` locally and in the **Render dashboard → Environment** for production (never commit them):
`SMTP_HOST`, `SMTP_PORT` (587 STARTTLS or 465 SSL), `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_TLS`.
`SMTP_FROM` must be a sender address verified with your provider (e.g. Brevo → Senders). Owners can check delivery in
**Settings → Notifications → Send a test email**. Messages to reserved demo domains (`example.com`, `.test`, …) are
never sent, so demo data does not burn your quota. After SMTP works on Render you can set `OTP_DEV_MODE=false`.
