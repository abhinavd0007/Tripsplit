# 🧭 TripSplit

> **GDG IIT Patna × Hack2Skill — Collaborative Group Trip Planner with Multi-Stop Routes, Live Road Maps, and Optimal Expense Settlement**

**Live Application:** https://tripsplit-livid-one.vercel.app
**GitHub Repository:** https://github.com/abhinavd0007/Tripsplit

TripSplit is a real-time, collaborative multi-user travel workspace engineered to eliminate the chaos of group trips. Instead of juggling fragmented WhatsApp threads for itineraries, spreadsheet notes for shared bills, and manual calculators for late joiners or circular debts, TripSplit unifies multi-stop OSRM road route mapping, date-aware expense tracking, visual analytics, and deterministic Bitmask DP optimal debt settlement (for up to 16 non-zero balances) in a single responsive web application.

---

## Table of Contents

1. [Overview & Why TripSplit Stands Out](#1-overview--why-tripsplit-stands-out)
2. [Evaluator Demo Guide (Isolated Sandbox Architecture)](#2-evaluator-demo-guide-isolated-sandbox-architecture)
3. [Core Features Implemented](#3-core-features-implemented)
4. [Extra Features Implemented (Beyond Minimum)](#4-extra-features-implemented-beyond-minimum)
5. [Accessibility](#5-accessibility)
6. [Edge Cases Handled](#6-edge-cases-handled)
7. [How the Financial & Sync Logic Works](#7-how-the-financial--sync-logic-works)
8. [Architecture Notes](#8-architecture-notes)
9. [Tech Stack & Open-Source Libraries](#9-tech-stack--open-source-libraries)
10. [Local Setup, Testing & Environment Variables](#10-local-setup-testing--environment-variables)
11. [Deploying to Vercel](#11-deploying-to-vercel)
12. [Screenshots](#12-screenshots)
13. [Security, Firestore Rules & Deterministic Money Guarantee](#13-security-firestore-rules--deterministic-money-guarantee)

---

## 1. Overview & Why TripSplit Stands Out

- **Frictionless Landing & Auth Gate:** Supports one-click **Google OAuth**, instant **Guest Mode** (Firebase Anonymous Auth), deep-link invite joining (`?join=CODE`), and a one-click **Evaluator Demo**.
- **🗺️ Route & Live Road Map Workspace:** An interactive multi-stop itinerary editor paired side-by-side with a keyless **Leaflet + OpenStreetMap + OSRM** road route map. Add, insert mid-route, edit, delete, or reorder stops (`↑`/`↓`), switch per-leg travel modes (`Car/Cab`, `Bus`, `Train`, `Flight`, `Bike`, `Walk`), and view road geometry, distance (`km`), driving-based leg ETAs, and average transport cost per km.
- **💸 Visual Date-Aware Expense Ledger:** A live total spend banner, multi-segment category progress bar, member contribution chips, category icon badges, **Equal** and **Exact** split modes, fixed/pre-booked cost flags, and automatic temporal eligibility filtering (`joined` and `left` dates).
- **📊 Insights & Optimal Settlement Engine:** Total and per-person spend, an **SVG category donut chart**, a **day-wise vertical spending bar chart**, **Paid vs. Share** progress bars with click-to-audit per-member ledger breakdowns ("Why do I owe this?"), a **Bitmask DP optimal settlement plan** (provably minimal for up to 16 non-zero balances, with greedy fallback beyond 16), one-click **Pay via UPI** deep links (`upi://pay`), real-time **Mark paid** sync, clipboard summary copy, and CSV export.

---

## 2. Evaluator Demo Guide (Isolated Sandbox Architecture)

1. Open `https://tripsplit-livid-one.vercel.app` and click **`Evaluator demo: sample Rajasthan trip`** on the landing card (or **`Load demo trip`** from the dashboard).
2. You are immediately signed in as the **Trip Admin** inside a live Firestore workspace pre-populated with 5 stops (`Delhi → Jaipur → Ajmer → Pushkar → Udaipur`) and 5 expenses spanning Day 1 to Day 5.
3. Open **Expenses** to verify how Day 1–3 expenses automatically exclude late joiner **Neha** (`joined: 2026-12-04`), while Day 4–5 expenses split across all 4 travellers.
4. Click **`Copy link`** in the top-right header and open the `?join=CODE` URL in an Incognito window to test live multi-user sync.

### Isolated Per-Evaluator Persistence & 7-Day TTL Cleanup

Every click on **Evaluator demo** commits an isolated 6-character trip code via an atomic `writeBatch`, with a Firestore `Timestamp` `expiresAt` (+7 days) attached to the trip and its subcollections. A Firestore TTL policy on the `expiresAt` field then cleans up expired demo sandboxes automatically, without cross-judge collisions.

---

## 3. Core Features Implemented

### 1. Trip & Group Management

- **Create Trips:** Configure trip name, origin, destination, start/end dates, and any ISO base currency (`INR`, `USD`, `EUR`, `GBP`, `JPY`, …).
- **Shareable Invite Links & Codes:** Generates a unique 6-character join code and deep link (`/?join=CODE`).
- **Unclaimed Member Profiles (`uids/{uid}` Mapping):** Trip Admins can pre-add teammates before they sign in; when a teammate joins and claims their member ID, `trips/{id}/uids/{uid}` links their auth UID to the existing `memberId` without altering any historical expense split IDs.
- **Member Exit / Early Leaver Controls:** Trip Admins can mark any member as left (`Mark left`) or reactivate them (`Re-activate`), excluding them from expenses dated after their exit while preserving prior balances.
- **Database-Enforced Role Permissions (`firestore.rules`):** Enforces `Trip Admin` vs. `Member` rules at the Firestore layer.

### 2. Multi-Stop Route Planning

- **Unlimited Intermediate Stops & Mid-Route Insertion:** Insert stops directly between any two existing legs, reorder adjacent stops (`↑` / `↓`), edit details, or delete intermediate stops.
- **All 6 Travel Modes:** A per-leg selector supporting **Car / Cab**, **Bus**, **Train**, **Flight**, **Bike** and **Walk**, paired with OSRM road geometry, leg distance (`km`) and driving-profile ETA estimates.
- **Rich Stop Metadata:** Planned arrival/departure date-times, duration of stay, and notes.

### 3. Expense Tracking & Splitting

- **Dual Split Modes:** **Equal Split** (with deterministic integer remainder distribution) and **Exact Split** (with a live allocation counter and strict sum validation).
- **Fixed / Pre-Booked Cost Tagging:** Tag advance bookings (`fixed`) and filter them in one click.
- **Date-Aware Eligibility + Admin Override:** Excludes late joiners (`date < joined`) and early leavers (`date > left`) for standard members, while granting Trip Admins override capability for shared pre-bookings.

### 4. Live Balances, Per-Member Audit & End-of-Trip Analysis

- **Click-to-Audit Ledger ("Why do I owe this?"):** Selecting any member's card opens an itemised breakdown of every expense they paid and their exact share of every group expense they participated in.
- **Optimal Settlement + UPI + Synced Payment Status:** Computes the minimum-transfer settlement plan (provably minimal via Bitmask DP for *N* ≤ 16 non-zero balances), provides direct `upi://pay` links for `INR` trips, and syncs **Mark paid** status across all devices in real time.
- **Trip Finalisation & Deletion:** Admins can lock edits (`Close trip & finalise`), reopen (`Reopen trip`), or permanently purge a trip (`Delete trip`).

---

## 4. Extra Features Implemented (Beyond Minimum)

1. **Google OAuth & Instant Guest Authentication:** `signInWithPopup` Google login alongside zero-friction `signInAnonymously` Guest mode.
2. **OSRM Road Routing & Keyless Map (Leaflet + OpenStreetMap):** Real road polylines, leg distances (`km`), driving ETAs and average transport cost per km, with an offline Haversine fallback, a built-in coordinate table for common cities, a `localStorage` geocode cache, and zero API keys.
3. **Pure-SVG Visual Analytics Suite:** A lightweight SVG donut chart, a day-wise vertical bar chart, a multi-segment category spend bar, and paid-vs-share progress bars.
4. **UPI Deep Links & Live Synced Mark-as-Paid:** One-tap `upi://pay` payment launch for INR settlements, with Firestore-backed `paidTransfers` status.
5. **One-Click Summary Copy & CSV Export:** Copy a formatted settlement message, or download all trip expenses as a UTF-8 `.csv` that opens cleanly in Excel.

---

## 5. Accessibility

TripSplit targets **WCAG 2.1 AA**. Accessibility is treated as part of the build, not a retrofit — `npm run lint` runs the `jsx-a11y` rule set and the project is kept at zero violations.

### Structure and semantics

- A skip link to `#main`, a single `<main>` landmark, `<section>` elements with `aria-labelledby`, and a heading order that never skips a level.
- The itinerary is an ordered list; expenses, members and transfers are unordered lists. Styled lists carry an explicit `role="list"` because `list-style: none` strips list semantics in Safari/VoiceOver.
- `document.title` tracks the open trip, satisfying WCAG 2.4.2 in a single-page app.

### Keyboard and focus

- The tab bar implements the full WAI-ARIA tabs pattern: `aria-controls`, a real `tabpanel`, roving `tabindex`, and arrow / `Home` / `End` navigation.
- Dialogs use the native `<dialog>` element opened with `showModal()`, so the browser supplies the focus trap, `Escape` handling, background inertness and focus restoration. A non-`<dialog>` fallback keeps older browsers usable.
- A visible 3px focus ring on every interactive element; all controls meet the 24×24 CSS-pixel target minimum.

### Non-visual equivalents

- Every form control has a real `<label>`; participant pickers are grouped in a `<fieldset>` with a `<legend>`; validation errors use `role="alert"` and are wired to the dialog via `aria-describedby`.
- Charts are not the only source of their data. The donut's legend lists every category, share and amount as text; the day chart is mirrored by a screen-reader list; progress bars are `aria-hidden` because the same figures sit beside them as text.
- Copy-to-clipboard results are announced through an `output` live region rather than by mutating button text, and a failed clipboard write says so instead of claiming success.
- Decorative emoji and avatar initials are `aria-hidden`; repeated controls ("Edit", "Delete", "Mark paid") carry name-specific `aria-label`s.

### Colour and motion

- The palette is built from tokens with measured ratios: brand fills carry white text at 5.2:1, brand text sits at 5.5:1 or better on tinted backgrounds, and form-control borders clear the 3:1 non-text requirement of WCAG 1.4.11.
- No information is conveyed by colour alone — balances read "owes ₹1,200" / "is owed ₹1,200", and the exact-split counter states how far off the total it is.
- Full `prefers-reduced-motion` and `forced-colors` support; light and dark themes are both token-driven.

---

## 6. Edge Cases Handled

### Financial & split math edge cases

| Scenario | Example case | Implemented behaviour | Verified by |
| :--- | :--- | :--- | :--- |
| **Uneven / indivisible splits** | Splitting `₹100.00` (10,000 paise) equally among 3 members | Base share ⌊10000/3⌋ = 3333 paise; the remaining 1 paisa is assigned deterministically to the first sorted participant (`₹33.34`, `₹33.33`, `₹33.33`) | `src/finance.test.js` |
| **Exhaustive remainder sweep** | Every amount × party-size combination in a grid | Shares always re-sum to the exact total and never differ by more than one minor unit | `src/finance.test.js` |
| **Zero-sum balance conservation** | Multiple equal and exact splits across 4+ members | Aggregate `paid - consumed` across all members always equals `0` paise | `src/finance.test.js` |
| **Independent zero-sum subgroups** | Subgroup `{A, B}` nets to `0` and `{C, D, E}` nets to `0` | Bitmask DP (`settleGroups`) splits them into 2 disjoint subgroups requiring `3` transfers instead of greedy's `4` | `src/finance.test.js` |
| **Above the DP cap** | 17 non-zero balances | `settleGroups` returns `null`, `settle` falls back to greedy, and no DP saving is claimed | `src/finance.test.js` |
| **Payer included vs. excluded** | Aman pays `₹3,000` (included) and `₹2,000` (excluded) | `net = paid - consumed` offsets Aman's own share when included and credits the full amount when excluded | `src/finance.test.js` |
| **Circular debts (A → B → C → A)** | A owes B `₹500`, B owes C `₹500`, C owes A `₹500` | Net balances cancel to `0` for all three; outputs `0` transfers | `src/finance.test.js` |
| **Duplicate participants** | The same member listed twice on one expense | De-duplicated before splitting, so no one is charged twice | `src/finance.test.js` |
| **Removed member in an old split** | An expense references an id that is no longer a member | Ignored without throwing; remaining balances stay correct | `src/finance.test.js` |
| **Exact split sum mismatch** | Exact shares sum to `₹950` on a `₹1,000` bill | A live counter states the shortfall in words and colour and blocks saving until `sum === total` | `src/App.jsx` |

### Membership, route, network & security edge cases

| Scenario | Example case | Implemented behaviour | Implemented in |
| :--- | :--- | :--- | :--- |
| **Mid-trip late joiner / early leaver** | Neha joins Dec 4; Karan leaves Dec 3 | `eligible(m, d)` filters participants by `joined` and `left` dates | `src/finance.js` |
| **Unclaimed member claim** | A new user claims a pre-added member ID | Maps `trips/{id}/uids/{uid} → memberId` without changing `memberId`, preserving all historical expense splits | `firestore.rules`, `src/App.jsx` |
| **Stale snapshot after switching trips** | A Firestore snapshot for trip A lands after the user opens trip B | Every state patch is stamped with its trip code and reads as empty unless it matches the open trip | `src/App.jsx` |
| **Concurrent deletion while editing** | Another member deletes a stop whose dialog is open | The dialog detects the missing document and closes instead of writing a ghost record | `src/App.jsx` |
| **OSRM unreachable** | Routing service down or rate-limiting | Falls back to great-circle distance at an average road speed and labels the figure "straight-line" | `src/RouteMap.jsx` |
| **Nominatim rate limits** | Many new city names at once | A built-in coordinate table and `localStorage` cache answer most lookups; the rest are throttled to the policy limit of one request per second | `src/RouteMap.jsx` |
| **Clipboard denied** | Browser blocks clipboard access | The button reports "Copy failed" rather than falsely confirming | `src/App.jsx` |
| **Privilege escalation prevention** | A joiner tries writing `role: 'admin'` | Blocked by `firestore.rules` (`role == 'member'` enforced for self-joins; `affectedKeys().hasOnly(['uid', 'upi'])` on claim) | `firestore.rules` |
| **Trip enumeration prevention** | An attacker queries `collection(db, 'trips')` | Blocked by `allow list: if false;` | `firestore.rules` |
| **Closed trip tampering** | A client writes an expense after the trip is closed | Blocked at the database layer via `isOpen(tripId)` | `firestore.rules` |

---

## 7. How the Financial & Sync Logic Works

- **Temporal eligibility (`eligible(m, d)`):** checks `d >= m.joined` and `d <= m.left`.
- **Deterministic integer rounding (`splitOf(e)`):** stores all currency values in integer minor units (`Math.round(amount * 100)`) and distributes the `amt % n` remainder one unit at a time across sorted participant IDs.
- **Bitmask DP optimal settlement (`settleGroups` + `greedySettle`):** uses *O(N · 2^N)* bitmask dynamic programming over all non-zero net balances (for *N* ≤ 16, falling back to greedy beyond that) to partition participants into the maximum number of disjoint zero-sum subgroups *K*, guaranteeing the true mathematical minimum of *N − K* transfers.

---

## 8. Architecture Notes

- **Every screen is a module-scope component.** Tabs and dialogs read shared trip state through a React context rather than being defined inside `App()`. A component defined inside another gets a new function identity on every render, which makes React unmount and remount the whole subtree instead of updating it — that destroys local state, replays animations, and previously drove the Leaflet map into a re-initialisation loop.
- **Effects synchronise with external systems only.** Trip state resets are derived during render by stamping each snapshot with its trip code, rather than by writing state inside an effect.
- **One stylesheet, not a runtime string.** All CSS lives in `src/index.css`, so Vite minifies it, hashes it and lets the browser cache it separately from the JavaScript.
- **Vendor chunks are split.** React, Firebase and Leaflet change on different schedules from the app, so they build to separate chunks and survive deploys in the browser cache.

---

## 9. Tech Stack & Open-Source Libraries

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Framework** | React 19, Vite 6 | Fast reactive UI and optimised production bundles |
| **Maps & routing** | `leaflet`, OpenStreetMap, OSRM, Nominatim | Keyless interactive map, road geometry, leg distance/ETA and geocoding |
| **Database & security** | Firebase Cloud Firestore + `firestore.rules` | Real-time `onSnapshot` sync, atomic `writeBatch` creation, RBAC and TTL cleanup |
| **Authentication** | Firebase Auth | Google OAuth (`signInWithPopup`) + anonymous guest auth (`signInAnonymously`) |
| **Linting** | `oxlint` with the `react` and `jsx-a11y` plugins | Hook-rule and accessibility checks on every run |
| **Testing & CI** | Node test runner (`node --test`), GitHub Actions | Automated unit tests and build verification on every push |
| **Hosting** | Vercel | Continuous Git-integrated deployment |

---

## 10. Local Setup, Testing & Environment Variables

### 1. Clone & install

```bash
git clone https://github.com/abhinavd0007/Tripsplit.git
cd Tripsplit
npm install
cp .env.example .env
```

### 2. Environment variables (`.env.example`)

| Variable | Required | Visibility | Purpose |
| :--- | :--- | :--- | :--- |
| `VITE_FIREBASE_API_KEY` | Yes | Public | Firebase web API key |
| `VITE_FIREBASE_AUTH_DOMAIN` | Yes | Public | Firebase Auth domain (`<project>.firebaseapp.com`) |
| `VITE_FIREBASE_PROJECT_ID` | Yes | Public | Firebase Cloud Firestore project ID |
| `VITE_FIREBASE_APP_ID` | Yes | Public | Firebase web app ID |

A Firebase **web** config is public by design — it ships inside every client bundle and identifies the project rather than authenticating it. Access control lives in `firestore.rules` and in **Authentication → Authorized domains**, never in these values. `.env` is gitignored regardless; only `.env.example` is committed.

### 3. Run the checks and the dev server

```bash
npm run lint     # oxlint: react hook rules + jsx-a11y, zero violations expected
npm test         # 10 unit tests (rounding, zero-sum, Bitmask DP, greedy fallback, circular debt, eligibility)
npm run build    # verifies a clean production bundle
npm run check    # all three, in order
npm run dev      # Vite dev server at http://localhost:5173
```

---

## 11. Deploying to Vercel

1. Push the repository to GitHub (`.env` is gitignored; only `.env.example` is committed).
2. Import the repository at `https://vercel.com/new` and add the four `VITE_FIREBASE_*` environment variables.
3. Publish `firestore.rules` in **Firebase Console → Firestore Database → Rules**, enable a TTL policy on `expiresAt` for demo cleanup, and add your Vercel domain under **Authentication → Settings → Authorized domains**.

---

## 12. Screenshots

### Landing & Google / guest auth gate

![TripSplit landing page with Google and guest sign-in options](public/screenshots/home.png)

### Multi-stop route planner & live interactive map

![Itinerary editor beside a Leaflet map showing the plotted road route](public/screenshots/route.png)

### Visual date-aware expense ledger

![Expense list with category badges, split chips and a spend breakdown bar](public/screenshots/expenses.png)

### End-of-trip insights & optimal settlement

![Donut and day charts above the minimised settlement plan](public/screenshots/settle.png)

---

## 13. Security, Firestore Rules & Deterministic Money Guarantee

- **Database-enforced access control (`firestore.rules`):** prevents listing trips (`allow list: if false`), validates `createdBy` on trip creation, locks self-joins to `role == 'member'`, isolates member ID claims via `trips/{id}/uids/{uid}`, and enforces closed-trip read-only locks at the database layer.
- **Server-side amount validation:** expense writes are rejected unless `amt` is a positive integer, so no client can push a floating-point or negative amount into the ledger.
- **100% deterministic financial math:** every split, integer remainder, running balance and Bitmask DP transfer is computed deterministically in integer minor units (`src/finance.js`) and verified by automated unit tests (`src/finance.test.js`).
- **No HTML injection on the map:** Leaflet popups are built with `document.createElement` and `textContent`, never an HTML string, so a stop named with markup renders as text.