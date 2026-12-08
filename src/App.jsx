import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,

  useRef,
  useState,
} from 'react'
import {
  doc,
  collection,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocs,
  writeBatch,
  Timestamp,
} from 'firebase/firestore'
import { db, auth, getUid, signInGoogle, logOut, onAuthStateChanged } from './firebase'
import RouteMap from './RouteMap'
import { eligible, splitOf, balances, settle } from './finance'

/* ------------------------------------------------------------------ *
 *  Constants
 * ------------------------------------------------------------------ */

// Plain text: <option> can't hide decorative emoji from screen readers.
const MODES = [
  ['car', 'Car / Cab'],
  ['bus', 'Bus'],
  ['train', 'Train'],
  ['flight', 'Flight'],
  ['bike', 'Bike'],
  ['walk', 'Walk'],
]
const CATS = ['stay', 'food', 'transport', 'activities', 'shopping', 'other']

// Every swatch clears 4.5:1 against white, so avatar initials stay legible.
const COL_PALETTE = ['#c2410c', '#0f766e', '#a16207', '#4f46e5', '#be185d', '#475569']
const CAT_META = {
  stay: ['🏨', '#4f46e5'],
  food: ['🍽️', '#c2410c'],
  transport: ['🚕', '#0f766e'],
  activities: ['🎟️', '#a16207'],
  shopping: ['🛍️', '#be185d'],
  other: ['🧾', '#475569'],
}
const TABS = [
  ['route', 'Route', '🗺️'],
  ['exp', 'Expenses', '💸'],
  ['ppl', 'People', '👥'],
  ['set', 'Insights & Settle', '📊'],
]

/* ------------------------------------------------------------------ *
 *  Small helpers
 * ------------------------------------------------------------------ */

const rid = () => Math.random().toString(36).slice(2, 10)
const newCode = () =>
  Array.from(
    { length: 6 },
    () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]
  ).join('')
const today = () => new Date().toISOString().slice(0, 10)
const hhmm = (mins) => `${Math.floor(mins / 60)}h ${mins % 60}m`
const titleCase = (s) => s[0].toUpperCase() + s.slice(1)
const inviteUrl = (code) => `${window.location.origin}${window.location.pathname}?join=${code}`

const store = (k, v) =>
  v === undefined
    ? JSON.parse(localStorage.getItem(k) || 'null')
    : localStorage.setItem(k, JSON.stringify(v))

const D = (p) => doc(db, p)
const C = (p) => collection(db, p)

const cleanUpi = (v) => {
  const t = (v || '').trim()
  if (t && !/^[\w.\-]{2,}@[A-Za-z]{2,}$/.test(t)) throw Error('UPI ID should look like name@bank')
  return t
}

async function mkTrip(id, trip, members, stops, exps, ttl = null) {
  const B = 'trips/' + id
  const ex = ttl ? { expiresAt: ttl } : {}

  const b1 = writeBatch(db)
  b1.set(D(B), { ...trip, ...ex })
  members.forEach((m) => {
    b1.set(D(`${B}/members/${m.id}`), { ...m.d, ...ex })
    if (m.d.uid) b1.set(D(`${B}/uids/${m.d.uid}`), { memberId: m.id, ...ex })
  })
  await b1.commit()

  if (stops.length || exps.length) {
    const b2 = writeBatch(db)
    stops.forEach((x) => b2.set(D(`${B}/stops/${x.id}`), { ...x.d, ...ex }))
    exps.forEach((e) => b2.set(D(`${B}/expenses/${e.id}`), { ...e.d, ...ex }))
    await b2.commit()
  }
}

async function delTrip(id, adminUid) {
  const B = 'trips/' + id
  // Delete everything except the admin's own member + uids docs first; those
  // (and the trip) go last in one atomic batch, because rules check the
  // pre-batch state, so isAdmin() is still true for every delete in it.
  const wipe = async (sub, keep = () => false) => {
    const snap = await getDocs(C(`${B}/${sub}`))
    await Promise.all(
      snap.docs.filter((d) => !keep(d)).map((d) => deleteDoc(D(`${B}/${sub}/${d.id}`)))
    )
    return snap.docs.filter(keep)
  }
  await wipe('expenses')
  await wipe('stops')
  const mine = await wipe('members', (d) => d.data().uid === adminUid)
  await wipe('uids', (d) => d.id === adminUid)
  const batch = writeBatch(db)
  mine.forEach((d) => batch.delete(D(`${B}/members/${d.id}`)))
  batch.delete(D(`${B}/uids/${adminUid}`))
  batch.delete(D(B))
  await batch.commit()
}

/* ------------------------------------------------------------------ *
 *  Live trip subscription
 * ------------------------------------------------------------------ */

const EMPTY = { trip: null, members: [], stops: [], exps: [], err: '', ready: false }

function useTrip(code) {
  const [s, set] = useState(EMPTY)

  useEffect(() => {
    set(EMPTY)
    if (!code) return
    const B = 'trips/' + code
    const subs = [
      onSnapshot(
        D(B),
        (d) =>
          set((p) => ({
            ...p,
            trip: d.exists() ? d.data() : null,
            err: d.exists() ? '' : 'Trip not found — check the code.',
            ready: true,
          })),
        (e) => set((p) => ({ ...p, err: e.message, ready: true }))
      ),
      onSnapshot(C(B + '/members'), (q) =>
        set((p) => ({ ...p, members: q.docs.map((d) => ({ id: d.id, ...d.data() })) }))
      ),
      onSnapshot(C(B + '/stops'), (q) =>
        set((p) => ({
          ...p,
          stops: q.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort((a, b) => (a.ord || 0) - (b.ord || 0)),
        }))
      ),
      onSnapshot(C(B + '/expenses'), (q) =>
        set((p) => ({
          ...p,
          exps: q.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort((a, b) => (b.date || '').localeCompare(a.date || '')),
        }))
      ),
    ]
    return () => subs.forEach((f) => f())
  }, [code])

  return s
}

/* ------------------------------------------------------------------ *
 *  Shared trip context
 *
 *  Every screen below lives at module scope and reads from here. Defining
 *  them inside App() would give each one a new function identity on every
 *  render, so React would unmount and remount the whole subtree instead of
 *  updating it — which is what made the map re-initialise in a loop.
 * ------------------------------------------------------------------ */

const Ctx = createContext(null)
const useT = () => useContext(Ctx)

/* ------------------------------------------------------------------ *
 *  Primitives
 * ------------------------------------------------------------------ */

function F({
  l,
  t = 'text',
  v,
  on,
  p,
  opts,
  ta,
  hint,
  autoComplete,
  inputMode,
  required,
  disabled,
}) {
  const id = useId()
  const hintId = id + '-hint'
  const shared = {
    id,
    value: v,
    disabled,
    required: required || undefined,
    'aria-describedby': hint ? hintId : undefined,
    onChange: (e) => on(e.target.value),
  }
  return (
    <div className="f">
      <label htmlFor={id}>
        {l}
        {required && <span className="req"> *</span>}
      </label>
      {opts ? (
        <select {...shared}>
          {opts.map(([k, x]) => (
            <option key={k} value={k}>
              {x}
            </option>
          ))}
        </select>
      ) : ta ? (
        <textarea {...shared} rows={2} placeholder={p} />
      ) : (
        <input
          {...shared}
          type={t}
          inputMode={inputMode}
          autoComplete={autoComplete}
          step={t === 'number' ? '0.01' : undefined}
          placeholder={p}
        />
      )}
      {hint && (
        <p id={hintId} className="mu hint">
          {hint}
        </p>
      )}
    </div>
  )
}

/**
 * Accessible dialog: labelled, focus-trapped, Escape-closable, scroll-locked,
 * and it hands focus back to whatever opened it.
 */
function Modal({ title, onSave, onClose, hideSave, saveLabel = 'Save', children }) {
  const box = useRef(null)
  const closeRef = useRef(onClose)
  const titleId = useId()
  const errId = titleId + '-err'
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    closeRef.current = onClose
  })

  useEffect(() => {
    const opener = document.activeElement
    const el = box.current
    const focusables = () =>
      [
        ...(el?.querySelectorAll(
          'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
        ) || []),
      ].filter((n) => n.offsetParent !== null)

    const first = el?.querySelector('input,select,textarea') || focusables()[0] || el
    first?.focus()

    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const f = focusables()
      if (f.length < 2) return
      const a = f[0]
      const z = f[f.length - 1]
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault()
        z.focus()
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault()
        a.focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.body.style.overflow = prevOverflow
      if (opener instanceof HTMLElement && document.contains(opener)) opener.focus()
    }
  }, [])

  const go = async () => {
    setErr('')
    setBusy(true)
    try {
      await onSave()
      closeRef.current()
    } catch (e) {
      setErr(e.message || 'Something went wrong. Please try again.')
      setBusy(false)
    }
  }

  return (
    <div
      className="mb"
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={box}
        className="mc"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={err ? errId : undefined}
        aria-busy={busy || undefined}
      >
        <div className="r sp">
          <h2 id={titleId} className="mt">
            {title}
          </h2>
          <button type="button" className="g s" onClick={onClose}>
            Close
          </button>
        </div>

        {children}

        {err && (
          <p className="bad err" id={errId} role="alert">
            {err}
          </p>
        )}

        <div className="r mact">
          <button type="button" className="g" onClick={onClose}>
            {hideSave ? 'Done' : 'Cancel'}
          </button>
          {!hideSave && (
            <button type="button" disabled={busy} onClick={go}>
              {busy ? 'Saving…' : saveLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Copy-to-clipboard that lives in React state and announces the result. */
function CopyButton({ text, label, done = 'Copied!', className = 'g s', ...rest }) {
  const [state, setState] = useState('idle')
  const timer = useRef()

  useEffect(() => () => clearTimeout(timer.current), [])

  const copy = async () => {
    const value = typeof text === 'function' ? text() : text
    try {
      await navigator.clipboard.writeText(value)
      setState('done')
    } catch {
      setState('fail')
    }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), 2000)
  }

  return (
    <>
      <button type="button" className={className} onClick={copy} {...rest}>
        {state === 'done' ? done : state === 'fail' ? 'Copy failed' : label}
      </button>
      <span className="sr" role="status">
        {state === 'done' ? 'Copied to clipboard' : state === 'fail' ? 'Could not copy' : ''}
      </span>
    </>
  )
}

const Donut = ({ rows, tot, fmt }) => {
  let acc = 0
  return (
    <div className="r donut">
      <svg
        width="160"
        height="160"
        viewBox="0 0 42 42"
        role="img"
        aria-label={`Spending by category, ${fmt(tot)} total: ${
          rows.map(([k, v]) => `${k} ${fmt(v)}`).join(', ') || 'none yet'
        }`}
      >
        <circle cx="21" cy="21" r="15.915" fill="transparent" stroke="var(--bd)" strokeWidth="5" />
        {rows.map(([k, v], i) => {
          const pct = tot ? (v / tot) * 100 : 0
          const seg = (
            <circle
              key={k}
              cx="21"
              cy="21"
              r="15.915"
              fill="transparent"
              stroke={COL_PALETTE[i % COL_PALETTE.length]}
              strokeWidth="5"
              strokeDasharray={`${pct} ${100 - pct}`}
              strokeDashoffset={25 - acc}
            />
          )
          acc += pct
          return seg
        })}
        <text x="21" y="19.5" textAnchor="middle" fill="var(--mu)" fontSize="2.6">
          Total
        </text>
        <text x="21" y="23.5" textAnchor="middle" fill="var(--tx)" fontSize="3.4" fontWeight="700">
          {fmt(tot)}
        </text>
      </svg>
      <ul className="plain legend" role="list">
        {rows.map(([k, v], i) => (
          <li className="r sp" key={k}>
            <span>
              <span
                className="swatch"
                aria-hidden="true"
                style={{ background: COL_PALETTE[i % COL_PALETTE.length] }}
              />
              {titleCase(k)} <span className="mu">({tot ? Math.round((v / tot) * 100) : 0}%)</span>
            </span>
            <b>{fmt(v)}</b>
          </li>
        ))}
      </ul>
    </div>
  )
}

const DayChart = ({ rows, fmt }) => {
  const mx = Math.max(1, ...rows.map((r) => r[1]))
  return (
    <div
      className="daychart"
      role="img"
      aria-label={`Spending by day: ${
        rows.map(([k, v]) => `${k}, ${fmt(v)}`).join('; ') || 'none yet'
      }`}
    >
      {rows.map(([k, v]) => (
        <div className="daycol" key={k} aria-hidden="true">
          <span className="mu tiny">{fmt(v)}</span>
          <div className="daybar" style={{ height: Math.max(8, (v / mx) * 100) }} />
          <span className="mu tiny">{k.slice(5)}</span>
        </div>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ *
 *  Dialogs
 * ------------------------------------------------------------------ */

function NewTripModal() {
  const { uid, user, closeModal, openTrip } = useT()
  const [f, s] = useState({
    n: '',
    o: '',
    d: '',
    st: today(),
    en: today(),
    c: 'INR',
    u: store('nm') || user?.displayName || '',
    upi: store('upi') || '',
  })

  return (
    <Modal
      title="New trip"
      onClose={closeModal}
      saveLabel="Create trip"
      onSave={async () => {
        if (!f.n || !f.o || !f.d || !f.u)
          throw Error('Fill in the trip name, origin, destination and your name.')
        if (f.en < f.st) throw Error('The end date cannot be before the start date.')
        const myUpi = cleanUpi(f.upi)
        store('nm', f.u)
        if (myUpi) store('upi', myUpi)
        const id = newCode()
        const st = (name, ord) => ({
          id: rid(),
          d: { name, ord, mode: 'car', arr: '', dep: '', stay: '', notes: '' },
        })
        await mkTrip(
          id,
          {
            name: f.n,
            origin: f.o,
            dest: f.d,
            start: f.st,
            end: f.en,
            cur: (f.c || 'INR').toUpperCase(),
            closed: false,
            createdBy: uid,
          },
          [{ id: uid, d: { name: f.u, uid, role: 'admin', joined: f.st, left: null, upi: myUpi } }],
          [st(f.o, 0), st(f.d, 1000)],
          []
        )
        openTrip(id, f.n)
      }}
    >
      <F l="Trip name" required v={f.n} on={(v) => s({ ...f, n: v })} />
      <F l="Origin" required autoComplete="address-level2" v={f.o} on={(v) => s({ ...f, o: v })} />
      <F
        l="Destination"
        required
        autoComplete="address-level2"
        v={f.d}
        on={(v) => s({ ...f, d: v })}
      />
      <F l="Start date" t="date" v={f.st} on={(v) => s({ ...f, st: v })} />
      <F l="End date" t="date" v={f.en} on={(v) => s({ ...f, en: v })} />
      <F
        l="Base currency"
        hint="Three-letter ISO code, e.g. INR, USD, EUR."
        v={f.c}
        on={(v) => s({ ...f, c: v })}
      />
      <F l="Your name" required autoComplete="name" v={f.u} on={(v) => s({ ...f, u: v })} />
      <F
        l="Your UPI ID"
        p="name@upi"
        hint="Optional. Lets the group send you INR settlements in one tap."
        v={f.upi}
        on={(v) => s({ ...f, upi: v })}
      />
    </Modal>
  )
}

function JoinTripModal({ fixed }) {
  const { uid, user, closeModal, openTrip } = useT()
  const [f, s] = useState({
    c: fixed || '',
    u: store('nm') || user?.displayName || '',
    j: today(),
    upi: store('upi') || '',
  })
  const [unclaimed, setUnclaimed] = useState([])
  const [tripTitle, setTripTitle] = useState('')
  const [claimErr, setClaimErr] = useState('')
  const [claiming, setClaiming] = useState(false)
  const lookupCode = (fixed || f.c).trim().toUpperCase()

  useEffect(() => {
    if (lookupCode.length !== 6) {
      setUnclaimed([])
      setTripTitle('')
      return
    }
    let live = true
    Promise.all([getDoc(D('trips/' + lookupCode)), getDocs(C(`trips/${lookupCode}/members`))])
      .then(([t, m]) => {
        if (!live) return
        setTripTitle(t.exists() ? t.data().name : '')
        setUnclaimed(
          t.exists() ? m.docs.filter((d) => !d.data().uid).map((d) => ({ id: d.id, ...d.data() })) : []
        )
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [lookupCode])

  const finishJoin = async (claimId = null) => {
    if (lookupCode.length !== 6) throw Error('Enter the 6-character trip code.')
    const myUpi = cleanUpi(f.upi)
    const snap = await getDoc(D('trips/' + lookupCode))
    if (!snap.exists()) throw Error('No trip found with that code.')
    const tData = snap.data()
    const ttl = tData.expiresAt ? { expiresAt: tData.expiresAt } : {}
    const ms = await getDocs(C(`trips/${lookupCode}/members`))
    const existing = ms.docs.find((d) => d.id === uid || d.data().uid === uid)

    if (!existing) {
      if (claimId) {
        const oldRef = D(`trips/${lookupCode}/members/${claimId}`)
        const oldSnap = await getDoc(oldRef)
        if (!oldSnap.exists() || oldSnap.data().uid)
          throw Error('That profile has already been claimed.')
        // Claim = set uid on the existing member doc. The member id never
        // changes, so every historical expense split stays intact.
        await updateDoc(oldRef, { uid, ...(myUpi ? { upi: myUpi } : {}) })
        await setDoc(D(`trips/${lookupCode}/uids/${uid}`), { memberId: claimId, ...ttl })
      } else {
        if (!f.u.trim()) throw Error('Enter your name.')
        store('nm', f.u.trim())
        await setDoc(D(`trips/${lookupCode}/members/${uid}`), {
          name: f.u.trim(),
          uid,
          role: 'member',
          joined: f.j,
          left: null,
          upi: myUpi,
          ...ttl,
        })
        await setDoc(D(`trips/${lookupCode}/uids/${uid}`), { memberId: uid, ...ttl })
      }
    }
    if (myUpi) store('upi', myUpi)
    openTrip(lookupCode, tData.name)
  }

  return (
    <Modal
      title={tripTitle ? `Join ${tripTitle}` : 'Join a trip'}
      onClose={closeModal}
      saveLabel="Join trip"
      onSave={() => finishJoin(null)}
    >
      {!fixed && (
        <F
          l="Trip code"
          p="6-character code"
          required
          v={f.c}
          on={(v) => s({ ...f, c: v })}
          hint="Ask the organiser for the code, or open their invite link."
        />
      )}

      {unclaimed.length > 0 && (
        <div className="c claim">
          <p className="mu">Already added by the organiser? Pick your name:</p>
          <div className="r">
            {unclaimed.map((m) => (
              <button
                key={m.id}
                type="button"
                className="s"
                disabled={claiming}
                onClick={async () => {
                  setClaimErr('')
                  setClaiming(true)
                  try {
                    await finishJoin(m.id)
                    closeModal()
                  } catch (e) {
                    setClaimErr(e.message || 'Could not claim that profile.')
                    setClaiming(false)
                  }
                }}
              >
                I&rsquo;m {m.name}
              </button>
            ))}
          </div>
          {claimErr && (
            <p className="bad err" role="alert">
              {claimErr}
            </p>
          )}
        </div>
      )}

      <F
        l={unclaimed.length ? 'Or join as a new member — your name' : 'Your name'}
        autoComplete="name"
        required
        v={f.u}
        on={(v) => s({ ...f, u: v })}
      />
      <F l="Joined on" t="date" v={f.j} on={(v) => s({ ...f, j: v })} />
      <F
        l="Your UPI ID"
        p="name@upi"
        hint="Optional. Lets the group send you INR settlements in one tap."
        v={f.upi}
        on={(v) => s({ ...f, upi: v })}
      />
    </Modal>
  )
}

function StopModal({ id, ord }) {
  const { stops, col, ttlExtra, closeModal } = useT()
  const x = id ? stops.find((s) => s.id === id) : null
  const [f, s] = useState(
    x || { name: '', ord, mode: 'car', arr: '', dep: '', stay: '', notes: '' }
  )

  // The stop was deleted by someone else while this dialog was open.
  if (id && !x) return null

  return (
    <Modal
      title={x ? `Edit ${x.name}` : 'Add a stop'}
      onClose={closeModal}
      onSave={async () => {
        if (!f.name.trim()) throw Error('Enter a place or city name.')
        if (x) {
          await updateDoc(D(col('stops/' + x.id)), {
            name: f.name.trim(),
            arr: f.arr,
            dep: f.dep,
            stay: f.stay,
            notes: f.notes,
          })
        } else {
          await setDoc(D(col('stops/' + rid())), { ...f, name: f.name.trim(), ...ttlExtra })
        }
      }}
    >
      <F
        l="Place / city"
        required
        autoComplete="address-level2"
        hint="City names work best — they are what the map geocodes."
        v={f.name}
        on={(v) => s({ ...f, name: v })}
      />
      {!x && (
        <F l="Travel mode from previous stop" v={f.mode} opts={MODES} on={(v) => s({ ...f, mode: v })} />
      )}
      <F l="Planned arrival" t="datetime-local" v={f.arr} on={(v) => s({ ...f, arr: v })} />
      <F l="Planned departure" t="datetime-local" v={f.dep} on={(v) => s({ ...f, dep: v })} />
      <F l="Duration of stay" p="e.g. 2 nights / 4h" v={f.stay} on={(v) => s({ ...f, stay: v })} />
      <F l="Notes" ta v={f.notes} on={(v) => s({ ...f, notes: v })} />
    </Modal>
  )
}

function ExpenseModal({ id }) {
  const { exps, members, trip, me, admin, cur, fmt, col, ttlExtra, closeModal } = useT()
  const x = id ? exps.find((e) => e.id === id) : null
  const rowId = useId()
  const initialDate = x?.date || trip.start || today()

  const [f, s] = useState(() => ({
    title: x?.title || '',
    amt: x ? (x.amt / 100).toString() : '',
    cat: x?.cat || 'food',
    date: initialDate,
    paidBy: x?.paidBy || me?.id || members[0]?.id || '',
    split: x?.split || 'equal',
    fixed: !!x?.fixed,
    people: x?.people || members.filter((m) => eligible(m, initialDate)).map((m) => m.id),
    exact: x
      ? Object.fromEntries(Object.entries(x.exact || {}).map(([k, v]) => [k, (v / 100).toString()]))
      : {},
  }))

  const setDate = (d) =>
    s((p) => ({
      ...p,
      date: d,
      people: admin
        ? p.people
        : p.people.filter((pid) => eligible(members.find((m) => m.id === pid) || {}, d)),
    }))

  const toggle = (mid) =>
    s((p) => ({
      ...p,
      people: p.people.includes(mid) ? p.people.filter((i) => i !== mid) : [...p.people, mid],
    }))

  const total = Math.round(parseFloat(f.amt || 0) * 100)
  const exact = {}
  let sum = 0
  members.forEach((m) => {
    const v = Math.round(parseFloat(f.exact[m.id] || 0) * 100)
    if (v > 0) {
      exact[m.id] = v
      sum += v
    }
  })
  const diff = total - sum

  return (
    <Modal
      title={x ? `Edit ${x.title}` : 'Add an expense'}
      onClose={closeModal}
      onSave={async () => {
        if (!f.title.trim()) throw Error('Enter a title for this expense.')
        if (!(total > 0)) throw Error('Enter an amount greater than zero.')
        if (f.split === 'equal' && !f.people.length)
          throw Error('Select at least one participant.')
        if (f.split === 'exact' && sum !== total)
          throw Error(
            `Exact shares add up to ${fmt(sum)}, but the total is ${fmt(total)}. Adjust them so they match.`
          )
        const d = {
          title: f.title.trim(),
          amt: total,
          cat: f.cat,
          date: f.date,
          paidBy: f.paidBy,
          split: f.split,
          fixed: f.fixed,
          people: f.split === 'equal' ? f.people : Object.keys(exact),
          exact: f.split === 'exact' ? exact : {},
        }
        if (x) await updateDoc(D(col('expenses/' + x.id)), d)
        else await setDoc(D(col('expenses/' + rid())), { ...d, ...ttlExtra })
      }}
    >
      <F l="Title" required v={f.title} on={(v) => s({ ...f, title: v })} />
      <F
        l={`Amount (${cur})`}
        t="number"
        inputMode="decimal"
        required
        v={f.amt}
        on={(v) => s({ ...f, amt: v })}
      />
      <F
        l="Category"
        v={f.cat}
        opts={CATS.map((c) => [c, titleCase(c)])}
        on={(v) => s({ ...f, cat: v })}
      />
      <F l="Date" t="date" v={f.date} on={setDate} />
      <F
        l="Paid by"
        v={f.paidBy}
        opts={members.map((m) => [m.id, m.name])}
        on={(v) => s({ ...f, paidBy: v })}
      />

      <div className="pp">
        <input
          id={rowId + '-fixed'}
          type="checkbox"
          checked={f.fixed}
          onChange={(e) => s({ ...f, fixed: e.target.checked })}
        />
        <label htmlFor={rowId + '-fixed'}>Fixed / pre-booked cost (hotel, cab, rental)</label>
      </div>

      <F
        l="Split type"
        v={f.split}
        opts={[
          ['equal', 'Equal among selected'],
          ['exact', 'Exact amounts per person'],
        ]}
        on={(v) => s({ ...f, split: v })}
      />

      <fieldset className="fs">
        <legend>Participants</legend>
        {f.split === 'exact' && (
          <p className={diff === 0 ? 'ok err' : 'bad err'} role="status">
            Allocated {fmt(sum)} of {fmt(total)}
            {diff !== 0 &&
              ` — ${diff > 0 ? 'short by' : 'over by'} ${fmt(Math.abs(diff))}. Saving is blocked until these match.`}
          </p>
        )}
        {members.map((m) => {
          const ok = eligible(m, f.date)
          const dis = !ok && !admin
          const fieldId = `${rowId}-${m.id}`
          const note = !ok ? (f.date < m.joined ? `joined ${m.joined}` : `left ${m.left}`) : null
          return (
            <div className="pp" key={m.id} data-off={dis || undefined}>
              {f.split === 'equal' ? (
                <input
                  id={fieldId}
                  type="checkbox"
                  disabled={dis}
                  checked={f.people.includes(m.id)}
                  onChange={() => toggle(m.id)}
                />
              ) : (
                <input
                  id={fieldId}
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  disabled={dis}
                  className="amt"
                  placeholder="0.00"
                  value={f.exact[m.id] || ''}
                  onChange={(e) => s({ ...f, exact: { ...f.exact, [m.id]: e.target.value } })}
                />
              )}
              <label htmlFor={fieldId}>
                {m.name}
                {note && <span className="mu"> ({note})</span>}
              </label>
            </div>
          )
        })}
      </fieldset>
    </Modal>
  )
}

function AddMemberModal() {
  const { trip, col, ttlExtra, closeModal } = useT()
  const [f, s] = useState({ n: '', j: trip.start || today(), upi: '' })
  return (
    <Modal
      title="Add a person"
      onClose={closeModal}
      saveLabel="Add person"
      onSave={async () => {
        if (!f.n.trim()) throw Error('Enter a name.')
        await setDoc(D(col('members/' + rid())), {
          name: f.n.trim(),
          uid: null,
          role: 'member',
          joined: f.j,
          left: null,
          upi: cleanUpi(f.upi),
          ...ttlExtra,
        })
      }}
    >
      <F
        l="Name"
        required
        autoComplete="name"
        hint="They can claim this profile later with the invite link."
        v={f.n}
        on={(v) => s({ ...f, n: v })}
      />
      <F l="Joined date" t="date" v={f.j} on={(v) => s({ ...f, j: v })} />
      <F l="UPI ID" p="name@upi" v={f.upi} on={(v) => s({ ...f, upi: v })} />
    </Modal>
  )
}

function UpiModal({ memberId }) {
  const { members, uid, col, closeModal } = useT()
  const member = members.find((m) => m.id === memberId)
  const [u, setU] = useState(member?.upi || '')
  if (!member) return null
  return (
    <Modal
      title={`UPI ID for ${member.name}`}
      onClose={closeModal}
      onSave={async () => {
        const val = cleanUpi(u)
        await updateDoc(D(col('members/' + member.id)), { upi: val })
        if (member.uid === uid) store('upi', val)
      }}
    >
      <F l="UPI ID" p="name@upi" hint="For example, name@okicici." v={u} on={setU} />
    </Modal>
  )
}

function AuditModal({ memberId }) {
  const { members, exps, fmt, nm, closeModal } = useT()
  const member = members.find((m) => m.id === memberId)
  if (!member) return null

  const paidList = exps.filter((e) => e.paidBy === member.id)
  const shareList = exps
    .map((e) => ({ e, share: splitOf(e)[member.id] || 0 }))
    .filter((r) => r.share > 0)
  const totPaid = paidList.reduce((s, e) => s + e.amt, 0)
  const totShare = shareList.reduce((s, r) => s + r.share, 0)
  const net = totPaid - totShare

  return (
    <Modal title={`${member.name} — ledger breakdown`} onClose={closeModal} hideSave>
      <div className="c r sp">
        <div>
          <div className="mu">Total paid</div>
          <b className="ok">{fmt(totPaid)}</b>
        </div>
        <div>
          <div className="mu">Total share consumed</div>
          <b>{fmt(totShare)}</b>
        </div>
        <div>
          <div className="mu">Net balance</div>
          <b className={net >= 0 ? 'ok' : 'bad'}>
            {net >= 0 ? '+' : '−'}
            {fmt(Math.abs(net))}
          </b>
        </div>
      </div>

      <h3>Expenses paid ({paidList.length})</h3>
      {paidList.length ? (
        <ul className="plain rows" role="list">
          {paidList.map((e) => (
            <li className="r sp" key={e.id}>
              <span>
                {e.title} <span className="mu">({e.date})</span>
              </span>
              <b className="ok">+{fmt(e.amt)}</b>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mu">Did not pay for any expense.</p>
      )}

      <h3>Share of group expenses ({shareList.length})</h3>
      {shareList.length ? (
        <ul className="plain rows" role="list">
          {shareList.map(({ e, share }) => (
            <li className="r sp" key={e.id}>
              <span>
                {e.title}{' '}
                <span className="mu">
                  (paid by {nm(e.paidBy)}, {e.date})
                </span>
              </span>
              <b className="bad">−{fmt(share)}</b>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mu">No consumed shares.</p>
      )}
    </Modal>
  )
}

function DeleteTripModal() {
  const { trip, code, uid, closeModal, forgetTrip, setCode } = useT()
  return (
    <Modal
      title="Delete this trip?"
      onClose={closeModal}
      saveLabel="Delete permanently"
      onSave={async () => {
        await delTrip(code, uid)
        forgetTrip(code)
        setCode(null)
      }}
    >
      <p>
        <b>{trip.name}</b> and every stop, expense and member record in it will be deleted for
        everyone on the trip. This cannot be undone.
      </p>
    </Modal>
  )
}

function ModalHost({ spec }) {
  if (!spec) return null
  switch (spec.type) {
    case 'newTrip':
      return <NewTripModal />
    case 'joinTrip':
      return <JoinTripModal fixed={spec.fixed} />
    case 'stop':
      return <StopModal id={spec.id} ord={spec.ord} />
    case 'expense':
      return <ExpenseModal id={spec.id} />
    case 'addMember':
      return <AddMemberModal />
    case 'upi':
      return <UpiModal memberId={spec.memberId} />
    case 'audit':
      return <AuditModal memberId={spec.memberId} />
    case 'deleteTrip':
      return <DeleteTripModal />
    default:
      return null
  }
}

/* ------------------------------------------------------------------ *
 *  Tab 1 — Route
 * ------------------------------------------------------------------ */

function RouteTab() {
  const { trip, stops, exps, fmt, col, openModal, routeStats, onRouteStats } = useT()
  const transportSpend = exps
    .filter((e) => e.cat === 'transport')
    .reduce((s, e) => s + e.amt, 0)

  const swap = async (i, d) => {
    const a = stops[i]
    const b = stops[i + d]
    if (!b) return
    await Promise.all([
      updateDoc(D(col('stops/' + a.id)), { ord: b.ord }),
      updateDoc(D(col('stops/' + b.id)), { ord: a.ord }),
    ])
  }

  return (
    <div className="grid2">
      <section aria-labelledby="h-itin">
        <div className="r sp">
          <h2 id="h-itin">Itinerary ({stops.length} stops)</h2>
          {!trip.closed && (
            <button
              type="button"
              onClick={() =>
                openModal({ type: 'stop', ord: (stops[stops.length - 1]?.ord || 0) + 100 })
              }
            >
              <span aria-hidden="true">＋ </span>Add stop
            </button>
          )}
        </div>

        <ol className="plain stops" role="list">
          {stops.map((s, i) => {
            const prev = stops[i - 1]
            const next = stops[i + 1]
            const mid = prev ? (prev.ord + s.ord) / 2 : (s.ord || 0) - 50
            const leg = routeStats?.legs?.[i - 1]
            return (
              <li key={s.id}>
                {i > 0 && (
                  <div className="leg">
                    <select
                      aria-label={`Travel mode from ${prev.name} to ${s.name}`}
                      disabled={trip.closed}
                      value={s.mode || 'car'}
                      onChange={(e) =>
                        updateDoc(D(col('stops/' + s.id)), { mode: e.target.value })
                      }
                    >
                      {MODES.map(([k, x]) => (
                        <option key={k} value={k}>
                          {x}
                        </option>
                      ))}
                    </select>
                    {leg && (
                      <span className="mu tiny">
                        {leg.km} km · ~{hhmm(leg.mins)} (drive est.)
                      </span>
                    )}
                    {!trip.closed && (
                      <button
                        type="button"
                        className="g s"
                        onClick={() => openModal({ type: 'stop', ord: mid })}
                      >
                        <span aria-hidden="true">＋ </span>
                        Insert stop<span className="sr"> before {s.name}</span>
                      </button>
                    )}
                  </div>
                )}

                <div className="c">
                  <div className="r sp">
                    <h3 className="stopname">
                      <span className="pin" aria-hidden="true">
                        {i + 1}
                      </span>
                      {s.name}
                      {i === 0 && <span className="tag">origin</span>}
                      {i === stops.length - 1 && i > 0 && <span className="tag">destination</span>}
                    </h3>
                    {!trip.closed && (
                      <div className="r">
                        {i > 0 && (
                          <button
                            type="button"
                            className="g s"
                            aria-label={`Move ${s.name} earlier`}
                            onClick={() => swap(i, -1)}
                          >
                            <span aria-hidden="true">↑</span>
                          </button>
                        )}
                        {next && (
                          <button
                            type="button"
                            className="g s"
                            aria-label={`Move ${s.name} later`}
                            onClick={() => swap(i, 1)}
                          >
                            <span aria-hidden="true">↓</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="g s"
                          aria-label={`Edit ${s.name}`}
                          onClick={() => openModal({ type: 'stop', id: s.id })}
                        >
                          Edit
                        </button>
                        {stops.length > 2 && (
                          <button
                            type="button"
                            className="g s"
                            aria-label={`Delete stop ${s.name}`}
                            onClick={() => deleteDoc(D(col('stops/' + s.id)))}
                          >
                            <span aria-hidden="true">✕</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <p className="mu">
                    {[
                      s.arr && 'Arrives ' + s.arr.replace('T', ' '),
                      s.dep && 'Departs ' + s.dep.replace('T', ' '),
                      s.stay,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {s.notes && <p className="notes">{s.notes}</p>}
                </div>
              </li>
            )
          })}
        </ol>
      </section>

      <section aria-labelledby="h-map">
        <h2 id="h-map">Live road map &amp; transit</h2>
        <RouteMap stops={stops} onStats={onRouteStats} />
        {routeStats?.km > 0 && transportSpend > 0 && (
          <div className="c r sp">
            <span className="mu">Average transport cost per km</span>
            <b>{fmt(Math.round(transportSpend / routeStats.km))} / km</b>
          </div>
        )}
      </section>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 *  Tab 2 — Expenses
 * ------------------------------------------------------------------ */

function ExpensesTab() {
  const { trip, exps, members, me, admin, fmt, nm, dayN, col, openModal } = useT()
  const [cf, setCf] = useState('all')

  const list = exps.filter((e) => (cf === 'all' ? true : cf === 'fixed' ? e.fixed : e.cat === cf))
  const tot = exps.reduce((s, e) => s + e.amt, 0)
  const shownTot = list.reduce((s, e) => s + e.amt, 0)
  const catTotals = CATS.map((c) => [
    c,
    exps.filter((e) => e.cat === c).reduce((s, e) => s + e.amt, 0),
  ]).filter((r) => r[1] > 0)

  return (
    <>
      <div className="r sp">
        <h2>Expenses ({list.length})</h2>
        {!trip.closed && (
          <button type="button" onClick={() => openModal({ type: 'expense' })}>
            <span aria-hidden="true">＋ </span>Add expense
          </button>
        )}
      </div>

      {tot > 0 && (
        <div className="c">
          <div className="r sp">
            <div>
              <div className="mu">{cf === 'all' ? 'Total logged spend' : `Filtered: ${cf}`}</div>
              <b className="big">{fmt(shownTot)}</b>
            </div>
            <ul className="plain r chips" role="list">
              {members.map((m, idx) => {
                const paid = exps.filter((e) => e.paidBy === m.id).reduce((s, e) => s + e.amt, 0)
                return (
                  <li key={m.id} className="chip">
                    <span
                      className="av"
                      aria-hidden="true"
                      style={{ background: COL_PALETTE[idx % COL_PALETTE.length] }}
                    >
                      {m.name[0]?.toUpperCase()}
                    </span>
                    <span>
                      <b>{m.name}</b> <span className="mu">paid {fmt(paid)}</span>
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>

          <div className="catbar" aria-hidden="true">
            {catTotals.map(([c, v]) => (
              <div
                key={c}
                style={{ width: `${(v / tot) * 100}%`, background: CAT_META[c]?.[1] }}
              />
            ))}
          </div>
          <ul className="plain r catkey" role="list">
            {catTotals.map(([c, v]) => (
              <li key={c} className="mu tiny">
                <span className="swatch" aria-hidden="true" style={{ background: CAT_META[c]?.[1] }} />
                {titleCase(c)} {Math.round((v / tot) * 100)}% ({fmt(v)})
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="r filters" role="group" aria-label="Filter expenses by category">
        {['all', 'fixed', ...CATS].map((c) => (
          <button
            key={c}
            type="button"
            className={cf === c ? 's' : 'g s'}
            aria-pressed={cf === c}
            onClick={() => setCf(c)}
          >
            {titleCase(c)}
          </button>
        ))}
      </div>

      {list.length ? (
        <ul className="plain" role="list">
          {list.map((e) => {
            const sp = splitOf(e)
            const [ico, colr] = CAT_META[e.cat] || ['🧾', '#475569']
            const payerIdx = members.findIndex((m) => m.id === e.paidBy)
            const n = Object.keys(sp).length
            return (
              <li className="c" key={e.id}>
                <div className="r sp top">
                  <div className="r expmain">
                    <div
                      className="catico"
                      aria-hidden="true"
                      style={{
                        background: `color-mix(in srgb, ${colr} 18%, transparent)`,
                        border: `1px solid color-mix(in srgb, ${colr} 45%, transparent)`,
                      }}
                    >
                      {ico}
                    </div>
                    <div>
                      <h3 className="expt">
                        {e.title}
                        <span className="tag">{e.cat}</span>
                        {e.fixed && <span className="tag">fixed</span>}
                      </h3>
                      <p className="mu">
                        Day {dayN(e.date)} ({e.date}) · Paid by{' '}
                        <span
                          className="av sm"
                          aria-hidden="true"
                          style={{
                            background: COL_PALETTE[Math.max(0, payerIdx) % COL_PALETTE.length],
                          }}
                        >
                          {nm(e.paidBy)[0]?.toUpperCase()}
                        </span>{' '}
                        <b>{nm(e.paidBy)}</b>
                      </p>
                    </div>
                  </div>
                  <div className="amtcol">
                    <b className="big2">{fmt(e.amt)}</b>
                    <div className="mu tiny">
                      split {n} {n === 1 ? 'way' : 'ways'}
                    </div>
                  </div>
                </div>

                <ul className="plain r chips" role="list">
                  {Object.entries(sp).map(([mid, v]) => {
                    const mIdx = members.findIndex((m) => m.id === mid)
                    return (
                      <li key={mid} className="chip">
                        <span
                          className="av sm"
                          aria-hidden="true"
                          style={{
                            background: COL_PALETTE[Math.max(0, mIdx) % COL_PALETTE.length],
                          }}
                        >
                          {nm(mid)[0]?.toUpperCase()}
                        </span>
                        {nm(mid)} <b>{fmt(v)}</b>
                      </li>
                    )
                  })}
                </ul>

                {!trip.closed && (me?.id === e.paidBy || admin) && (
                  <div className="r">
                    <button
                      type="button"
                      className="g s"
                      aria-label={`Edit expense ${e.title}`}
                      onClick={() => openModal({ type: 'expense', id: e.id })}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="g s"
                      aria-label={`Delete expense ${e.title}`}
                      onClick={() => deleteDoc(D(col('expenses/' + e.id)))}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="c mu">No expenses logged yet.</p>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ *
 *  Tab 3 — People
 * ------------------------------------------------------------------ */

function PeopleTab() {
  const { code, uid, members, admin, col, openModal } = useT()
  return (
    <>
      <div className="r sp">
        <h2>Group ({members.length})</h2>
        <div className="r">
          <CopyButton
            className="g"
            label="Copy invite link"
            done="Link copied!"
            text={() => inviteUrl(code)}
          />
          {admin && (
            <button type="button" onClick={() => openModal({ type: 'addMember' })}>
              <span aria-hidden="true">＋ </span>Add person
            </button>
          )}
        </div>
      </div>

      <ul className="plain" role="list">
        {members.map((m) => {
          const isMe = m.id === uid || m.uid === uid
          return (
            <li className="c r sp" key={m.id}>
              <div>
                <h3 className="pname">
                  {m.name}
                  <span className="tag">{m.role}</span>
                  {isMe && <span className="tag">you</span>}
                  {!m.uid && <span className="tag">unclaimed</span>}
                </h3>
                <p className="mu">
                  Joined {m.joined}
                  {m.left ? ` · Left ${m.left}` : ' · Active'}
                  {m.upi && ` · UPI ${m.upi}`}
                </p>
              </div>
              <div className="r">
                {(m.uid === uid || admin) && (
                  <button
                    type="button"
                    className="g s"
                    aria-label={`${m.upi ? 'Edit' : 'Add'} UPI ID for ${m.name}`}
                    onClick={() => openModal({ type: 'upi', memberId: m.id })}
                  >
                    {m.upi ? 'Edit UPI' : 'Add UPI'}
                  </button>
                )}
                {admin && !isMe && (
                  <>
                    <button
                      type="button"
                      className="g s"
                      aria-label={
                        m.role === 'admin' ? `Demote ${m.name} to member` : `Make ${m.name} an admin`
                      }
                      onClick={() =>
                        updateDoc(D(col('members/' + m.id)), {
                          role: m.role === 'admin' ? 'member' : 'admin',
                        })
                      }
                    >
                      {m.role === 'admin' ? 'Make member' : 'Make admin'}
                    </button>
                    <button
                      type="button"
                      className="g s"
                      aria-label={
                        m.left ? `Re-activate ${m.name}` : `Mark ${m.name} as having left the trip`
                      }
                      onClick={() =>
                        updateDoc(D(col('members/' + m.id)), { left: m.left ? null : today() })
                      }
                    >
                      {m.left ? 'Re-activate' : 'Mark left'}
                    </button>
                  </>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}

/* ------------------------------------------------------------------ *
 *  Tab 4 — Insights & Settle
 * ------------------------------------------------------------------ */

function SettleTab() {
  const { trip, code, members, exps, admin, cur, fmt, nm, openModal } = useT()

  const b = balances(members, exps)
  const { optimal: plan, greedyCount, optimalCount } = settle(members, exps)
  const paidTransfers = trip.paidTransfers || {}
  const tot = exps.reduce((s, e) => s + e.amt, 0)
  const perHead = members.length ? Math.round(tot / members.length) : 0
  const maxVal = Math.max(
    1,
    ...members.map((m) => Math.max(b[m.id]?.paid || 0, b[m.id]?.cons || 0))
  )

  const groupBy = (f) => {
    const o = {}
    exps.forEach((e) => {
      const k = f(e)
      o[k] = (o[k] || 0) + e.amt
    })
    return Object.entries(o)
  }

  const summaryText = () =>
    [
      `${trip.name} — settlement (${fmt(tot)} total, ${fmt(perHead)} per person)`,
      ...(plan.length
        ? plan.map((p) => `- ${nm(p.f)} pays ${nm(p.t)}: ${fmt(p.a)}`)
        : ['All settled!']),
    ].join('\n')

  const exportCsv = () => {
    const esc = (s) => `"${String(s).replace(/"/g, '""')}"`
    const rows = [
      ['Date', 'Title', 'Category', 'Paid By', 'Amount', 'Split', 'Fixed'],
      ...exps.map((e) => [
        e.date,
        esc(e.title),
        e.cat,
        esc(nm(e.paidBy)),
        (e.amt / 100).toFixed(2),
        e.split,
        e.fixed ? 'Yes' : 'No',
      ]),
    ]
    // Leading BOM so Excel reads UTF-8 names correctly.
    const blob = new Blob(['﻿' + rows.map((r) => r.join(',')).join('\n')], {
      type: 'text/csv;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const a = Object.assign(document.createElement('a'), {
      href: url,
      download: `${trip.name.replace(/\s+/g, '_')}_expenses.csv`,
    })
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      <div className="c r sp">
        <div className="r totals">
          <div>
            <div className="mu">Total trip cost</div>
            <b className="big">{fmt(tot)}</b>
          </div>
          <div>
            <div className="mu">Average per person</div>
            <b className="big">{fmt(perHead)}</b>
          </div>
        </div>
        <div className="r">
          <CopyButton className="g" label="Copy summary" text={summaryText} />
          <button type="button" className="g" onClick={exportCsv}>
            Export CSV
          </button>
          {admin && (
            <>
              <button
                type="button"
                onClick={() => updateDoc(D('trips/' + code), { closed: !trip.closed })}
              >
                {trip.closed ? 'Reopen trip' : 'Close trip & finalise'}
              </button>
              <button
                type="button"
                className="g danger"
                onClick={() => openModal({ type: 'deleteTrip' })}
              >
                Delete trip
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid2">
        <section aria-labelledby="h-cat">
          <h2 id="h-cat">Spend breakdown</h2>
          <div className="c">
            {tot > 0 ? (
              <Donut rows={groupBy((e) => e.cat).sort((x, y) => y[1] - x[1])} tot={tot} fmt={fmt} />
            ) : (
              <p className="mu">No expenses yet.</p>
            )}
          </div>
        </section>
        <section aria-labelledby="h-day">
          <h2 id="h-day">Spending by day</h2>
          <div className="c">
            {tot > 0 ? (
              <DayChart
                rows={groupBy((e) => e.date).sort((x, y) => x[0].localeCompare(y[0]))}
                fmt={fmt}
              />
            ) : (
              <p className="mu">No expenses yet.</p>
            )}
          </div>
        </section>
      </div>

      <h2>{trip.closed ? 'Final' : 'Live'} paid vs. share</h2>
      <p className="mu">Select a person to see exactly how their balance was built.</p>
      <ul className="plain grid2" role="list">
        {members.map((m) => {
          const x = b[m.id] || { paid: 0, cons: 0 }
          const n = x.paid - x.cons
          return (
            <li key={m.id}>
              <button
                type="button"
                className="c cardbtn"
                onClick={() => openModal({ type: 'audit', memberId: m.id })}
              >
                <span className="r sp">
                  <span>
                    <b>{m.name}</b> <span className="mu tiny">why? →</span>
                  </span>
                  <b className={n >= 0 ? 'ok' : 'bad'}>
                    {n >= 0 ? 'is owed ' : 'owes '}
                    {fmt(Math.abs(n))}
                  </b>
                </span>
                <span className="r sp mu">
                  <span>Paid</span>
                  <span>{fmt(x.paid)}</span>
                </span>
                <span className="track" aria-hidden="true">
                  <span className="fill okbg" style={{ width: `${(x.paid / maxVal) * 100}%` }} />
                </span>
                <span className="r sp mu">
                  <span>Share</span>
                  <span>{fmt(x.cons)}</span>
                </span>
                <span className="track" aria-hidden="true">
                  <span className="fill shbg" style={{ width: `${(x.cons / maxVal) * 100}%` }} />
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      <div className="r sp">
        <h2>Optimal settlement plan ({optimalCount} transfers)</h2>
        {greedyCount > optimalCount && (
          <span className="tag ok">
            Bitmask DP saved {greedyCount - optimalCount} transfer
            {greedyCount - optimalCount === 1 ? '' : 's'} vs greedy ({greedyCount})
          </span>
        )}
      </div>

      {plan.length ? (
        <ul className="plain" role="list">
          {plan.map((p) => {
            const key = `${p.f}_${p.t}`
            const done = !!paidTransfers[key]
            const payee = members.find((m) => m.id === p.t)
            const upiId = payee?.upi?.trim()
            const upiUrl =
              upiId &&
              cur === 'INR' &&
              `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(
                nm(p.t)
              )}&am=${(p.a / 100).toFixed(2)}&cu=${cur}&tn=${encodeURIComponent(
                trip.name + ' TripSplit'
              )}`
            const label = `${nm(p.f)} pays ${nm(p.t)} ${fmt(p.a)}`
            return (
              <li className="c r sp" key={key} data-done={done || undefined}>
                <span>
                  <b className={done ? 'struck' : undefined}>
                    {nm(p.f)} pays {nm(p.t)}
                  </b>{' '}
                  {done && <span className="tag ok">paid</span>}
                </span>
                <div className="r">
                  <b className="amt-due">{fmt(p.a)}</b>
                  {!done && !upiUrl && (
                    <CopyButton
                      label="Copy amount"
                      aria-label={`Copy the amount ${fmt(p.a)} for ${label}`}
                      text={(p.a / 100).toFixed(2)}
                    />
                  )}
                  {upiUrl && !done && (
                    <a className="upi" href={upiUrl} aria-label={`Pay ${nm(p.t)} ${fmt(p.a)} via UPI`}>
                      Pay via UPI
                    </a>
                  )}
                  <button
                    type="button"
                    className="g s"
                    aria-label={
                      done ? `Mark ${label} as not paid` : `Mark ${label} as paid`
                    }
                    onClick={() =>
                      updateDoc(D('trips/' + code), { [`paidTransfers.${key}`]: !done })
                    }
                  >
                    {done ? 'Undo' : 'Mark paid'}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="c mu">All settled — nothing left to pay.</p>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ *
 *  App shell
 * ------------------------------------------------------------------ */

export default function App() {
  const [user, setUser] = useState(undefined)
  const [code, setCode] = useState(null)
  const [tab, setTab] = useState('route')
  const [modal, setModal] = useState(null)
  const [authErr, setAuthErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [pendingJoin, setPendingJoin] = useState(null)
  const [routeStats, setRouteStats] = useState(null)
  const [trips, setTrips] = useState(() => store('ts') || [])

  const uid = user?.uid || null
  const T = useTrip(code)
  const { trip, members, stops, exps } = T

  /* --- stable callbacks ------------------------------------------- */

  const closeModal = useCallback(() => setModal(null), [])
  const openModal = useCallback((spec) => setModal(spec), [])

  // Identical stats must not produce a new state object, or RouteMap's
  // report -> setState -> re-render cycle never terminates.
  const onRouteStats = useCallback((s) => {
    setRouteStats((prev) => (JSON.stringify(prev) === JSON.stringify(s) ? prev : s))
  }, [])

  const rememberTrip = useCallback((c, n) => {
    setTrips((prev) => {
      const i = prev.findIndex((x) => x.c === c)
      if (i >= 0 && (!n || prev[i].n === n)) return prev
      const next =
        i >= 0 ? prev.map((x, k) => (k === i ? { ...x, n } : x)) : [...prev, { c, n: n || '' }]
      store('ts', next)
      return next
    })
  }, [])

  const forgetTrip = useCallback((c) => {
    setTrips((prev) => {
      const next = prev.filter((x) => x.c !== c)
      store('ts', next)
      return next
    })
  }, [])

  const openTrip = useCallback(
    (c, n) => {
      rememberTrip(c, n)
      setTab('route')
      setCode(c)
    },
    [rememberTrip]
  )

  /* --- effects ----------------------------------------------------- */

  useEffect(() => {
    const j = new URLSearchParams(window.location.search).get('join')
    if (j) {
      setPendingJoin(j.trim().toUpperCase())
      window.history.replaceState({}, '', window.location.pathname)
    }
    return onAuthStateChanged(auth, (u) => {
      setUser(u || null)
      if (u?.displayName && !store('nm')) store('nm', u.displayName)
    })
  }, [])

  useEffect(() => {
    if (user && pendingJoin) {
      setModal({ type: 'joinTrip', fixed: pendingJoin })
      setPendingJoin(null)
    }
  }, [user, pendingJoin])

  useEffect(() => setRouteStats(null), [code])

  useEffect(() => {
    if (code && trip?.name) rememberTrip(code, trip.name)
  }, [code, trip?.name, rememberTrip])

  /* --- derived ----------------------------------------------------- */

  const me = members.find((m) => m.id === uid || m.uid === uid)
  const admin = me?.role === 'admin'
  const cur = trip?.cur || 'INR'

  const fmt = (p) => {
    try {
      return (p / 100).toLocaleString(undefined, { style: 'currency', currency: cur })
    } catch {
      return (p / 100).toFixed(2)
    }
  }
  const nm = (id) => members.find((m) => m.id === id)?.name || '?'
  const dayN = (d) =>
    trip?.start ? Math.round((new Date(d) - new Date(trip.start)) / 864e5) + 1 : ''
  const col = (n) => 'trips/' + code + '/' + n

  const ctx = {
    user,
    uid,
    code,
    trip,
    members,
    stops,
    exps,
    me,
    admin,
    cur,
    fmt,
    nm,
    dayN,
    col,
    ttlExtra: trip?.expiresAt ? { expiresAt: trip.expiresAt } : {},
    routeStats,
    onRouteStats,
    openModal,
    closeModal,
    rememberTrip,
    forgetTrip,
    openTrip,
    setCode,
  }

  /* --- demo sandbox ------------------------------------------------ */

  const demo = async () => {
    if (busy) return
    setBusy(true)
    setAuthErr('')
    try {
      const currentUid = await getUid()
      const u = store('nm') || user?.displayName || 'Aman'
      const id = newCode()
      const mem = (name, joined, upi = '', role = 'member', id2 = rid()) => ({
        id: id2,
        d: { name, uid: null, role, joined, left: null, upi },
      })
      const am = {
        id: currentUid,
        d: { name: u, uid: currentUid, role: 'admin', joined: '2026-12-01', left: null, upi: '' },
      }
      // '@demo' is not a real UPI handle, so demo links can never pay a stranger.
      const R = mem('Riya', '2026-12-01', 'riya@demo')
      const K = mem('Karan', '2026-12-01', 'karan@demo')
      const N = mem('Neha', '2026-12-04')
      const P = ['Delhi', 'Jaipur', 'Ajmer', 'Pushkar', 'Udaipur']
      const md = ['train', 'car', 'car', 'bus', 'car']
      const st = P.map((n, i) => ({
        id: rid(),
        d: { name: n, ord: i * 100, mode: md[i], arr: '', dep: '', stay: '', notes: '' },
      }))
      const x = (title, a, cat, d, p, w, fixed) => ({
        id: rid(),
        d: {
          title,
          amt: a * 100,
          cat,
          date: '2026-12-0' + d,
          paidBy: p.id,
          split: 'equal',
          fixed: !!fixed,
          people: w.map((z) => z.id),
          exact: {},
        },
      })
      const all3 = [am, R, K]
      const ttl = Timestamp.fromDate(new Date(Date.now() + 7 * 864e5))
      await mkTrip(
        id,
        {
          name: 'Rajasthan Trip (demo)',
          origin: 'Delhi',
          dest: 'Udaipur',
          start: '2026-12-01',
          end: '2026-12-06',
          cur: 'INR',
          closed: false,
          createdBy: currentUid,
        },
        [am, R, K, N],
        st,
        [
          x('Jaipur hotel', 9000, 'stay', 1, am, all3, 1),
          x('Dinner in Jaipur', 2400, 'food', 2, R, all3),
          x('Ajmer cab', 3000, 'transport', 3, am, all3),
          x('Scooter rental', 1200, 'transport', 4, K, [am, R, K, N]),
          x('Pushkar lunch', 1000, 'food', 5, N, [am, R, K, N]),
        ],
        ttl
      )
      openTrip(id, 'Rajasthan Trip (demo)')
    } catch (e) {
      setAuthErr(e.message || 'Could not create the demo trip.')
    } finally {
      setBusy(false)
    }
  }

  /* --- tab keyboard navigation (WAI-ARIA tabs pattern) -------------- */

  const onTabKey = (e) => {
    const i = TABS.findIndex((t) => t[0] === tab)
    let j = null
    if (e.key === 'ArrowRight') j = (i + 1) % TABS.length
    else if (e.key === 'ArrowLeft') j = (i - 1 + TABS.length) % TABS.length
    else if (e.key === 'Home') j = 0
    else if (e.key === 'End') j = TABS.length - 1
    if (j === null) return
    e.preventDefault()
    setTab(TABS[j][0])
    document.getElementById('tab-' + TABS[j][0])?.focus()
  }

  /* --- screens ------------------------------------------------------ */

  let body

  if (user === undefined) {
    body = (
      <p className="ld" role="status">
        Loading…
      </p>
    )
  } else if (!user) {
    body = (
      <div className="hero">
        <p className="pill">Collaborative group trip planner</p>
        <h1>Plan multi-stop trips together. Settle up in one tap.</h1>
        <p className="mu lede">
          Build shared routes on a live road map, split costs fairly when friends join late or
          leave early, and compute provably optimal settlements automatically.
        </p>
        <div className="c herocard">
          <div className="r">
            <button
              type="button"
              className="grow"
              onClick={() => {
                setAuthErr('')
                signInGoogle().catch((e) => setAuthErr(e.message))
              }}
            >
              Continue with Google
            </button>
            <button
              type="button"
              className="g grow"
              onClick={() => {
                setAuthErr('')
                getUid().catch((e) => setAuthErr(e.message))
              }}
            >
              Continue as guest
            </button>
          </div>
          <div className="demoRow">
            <button type="button" className="g s" disabled={busy} onClick={demo}>
              {busy ? 'Creating demo…' : 'Evaluator demo: sample Rajasthan trip'}
            </button>
          </div>
          {authErr && (
            <p className="bad err" role="alert">
              {authErr}
            </p>
          )}
        </div>
      </div>
    )
  } else if (!code) {
    body = (
      <>
        <div className="r sp">
          <div>
            <h1>TripSplit</h1>
            <p className="mu">
              Signed in as <b>{user.displayName || user.email || 'Guest'}</b>
            </p>
          </div>
          <button
            type="button"
            className="g s"
            onClick={() => {
              logOut()
              setCode(null)
            }}
          >
            Sign out
          </button>
        </div>

        <div className="r actions">
          <button type="button" onClick={() => openModal({ type: 'newTrip' })}>
            <span aria-hidden="true">＋ </span>New trip
          </button>
          <button type="button" className="g" onClick={() => openModal({ type: 'joinTrip' })}>
            Join with code
          </button>
          <button type="button" className="g" disabled={busy} onClick={demo}>
            {busy ? 'Creating demo…' : 'Load demo trip'}
          </button>
        </div>

        <h2>Your trips</h2>
        {trips.length ? (
          <ul className="plain" role="list">
            {trips.map((x) => (
              <li className="c r sp" key={x.c}>
                <b>{x.n || x.c}</b>
                <div className="r">
                  <button type="button" className="s" onClick={() => openTrip(x.c, x.n)}>
                    Open {x.c}
                  </button>
                  <button
                    type="button"
                    className="g s"
                    aria-label={`Remove ${x.n || x.c} from this list`}
                    onClick={() => forgetTrip(x.c)}
                  >
                    <span aria-hidden="true">✕</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="c mu">No trips yet. Create one, join with a code, or load the demo.</p>
        )}
        {authErr && (
          <p className="bad err" role="alert">
            {authErr}
          </p>
        )}
      </>
    )
  } else if (T.err) {
    body = (
      <>
        <p className="c bad" role="alert">
          {T.err}
        </p>
        <button type="button" className="g" onClick={() => setCode(null)}>
          <span aria-hidden="true">← </span>Back to your trips
        </button>
      </>
    )
  } else if (!T.ready || !trip) {
    body = (
      <p className="ld" role="status">
        Loading trip…
      </p>
    )
  } else if (members.length > 0 && !me) {
    body = (
      <div className="c">
        <h1>You are not a member of this trip yet</h1>
        <p className="mu">
          You are signed in with a different account from the one that joined. Join to view and
          edit it.
        </p>
        <div className="r">
          <button type="button" onClick={() => openModal({ type: 'joinTrip', fixed: code })}>
            Join this trip
          </button>
          <button type="button" className="g" onClick={() => setCode(null)}>
            <span aria-hidden="true">← </span>Back
          </button>
        </div>
      </div>
    )
  } else {
    body = (
      <>
        <div className="r sp">
          <button type="button" className="g s" onClick={() => setCode(null)}>
            <span aria-hidden="true">← </span>Trips
          </button>
          <div className="r">
            <span className="mu">
              Join code <b className="joincode">{code}</b>
            </span>
            <CopyButton label="Copy link" done="Copied!" text={() => inviteUrl(code)} />
          </div>
        </div>

        <h1>
          {trip.name} {trip.closed && <span className="tag">finalised</span>}
        </h1>
        <p className="mu">
          {trip.origin} → {trip.dest} · {trip.start} to {trip.end} · {cur}
        </p>

        <div className="tabs" role="tablist" aria-label="Trip sections">
          {TABS.map(([k, label, icon]) => (
            <button
              key={k}
              type="button"
              id={'tab-' + k}
              role="tab"
              aria-selected={tab === k}
              aria-controls={'panel-' + k}
              tabIndex={tab === k ? 0 : -1}
              className={tab === k ? 'on' : ''}
              onClick={() => setTab(k)}
              onKeyDown={onTabKey}
            >
              <span aria-hidden="true">{icon} </span>
              {label}
            </button>
          ))}
        </div>

        <div id={'panel-' + tab} role="tabpanel" aria-labelledby={'tab-' + tab}>
          {tab === 'route' ? (
            <RouteTab />
          ) : tab === 'exp' ? (
            <ExpensesTab />
          ) : tab === 'ppl' ? (
            <PeopleTab />
          ) : (
            <SettleTab />
          )}
        </div>
      </>
    )
  }

  return (
    <Ctx.Provider value={ctx}>
      <style>{CSS}</style>
      <a className="skip" href="#main">
        Skip to main content
      </a>
      <main id="main">{body}</main>
      <ModalHost spec={modal} />
    </Ctx.Provider>
  )
}

/* ------------------------------------------------------------------ *
 *  Styles
 *
 *  Contrast notes:
 *   --pr  is only ever a solid fill behind white text   (5.2:1)
 *   --pt  is brand-coloured text on white or on a tint  (5.5:1+)
 *   --bdf is the border for form controls               (3.3:1)
 *   --bd  is decorative only (dividers, card outlines)
 * ------------------------------------------------------------------ */

const CSS = `
:root{
  --bg:#f6f6fb; --cd:#fff; --tx:#16162b; --mu:#4f4f63;
  --pr:#c2410c; --pt:#9a3412;
  --bd:#dcdce8; --bdf:#8c8ca4;
  --ok:#15803d; --okt:#0f5132;
  --bad:#b91c1c; --badt:#991b1b;
  color-scheme:light dark;
}
@media(prefers-color-scheme:dark){:root{
  --bg:#0c0d10; --cd:#16181d; --tx:#f3f4f6; --mu:#a7aebb;
  --pr:#9a3412; --pt:#ff9478;
  --bd:#2a2e39; --bdf:#6b7280;
  --ok:#4ade80; --okt:#86efac;
  --bad:#f87171; --badt:#fca5a5;
}}

*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--tx);
  font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
#main{max-width:960px;margin:0 auto;padding:16px 18px 90px}

h1{font-size:24px;margin:6px 0;color:var(--tx)}
h2{font-size:16px;margin:18px 0 8px;color:var(--tx)}
h3{font-size:14px;margin:14px 0 6px;color:var(--tx)}
p{margin:4px 0}

/* visually hidden, still announced */
.sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;
  clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}
.skip{position:absolute;left:8px;top:-60px;z-index:3000;padding:10px 14px;border-radius:8px;
  background:var(--cd);color:var(--tx);border:1px solid var(--bdf);
  text-decoration:none;font-weight:600;transition:top .15s ease}
.skip:focus{top:8px}

.plain{list-style:none;margin:0;padding:0}
.rows>li{padding:6px 0;border-bottom:1px solid var(--bd)}

/* ---- landing ---- */
.hero{text-align:center;padding:56px 12px 24px;animation:fadeIn .35s ease}
.hero h1{font-size:34px;max-width:560px;margin:14px auto;line-height:1.15}
.lede{max-width:480px;margin:0 auto 20px;font-size:15px}
.pill{display:inline-block;padding:5px 12px;border-radius:99px;font-size:13px;font-weight:600;
  background:color-mix(in srgb,var(--pr) 15%,transparent);color:var(--pt)}
.herocard{max-width:460px;margin:0 auto;padding:18px}
.herocard .r{justify-content:center}
.grow{flex:1}
.demoRow{margin-top:14px;text-align:center}

/* ---- layout ---- */
.grid2{display:grid;grid-template-columns:1fr;gap:14px}
@media(min-width:740px){.grid2{grid-template-columns:1fr 1fr}}
.c{background:var(--cd);border:1px solid var(--bd);border-radius:14px;padding:14px;margin:8px 0;
  animation:slideUp .25s ease both;transition:border-color .16s ease}
.c:hover{border-color:color-mix(in srgb,var(--pr) 45%,var(--bd))}
.r{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sp{justify-content:space-between}
.top{align-items:flex-start}
.actions{margin:12px 0}
.totals{gap:24px}
.mu{color:var(--mu);font-size:13px}
.tiny{font-size:11px}
.big{font-size:22px}
.big2{font-size:17px}
.ok{color:var(--ok)}
.bad{color:var(--bad)}
.err{margin-top:8px;font-size:13px}
.struck{text-decoration:line-through}
.ld{text-align:center;padding:60px;color:var(--mu)}
.notes{margin-top:4px}

/* ---- itinerary ---- */
.stops>li{margin:0}
.stopname{display:flex;align-items:center;flex-wrap:wrap;gap:4px;font-size:15px;margin:0}
.pin{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;
  background:var(--pr);color:#fff;font-size:12px;font-weight:700;margin-right:8px}
.leg{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:4px 14px;
  border-left:3px dashed var(--pr);margin-left:18px}
.leg select{width:auto}
.tag{font-size:11px;border-radius:6px;padding:2px 7px;margin-left:6px;
  background:color-mix(in srgb,var(--tx) 9%,transparent);color:var(--tx)}
.tag.ok{background:color-mix(in srgb,var(--ok) 16%,transparent);color:var(--okt)}

/* ---- expenses ---- */
.expmain{gap:12px;align-items:center}
.expt{display:flex;align-items:center;flex-wrap:wrap;gap:2px;font-size:15px;margin:0}
.catico{width:40px;height:40px;border-radius:11px;display:grid;place-items:center;font-size:19px;
  flex:none}
.amtcol{text-align:right}
.filters{margin:10px 0 4px}
.chips{gap:6px;margin-top:10px}
.catbar{display:flex;height:8px;border-radius:99px;overflow:hidden;gap:2px;
  background:var(--bd);margin-top:10px}
.catbar>div{transition:width .4s ease}
.catkey{gap:12px;margin-top:8px}
.swatch{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;
  vertical-align:middle}
.av{display:inline-grid;place-items:center;width:20px;height:20px;border-radius:50%;
  color:#fff;font-size:11px;font-weight:700;vertical-align:middle;flex:none}
.av.sm{width:16px;height:16px;font-size:10px}
.chip{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:99px;
  background:color-mix(in srgb,var(--tx) 6%,transparent);border:1px solid var(--bd);font-size:12px}

/* ---- charts ---- */
.donut{gap:24px;justify-content:center}
.legend{flex:1;min-width:160px}
.legend li{margin:6px 0}
.daychart{display:flex;align-items:flex-end;gap:12px;height:150px;padding-top:22px}
.daycol{flex:1;display:flex;flex-direction:column;align-items:center;gap:6px}
.daybar{width:100%;max-width:34px;border-radius:6px 6px 2px 2px;
  background:linear-gradient(180deg,var(--pr),#9f1239);transition:height .4s ease}
.track{display:block;height:7px;background:var(--bd);border-radius:99px;overflow:hidden;margin-top:4px}
.fill{display:block;height:100%;border-radius:99px;transition:width .4s ease}
.okbg{background:#0f766e}.shbg{background:#4f46e5}

/* ---- settle ---- */
.cardbtn{display:block;width:100%;text-align:left;font:inherit;color:inherit;cursor:pointer;
  background:var(--cd);border:1px solid var(--bd);border-radius:14px;padding:14px;margin:8px 0}
.cardbtn:hover:not(:disabled){transform:none;opacity:1;
  border-color:color-mix(in srgb,var(--pr) 45%,var(--bd))}
.cardbtn .r{margin-top:6px}
.amt-due{color:var(--pt)}
.joincode{color:var(--pt);letter-spacing:2px}
[data-done]{opacity:.6}
.upi{display:inline-block;padding:7px 12px;border-radius:8px;font-size:13px;font-weight:600;
  text-decoration:none;background:color-mix(in srgb,var(--pr) 16%,transparent);color:var(--pt)}

/* ---- map ---- */
.mapwrap{border-radius:14px;overflow:hidden;border:1px solid var(--bd);background:var(--cd)}
.mapfoot{padding:8px 12px;border-top:1px solid var(--bd)}
.mapfoot .empty{text-align:center;padding:2px}
@media(prefers-color-scheme:dark){
  .leaflet-tile-pane{filter:invert(1) hue-rotate(180deg) brightness(.92) contrast(.9)}
}

/* ---- controls ---- */
button{background:var(--pr);color:#fff;border:0;border-radius:9px;padding:9px 14px;
  font:inherit;font-weight:600;min-height:38px;cursor:pointer;
  transition:transform .12s ease,opacity .15s ease}
button:hover:not(:disabled){opacity:.92;transform:translateY(-1px)}
button:active:not(:disabled){transform:scale(.97)}
button:disabled{opacity:.55;cursor:not-allowed}
button.g{background:transparent;color:var(--tx);border:1px solid var(--bdf)}
button.g:hover:not(:disabled){background:color-mix(in srgb,var(--tx) 7%,transparent)}
button.s{padding:7px 11px;font-size:13px;min-height:32px}
button.danger{color:var(--bad);border-color:var(--bad)}

input,select,textarea{width:100%;padding:9px;border:1px solid var(--bdf);border-radius:8px;
  background:var(--cd);color:var(--tx);font:inherit}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--pr)}
.f{margin-bottom:2px}
label{display:block;font-size:13px;color:var(--mu);margin:8px 0 3px}
.req{color:var(--bad)}
.hint{margin:4px 0 0}
.fs{border:1px solid var(--bd);border-radius:10px;padding:10px 12px;margin:12px 0 0}
.fs legend{font-size:13px;color:var(--mu);padding:0 4px}
.pp{display:flex;gap:8px;align-items:center;margin:4px 0}
.pp input[type=checkbox]{width:auto;min-width:18px;min-height:18px}
.pp label{margin:0}
.pp .amt{width:100px}
[data-off]{opacity:.55}

.tabs{position:sticky;top:0;background:var(--bg);display:flex;gap:6px;padding:10px 0;
  z-index:5;overflow-x:auto}
.tabs button{background:var(--cd);color:var(--tx);border:1px solid var(--bdf);white-space:nowrap}
.tabs button.on{background:var(--pr);color:#fff;border-color:var(--pr)}

button:focus-visible,a:focus-visible,[tabindex]:focus-visible{outline:3px solid var(--tx);
  outline-offset:2px}
input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid var(--tx);
  outline-offset:1px;border-color:var(--pr)}

/* ---- dialog ---- */
.mb{position:fixed;inset:0;background:rgba(0,0,0,.65);backdrop-filter:blur(3px);
  display:flex;align-items:flex-end;justify-content:center;z-index:2000}
.mc{background:var(--cd);width:100%;max-width:560px;max-height:92vh;overflow:auto;
  border-radius:16px 16px 0 0;padding:16px;animation:slideUp .22s ease}
@media(min-width:600px){.mb{align-items:center}.mc{border-radius:16px}}
.mt{font-size:17px;margin:0}
.mact{margin-top:14px;justify-content:flex-end}
.claim{margin-top:10px}

@keyframes fadeIn{from{opacity:0}to{opacity:1}}
@keyframes slideUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
@media(forced-colors:active){
  .c,.cardbtn,.chip,.mc{border:1px solid CanvasText}
  .tabs button.on{forced-color-adjust:none;background:Highlight;color:HighlightText}
}
`