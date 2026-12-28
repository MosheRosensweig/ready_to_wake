# Ready to Wake — Kids' Wake-Up Clock

A lightweight, mobile-first visual wake-up clock designed for GitHub Pages and an old Android smartphone placed in a child's bedroom.

- **`index.html` (Display Mode):** Minimal full-screen color display with an optional 12-hour digital clock, smooth CSS transitions, Screen Wake Lock support, offline caching, and automatic background sync.
- **`admin.html` (Admin Mode):** Parent-friendly control panel with a proportional visual timeline, color pickers + HEX inputs, independent per-phase clock customization, live side-by-side previews, a shortened full-cycle transition demo, conflict protection, and one-tap **Apply Changes**.

---

## Architecture & Anonymous Spreadsheet Writes

### Why direct Google Sheets API writes aren't used from the browser
Google Sheets REST API writes require OAuth 2.0 user tokens or a Service Account private key. API keys alone cannot write to a spreadsheet, and embedding any private credential inside GitHub Pages JavaScript would expose it publicly.

### Recommended Solution (Implemented): Google Sheet + Bound Apps Script Web App
This repository uses a **Google Sheet** (100% Excel-compatible — downloadable as `.xlsx` anytime) paired with a tiny bound **Google Apps Script Web App** (`google-apps-script/Code.gs`):

- **Zero credentials in frontend code:** The Apps Script executes as the Sheet owner on Google's servers, scoped solely to that single spreadsheet.
- **Anonymous read & write:** Both phones talk to one public HTTPS URL (`https://script.google.com/macros/s/.../exec`) without logging in.
- **Instant propagation:** `doPost` updates the Sheet atomically under `LockService.getScriptLock()`, formats string/time cells as plain text (`@`) so `06:00` is never mangled into a Date serial, validates every field, rejects stale overwrites via optimistic `revision` checks, and refreshes `CacheService` immediately.
- **CORS-safe POSTs:** Admin Mode sends `POST` with `Content-Type: text/plain;charset=utf-8` to avoid CORS `OPTIONS` preflight requests, which Apps Script Web Apps do not handle.
- **Fast polling headroom:** Polling every 5 seconds stays responsive without saturating Apps Script or older bedroom phones (unlike free-tier third-party Sheet REST proxies such as SheetDB, which cap out at ~200–500 requests/month).

### Alternative Modes Built In
- **Read-only Google Sheet CSV / GVIZ URL:** If you paste a published Google Sheet CSV URL (or a standard shared Google Sheet URL), both Display and Admin can read from it anonymously (with Google CDN caching delays of ~1–5 minutes). Admin Mode disables saving while in read-only mode.
- **Local Mode (no setup needed):** Leave `endpointUrl` blank to test right away. Settings persist in `localStorage` and sync instantaneously between tabs in the same browser.

### Unavoidable Limitation of Anonymous Writes
Without user authentication, **anyone who knows your public Apps Script Web App URL can modify this clock's configuration**. They cannot access your Google account or any other Drive files, and server-side validation + formula neutralization + size caps prevent malformed or injected spreadsheet content. Treat the Web App URL as unlisted (do not post it publicly if you want to limit casual edits).

---

## Project Structure

```text
ready_to_wake/
├── index.html                        # Full-screen bedroom Display Mode
├── admin.html                        # Parent Admin Mode
├── manifest.json                     # PWA manifest for Display Mode ("Ready to Wake")
├── manifest-admin.json               # PWA manifest for Admin Mode ("Wake Admin")
├── sw.js                             # App-shell service worker (never caches config API)
├── css/
│   ├── base.css                      # Shared tokens and digital clock styles
│   ├── display.css                   # Bedroom display layout & smooth transitions
│   └── admin.css                     # Mobile-first admin UI & demo overlay
├── js/
│   ├── config-source.js              # Set your Apps Script Web App URL here for GitHub Pages
│   ├── schema.js                     # Extensible schema, validation, CSV/row conversion, contrast helpers
│   ├── schedule.js                   # Absolute-time IANA timezone, midnight & DST engine
│   ├── sync.js                       # Remote fetch/save, conflict handling, offline cache, Local Mode
│   ├── clock-view.js                 # Reusable digital clock DOM component
│   ├── display.js                    # Display polling, Wake Lock, sleep/resume handling
│   └── admin.js                      # Admin controls, previews, timeline, transition demo
├── assets/
│   ├── icon.svg
│   ├── icon-192.png
│   └── icon-512.png
└── google-apps-script/
    ├── Code.gs                       # Bound Apps Script backend (doGet + doPost)
    └── sample-config.csv             # Optional template to import into Google Sheets or Excel
```

---

## Setup Guide

### 1. Create the Google Sheet
1. Go to [Google Sheets](https://sheets.google.com) and create a blank spreadsheet named e.g. `Ready to Wake Config`.
2. *(Optional)* Rename the first tab to `Config` and import `google-apps-script/sample-config.csv`. You can also leave it completely blank — `Code.gs` automatically creates the `Config` tab and default rows on the first request.

### 2. Deploy the Apps Script Endpoint
1. In your Google Sheet, click **Extensions → Apps Script**.
2. Replace the default contents of `Code.gs` with the full contents of [`google-apps-script/Code.gs`](google-apps-script/Code.gs) and click **Save**.
3. Click **Deploy → New deployment**.
4. Click the gear icon next to **Select type** and choose **Web app**.
5. Configure:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
6. Click **Deploy** and complete the one-time authorization prompt (if Google shows an "unverified app" warning, click **Advanced → Go to ... (unsafe)** since it is your own script).
7. Copy the **Web app URL** (it looks like `https://script.google.com/macros/s/.../exec`).

> **Tip:** Whenever you edit `Code.gs` later, create a **New version** under **Deploy → Manage deployments** so the `/exec` URL picks up the updated script.

### 3. Configure & Deploy to GitHub Pages
1. Open [`js/config-source.js`](js/config-source.js) and paste your Web App URL:
   ```js
   window.RTW_CONFIG_SOURCE = {
     endpointUrl: 'https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec',
     readOnlyUrl: '',
     pollIntervalMs: 5000
   };
   ```
   *(Alternatively, leave `endpointUrl` blank and paste it inside Admin Mode → **Connection & Sync**, then use **Copy Display Link** to pass `?endpoint=...` to the bedroom phone.)*
2. Commit and push the repository to GitHub:
   ```bash
   git add .
   git commit -m "Build Ready to Wake web app"
   git push -u origin main
   ```
3. In your GitHub repo, open **Settings → Pages**:
   - **Source:** Deploy from a branch
   - **Branch:** `main` / `/ (root)`
   - Click **Save**.
4. GitHub Pages will publish your app at:
   - Display Mode: `https://<username>.github.io/ready_to_wake/index.html`
   - Admin Mode: `https://<username>.github.io/ready_to_wake/admin.html`

*(All asset paths are relative, so subdirectory hosting on GitHub Pages works out of the box.)*

### 4. Optional Read-Only Published CSV Mode
If you prefer not to deploy Apps Script and are happy editing the Sheet manually:
1. Import `google-apps-script/sample-config.csv` into your Google Sheet tab.
2. Click **File → Share → Publish to web**, choose the `Config` tab and **Comma-separated values (.csv)**, and publish.
3. Paste the published CSV URL into `endpointUrl` (or `readOnlyUrl`).

### 5. Install on the Bedroom Phone (Display PWA)
1. Plug the phone into a charger and set display brightness to a comfortable bedroom level.
2. Open Chrome (Android) or Safari (iOS) and navigate to your Display Mode URL (`.../index.html`).
3. Install it as a standalone app (**Ready to Wake**):
   - **Android Chrome:** Tap **⋮ → Install app** (or **Add to Home screen**).
   - **iOS Safari:** Tap **Share → Add to Home Screen**.
4. Launch **Ready to Wake** from the home screen so it opens **full-screen with no browser address bar**. It automatically requests the **Screen Wake Lock API** to keep the screen awake and re-acquires it on wake/resume.
5. Recommended Android settings for unattended operation:
   - Turn off **Adaptive Brightness** (optional) and set screen timeout long as a backup if Wake Lock isn't supported on very old Chrome versions.
   - Disable battery optimization for Chrome if Android aggressively suspends background tabs.
   - Enable **Do Not Disturb** so notifications don't cover the clock.

### 6. Install on the Parent Phone (Admin PWA)
1. Open your Admin Mode URL (`.../admin.html`).
2. It uses its own separate web app manifest (`manifest-admin.json`) and light settings icon, so it installs cleanly as **Wake Admin** — even side by side on the same phone as **Ready to Wake**:
   - **Android Chrome:** Tap the **Install** button in the top bar (when shown) or **⋮ → Install app / Add to Home screen**.
   - **iOS Safari:** Tap **Share → Add to Home Screen**.
3. Any changes preview instantly inside **Wake Admin** and only push to the bedroom phone after tapping **Apply Changes**. The bedroom phone checks every 5 seconds (plus immediately on wake/reconnect).

---

## Spreadsheet Format

The `Config` sheet uses an extensible `key | value | type | description | updated_at` layout:

| key | value | type | description |
|---|---|---|---|
| `version` | `1` | number | Schema version |
| `revision` | `1` | number | Auto-incremented save counter |
| `updatedAt` | `2026-12-27T21:00:00.000Z` | string | Last save ISO timestamp |
| `timezone` | `America/New_York` | string | IANA timezone |
| `schedule.id` | `default` | string | Active schedule identifier |
| `schedule.startTime` | `06:00` | string | Daily cycle start time (24h `HH:MM`) |
| `schedule.transition.enabled` | `true` | boolean | Smoothly blend Red → Yellow → Green (leaning toward current color; Green → Black flips instantly) |
| `schedule.transition.mode` | `continuous` | string | `continuous` (whole phase) or `minutes` (final N minutes of Red and Yellow) |
| `schedule.transition.durationMinutes` | `10` | number | Blend duration in minutes when `mode=minutes` (`1`–`1440`) |
| `schedule.standby.mode` | `color` | string | `color` (pitch black/custom color) or `last-phase` (stay on Green) |
| `schedule.standby.backgroundColor` | `#000000` | string | Solid HEX color shown between wake cycles when `mode=color` |
| `schedule.standby.clock.*` | `enabled=true`, `glow=medium`, `opacity=0.75` | mixed | Same 8 clock fields (`enabled`, `color`, `opacity`, `showSeconds`, `font`, `scale`, `style`, `glow`) for the outside-cycle screen |
| `phase.red.durationMinutes` | `30` | number | Red duration (`1`–`1440` min; total `≤ 1440`) |
| `phase.red.backgroundColor` | `#D93636` | string | Red HEX background |
| `phase.red.backgroundBrightness` | `0.68` | number | Red background brightness (`0`–`1.0`, dims toward black without dimming clock) |
| `phase.red.icon.type` | `none` | string | Signal icon above clock (`none`, `hand`, or `walk`) |
| `phase.red.icon.color` | `#FFFFFF` | string | Icon HEX color (defaults: White on Red/Green/Black, `#D93636` Red on Yellow) |
| `phase.red.icon.glow` | `none` | string | Icon glow (`none`, `soft`, `medium`, `strong`) |
| `phase.red.icon.scale` | `1` | number | Icon size multiplier (`0.5`–`3.0`) |
| `phase.red.icon.opacity` | `1` | number | Icon opacity (`0.1`–`1.0`) |
| `phase.red.icon.style` | `solid` | string | Icon style (`solid` or `outline`) |
| `phase.red.clock.enabled` | `false` | boolean | Show clock during Red |
| `phase.red.clock.color` | `#FFFFFF` | string | Clock text HEX color |
| `phase.red.clock.opacity` | `0.8` | number | Clock opacity (`0.1`–`1.0`) |
| `phase.red.clock.showSeconds` | `false` | boolean | Show seconds during Red |
| `phase.red.clock.font` | `rounded` | string | `rounded`, `clean`, `mono`, `serif`, `condensed` |
| `phase.red.clock.scale` | `1` | number | Size multiplier (`0.5`–`3.0`) |
| `phase.red.clock.style` | `solid` | string | `solid`, `light`, `bold`, `outline`, `pill` |
| `phase.red.clock.glow` | `none` | string | `none`, `soft`, `medium`, `strong` |

*(And equivalent rows for `phase.yellow.*` and `phase.green.*`, plus `.label` and `.order`.)*

---

## Future Extensibility

The schema and schedule engine are structured to add future features cleanly without redesigning the core app:
- **Additional phases:** Add new `phase.<id>.*` rows and register metadata in `PHASE_META` (`schema.js`).
- **Multiple daily / weekday / weekend / holiday schedules:** Already keyed by `schedule.id`.
- **Multiple children / bedrooms:** Pass a device/profile namespace (e.g., `?profile=leo`) mapped to its own tab or key prefix.
- **Images, sounds, or countdowns:** Add optional `phase.<id>.backgroundImage`, `phase.<id>.soundUrl`, or `clock.mode` rows alongside existing keys.
