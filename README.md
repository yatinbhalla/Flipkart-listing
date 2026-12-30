<div align="center">
  
# 🛒 ListOnce 

### *Drives Flipkart Seller Hub end to end — images, every tab, every variant, straight to QC.*  

[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=white)](https://react.dev)
[![Node.js](https://img.shields.io/badge/Node.js-18+-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Playwright](https://img.shields.io/badge/Playwright-1.44-2EAD33?logo=playwright&logoColor=white)](https://playwright.dev)
[![Gemini](https://img.shields.io/badge/Gemini-2.5_Flash--Lite-4285F4?logo=google&logoColor=white)](https://ai.google.dev)
[![Express](https://img.shields.io/badge/Express-4.19-000000?logo=express&logoColor=white)](https://expressjs.com)
[![Tailwind](https://img.shields.io/badge/Tailwind-3.4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

**Built end-to-end by a PM-Builder · React + Node + Playwright + Gemini · Runs 100% locally**

</div>

---

## 📖 Table of Contents

- [🎯 About](#-about)
- [✨ Highlights](#-highlights)
- [🚀 Quick Start](#-quick-start)
- [🗂️ Project Layout](#️-project-layout)
- [🛠️ Tech Stack](#️-tech-stack)
- [🔐 Auth & Login Flow](#-auth--login-flow)
- [🧑‍🤝‍🧑 Roles & RBAC](#-roles--rbac)
- [👪 Profiles — Three Sellers, One App](#-profiles--three-sellers-one-app)
- [🧠 Application State — WS + Path Store](#-application-state--ws--path-store)
- [📄 Pages](#-pages)
- [🧩 Components](#-components)
- [🤖 AI Copywriting](#-ai-copywriting)
- [🧪 The Form Layer — Every Trap, Encoded](#-the-form-layer--every-trap-encoded)
- [🌙 Overnight Runs — Sleep & Outages](#-overnight-runs--sleep--outages)
- [🛣️ Two Storefronts at Once](#️-two-storefronts-at-once)
- [🧾 The Trouble Log](#-the-trouble-log)
- [🪝 Hooks & Utilities](#-hooks--utilities)
- [🛤️ End-to-End Flow](#️-end-to-end-flow)
- [⚠️ Known Limitations](#️-known-limitations)
- [🗺️ Roadmap](#️-roadmap)
- [🤝 Contributing](#-contributing)
- [📜 License](#-license)
- [👤 Author](#-author)

---

## 🎯 About

**Problem.** Flipkart's "Add a Single Listing" form is a five-tab, 70-field marathon. Five images that must be uploaded strictly one at a time. Four tabs that only save when you *leave* them. A variant matrix at the bottom of the last tab where every variant repeats the entire field set — its own SKU, price, package dimensions, description, keywords. Listing one product with two sizes is ~25 minutes of careful clicking, and one wrong dropdown means a QC rejection days later.

**Solution.** A local agent that holds one **path** per product — the vertical, brand, SKU pattern, shared field values, and the variant list — then drives the whole form itself. Attach a front image, hit *Run*, and it selects the vertical, clears the brand check, uploads all five images in order, fills every tab, adds each variant, fills the matrix, re-reads it, and stops on a validated draft. Copy is written per variant by Gemini, sized to that variant, with brand names stripped.

**Why it matters.** Turns ~25 minutes of error-prone clicking into ~90 seconds of watching. Every trap that silently corrupts data — the pill fields that swallow a whole description as one keyword, the dropdown cells that look like text boxes, the matrix that drops your package weight on the first save — is encoded once instead of being rediscovered on every listing.

**What I built (as PM + Builder).**
- **Mapped the real form by hand first** — drove a complete Table Cover listing on a live seller account through to QC before writing a line of automation, and wrote down every behaviour that broke the obvious approach.
- **Designed around the save model.** There is no save button; switching tabs is the save. The whole executor is structured as tab transitions with a read-back after each one.
- **Made field addressing survive the form.** Fields shift as you fill them, so nothing is addressed by index — every field is found by its visible label, stamped, then driven with real events.
- **Encoded the variant image rule** the seller actually uses: Seating-Capacity variants reuse the parent's photos, Colour and Pack-of variants each need their own front image, slots 2–5 are reused either way.
- **Kept the irreversible step behind a switch.** Runs stop on a validated draft by default; *Send to QC* is an explicit opt-in.

---

## ✨ Highlights

> Mapped by hand. Encoded once. Run forever.

- 🧭 **Whole-form automation.** Vertical → brand check → 5 images → Price/Stock → Product Description → Additional Description → variant matrix → QC. Not a recorded click-track — a purpose-built driver that knows what each tab means.
- 🖼️ **One image in, five out.** The seller supplies only the Front View. Slots 2–5 are uploaded once per path and reused for every listing on it.
- 🧬 **Variant-aware image prompting.** Seating-Capacity variants reuse the parent's photos; Colour and Pack-of variants are detected and prompted for their own front image.
- 📐 **Per-variant copy, written once.** A 60×90 six-seater gets its own description, keywords and features sized to it — never a copy-paste of the 40×60. Generated deliberately, stored on the path, then reused: **a run makes zero AI calls**, so a quota limit or Gemini outage can never block a listing and two listings of the same product never go out with different words.
- 📋 **Specs are rule-based, not written.** The specification block is derived from the variant's own field values, so it can never drift from the dropdowns actually submitted to Flipkart.
- 📦 **Batch up to 50.** Select up to 50 Front View images and each becomes its own listing with its own SKU, run back-to-back in one browser session. A failure on listing 12 doesn't abandon 13–50.
- 🚫 **Brand-name scrubbing.** Flipkart QC rejects brand mentions in description and keyword fields, so brand words are forbidden in the prompt *and* stripped from the output afterwards.
- 🆔 **Collision-free SKUs.** Pattern-based (`TC_BT/{X}`, `TC_60*90_BT/{X}`) with a persistent ledger. Model Number mirrors the SKU; Model Name stays the keyword-rich title.
- 📏 **Resolution guard.** Flipkart states a 1100×1100 minimum but does not enforce it — a 1080×1080 file sailed through the manual run and only becomes a problem at QC. Every upload is measured and anything undersized is upscaled to 1200×1200 with Lanczos3, which holds type edges on flat brand graphics.
- 🔁 **Read-back verification.** The variant matrix silently drops values on its first save — so every row is re-read after saving and repaired before the run continues.
- 🛑 **Irreversible actions are opt-in.** Default run ends on a validated draft with every tab green. Sending to QC is a separate, deliberate tick.
- 📡 **Live WebSocket log** with per-tab `filled/total` and error counts pulled straight off Flipkart's own tab bar.
- 🔐 **Local-first.** Session lives in a Chromium profile dir, secrets in `.env`, photos never leave the device.

---

## 🚀 Quick Start

```bash
git clone https://github.com/yatinbhalla/Flipkart-listing
cd Flipkart-listing
npm install
npm run install:browsers     # downloads Chromium for Playwright (~150 MB)
cp .env.example .env         # fill in GEMINI_API_KEY
npm start                    # opens http://localhost:5174
```

Get a free Gemini API key at <https://aistudio.google.com/app/apikey>. The `flash-lite` model gives ~1500 calls/day on the free tier — far more than a listing workload needs.

Ports are 3002 / 5174 rather than 3001 / 5173, so this runs alongside the [Meesho Lister](https://github.com/yatinbhalla/Meesho-listing) without a clash.

The first run opens Chromium and signs into Seller Hub with `FLIPKART_EMAIL` / `FLIPKART_PASSWORD` from `.env`. If Flipkart answers with an OTP or a captcha it pauses and waits for you to finish in the window — those cannot be automated. Either way the persistent profile keeps you signed in afterwards, so later runs skip the step entirely.

---

## 🗂️ Project Layout

```text
Flipkart-listing/
├── 📁 src/
│   ├── 📁 server/                    Express + WebSocket backend (port 3002)
│   │   ├── index.js                  Express bootstrap + WS server + run lock + seed
│   │   ├── store.js                  Path persistence + SKU dedup ledger
│   │   ├── seed.js                   The Table Cover path, transcribed from the verified manual listing
│   │   └── 📁 routes/
│   │       ├── paths.js              CRUD + shared-image upload + generate/store copy
│   │       ├── run.js                Batch loop — SKUs → stored copy → drive the form → verify → QC
│   │       └── uploads.js            Per-run Front View images (1–50)
│   │
│   ├── 📁 browser/                   Playwright agents (run in Node)
│   │   ├── session.js                Persistent profile · signs in from .env · outage-aware
│   │   ├── tab.js                    A working tab after a crash · retires a tab before it runs out of memory
│   │   ├── form.js                   Field primitives — label addressing, dropdowns, pill fields, tab-switch saves
│   │   ├── variants.js               The per-variant matrix table on the Variant tab
│   │   └── listing.js                The full flow, tab by tab
│   │
│   ├── 📁 ai/                        Gemini integration
│   │   ├── client.js                 Shared call wrapper · model fallback · JSON mode
│   │   └── content.js                Per-variant copy (stored on the path) · rule-based specs · brand scrubbing
│   │
│   ├── 📁 images/
│   │   └── normalize.js              Resolution guard — upscales anything below Flipkart's 1100px minimum
│   │
│   ├── 📁 host/                     Surviving the machine the run is on
│   │   ├── outage.js                 Connection down vs page wrong vs tab crashed · wait for the line
│   │   ├── trouble.js                The night's trouble, with pictures · fixed by itself vs still to fix
│   │   ├── stall.js                  Notices a run that has stopped getting anywhere
│   │   ├── sleep.js                  Notices that the machine was suspended mid-listing
│   │   └── awake.js                  Asks Windows not to sleep while a run is going
│   │
│   └── 📁 client/                    React 18 + Vite + Tailwind (port 5174)
│       ├── App.jsx                   Path selector + layout + tab-status panel
│       ├── 📁 components/            RunPanel, CopyPanel, SharedImages, LiveLog
│       └── 📁 hooks/                 useWebSocket (auto-reconnect)
│
├── 📁 content/                       Reference notes from the manual listing
│   ├── APP_REQUIREMENTS.md           Seller's rules — SKU patterns, image reuse, variant image rules
│   └── TC_BT_40X60.md                Reusable brand-free copy for the PVC table cover
│
├── 📁 data/                          Gitignored
│   ├── 📁 paths/<id>/
│   │   ├── config.json               Vertical · brand · shared fields · variants
│   │   └── shared_images/            img2–img5 — reused for every listing on the path
│   ├── used_skus.json                SKU dedup ledger
│   ├── runs/                         Ephemeral per-run Front View images
│   └── .browser-profile/             Chromium profile = Flipkart session
│
└── 📄 .env / .env.example            Credentials (real .env is gitignored)
```

---

## 🛠️ Tech Stack

| Layer | Stack | Why |
|---|---|---|
| **Frontend** | React 18 · Vite · Tailwind CSS | Hot reload, near-zero config, Flipkart blue/yellow baked into Tailwind |
| **Backend** | Node 18 · Express · `ws` | Same-server WebSocket so the SPA can stream long-running automation logs |
| **Browser Automation** | Playwright (Chromium, headed) | Persistent profiles, real keyboard events for pill fields, `setInputFiles` for the shared image input |
| **AI** | `@google/generative-ai` · `gemini-2.5-flash-lite` | Generous free tier, JSON-mode output, one call per variant |
| **Storage** | Local JSON files | Zero database setup; per-user data stays on disk |
| **Process orchestration** | `concurrently` for `npm start` | Spawns Express + Vite in one command |

---

## 🔐 Auth & Login Flow

```
              First-ever run
                    │
                    ▼
       ┌─────────────────────────────┐
       │  launchPersistentContext()  │  → creates data/.browser-profile/
       └─────────────┬───────────────┘
                     ▼
        page.goto(seller.flipkart.com)
                     │
       Logged in? ◄──┴──► No
            │              │
            │              ▼
            │     Sign in from .env (waits for the panel,
            │     fills username → Next → password)
            │              │
            │              ▼  OTP or captcha?
            │     Hold for a manual login (up to 12 h)
            │              │
            └──────────────┤
                           ▼
                  Session cookies + LocalStorage
                  persisted in browser profile dir
                           │
              Next launch: skip login automatically
```

**Credentials first, seller second.** The panel is not a page of its own: `seller.flipkart.com` serves the marketing site with the sign-in form already in the DOM, hidden, and the header's Login button reveals it. The fields are addressed by name (`input[name="username"]`, `input[name="password"]`) and the panel's own action button by position — every button on that page is a `type="submit"` and the header owns the word "Login", so neither is any guide. The form is *waited for*, which is the whole trick: asking once whether it was visible meant giving up a second after a navigation that took 26, and every run in the logs printed "Could not find the login form" and asked the seller to type their password while the credentials sat in `.env`. An OTP or captcha still hands over to you. `node tools/check-login.mjs` drives the whole path against a copy of the real markup in `tools/seller-hub-fixture/`.

**Session reuse.** The Playwright context is cached in-process, so back-to-back runs share one browser and skip the login check entirely.

---

## 🧑‍🤝‍🧑 Roles & RBAC

**This is a single-user desktop tool.** No multi-tenant model, no role hierarchy, no auth middleware. The only "role" is the OS user running `npm start`.

**Why no RBAC?** The app runs locally and never accepts inbound network traffic — every Express route is bound to `localhost:3002`. Adding RBAC would be ceremony without benefit. Fork it for a team deployment and the auth layer slots in between the `cors`/`express.json` middleware and the route handlers.

Profiles (below) are **not** an auth boundary. They separate catalogues and accounts, not permissions — whoever is at the keyboard can switch between all three.

---

## 👪 Profiles — Three Sellers, One App

One copy of the app lists for three sellers, each with its own catalogue, its own storefront account, and its own details on the listing.

| Profile | Storefronts | Paths | Login in `.env` |
| --- | --- | --- | --- |
| `yatin-fabrico` | Flipkart · Shopsy · Meesho | 131 | `FLIPKART_*`, `MEESHO_EMAIL` / `MEESHO_PASSWORD` |
| `heena` | Meesho only | 131 (copied from `yatin-fabrico`) | `MEESHO_EMAIL_HEENA` / `MEESHO_PASSWORD_HEENA` |
| `deepa` | Meesho only | 0 — different products, added by hand | `MEESHO_EMAIL_DEEPA` / `MEESHO_PASSWORD_DEEPA` |

**Why two of them are Meesho-only.** Flipkart allows one seller account per machine, and this machine already has one. Meesho does not, so each profile signs in to Meesho with its own browser profile directory (`data/.meesho-profile`, `-heena`, `-deepa`) and its own stored session. The storefront row in the UI offers a profile only the storefronts it actually has — Flipkart and Shopsy are absent for the other two rather than present and failing at midnight.

**What a copied path is.** `tools/copy-catalogue.mjs` gives a profile its own independent copy of another's catalogue: config, reused photographs and per-variant overrides are copied as files, so a price or a photo changed on one leaves the other alone. Three things are deliberately *not* copied:

- **Manufacturer and packer details**, and the Flipkart brand — a listing naming the wrong manufacturer and address is both wrong and unpickable afterwards. Each profile supplies its own, and **a run is refused until it does**.
- **The archived flag is kept**, not cleared: a product out of stock for one seller is usually out of stock for the other.
- **Generated images are shared, not duplicated.** They are filed under the product's SKU prefix (`data/generated/TC_HN_BGF/`), not the path, so both profiles draw on the same pool. It is the same product whoever sells it, and those images cost money to make.

```bash
node tools/copy-catalogue.mjs --from yatin-fabrico --to heena          # dry run
node tools/copy-catalogue.mjs --from yatin-fabrico --to heena --write
```

**SKU codes are shared, not per-profile.** One ledger (`data/used_skus.json`) across all three, so a number allocated to Heena's listing is never handed to Yatin's. Same patterns, no collisions.

**Where it lives.** `src/server/profiles.js` is the registry (`listProfiles`, `resolveProfile`, `meeshoAccount`, `profileBlocker`, `sellerBlocker`, `applySeller`); `src/server/routes/profiles.js` serves it, reporting only whether each login is **present** in `.env`, never its value. Every path config carries a `profile` field, and a path cannot change hands — `PUT /api/paths/:id` preserves it, and a run whose body names a different profile than the path's is refused rather than listed into the wrong shop.

---

## 🧠 Application State — WS + Path Store

State is **lifted to `App.jsx`** and shared through two mechanisms:

```jsx
// App.jsx — state owned by App:
//   paths        — fetched on mount and after every mutation
//   selectedId   — chosen in the path dropdown
//   running      — set on run start, cleared by the 'run-finished' WS event

// useWebSocket() returns:
//   lines        — the rolling activity log (capped at 400)
//   events       — latest payload per event name ('tabs', 'run-finished', 'needs-attention')
```

**Why the socket carries events as well as log lines.** A run is a single long HTTP request that returns immediately; everything meaningful happens afterwards. Tab statuses, completion, and the needs-attention case all arrive as typed events so the UI can react structurally rather than by scraping log text. The socket auto-reconnects, so restarting the server mid-run doesn't leave a dead UI.

**Path store.** Paths live as plain JSON on disk (`data/paths/<id>/config.json`) and are read fresh on every API call — edit a config by hand and the next run picks it up without a restart.

---

## 📄 Pages

Single-screen app — everything the daily workflow needs is on one view.

| Region | Purpose |
|---|---|
| **Path header** | Which product template is loaded — vertical, brand, variant count |
| **Front View picker** | One slot per variant that needs its own image; variants that reuse the parent's photos are labelled and skipped |
| **Copy & SKU preview** | Allocates SKUs and generates copy *without* touching the browser, so it can be read before anything is written to Flipkart |
| **Run controls** | The QC opt-in and the run button, with readiness gating |
| **Sidebar** | Reused-image uploader, live activity log, per-tab status pulled off Flipkart's tab bar |

---

## 🧩 Components

| Component | Responsibility |
|---|---|
| `RunPanel` | Per-variant front-image upload, copy/SKU preview with expandable descriptions and keyword pills, QC opt-in, readiness-gated run button |
| `SharedImages` | Uploads slots 2–5 once per path, with a ready/missing badge |
| `LiveLog` | Colour-coded by message type, follows the newest line, `clear` button. A box per storefront once two are listing |
| `RunReport` | What the last stretch of listing did — every path of a queued batch, every storefront each was listed on, and the paths that never started, with the reason |
| `TroublePanel` | Everything that went wrong, including what the app put right by itself — with the screen as it stood |
| `ProfilePicker` / `ProfilePanel` | Whose shop is being listed, and whether that profile is ready to list at all |
| `App` | Path selection, run lifecycle, tab-status panel fed by the `tabs` WS event |

---

## 🤖 AI Copywriting

Copy is generated **once per variant and stored on the path** (`variant.copy` in
`config.json`). Runs read it back, so a listing — or a batch of fifty — makes **no
AI calls at all**.

```
POST /api/paths/:id/copy   { variantKey?, force? }  →  generates and saves
POST /api/run              →  reads variant.copy, refuses if it is missing
```

- **Why store it.** Regenerating every run costs a call per variant, lets a quota
  limit or an outage block a listing, and means two listings of the same product go
  out with different words. Generate deliberately, read it, then reuse it.
- **Per variant, not per path.** The prompt carries that variant's size and seating
  capacity, so the 60×90 six-seater carries its own size keywords.
- **Specs are derived, not written.** `buildSpecs()` builds the specification block
  from the variant's own field values and appends it to the description. An
  AI-written spec list can drift from the dropdown values actually submitted; a
  derived one cannot. Gemini is explicitly told not to write one.
- **Brand scrubbing runs twice.** Brand names are forbidden in the prompt, then
  stripped from the returned text with a word-boundary regex covering the seller's
  own brand and every marketplace name. Flipkart QC rejects brand mentions in these
  fields, and a prompt instruction alone is not a guarantee.
- **Fails loudly.** Incomplete output raises rather than saving an empty description.

### Shared client (`src/ai/client.js`)

```
callGeminiJSON(prompt, { temperature, log }) →
   • Model fallback chain (lite first for free-tier quota)
   • Retry on 429 with server-suggested delay
   • MODEL_NOT_ACCESSIBLE detection — auto-advances to next model
   • JSON-mode with defensive code-fence stripping
```

---

## 🧪 The Form Layer — Every Trap, Encoded

This is the part worth reading. Each rule below exists because the obvious approach silently produced wrong data on a real listing.

| Trap | What actually happens | How it's handled |
|---|---|---|
| **No save button** | Switching tabs *is* the save. A tab's `(filled/total)` counter and error badge stay stale until you leave it. | Every save is a tab transition followed by a read-back of the tab bar. |
| **Indexes drift** | Multi-value fields remove their `<input>` once they hold a value; whole fields vanish based on other answers (handling fees disappear when Shipping provider = Flipkart, Importer Details when Country of Origin = India). | Fields are found by visible label, stamped with a unique attribute, then driven by locator. Duplicate labels (two `Color` fields) are disambiguated by occurrence. |
| **Pill fields swallow text** | Dispatching `change` or `blur` commits the whole raw box as one pill — this once dumped a 1700-character description into Search Keywords as a single keyword. | Real `Enter` keypress per value, container re-clicked between values, `change`/`blur` never dispatched. |
| **Fake text boxes** | Many matrix columns that render as plain boxes are dropdowns. Writing to the inner input looks like it worked but the cell still reads "Select" and nothing submits. | Those columns go through the dropdown-button path, never the input. |
| **Grouped numerics clobber** | Package Length/Breadth/Height/Weight share one React state object; writing all four in one pass keeps only the last. | Written one at a time with a settle between each. |
| **The matrix drops values** | On the first save, Procurement SLA, Stock and all four package dimensions came back empty. | Every variant row is re-read after saving and repaired before the run proceeds. |
| **The window doesn't scroll** | `document.body.scrollHeight` is 0; the form scrolls inside `section[class*=ContentSection]`. | All scrolling targets that container. |
| **Images are sequential** | All five slots share one `#upload-image` input. Slot N+1 can't start until slot N's `POST /napi/scf/uploadImage` returns. | Each upload awaits its own response before the next begins. |
| **Generated title ≠ Model Name** | The customer-facing title is generated by Flipkart from the tagged attributes and can't be typed. "Generate Title" stays disabled until the Product Description tab has saved once. | Model Name is treated as a separate attribute; the title is left to Flipkart. |
| **Express SLA is in hours** | With Procurement type = express, the SLA field is hours, not days — the matrix renders it as "2 HR". | Documented on the seeded path so a 2-day intent isn't shipped as a 2-hour promise. |

---

## 🌙 Overnight Runs — Sleep & Outages

A batch of forty listings takes most of a night, and the two things that have actually
cut one short were not Flipkart's doing.

**The machine slept.** Driving a form with Playwright is not activity as far as the
Windows idle timer is concerned — no mouse, no keyboard — so a run froze mid-navigation
for 174 minutes one night and for 364 the next, each time carrying on normally
afterwards as though nothing had happened. Two things now:

- `src/host/awake.js` holds `ES_CONTINUOUS | ES_SYSTEM_REQUIRED` for as long as a run
  is active, the way a video player does. The screen is still allowed to go dark, and
  nothing is written to your power settings — the hold is a live request that dies with
  the process, orphan guard included. It cannot stop a lid close, a low-battery
  hibernate, or a power cut on a machine with no battery.
- `src/host/sleep.js` watches the clock, because a fifteen-second timer that comes back
  three hours late is the only trace a suspend leaves. A listing interrupted that way
  is built again rather than written off: the page it was half-way through has been
  sitting in a frozen browser since, and its dropdowns come back with every label
  blank — the real failure was `Option "Light Blue" not found for "Color". Available:
  / / / / /`.

**The Wi-Fi went down with the electricity.** `src/host/outage.js` tells a dead
connection apart from a page that disagrees with you, waits for the line to come back
rather than burning the remaining listings against a browser that cannot reach
Flipkart, and carries on the moment it can — a two-minute outage costs about two
minutes. The listing form is loaded up to four times, the sign-in page three, and every
outbound API call now has a timeout, because a socket orphaned by a dropped adapter
does not fail: it waits, and takes the night with it.

**"Aw, Snap! — Error code: Out of Memory".** Chromium runs each tab in a process of
its own and kills it when it runs out of memory, which it has done to this seller
several times — always overnight, once on listing one of fifty at midnight, again on
the second the next morning. A reload by hand fixed it every time, so the run does
that for itself now.

What used to happen was worse than the crash. A dead tab is not an offline tab, so
every remaining listing was tried against a page that could not answer, and the one
piece of recovery there was made it worse: it threw the whole browser away and tried
to launch a new one on a profile directory the old browser still had locked, which
fails with *"a Chromium window using the saved profile is already open"*.

The important thing about a renderer crash is what survives it — the browser, the
window, the profile, the signed-in session. Only the tab is gone.

| | |
|---|---|
| **Seen for what it is** | `pageCrashed()` in `src/host/outage.js` reads Playwright's half-dozen ways of saying it, and `interruptionReason()` returns *the browser tab crashed* — which puts it on the same footing as a sleeping machine or a dropped line: not the listing's fault, build it again |
| **Fixed by a new tab** | `src/browser/tab.js` opens one in the same window: no relaunch, no login, no profile lock. Seller Hub and Meesho both go through it |
| **Given room to recover** | Half a minute before the first retry, then three, then ten (`CRASH_BREATHERS_MS`) — the seller found that a reload straight away sometimes crashed again and a reload ten minutes later always worked, which is the dead tab's memory making its way back |
| **Four tries, not three** | Nothing about the listing was wrong, so a crash buys one more go than an ordinary failure |
| **Not waited on** | A crashed tab used to be given four goes at loading the form over two minutes before anyone looked at why; it now throws straight through to the recovery |
| **Headed off** | Between listings — where nothing is half-built — a tab over 70% of its JS heap, or twenty listings old, is swapped for a fresh one. The count matters as much as the reading: `performance.memory` sees JavaScript and not the five images a listing, their previews, the form or the variant matrix |

All three are stop-aware: a stop during an outage, or during the pause after a crash,
ends the run in seconds rather than at the end of the budget.

**The session signed out.** A session that expires at 1am stays expired however many
times a listing is rebuilt — and rebuilding is what used to happen: three goes at one
listing, give up, move to the next, three goes, give up. A night ended with four
images lost to it. An hour earlier and it would have been fifty.

The two storefronts need opposite things here, and the difference is the OTP:

- **Meesho** needs an email and a password and nothing else, both in `.env`. So the
  panel is signed back in on the spot and the run carries on — a twenty-second
  interruption. A person is only asked for when those credentials stop working.
- **Flipkart** ends its sign-in with an OTP to the seller's phone. Nothing the app
  can do gets past that, so it holds instead: nothing skipped, nothing counted as
  failed, the browser window sitting there, and the moment somebody signs in it
  carries on with the same listing. Up to twelve hours (`SIGNIN_WAIT_MS`), because
  the seller's answer to this is "I'll log in in the morning and have it running".

If nobody ever comes, the batch stops where it is and leaves the rest **unattempted**
rather than burned: a listing not attempted goes out tomorrow, one marked failed with
its SKU spent does not.

It is found by navigating to the dashboard after a failure rather than by reading the
error, because a sign-in wall throws whatever the step it interrupted would have
thrown — last night's said `locator.click: Timeout 30000ms exceeded`. The bar says
**Waiting for you to sign in** in amber while it holds, so a held run cannot be
mistaken for a working one at a glance.

**Nothing is happening.** A crash announces itself; a hang does not. The run is still
"running", the bar still says 7 of 50, and the browser is sitting on a form nobody is
filling in — which overnight is indistinguishable from work. Every line a lane says is
progress, so `src/host/stall.js` watches for the absence of them: fifteen minutes of
silence and the screen is photographed into the trouble log. It only watches. Nothing
is cancelled on the strength of a timer, because a run that is merely slow deserves to
finish and the app's own deliberate waits are long.

`node tools/check-outage.mjs` exercises all of it with no network — including a real
Chromium tab killed outright with `chrome://crash` and brought back. `node
tools/check-parallel.mjs` drives the batch loop through a crash mid-listing and proves
the other listings still go out.

---

## 🧾 The Trouble Log

The run log already says everything that went wrong, which is the problem: a night is
four thousand lines and the one that matters is somewhere in the middle. By morning the
seller knows only that listings are missing. A crashed tab at 1am that the app recovered
from leaves a ⚠ nobody will ever scroll back to — and the same crash happening every
night for a week looks like nothing at all.

So every interruption is written down a second time, in a panel beside the log.

| | |
|---|---|
| **What it was** | A crashed tab, a sleeping machine, a dropped line, a session that signed out, a listing Meesho refused, a storefront that could not start, a run that stopped getting anywhere |
| **Where** | Which storefront, which listing of how many, which path, which seller |
| **A picture** | The screen as it stood. "Length is required" means nothing six hours later; a photograph of the form means everything. A dead tab cannot be photographed, and the entry says so rather than pretending |
| **The lines around it** | The last dozen log lines, kept with the entry, so it still reads six weeks on |
| **How it turned out** | *fixed itself* — the run got past it, counted but not a job to do. *gave up* — that listing was lost, and this is the list to work from in the morning |

Each entry can be ticked off ("Looked at it") or forgotten. It survives a restart: the
journal is `data/trouble/journal.json` with the pictures beside it, gitignored like the
run logs — these are screenshots of a signed-in Seller Hub. The last 200 entries are
kept, and the newest 60 keep their pictures.

The panel appears only when there is something in it, and updates as entries are
written rather than on refresh. The pictures are served one id at a time
(`/api/trouble/:id/shot`), never as a directory.

---

## 🛣️ Two Storefronts at Once

A run lists on every storefront that was picked. It used to do them strictly one
after another: a hundred images on Flipkart and Meesho meant a hundred listings,
then a hundred more — around two hours of waiting for the second one to start.

The storefronts are now grouped by **which browser they need**, and the groups run
at the same time:

| Lane | Storefronts | Why |
|---|---|---|
| Seller Hub | Flipkart, then Shopsy | One account, one signed-in profile directory (`data/.browser-profile`). Shopsy is a partner switch *inside* that session, so the two cannot be open at once — a second Chromium on the same profile cannot even start, and the sign-in is OTP-gated |
| Meesho | Meesho | A different account in its own profile (`data/.meesho-profile`, `-heena`, `-deepa`) with its own window — nothing to say to the other one |

So Flipkart ∥ Meesho is two windows working at the same time, and a run takes the
longer of the two rather than their sum. Flipkart → Shopsy still take turns inside
their lane.

**And the queue is per browser.** Two paths queued for both storefronts used to be
four batches in a fixed order: both browsers on path one, then both idle until the
slower one finished, then both on path two. Meesho is usually the quicker, so it
spent much of every night watching Flipkart work. Each browser now walks the queue
on its own and takes the next job that wants it — Meesho starts path two while
Flipkart is still on path one, and a job only leaves the queue once every browser
it asked for has had it. The Queue panel says where each one has got to
(`Meesho: done` · `Flipkart / Shopsy: listing now`), and the progress card shows
each browser's own path name once the two diverge.

**What had to change underneath.**

- **The SKU ledger.** `allocateSku` reads `data/used_skus.json`, picks a number and
  writes the file back, with awaits in between. Two lanes allocating at the same
  moment interleave those steps: both read the same ledger, and the second write
  loses the first's number — which is then free to be handed out twice, and
  Flipkart refuses a duplicate SKU. Allocation is now serialised behind a promise
  chain, so the lanes queue for it.
- **The progress on the page.** One pair of counters could only ever describe
  whichever storefront spoke last. Every event now carries its storefront, the
  server keeps a row per lane (`runStatus().lanes`), and the overall figure is the
  sum of them. The page shows a bar per storefront while two are going.
- **The log.** Interleaved lines are unreadable without knowing who is talking, so
  each line carries its storefront while more than one browser is listing — asked
  as the line is written, not once at the start, because two browsers on different
  paths are two separate single-lane runs sharing one log: `[flipkart]` in
  `data/runs/log-<date>.txt`. On the page a tag was never going to be enough to
  read a night of two batches counting *"listing 7/30"* past each other, so once a
  second storefront speaks the Activity panel gives each one a box of its own,
  scrolling on its own, with the lines nobody owns (the queue, the keep-awake
  hold, a connection coming back) in a short box underneath. A quiet night with
  one browser reads exactly as it did: one column, one scrollbar.
- **Keeping up with the end of the log.** Each box follows its own newest line,
  and stops following the moment you scroll up to read something — the next line
  no longer yanks you back down, and the other boxes carry on regardless. Where it
  is sitting is measured during the render, while the page still holds the
  previous lines, because asking afterwards races the lines arriving: the pin
  fires, the browser queues the scroll event, two more lines land before it is
  delivered, and the handler decides you must have scrolled away. That stranded
  the Flipkart column a thousand pixels behind itself for the rest of a run.
- **Whose bar is whose.** Each run stamps its bars with a `runId`, because
  clearing "the Meesho bar" when a run ends wiped a bar that by then belonged to
  the next path. The morning report, equally, is one row per path with every
  storefront under it — not the same path twice with half the storefronts each.
- **The keep-awake hold** is held across hand-offs. Releasing it the moment the
  last lane went quiet printed *"the machine can sleep again"* between every path
  and handed Windows a window it does not need; it now waits ten seconds for the
  queue to pick up.
- **Failure and Stop.** The lanes are awaited with `allSettled`: Flipkart wanting an
  OTP at midnight ends its own lane and leaves Meesho listing. Each storefront also
  reports its own row even when it could not start, so the morning's report never
  silently omits one. Stop still ends both at their next step.

- **The two browsers do not cold-start together.** Measured here: Flipkart alone
  was signed in 7s after launch; launched alongside Meesho it printed *"Seller Hub
  came up blank — the connection looks down"* and took 14–19s. It recovered both
  times — that retry is what it is for — but the second lane now waits
  `LANE_STAGGER_MS` (4s, `LANE_STAGGER_MS=0` to disable) before opening its
  browser, and both come up at their solo speed.

**Checking it.**

| Check | What it covers |
|---|---|
| `node tools/check-parallel.mjs` | 32 checks. Drives the real run route with the browser, the Meesho batch and the path store swapped for fixtures: the lanes overlap, Flipkart and Shopsy do not, the stagger is applied, a dead lane leaves the other listing, Stop ends both cleanly, and sixty concurrent SKU allocations all reach the ledger |
| `node tools/check-two-browsers.mjs` | The part fixtures cannot answer: opens the real Flipkart and Meesho sessions at once, reports where each landed, closes them. Lists nothing, fills nothing, submits nothing |
| `node tools/check-queue-lanes.mjs` | 17 checks, on the real queue and the real run route: a browser that finishes early starts the next path instead of waiting, a one-storefront job does not wait for the other browser, the queue shows where each browser has got to, the night is called over exactly once, and a Stop mid-hand-off is heard |
| `PORT=5181 node tools/parallel-fixture/server.mjs` | The real server — real routes, real queue, real socket — with the browser taken out, so a real `POST /api/run` can be watched on the page without listing anything. Run it from a scratch directory. `MEESHO_FIXTURE_PACE` and `HUB_FIXTURE_PACE` slow the fixtures to something watchable |

> Two Chromium windows means roughly twice the memory of one run. It is comfortable
> on this machine; if it ever is not, picking one storefront at a time is still a
> run that behaves exactly as before.

---

## 🪝 Hooks & Utilities

| Util | Purpose |
|---|---|
| `useWebSocket()` | Auto-reconnecting WS subscriber. Returns `{ lines, events, clear }`; separates typed events from log lines |
| `rowFor(page, label, occurrence)` | Finds a field by its visible label (mandatory `*` stripped), stamps it, returns a Playwright locator |
| `setPills(page, label, values)` | Pill-field writer — click container, type, real Enter, repeat; never fires `change`/`blur` |
| `pick` / `pickMulti` | Single and multi-select dropdown pickers; `pickMulti` closes with Escape since multi-selects stay open |
| `saveAndInspect(page, tab)` | Bounce to another tab and back, then return every tab's `filled/total` and error count |
| `readErrors(page)` | Scrapes the inline validation messages currently rendered on a tab |
| `allocateSku(pattern)` | Fills `{X}` with an unused 5-digit number, checked against the persistent ledger |
| `repairVariantRow(page, i, v)` | Re-enters the known-flaky matrix cells that came back empty after a save |
| `variantNeedsImage(variant)` | The Colour / Pack-of vs Seating-Capacity image rule, enforced server-side as well as in the UI |

---

## 🛤️ End-to-End Flow

### Preparing a path (once per product)

```
Edit data/paths/<id>/config.json  (or PUT /api/paths/:id)
      ↓
Vertical · brand · SKU pattern · shared field values · variant list
      ↓
Upload slots 2–5 once  →  POST /api/paths/:id/images
      ↓
Generate the copy once →  POST /api/paths/:id/copy
      ↓
Path shows "ready" in the UI
```

### Running listings (daily use)

```
Select 1–50 Front View images → POST /api/uploads/front
   • each measured, anything under 1100px upscaled to 1200px
      ↓
Preview  →  POST /api/run/preview
   • allocates a rule-based SKU per variant (Model Number mirrors it)
   • reads the stored copy — no AI call, no browser
      ↓
Run  →  POST /api/run   (returns immediately; progress over WS)
      ↓
Chromium opens / reuses session → already signed in
      ↓
for each Front View image:
   • fresh SKUs allocated for this listing
   • selectVertical → selectBrand → 5 images in order
   • Price/Stock → Product Description → Additional Description
        (each tab switch saves the previous one)
   • for each extra variant: addVariant on its axis, fill its matrix row
   • save the matrix, re-read every row, repair anything Flipkart dropped
   • verifyReady() → broadcast tab statuses
   • sendToQc off → leave a validated draft ;  on → submit and confirm the banner
   • a failure here is logged and the batch continues with the next image
      ↓
broadcast run-finished { done: [skus], failed: [{ index, error }] }
```

---

## ⚠️ Known Limitations

| Area | Limitation | Mitigation / Roadmap |
|---|---|---|
| **Replay not yet run live** | The form mechanics were validated by driving a real listing to QC by hand, but the Playwright executor has not yet completed an unattended end-to-end run against Flipkart. | Run the first one with *Send to QC* off and watch it. Every step is logged over WS. |
| **Per-variant image upload** | Colour / Pack-of variants have their own image strip on the Variant tab. The run collects and validates those images but currently uploads only the parent's. | Seating-Capacity paths are unaffected. Wiring the variant strip is the next task on the roadmap. |
| **Batching excludes image-bearing variants** | A Colour / Pack-of variant needs a photo that cannot vary across a batch, so paths with one are limited to a single listing per run. | Enforced server-side with a clear message rather than silently reusing one photo for every listing. |
| **One vertical proven** | Only Table Cover has been driven end to end. Other verticals have different mandatory attributes on the Product Description tab. | The field primitives are generic; `listing.js` names Table Cover's fields explicitly and would need a per-vertical map. |
| **No path editor in the UI** | Paths are edited as JSON on disk or via the API. | Roadmap — the Meesho lister's PathConfig screen is the model. |
| **Selector fragility** | Image-slot clicking and the form panel rely on class-prefix selectors from Flipkart's styled-components build, which change on redeploys. | Label-based addressing covers most of the form; the class-prefix selectors are isolated to a handful of constants at the top of `form.js`. |
| **Single-user, local only** | No multi-tenant deployment, no team paths, no cloud sync. | Intentional — keeps photos and the seller session on-device. |
| **Browser stays open after a run** | The persistent context is reused, so Chromium stays up between runs. | Intended behaviour for reviewing drafts; a close button is on the roadmap. |
| **English-only AI copy** | Gemini prompts request Indian English — no Hindi or regional variants yet. | Roadmap: locale-aware prompt templates. |

---

## 🗺️ Roadmap

- [ ] **Per-variant image upload** — drive the Variant tab's own image strip for Colour and Pack-of variants.
- [ ] **Per-vertical field maps** — declare each vertical's mandatory attributes as data so new categories don't need code.
- [ ] **In-app path editor** — create and edit paths without touching JSON.
- [ ] **QC outcome tracking** — poll Listings-in-Progress and surface rejections against the listing that caused them.
- [ ] **AI-assisted selector recovery** — port the Meesho lister's self-healing navigator so class-prefix changes heal themselves.
- [ ] **MCP server wrapper** — expose run/preview as MCP tools so an agent can drive listings directly.

---

## 🤝 Contributing

**Open to collaborators.** Pull requests, issues, and feature ideas are welcome.

If you'd like to contribute:

1. **Fork** the repo and create a feature branch (`git checkout -b feat/your-idea`).
2. **Check the build and the offline pieces** before pushing — neither needs a Flipkart account:
   ```bash
   npm run build                   # client builds clean
   node src/server/index.js        # boots, seeds the demo path, serves /api/health
   ```
3. **Open a PR** describing what you built, why, and what trade-offs you considered.

**Especially keen on contributions in:**
- Per-vertical field maps for categories beyond Table Cover.
- Driving the Variant tab's per-variant image strip.
- Selector-recovery strategies for styled-components class churn.
- MCP / agent integration so this can be driven by external LLMs.

**Have an idea but don't want to code it?** Open an issue with the use case and a screenshot. Concrete user stories > clever code.

---

## 📜 License

[PolyForm Noncommercial License 1.0.0](LICENSE.md) — **free for any noncommercial use**: personal projects, learning, hobby use, research, and nonprofit/educational/government use. Fork it, modify it, share it.

**Commercial use is not permitted** under this license — you can't use it in a business to make or save money, ship it inside a paid product, or run it for an enterprise without a separate commercial license. Want to use it commercially? [Reach out](mailto:yatinbhalla42@gmail.com).

(And don't sue me when Flipkart changes their UI — the software is provided "as is".)

---

## 👤 Author

**Yatin Bhalla** · Product Manager & AI Builder

[![LinkedIn](https://img.shields.io/badge/LinkedIn-Yatin%20Bhalla-0A66C2?logo=linkedin&logoColor=white)](https://linkedin.com/in/yatinbhalla42)
[![Gmail](https://img.shields.io/badge/Gmail-yatinbhalla42%40gmail.com-EA4335?logo=gmail&logoColor=white)](mailto:yatinbhalla42@gmail.com)
[![X](https://img.shields.io/badge/X-@yatinbhalla42-000000?logo=x&logoColor=white)](https://x.com/yatinbhalla42)

<sub>If this project saved you time, a ⭐ on the repo makes my day. If it didn't — tell me why, and I'll fix it.</sub>
