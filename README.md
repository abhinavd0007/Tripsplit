# 🧭 TripSplit

> **GDG IIT Patna × Hack2Skill — Collaborative Group Trip Planner with Multi-Stop Routes, Live Road Maps, and Optimal Expense Settlement**

**Live Application:** [https://tripsplit-livid-one.vercel.app](https://tripsplit-livid-one.vercel.app)  
**GitHub Repository:** [https://github.com/abhinavd0007/Tripsplit](https://github.com/abhinavd0007/Tripsplit)

TripSplit is a real-time, collaborative multi-user travel workspace engineered to eliminate the chaos of group trips. Instead of juggling fragmented WhatsApp threads for itineraries, spreadsheet notes for shared bills, and manual calculators for late joiners or circular debts, TripSplit unifies multi-stop OSRM road route mapping, date-aware expense tracking, visual analytics, and deterministic Bitmask DP optimal debt settlement in a single fast, responsive web application.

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

Group trips routinely break down at four friction points: routes evolve mid-journey, friends join late or depart early, shared advance bookings (hotels, cabs, rentals) need fair allocation, and settling up at the end creates a web of redundant transfers. TripSplit solves every stage of the trip lifecycle cleanly:

- **Frictionless Landing & Auth Gate:** Supports one-click **Google OAuth**, instant **Guest Mode** (Firebase Anonymous Auth), deep-link invite joining (`?join=CODE`), and a one-click **Evaluator Demo**—so users and judges can start collaborating in under two seconds.
- **🗺️ Route & Live Road Map Workspace:** An interactive multi-stop itinerary editor paired side-by-side with a keyless **Leaflet + OpenStreetMap + OSRM** road route map. Add, insert mid-route, edit, delete, or reorder stops (`↑`/`↓`), switch per-leg travel modes (`Car/Cab`, `Bus`, `Train`, `Flight`, `Bike`, `Walk`), and view real road geometry, distance (`km`), and estimated drive time.
- **💸 Visual Date-Aware Expense Ledger:** A rich expense tracker featuring a live total spend banner, multi-segment category progress bar, member contribution chips, category icon badges, **Equal** and **Exact** split modes, fixed/pre-booked cost flags, and automatic temporal eligibility filtering (`joined` and `left` dates).
- **📊 Insights & Optimal Settlement Engine:** Real-time and finalized end-of-trip analytics displaying total and per-person spend, an **SVG category donut chart**, a **day-wise vertical spending bar chart**, **Paid vs. Share** progress bars per traveler, and a **Bitmask DP optimal settlement plan** (with live comparison against greedy matching), one-click clipboard summary copy, and CSV export.

---

## 2. Evaluator Demo Guide (Isolated Sandbox Architecture)

To make evaluation effortless without requiring manual data entry or account setup, TripSplit ships with a one-click pre-filled **Sample Rajasthan Trip** (`Delhi → Jaipur → Ajmer → Pushkar → Udaipur`, members `Aman` [Admin], `Riya`, `Karan`, and late joiner `Neha` arriving Dec 4).

### How Evaluators Access It
1. Open [https://tripsplit-livid-one.vercel.app](https://tripsplit-livid-one.vercel.app) and click **`🧭 Evaluator Demo: Sample Rajasthan Trip →`** on the landing card (or click **`Load demo trip`** from the dashboard).
2. You are immediately logged in as the **Trip Admin** inside a live, real-time Firestore workspace pre-populated with 5 stops across 3 travel modes (`Train`, `Car/Cab`, `Bus`) and 5 expenses spanning Day 1 to Day 5.
3. Open the **Expenses** tab to inspect how Day 1–3 expenses (`Jaipur hotel`, `Dinner in Jaipur`, `Ajmer cab`) automatically exclude late joiner **Neha** (`joined: 2026-12-04`), while Day 4–5 expenses (`Scooter rental`, `Pushkar lunch`) automatically split across all 4 travelers.
4. Click **`Copy link`** in the top-right header and open the copied `?join=CODE` URL in an Incognito window or second browser to test live multi-user synchronization.

### Isolated Per-Evaluator Persistence & Auto-Cleanup (TTL)
Unlike apps that point every evaluator to a single shared demo row—where one judge deleting stops or closing the trip corrupts the experience for the next judge—TripSplit generates a **brand-new, isolated 6-character trip code** on every click of **Evaluator Demo** using an atomic Firestore `writeBatch`. Evaluators can freely add/delete stops, test late-joiner overrides, close/reopen the trip, or delete the demo trip with zero interference from concurrent reviewers, while a 7-day Firestore TTL (`expiresAt`) automatically cleans up expired demo sandboxes.

---

## 3. Core Features Implemented

### 1. Trip & Group Management
- **Create Trips:** Configure trip name, origin, destination, start/end dates, and any ISO base currency (`INR`, `USD`, `EUR`, `GBP`, `JPY`, etc.).
- **Shareable Invite Links & Codes:** Every trip generates a unique 6-character join code and a one-click shareable deep link (`/?join=CODE`) that automatically launches the join modal for incoming participants.
- **Unclaimed Member Profiles:** Trip Admins can pre-add teammates by name and join date before those teammates sign in; when a teammate later joins with the code, they can claim their existing member ID to inherit their entire split history.
- **Member Exit / Early Leaver Controls:** Trip Admins can mark any member as left (`Mark left`) or reactivate them (`Re-activate`), automatically excluding them from expenses dated after their exit while preserving prior balances.
- **Role-Based Permissions:** Clear separation between **Trip Admin** (manages roles, member join/exit, late-joiner expense overrides, trip close/reopen, permanent trip deletion) and **Member** (adds/edits stops, logs expenses, edits/deletes own expenses), backed by `firestore.rules`.
- **Real-Time Multi-User Sync:** Powered by Firebase Cloud Firestore `onSnapshot` listeners across trip metadata, `members`, `stops`, and `expenses` subcollections.

### 2. Multi-Stop Route Planning
- **Unlimited Intermediate Stops:** Supports origin, destination, and any number of intermediate stops.
- **Insert-Anywhere & Reordering:** Insert new stops directly between any two existing legs (`＋ insert stop`), reorder adjacent stops up or down (`↑` / `↓`), edit stop details, or delete intermediate stops while enforcing a valid origin-to-destination route.
- **All 6 Required Travel Modes:** Per-leg mode selector supporting **Car / Cab**, **Bus**, **Train**, **Flight**, **Bike**, and **Walk**.
- **Rich Stop Metadata:** Each stop stores planned arrival date/time, planned departure date/time, duration of stay, and custom notes.

### 3. Expense Tracking & Splitting
- **Comprehensive Expense Records:** Log title, amount, category (`Stay`, `Food`, `Transport`, `Activities`, `Shopping`, `Other`), date (with automatic `Day N` calculation), payer, and participant subset.
- **Dual Split Modes:**
  - **Equal Split:** Divides costs evenly across selected participants using deterministic integer remainder distribution.
  - **Exact Split:** Assigns custom per-person amounts with a live running allocation counter (`allocated / total`) and strict sum validation.
- **Fixed / Pre-Booked Cost Tagging:** Tag advance bookings (hotels, cabs, rentals, tickets) as `fixed` and filter them in one click on the ledger.
- **Date-Aware Eligibility + Admin Override:** Automatically excludes late joiners (`date < joined`) and early leavers (`date > left`) for standard members, while granting Trip Admins override capability for shared advance bookings.

### 4. Live Balances & End-of-Trip Analysis
- **Running Balances:** Live `Paid`, `Share`, and `Net (+/-)` calculations per member updated instantaneously on every expense edit.
- **Trip Finalisation & Lock:** Trip Admins can click **`Close trip & finalise`** to lock expense edits at both UI and Firestore security-rule levels and present the finalized settlement report (with **`Reopen trip`** available if adjustments are needed):
  1. **Total Trip Cost & Average Per-Person Spend**
  2. **Category-Wise Breakdown** (interactive pure-SVG donut chart + percentage legend)
  3. **Dynamic Day-Wise Spending Trend** (vertical gradient bar chart)
  4. **Paid vs. Consumed Comparison** (dual progress bars per member)
  5. **Optimal Minimum-Transfer Settlement Plan** (partitions independent zero-sum subgroups via Bitmask DP to guarantee the true mathematical minimum number of payments)

---

## 4. Extra Features Implemented (Beyond Minimum)

All extra features listed below are live and functional on the deployed site:

1. **Google OAuth & Instant Guest Authentication:** Seamless sign-in with Google accounts (`signInWithPopup`) alongside zero-friction Guest sessions (`signInAnonymously`), automatically syncing display names and saved trips.
2. **Real Road Routing & Keyless Map (Leaflet + OpenStreetMap + OSRM):** Plots numbered stop markers (`1`, `2`, `3`…), fetches actual road polylines, total road distance (`km`), and estimated drive duration via OSRM (with offline Haversine fallback), caches geocoded coordinates via Nominatim, and adapts visually to Dark Mode with zero API keys.
3. **Pure-SVG Visual Analytics Suite:** Custom lightweight SVG Donut Chart, Vertical Day-Wise Trend Chart, multi-segment Expense Category Bar, and Paid-vs-Share Progress Bars—built with zero heavy charting dependencies for instant load times.
4. **One-Click Settlement Summary & CSV Export:** Copy a WhatsApp/Telegram-ready settlement message (`Copy summary`) or download the complete trip ledger as a formatted `.csv` file (`Export CSV`).
5. **Atomic Firestore Batch Creation & Cascading Delete:** Demo trips instantiate all 15 documents in a single `writeBatch` round-trip for near-instant startup, and Trip Admins can cleanly purge a trip and all its subcollections (`Delete trip`).
6. **Adaptive Light & Dark Mode + Mobile-First Bottom Sheets:** Automatically matches system Light/Dark preferences (`prefers-color-scheme`) with responsive two-column desktop grids and thumb-friendly mobile modals.

---

## 5. Edge Cases Handled

### Financial & Split Math Edge Cases

| Scenario | Example Case | Implemented Behavior | Verified By |
| :--- | :--- | :--- | :--- |
| **Uneven / Indivisible Splits** | Splitting `₹100.00` (10,000 paise) equally among 3 members | Base share $\lfloor 10000/3 \rfloor = 3333$ paise; remaining `1` paisa is deterministically assigned to the first sorted participant (`₹33.34`, `₹33.33`, `₹33.33`) so total conservation is exact | `src/finance.test.js` |
| **Zero-Sum Balance Conservation** | Multiple equal and exact splits across 4+ members | Aggregate `paid - consumed` across all members always equals `0` paise | `src/finance.test.js` |
| **Independent Zero-Sum Subgroups** | Subgroup `{A, B}` nets to `0` and `{C, D, E}` nets to `0` | Bitmask DP (`settleGroups`) splits them into 2 disjoint subgroups requiring `3` transfers instead of greedy's `4` | `src/finance.test.js` |
| **Exact Split Sum Mismatch** | User enters exact shares summing to `₹950` on a `₹1,000` bill | Live counter highlights the mismatch in red (`₹950.00 / ₹1,000.00`) and blocks submission until `sum === total` | `src/App.jsx` |
| **Payer Included in Split** | Aman pays `₹3,000` for a dinner shared equally by Aman, Riya, and Karan | `net = paid - consumed` evaluates `₹3,000 - ₹1,000 = +₹2,000`, offsetting Aman's own share automatically | `src/finance.js` |
| **Payer Excluded from Split** | Aman pays `₹2,000` for entry tickets used only by Riya and Karan | Aman's `consumed` is `0`, crediting Aman `+₹2,000` owed equally by Riya (`₹1,000`) and Karan (`₹1,000`) | `src/finance.js` |
| **Circular Debts ($A \to B \to C \to A$)** | Aman owes Riya `₹500`, Riya owes Karan `₹500`, Karan owes Aman `₹500` | Net balances cancel out to `0` for every member; settlement engine outputs `"All settled — nothing to pay"` (`0` transfers) | `src/finance.js` |

### Membership, Route & Security Edge Cases

| Scenario | Example Case | Implemented Behavior | Verified By |
| :--- | :--- | :--- | :--- |
| **Person Joins Mid-Trip** | Neha joins on Dec 4 (`joined = 2026-12-04`) | Expenses dated Dec 1–3 automatically exclude and disable Neha; expenses from Dec 4 onward automatically include her | `src/finance.test.js` |
| **Person Leaves Early** | Karan leaves on Dec 3 (`left = 2026-12-03`) | Expenses dated Dec 4+ automatically exclude Karan while keeping his Dec 1–3 expense shares intact | `src/finance.test.js` |
| **Admin Pre-Booking Override** | Hotel booked on Dec 1 for a member joining on Dec 4 | Standard members cannot select ineligible dates, while Trip Admins retain override capability for shared advance bookings | `src/App.jsx` |
| **Trip Enumeration Attack** | Attacker queries `collection(db, 'trips')` from browser console | Blocked at database layer via `allow list: if false;` in `firestore.rules`; trips are only reachable via exact 6-char code | `firestore.rules` |
| **Closed Trip Tampering** | Client attempts to write an expense after trip is closed | Blocked at database layer via `isOpen(tripId)` check in `firestore.rules` across `stops` and `expenses` | `firestore.rules` |
| **Mid-Route Stop Insertion** | Adding a stop between Stop 2 and Stop 3 | Computes fractional midpoint ordering (`(prev.ord + next.ord) / 2`) so stops insert cleanly without re-indexing | `src/App.jsx` |
| **Concurrent Demo Evaluators** | Multiple judges click **Evaluator Demo** at the same time | Generates a unique 6-character trip ID per session via `writeBatch` + 7-day TTL cleanup | `src/App.jsx` |

---

## 6. How the Financial & Sync Logic Works

### Temporal Eligibility (`eligible(m, d)`)
Every member record stores `joined` and optional `left` ISO date strings (`YYYY-MM-DD`). For any expense dated `d`:
```javascript
export const eligible = (m, d) =>
  (!d || !m.joined || d >= m.joined) &&
  (!m.left || !d || d <= m.left)
```
Historical expenses persist their explicit `people` array and `exact` map in Firestore, ensuring future membership updates never silently alter past bills.

### Deterministic Integer Rounding (`splitOf(e)`)
All currency values are converted to integer minor units (`Math.round(amount * 100)`) upon entry—never stored or summed as IEEE-754 floating-point decimals:
```javascript
export function splitOf(e) {
  if (e.split === 'exact') return e.exact || {}
  const w = [...new Set(e.people || [])].sort()
  if (!w.length) return {}
  const b = Math.floor(e.amt / w.length), r = e.amt - b * w.length, o = {}
  w.forEach((id, i) => (o[id] = b + (i < r ? 1 : 0)))
  return o
}
```

### Bitmask DP Optimal Settlement (`settleGroups` + `greedySettle`)
While pure greedy matching produces at most $N - 1$ transfers, it can be suboptimal when independent zero-sum subgroups exist (e.g., `{A, B}` and `{C, D, E}`). TripSplit uses a $O(N \cdot 2^N)$ bitmask dynamic programming solver (`settleGroups`) over all non-zero net balances (for $N \le 16$, falling back to greedy beyond 16) to partition participants into the maximum number of disjoint zero-sum subsets $K$, reducing the minimum transfer count from $N - 1$ down to $N - K$:
```javascript
export function settleGroups(net) {
  const n = net.length
  if (n > 16 || n === 0) return null
  const N = 1 << n, sum = new Float64Array(N), dp = new Int8Array(N), prev = new Int32Array(N)
  for (let m = 1; m < N; m++) {
    const i = 31 - Math.clz32(m & -m)
    sum[m] = sum[m & (m - 1)] + net[i][1]
  }
  for (let m = 1; m < N; m++) {
    let best = -1
    for (let i = 0; i < n; i++) {
      if ((m >> i) & 1) {
        const p = m ^ (1 << i)
        if (dp[p] > best) { best = dp[p]; prev[m] = p }
      }
    }
    dp[m] = best + (sum[m] === 0 ? 1 : 0)
  }
  const groups = []
  let m = N - 1, last = N - 1
  while (m) {
    m = prev[m]
    if (sum[m] === 0) { groups.push(last ^ m); last = m }
  }
  return groups.map((g) => net.filter((_, i) => (g >> i) & 1))
}
```

---

## 7. Tech Stack & Open-Source Libraries

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Framework** | React 19, Vite | Fast client-side reactive UI with instant HMR and optimized production bundles |
| **Styling** | Custom Responsive CSS | Zero-bloat adaptive Light/Dark theme (`prefers-color-scheme`), animations, and mobile modals |
| **Maps & Routing** | `leaflet`, OpenStreetMap, OSRM, Nominatim | 100% keyless interactive route map, real road geometry, leg distance/ETA, and geocoding |
| **Database & Security** | Firebase Cloud Firestore + `firestore.rules` | Real-time `onSnapshot` sync, atomic `writeBatch` writes, server-enforced RBAC, and TTL cleanup |
| **Authentication** | Firebase Auth | Google OAuth (`signInWithPopup`) + Anonymous Guest Auth (`signInAnonymously`) |
| **Testing** | Node Built-in Test Runner (`node --test`) | Zero-dependency unit test suite verifying rounding, balance conservation, DP settlement, and eligibility |
| **Hosting** | Vercel | Continuous Git-integrated production deployment |

---

## 8. Local Setup, Testing & Environment Variables

### Prerequisites
- Node.js 20+ and npm

### 1. Clone & Install
```bash
git clone [https://github.com/abhinavd0007/Tripsplit.git](https://github.com/abhinavd0007/Tripsplit.git)
cd Tripsplit/tripsplit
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

### 3. Firebase Setup & Security Rules
1. Create a free project at [console.firebase.google.com](https://console.firebase.google.com).
2. Enable **Cloud Firestore** and publish the security rules from `firestore.rules`.
3. Under **Authentication → Sign-in method**, enable **Google** and **Anonymous**.
4. Under **Authentication → Settings → Authorized domains**, add `localhost` and your Vercel domain.

### 4. Run Tests & Local Dev Server
```bash
npm test        # Runs deterministic unit tests for splitOf, balances, Bitmask DP settle & eligibility
npm run dev     # Starts Vite dev server at http://localhost:5173
npm run build   # Verifies clean production bundle
```

---

## 9. Deploying to Vercel

1. Push your code to a public GitHub repository (`.env` is gitignored; only `.env.example` is committed).
2. Import the repository at [vercel.com/new](https://vercel.com/new).
3. Add the four `VITE_FIREBASE_*` environment variables under **Project Settings → Environment Variables**.
4. Deploy (Vite's `npm run build` and `dist` output directory are detected automatically).
5. Copy your live `https://<your-app>.vercel.app` domain into **Firebase Console → Authentication → Settings → Authorized domains**.

---

## 10. Screenshots

### Landing & Google / Guest Auth Gate
![Landing & Auth Gate](/public/screenshots/home.png)

### Multi-Stop Route Planner & Live Interactive Map
![Route Planner & Live Map](/public/screenshots/route.png)

### Visual Date-Aware Expense Ledger
![Visual Expense Ledger](/public/screenshots/expenses.png)

### End-of-Trip Insights & Minimized Settlement
![Insights & Minimized Settlement](/public/screenshots/settle.png)

---

## 11. Security, Firestore Rules & Deterministic Money Guarantee

- **Database-Enforced Access Control (`firestore.rules`):** Prevents listing/enumerating trips (`allow list: if false`), restricts reads to trip members, locks closed trips against writes at the database layer (`isOpen(tripId)`), and ensures non-admins can only edit/delete expenses where `paidBy == request.auth.uid`.
- **Automatic Demo Cleanup (TTL):** Evaluator demo trips include an `expiresAt` timestamp (+7 days) configured with a Firestore TTL policy so temporary demo sandboxes self-clean automatically.
- **No Secrets Committed:** `.env` is strictly excluded via `.gitignore`; only placeholder variable names are documented in `.env.example`.
- **100% Deterministic Financial Math:** Zero probabilistic or AI-estimated arithmetic touches money—every split, integer remainder, running balance, and Bitmask DP optimal settlement transfer is computed deterministically in integer minor units (`src/finance.js`) and verified by automated unit tests (`src/finance.test.js`).