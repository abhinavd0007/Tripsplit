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
5. [Edge Cases Handled](#5-edge-cases-handled)
6. [How the Financial & Sync Logic Works](#6-how-the-financial--sync-logic-works)
7. [Tech Stack & Open-Source Libraries](#7-tech-stack--open-source-libraries)
8. [Local Setup, Testing & Environment Variables](#8-local-setup-testing--environment-variables)
9. [Deploying to Vercel](#9-deploying-to-vercel)
10. [Screenshots](#10-screenshots)
11. [Security, Firestore Rules & Deterministic Money Guarantee](#11-security-firestore-rules--deterministic-money-guarantee)

---

## 1. Overview & Why TripSplit Stands Out

- **Frictionless Landing & Auth Gate:** Supports one-click **Google OAuth**, instant **Guest Mode** (Firebase Anonymous Auth), deep-link invite joining (`?join=CODE`), and a one-click **Evaluator Demo**.
- **🗺️ Route & Live Road Map Workspace:** An interactive multi-stop itinerary editor paired side-by-side with a keyless **Leaflet + OpenStreetMap + OSRM** road route map. Add, insert mid-route, edit, delete, or reorder stops (`↑`/`↓`), switch per-leg travel modes (`Car/Cab`, `Bus`, `Train`, `Flight`, `Bike`, `Walk`), and view road geometry, distance (`km`), driving-based leg ETAs, and average transport cost per km.
- **💸 Visual Date-Aware Expense Ledger:** Features a live total spend banner, multi-segment category progress bar, member contribution chips, category icon badges, **Equal** and **Exact** split modes, fixed/pre-booked cost flags, and automatic temporal eligibility filtering (`joined` and `left` dates).
- **📊 Insights & Optimal Settlement Engine:** Displays total and per-person spend, an **SVG category donut chart**, a **day-wise vertical spending bar chart**, **Paid vs. Share** progress bars with click-to-audit per-member ledger breakdowns ("Why do I owe this?"), a **Bitmask DP optimal settlement plan** (provably minimal for up to 16 non-zero balances, with greedy fallback beyond 16), one-click **Pay via UPI** deep links (`upi://pay`), real-time **Mark paid** sync, clipboard summary copy, and CSV export.

---

## 2. Evaluator Demo Guide (Isolated Sandbox Architecture)

1. Open `https://tripsplit-livid-one.vercel.app` and click **`🧭 Evaluator Demo: Sample Rajasthan Trip →`** on the landing card (or **`Load demo trip`** from the dashboard).
2. You are immediately signed in as the **Trip Admin** inside a live Firestore workspace pre-populated with 5 stops (`Delhi → Jaipur → Ajmer → Pushkar → Udaipur`) and 5 expenses spanning Day 1 to Day 5.
3. Open **Expenses** to verify how Day 1–3 expenses automatically exclude late joiner **Neha** (`joined: 2026-12-04`), while Day 4–5 expenses split across all 4 travelers.
4. Click **`Copy link`** in the top-right header and open the `?join=CODE` URL in an Incognito window to test live multi-user sync.

### Isolated Per-Evaluator Persistence & 7-Day TTL Cleanup
Every click on **Evaluator Demo** commits an isolated 6-character trip code via atomic `writeBatch` with Firestore `Timestamp` `expiresAt` (+7 days) attached to the trip and its subcollections, allowing a Firestore TTL policy on the `expiresAt` field to clean up expired demo sandboxes automatically without cross-judge collisions.

---

## 3. Core Features Implemented

### 1. Trip & Group Management
- **Create Trips:** Configure trip name, origin, destination, start/end dates, and any ISO base currency (`INR`, `USD`, `EUR`, `GBP`, `JPY`, etc.).
- **Shareable Invite Links & Codes:** Generates a unique 6-character join code and deep link (`/?join=CODE`).
- **Unclaimed Member Profiles (`uids/{uid}` Mapping):** Trip Admins can pre-add teammates before they sign in; when a teammate joins and claims their member ID, `trips/{id}/uids/{uid}` links their auth UID to the existing `memberId` without altering any historical expense split IDs.
- **Member Exit / Early Leaver Controls:** Trip Admins can mark any member as left (`Mark left`) or reactivate them (`Re-activate`), excluding them from expenses dated after their exit while preserving prior balances.
- **Database-Enforced Role Permissions (`firestore.rules`):** Enforces `Trip Admin` vs. `Member` rules at the Firestore layer.

### 2. Multi-Stop Route Planning
- **Unlimited Intermediate Stops & Mid-Route Insertion:** Insert stops directly between any two existing legs (`＋ insert stop`), reorder adjacent stops (`↑` / `↓`), edit details, or delete intermediate stops.
- **All 6 Travel Modes:** Per-leg selector supporting **Car / Cab**, **Bus**, **Train**, **Flight**, **Bike**, and **Walk**, paired with OSRM road geometry, leg distance (`km`), and driving-profile ETA estimates.
- **Rich Stop Metadata:** Planned arrival/departure date-times, duration of stay, and notes.

### 3. Expense Tracking & Splitting
- **Dual Split Modes:** **Equal Split** (with deterministic integer remainder distribution) and **Exact Split** (with live allocation counter and strict sum validation).
- **Fixed / Pre-Booked Cost Tagging:** Tag advance bookings (`fixed`) and filter them in one click.
- **Date-Aware Eligibility + Admin Override:** Excludes late joiners (`date < joined`) and early leavers (`date > left`) for standard members, while granting Trip Admins override capability for shared pre-bookings.

### 4. Live Balances, Per-Member Audit & End-of-Trip Analysis
- **Click-to-Audit Ledger ("Why do I owe this?"):** Clicking any member's card opens an itemized breakdown of every expense they paid and their exact share of every group expense they participated in.
- **Optimal Settlement + UPI + Synced Payment Status:** Computes the minimum-transfer settlement plan (provably minimal via Bitmask DP for $N \le 16$ non-zero balances), provides direct `upi://pay` links for `INR` trips, and syncs **Mark paid** status across all devices in real time.
- **Trip Finalisation & Deletion:** Admins can lock edits (`Close trip & finalise`), reopen (`Reopen trip`), or permanently purge a trip (`Delete trip`).

---

## 4. Extra Features Implemented (Beyond Minimum)

1. **Google OAuth & Instant Guest Authentication:** `signInWithPopup` Google login alongside zero-friction `signInAnonymously` Guest mode.
2. **OSRM Road Routing & Keyless Map (Leaflet + OpenStreetMap):** Fetches real road polylines, leg distances (`km`), driving ETAs, and average transport cost per km, with offline Haversine fallback and zero API keys.
3. **Pure-SVG Visual Analytics Suite:** Lightweight SVG Donut Chart, Day-Wise Vertical Bar Chart, multi-segment Category Spend Bar, and Paid-vs-Share Progress Bars.
4. **UPI Deep Links & Live Synced Mark-as-Paid:** One-tap `upi://pay` payment launch for INR settlements with Firestore-backed `paidTransfers` status.
5. **One-Click Summary Copy & CSV Export:** Copy a formatted settlement message or download all trip expenses as `.csv`.

---

## 5. Edge Cases Handled

### Financial & Split Math Edge Cases

| Scenario | Example Case | Implemented Behavior | Verified By |
| :--- | :--- | :--- | :--- |
| **Uneven / Indivisible Splits** | Splitting `₹100.00` (10,000 paise) equally among 3 members | Base share $\lfloor 10000/3 \rfloor = 3333$ paise; remaining `1` paisa assigned deterministically to first sorted participant (`₹33.34`, `₹33.33`, `₹33.33`) | `src/finance.test.js` |
| **Zero-Sum Balance Conservation** | Multiple equal and exact splits across 4+ members | Aggregate `paid - consumed` across all members always equals `0` paise | `src/finance.test.js` |
| **Independent Zero-Sum Subgroups** | Subgroup `{A, B}` nets to `0` and `{C, D, E}` nets to `0` | Bitmask DP (`settleGroups`) splits them into 2 disjoint subgroups requiring `3` transfers instead of greedy's `4` | `src/finance.test.js` |
| **Payer Included vs. Excluded** | Aman pays `₹3,000` (included) and `₹2,000` (excluded) | `net = paid - consumed` offsets Aman's own share when included and credits full amount when excluded | `src/finance.test.js` |
| **Circular Debts ($A \to B \to C \to A$)** | A owes B `₹500`, B owes C `₹500`, C owes A `₹500` | Net balances cancel to `0` for all three; outputs `0` transfers | `src/finance.test.js` |
| **Exact Split Sum Mismatch** | Exact shares sum to `₹950` on a `₹1,000` bill | Live counter highlights mismatch in red and blocks saving until `sum === total` | `src/App.jsx` |

### Membership, Route & Security Edge Cases

| Scenario | Example Case | Implemented Behavior | Implemented In |
| :--- | :--- | :--- | :--- |
| **Mid-Trip Late Joiner / Early Leaver** | Neha joins Dec 4; Karan leaves Dec 3 | `eligible(m, d)` filters participants by `joined` and `left` dates | `src/finance.test.js` |
| **Unclaimed Member Claim** | New user claims pre-added member ID | Maps `trips/{id}/uids/{uid} -> memberId` without changing `memberId`, preserving all historical expense splits | `firestore.rules`, `src/App.jsx` |
| **Privilege Escalation Prevention** | Joiner tries writing `role: 'admin'` | Blocked by `firestore.rules` (`role == 'member'` enforced for self-joins; `affectedKeys().hasOnly(['uid'])` on claim) | `firestore.rules` |
| **Trip Enumeration Prevention** | Attacker queries `collection(db, 'trips')` | Blocked by `allow list: if false;` in `firestore.rules` | `firestore.rules` |
| **Closed Trip Tampering** | Client writes expense after trip is closed | Blocked at database layer via `isOpen(tripId)` in `firestore.rules` | `firestore.rules` |

---

## 6. How the Financial & Sync Logic Works

- **Temporal Eligibility (`eligible(m, d)`):** Checks `d >= m.joined` and `d <= m.left`.
- **Deterministic Integer Rounding (`splitOf(e)`):** Stores all currency values in integer minor units (`Math.round(amount * 100)`), distributing `amt % n` remainder units 1 at a time across sorted participant IDs.
- **Bitmask DP Optimal Settlement (`settleGroups` + `greedySettle`):** Uses $O(N \cdot 2^N)$ bitmask dynamic programming over all non-zero net balances (for $N \le 16$, falling back to greedy beyond 16) to partition participants into the maximum number of disjoint zero-sum subgroups $K$, guaranteeing the true mathematical minimum of $N - K$ transfers.

---

## 7. Tech Stack & Open-Source Libraries

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Framework** | React 19, Vite | Fast reactive UI and optimized production bundles |
| **Maps & Routing** | `leaflet`, OpenStreetMap, OSRM, Nominatim | Keyless interactive map, road geometry, leg distance/ETA, and geocoding |
| **Database & Security** | Firebase Cloud Firestore + `firestore.rules` | Real-time `onSnapshot` sync, atomic `writeBatch` creation, RBAC, and TTL cleanup |
| **Authentication** | Firebase Auth | Google OAuth (`signInWithPopup`) + Anonymous Guest Auth (`signInAnonymously`) |
| **Testing & CI** | Node Test Runner (`node --test`), GitHub Actions | Automated unit tests and build verification on every push |
| **Hosting** | Vercel | Continuous Git-integrated deployment |

---

## 8. Local Setup, Testing & Environment Variables

### 1. Clone & Install
```bash
git clone [https://github.com/abhinavd0007/Tripsplit.git](https://github.com/abhinavd0007/Tripsplit.git)
cd Tripsplit
npm install
cp .env.example .env
```

### 2. Environment Variables (`.env.example`)

| Variable | Required | Visibility | Purpose |
| :--- | :--- | :--- | :--- |
| `VITE_FIREBASE_API_KEY` | Yes | Public | Firebase Web API key |
| `VITE_FIREBASE_AUTH_DOMAIN` | Yes | Public | Firebase Auth domain (`<project>.firebaseapp.com`) |
| `VITE_FIREBASE_PROJECT_ID` | Yes | Public | Firebase Cloud Firestore project ID |
| `VITE_FIREBASE_APP_ID` | Yes | Public | Firebase Web App ID |

### 3. Run Tests & Dev Server
```bash
npm test        # Runs 6 unit tests (rounding, zero-sum conservation, Bitmask DP settle, circular debt, eligibility)
npm run dev     # Starts Vite dev server at http://localhost:5173
npm run build   # Verifies clean production bundle
```

---

## 9. Deploying to Vercel

1. Push your repository to GitHub (`.env` is gitignored; only `.env.example` is committed).
2. Import the repository at `https://vercel.com/new` and add the four `VITE_FIREBASE_*` environment variables.
3. Publish `firestore.rules` in **Firebase Console → Firestore Database → Rules**, enable a TTL policy on `expiresAt` for demo cleanup, and add your Vercel domain under **Authentication → Settings → Authorized domains**.

---

## 10. Screenshots

### Landing & Google / Guest Auth Gate
![Landing & Auth Gate](/public/screenshots/home.png)

### Multi-Stop Route Planner & Live Interactive Map
![Route Planner & Live Map](/public/screenshots/route.png)

### Visual Date-Aware Expense Ledger
![Visual Expense Ledger](/public/screenshots/expenses.png)

### End-of-Trip Insights & Optimal Settlement
![Insights & Minimized Settlement](/public/screenshots/settle.png)

---

## 11. Security, Firestore Rules & Deterministic Money Guarantee

- **Database-Enforced Access Control (`firestore.rules`):** Prevents listing trips (`allow list: if false`), validates `createdBy` on trip creation, locks self-joins to `role == 'member'`, isolates member ID claims via `trips/{id}/uids/{uid}`, and enforces closed-trip read-only locks at the database layer.
- **100% Deterministic Financial Math:** Every split, integer remainder, running balance, and Bitmask DP optimal transfer is computed deterministically in integer minor units (`src/finance.js`) and verified by automated unit tests (`src/finance.test.js`).