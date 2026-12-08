import { useEffect, useId, useState } from 'react'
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


const MODES = [
  ['car', '🚗 Car / Cab'],
  ['bus', '🚌 Bus'],
  ['train', '🚆 Train'],
  ['flight', '✈️ Flight'],
  ['bike', '🏍️ Bike'],
  ['walk', '🚶 Walk'],
]
const CATS = ['stay', 'food', 'transport', 'activities', 'shopping', 'other']
const COL_PALETTE = ['#ff7a59', '#2dd4bf', '#f59e0b', '#818cf8', '#f472b6', '#94a3b8']

const rid = () => Math.random().toString(36).slice(2, 10)
const newCode = () =>
  Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('')
const today = () => new Date().toISOString().slice(0, 10)
const store = (k, v) =>
  v === undefined
    ? JSON.parse(localStorage.getItem(k) || 'null')
    : localStorage.setItem(k, JSON.stringify(v))

const D = (p) => doc(db, p)
const C = (p) => collection(db, p)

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
  // Delete everything except the admin's own member + uids docs first; those (and the
  // trip) go last in one atomic batch, because rules check the pre-batch state, so
  // isAdmin() is still true for every delete in the batch.
  const wipe = async (sub, keep = () => false) => {
    const snap = await getDocs(C(`${B}/${sub}`))
    await Promise.all(snap.docs.filter((d) => !keep(d)).map((d) => deleteDoc(D(`${B}/${sub}/${d.id}`))))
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

const cleanUpi = (v) => {
  const t = (v || '').trim()
  if (t && !/^[\w.\-]{2,}@[A-Za-z]{2,}$/.test(t)) throw Error('UPI ID should look like name@bank')
  return t
}

function useTrip(code) {
  const [s, set] = useState({ trip: null, members: [], stops: [], exps: [], err: '', ready: false })
  useEffect(() => {
    if (!code) {
      set({ trip: null, members: [], stops: [], exps: [], err: '', ready: false })
      return
    }
    const B = 'trips/' + code, st = { trip: null, members: [], stops: [], exps: [], err: '', ready: false }
    const up = (p) => set((prev) => ({ ...prev, ...p }))
    const u = [
      onSnapshot(
        D(B),
        (d) => {
          st.trip = d.exists() ? d.data() : null
          st.err = d.exists() ? '' : 'Trip not found — check the code.'
          st.ready = true
          up(st)
        },
        (e) => up({ err: e.message, ready: true })
      ),
      onSnapshot(C(B + '/members'), (q) => {
        st.members = q.docs.map((d) => ({ id: d.id, ...d.data() }))
        up(st)
      }),
      onSnapshot(C(B + '/stops'), (q) => {
        st.stops = q.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.ord || 0) - (b.ord || 0))
        up(st)
      }),
      onSnapshot(C(B + '/expenses'), (q) => {
        st.exps = q.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.date || '').localeCompare(a.date || ''))
        up(st)
      }),
    ]
    return () => u.forEach((f) => f())
  }, [code])
  return s
}

function F({ l, t = 'text', v, on, p, opts, ta }) {
  const id = useId()
  return (
    <>
      <label htmlFor={id}>{l}</label>
      {opts ? (
        <select id={id} value={v} onChange={(e) => on(e.target.value)}>
          {opts.map(([k, x]) => (
            <option key={k} value={k}>{x}</option>
          ))}
        </select>
      ) : ta ? (
        <textarea id={id} rows={2} value={v} placeholder={p} onChange={(e) => on(e.target.value)} />
      ) : (
        <input id={id} type={t} step={t === 'number' ? '0.01' : undefined} value={v} placeholder={p} onChange={(e) => on(e.target.value)} />
      )}
    </>
  )
}

function Modal({ title, onSave, onClose, hideSave, children }) {
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const dialogRef = useState(() => ({ current: null }))[0]

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    const focusable = el.querySelector('input,select,textarea,button:not(.g)') || el.querySelector('button')
    focusable?.focus()
  }, [dialogRef])

  const go = async () => {
    setErr('')
    setBusy(true)
    try {
      await onSave()
      onClose()
    } catch (e) {
      setErr(e.message || 'Error')
    }
    setBusy(false)
  }

  return (
    <div
      className="mb"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <div
        ref={dialogRef}
        className="mc"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <div className="r sp">
          <b style={{ fontSize: 17 }}>{title}</b>
          <button type="button" className="g s" aria-label="Close dialog" onClick={onClose}>
            ✕
          </button>
        </div>
        {children}
        {err && (
          <div className="bad" role="alert" style={{ marginTop: 8 }}>
            {err}
          </div>
        )}
        <div className="r">
          <button type="button" className="g" onClick={onClose}>
            {hideSave ? 'Close' : 'Cancel'}
          </button>
          {!hideSave && (
            <button type="button" disabled={busy} onClick={go}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

const Donut = ({ rows, tot, fmt }) => {
  let acc = 0
  return (
    <div className="r" style={{ gap: 24, justifyContent: 'center' }}>
      <svg
        width="160"
        height="160"
        viewBox="0 0 42 42"
        role="img"
        aria-label={`Spending by category: ${rows.map(([k, v]) => `${k} ${fmt(v)}`).join(', ') || 'none'}`}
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
      <div style={{ flex: 1, minWidth: 160 }}>
        {rows.map(([k, v], i) => (
          <div className="r sp" key={k} style={{ margin: '6px 0' }}>
            <span>
              <b style={{ color: COL_PALETTE[i % COL_PALETTE.length] }}>●</b> {k}{' '}
              <span className="mu">({tot ? Math.round((v / tot) * 100) : 0}%)</span>
            </span>
            <b>{fmt(v)}</b>
          </div>
        ))}
      </div>
    </div>
  )
}

const DayChart = ({ rows, fmt }) => {
  const mx = Math.max(1, ...rows.map((r) => r[1]))
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, height: 150, paddingTop: 22 }}>
      {rows.map(([k, v]) => (
        <div key={k} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
          <span className="mu" style={{ fontSize: 11 }}>
            {fmt(v)}
          </span>
          <div
            style={{
              width: '100%',
              maxWidth: 34,
              height: Math.max(8, (v / mx) * 100),
              borderRadius: '6px 6px 2px 2px',
              background: 'linear-gradient(180deg,var(--pr),#e11d48)',
              transition: 'height .4s ease',
            }}
          />
          <span className="mu" style={{ fontSize: 11 }}>
            {k.slice(5)}
          </span>
        </div>
      ))}
    </div>
  )
}

export default function App() {
  const [user, setUser] = useState(undefined)
  const [code, setCode] = useState(null)
  const [tab, setTab] = useState('route')
  const [modal, setModal] = useState(null)
  const [authErr, setAuthErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [pendingJoin, setPendingJoin] = useState(null)
  const [routeStats, setRouteStats] = useState(null)

  const uid = user?.uid || null
  const T = useTrip(code), { trip, members, stops, exps } = T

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
      setModal(<JoinTrip fixed={pendingJoin} />)
      setPendingJoin(null)
    }
  }, [user, pendingJoin])

  useEffect(() => {
    if (code && trip?.name) {
      const l = store('ts') || []
      const idx = l.findIndex((x) => x.c === code)
      if (idx >= 0 && l[idx].n !== trip.name) {
        l[idx].n = trip.name
        store('ts', l)
      }
    }
  }, [code, trip?.name])

  const me = members.find((m) => m.id === uid || m.uid === uid), admin = me?.role === 'admin'
  const cur = trip?.cur || 'INR'
  const nm = (id) => members.find((m) => m.id === id)?.name || '?'
  const fmt = (p) => {
    try {
      return (p / 100).toLocaleString(undefined, { style: 'currency', currency: cur })
    } catch {
      return (p / 100).toFixed(2)
    }
  }
  const dayN = (d) => (trip?.start ? Math.round((new Date(d) - new Date(trip.start)) / 864e5) + 1 : '')
  const col = (n) => 'trips/' + code + '/' + n
  const ttlExtra = trip?.expiresAt ? { expiresAt: trip.expiresAt } : {}
  const close = () => setModal(null)
  const open = (c) => {
    setCode(c)
    setTab('route')
    const l = store('ts') || []
    if (!l.find((x) => x.c === c)) store('ts', [...l, { c, n: '' }])
  }

  /* ----- home ----- */
  const NewTrip = () => {
    const [f, s] = useState({ n: '', o: '', d: '', st: today(), en: today(), c: 'INR', u: store('nm') || user?.displayName || '', upi: store('upi') || '' })
    return (
      <Modal
        title="New trip"
        onClose={close}
        onSave={async () => {
          if (!f.n || !f.o || !f.d || !f.u) throw Error('Fill name, origin, destination and your name')
          const myUpi = cleanUpi(f.upi)
          store('nm', f.u)
          if (myUpi) store('upi', myUpi)
          const id = newCode()
          const st = (name, ord) => ({ id: rid(), d: { name, ord, mode: 'car', arr: '', dep: '', stay: '', notes: '' } })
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
          store('ts', [...(store('ts') || []), { c: id, n: f.n }])
          open(id)
        }}
      >
        <F l="Trip name" v={f.n} on={(v) => s({ ...f, n: v })} />
        <F l="Origin" v={f.o} on={(v) => s({ ...f, o: v })} />
        <F l="Destination" v={f.d} on={(v) => s({ ...f, d: v })} />
        <F l="Start date" t="date" v={f.st} on={(v) => s({ ...f, st: v })} />
        <F l="End date" t="date" v={f.en} on={(v) => s({ ...f, en: v })} />
        <F l="Base currency (ISO code)" v={f.c} on={(v) => s({ ...f, c: v })} />
        <F l="Your name" v={f.u} on={(v) => s({ ...f, u: v })} />
        <F l="Your UPI ID (optional, to receive INR settlements)" p="name@upi" v={f.upi} on={(v) => s({ ...f, upi: v })} />
      </Modal>
    )
  }

  const JoinTrip = ({ fixed }) => {
    const [f, s] = useState({ c: fixed || '', u: store('nm') || user?.displayName || '', j: today(), upi: store('upi') || '' })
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
          setUnclaimed(t.exists() ? m.docs.filter((d) => !d.data().uid).map((d) => ({ id: d.id, ...d.data() })) : [])
        })
        .catch(() => {})
      return () => {
        live = false
      }
    }, [lookupCode])

    const finishJoin = async (claimId = null) => {
      if (lookupCode.length !== 6) throw Error('Enter a 6-character trip code')
      const myUpi = cleanUpi(f.upi)
      const snap = await getDoc(D('trips/' + lookupCode))
      if (!snap.exists()) throw Error('Trip not found')
      const tData = snap.data()
      const ttl = tData.expiresAt ? { expiresAt: tData.expiresAt } : {}
      const ms = await getDocs(C(`trips/${lookupCode}/members`))
      const ex = ms.docs.find((d) => d.id === uid || d.data().uid === uid)
      if (!ex) {
        if (claimId) {
          const oldRef = D(`trips/${lookupCode}/members/${claimId}`)
          const oldSnap = await getDoc(oldRef)
          if (!oldSnap.exists() || oldSnap.data().uid) throw Error('That profile was already claimed')
          // claim = set uid on the existing member doc (id never changes, so expense history stays intact)
          await updateDoc(oldRef, { uid, ...(myUpi ? { upi: myUpi } : {}) })
          await setDoc(D(`trips/${lookupCode}/uids/${uid}`), { memberId: claimId, ...ttl })
        } else {
          if (!f.u.trim()) throw Error('Enter your name')
          store('nm', f.u.trim())
          await setDoc(D(`trips/${lookupCode}/members/${uid}`), { name: f.u.trim(), uid, role: 'member', joined: f.j, left: null, upi: myUpi, ...ttl })
          await setDoc(D(`trips/${lookupCode}/uids/${uid}`), { memberId: uid, ...ttl })
        }
      }
      if (myUpi) store('upi', myUpi)
      store('ts', [...(store('ts') || []).filter((x) => x.c !== lookupCode), { c: lookupCode, n: tData.name }])
      open(lookupCode)
    }

    return (
      <Modal title={tripTitle ? `Join ${tripTitle}` : 'Join trip'} onClose={close} onSave={() => finishJoin(null)}>
        {!fixed && <F l="Trip code" p="6-letter code" v={f.c} on={(v) => s({ ...f, c: v })} />}
        {unclaimed.length > 0 && (
          <div className="c" style={{ marginTop: 10 }}>
            <div className="mu" style={{ marginBottom: 8 }}>Already added by the organizer? Tap your name:</div>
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
                      close()
                    } catch (e) {
                      setClaimErr(e.message || 'Could not claim profile')
                    }
                    setClaiming(false)
                  }}
                >
                  I'm {m.name}
                </button>
              ))}
            </div>
            {claimErr && <div className="bad" role="alert" style={{ marginTop: 8 }}>{claimErr}</div>}
          </div>
        )}
        <F l={unclaimed.length ? 'Or join as a new member — your name' : 'Your name'} v={f.u} on={(v) => s({ ...f, u: v })} />
        <F l="Joined on" t="date" v={f.j} on={(v) => s({ ...f, j: v })} />
        <F l="Your UPI ID (optional, to receive INR settlements)" p="name@upi" v={f.upi} on={(v) => s({ ...f, upi: v })} />
      </Modal>
    )
  }

  const demo = async () => {
    if (busy) return
    setBusy(true)
    try {
      const currentUid = await getUid()
      const u = store('nm') || user?.displayName || 'Aman'
      const id = newCode()
      const mem = (name, joined, upi = '', role = 'member', id2 = rid()) => ({ id: id2, d: { name, uid: null, role, joined, left: null, upi } })
      const am = { id: currentUid, d: { name: u, uid: currentUid, role: 'admin', joined: '2026-12-01', left: null, upi: '' } }
      const R = mem('Riya', '2026-12-01', 'riya@demo'), K = mem('Karan', '2026-12-01', 'karan@demo'), N = mem('Neha', '2026-12-04')  // '@demo' is not a real UPI handle, so demo links can never pay a stranger
      const P = ['Delhi', 'Jaipur', 'Ajmer', 'Pushkar', 'Udaipur'], md = ['train', 'car', 'car', 'bus', 'car']
      const st = P.map((n, i) => ({ id: rid(), d: { name: n, ord: i * 100, mode: md[i], arr: '', dep: '', stay: '', notes: '' } }))
      const x = (title, a, cat, d, p, w, fixed) => ({
        id: rid(),
        d: { title, amt: a * 100, cat, date: '2026-12-0' + d, paidBy: p.id, split: 'equal', fixed: !!fixed, people: w.map((z) => z.id), exact: {} },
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
      store('ts', [...(store('ts') || []), { c: id, n: 'Rajasthan Trip (demo)' }])
      open(id)
    } catch (e) {
      setAuthErr(e.message || 'Demo creation failed')
    } finally {
      setBusy(false)
    }
  }

  /* ----- stops ----- */
  const StopM = ({ x, ord }) => {
    const [f, s] = useState(x || { name: '', ord, mode: 'car', arr: '', dep: '', stay: '', notes: '' })
    return (
      <Modal
        title={x ? 'Edit stop' : 'Add stop'}
        onClose={close}
        onSave={async () => {
          if (!f.name) throw Error('Enter stop name')
          x
            ? await updateDoc(D(col('stops/' + x.id)), { name: f.name, arr: f.arr, dep: f.dep, stay: f.stay, notes: f.notes })
            : await setDoc(D(col('stops/' + rid())), { ...f, ...ttlExtra })
        }}
      >
        <F l="Place / city" v={f.name} on={(v) => s({ ...f, name: v })} />
        {!x && <F l="Mode from previous" v={f.mode} opts={MODES} on={(v) => s({ ...f, mode: v })} />}
        <F l="Planned arrival" t="datetime-local" v={f.arr} on={(v) => s({ ...f, arr: v })} />
        <F l="Planned departure" t="datetime-local" v={f.dep} on={(v) => s({ ...f, dep: v })} />
        <F l="Duration of stay" v={f.stay} p="e.g. 2 nights / 4h" on={(v) => s({ ...f, stay: v })} />
        <F l="Notes" ta v={f.notes} on={(v) => s({ ...f, notes: v })} />
      </Modal>
    )
  }

  const swap = async (i, d) => {
    const a = stops[i], b = stops[i + d]
    if (!b) return
    await Promise.all([
      updateDoc(D(col('stops/' + a.id)), { ord: b.ord }),
      updateDoc(D(col('stops/' + b.id)), { ord: a.ord }),
    ])
  }

  const Route = () => {
    const transportSpend = exps.filter((e) => e.cat === 'transport').reduce((s, e) => s + e.amt, 0)
    return (
      <div className="grid2">
        <div>
          <div className="r sp">
            <h2>Itinerary ({stops.length} stops)</h2>
            {!trip.closed && <button onClick={() => setModal(<StopM ord={(stops[stops.length - 1]?.ord || 0) + 100} />)}>＋ Add stop</button>}
          </div>
          {stops.map((s, i) => {
            const prev = stops[i - 1], next = stops[i + 1]
            const mid = prev ? (prev.ord + s.ord) / 2 : (s.ord || 0) - 50
            const legInfo = routeStats?.legs?.[i - 1]
            return (
              <div key={s.id}>
                {i > 0 && (
                  <div className="leg">
                    <select
                      disabled={trip.closed}
                      value={s.mode || 'car'}
                      onChange={(e) => updateDoc(D(col('stops/' + s.id)), { mode: e.target.value })}
                    >
                      {MODES.map(([k, x]) => (
                        <option key={k} value={k}>
                          {x}
                        </option>
                      ))}
                    </select>
                    {legInfo && (
                      <span className="mu" style={{ fontSize: 12 }}>
                        {legInfo.km} km · ~{Math.floor(legInfo.mins / 60)}h {legInfo.mins % 60}m (drive est.)
                      </span>
                    )}
                    {!trip.closed && (
                      <button className="g s" onClick={() => setModal(<StopM ord={mid} />)}>
                        ＋ insert stop
                      </button>
                    )}
                  </div>
                )}
                <div className="c">
                  <div className="r sp">
                    <div>
                      <span className="pin">{i + 1}</span>
                      <b>{s.name}</b>
                      {i === 0 && <span className="tag">origin</span>}
                      {i === stops.length - 1 && i > 0 && <span className="tag">destination</span>}
                    </div>
                    {!trip.closed && (
                      <div className="r">
                        {i > 0 && (
                          <button type="button" className="g s" aria-label={`Move ${s.name} up`} onClick={() => swap(i, -1)}>
                            ↑
                          </button>
                        )}
                        {next && (
                          <button type="button" className="g s" aria-label={`Move ${s.name} down`} onClick={() => swap(i, 1)}>
                            ↓
                          </button>
                        )}
                        <button type="button" className="g s" onClick={() => setModal(<StopM x={s} />)}>
                          Edit
                        </button>
                        {stops.length > 2 && (
                          <button type="button" className="g s" aria-label={`Delete stop ${s.name}`} onClick={() => deleteDoc(D(col('stops/' + s.id)))}>
                            ✕
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="mu">
                    {[s.arr && 'Arr ' + s.arr.replace('T', ' '), s.dep && 'Dep ' + s.dep.replace('T', ' '), s.stay]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  {s.notes && <div style={{ marginTop: 4 }}>{s.notes}</div>}
                </div>
              </div>
            )
          })}
        </div>
        <div>
          <h2>Live Road Map & Transit</h2>
          <RouteMap stops={stops} onStats={setRouteStats} />
          {routeStats?.km > 0 && transportSpend > 0 && (
            <div className="c r sp" style={{ marginTop: 10 }}>
              <span className="mu">Average transport cost per km</span>
              <b>{fmt(Math.round(transportSpend / routeStats.km))} / km</b>
            </div>
          )}
        </div>
      </div>
    )
  }

  /* ----- expenses ----- */
  const ExpM = ({ x }) => {
    const idate = x?.date || trip.start || today()
    const [f, s] = useState(() => ({
      title: x?.title || '',
      amt: x ? (x.amt / 100).toString() : '',
      cat: x?.cat || 'food',
      date: idate,
      paidBy: x?.paidBy || me?.id || members[0]?.id || '',
      split: x?.split || 'equal',
      fixed: !!x?.fixed,
      people: x?.people || members.filter((m) => eligible(m, idate)).map((m) => m.id),
      exact: x ? Object.fromEntries(Object.entries(x.exact || {}).map(([k, v]) => [k, (v / 100).toString()])) : {},
    }))
    const setDate = (d) =>
      s((p) => ({
        ...p,
        date: d,
        people: admin ? p.people : p.people.filter((id) => eligible(members.find((m) => m.id === id) || {}, d)),
      }))
    const tog = (id) =>
      s((p) => ({ ...p, people: p.people.includes(id) ? p.people.filter((i) => i !== id) : [...p.people, id] }))
    const total = Math.round(parseFloat(f.amt || 0) * 100)
    const ex = {}
    let sum = 0
    members.forEach((m) => {
      const v = Math.round(parseFloat(f.exact[m.id] || 0) * 100)
      if (v > 0) {
        ex[m.id] = v
        sum += v
      }
    })
    return (
      <Modal
        title={x ? 'Edit expense' : 'Add expense'}
        onClose={close}
        onSave={async () => {
          if (!f.title || !(total > 0)) throw Error('Enter title and positive amount')
          if (f.split === 'equal' && !f.people.length) throw Error('Select at least one participant')
          if (f.split === 'exact' && sum !== total)
            throw Error(`Exact shares (${fmt(sum)}) must equal total (${fmt(total)})`)
          const d = {
            title: f.title,
            amt: total,
            cat: f.cat,
            date: f.date,
            paidBy: f.paidBy,
            split: f.split,
            fixed: f.fixed,
            people: f.split === 'equal' ? f.people : Object.keys(ex),
            exact: f.split === 'exact' ? ex : {},
          }
          x ? await updateDoc(D(col('expenses/' + x.id)), d) : await setDoc(D(col('expenses/' + rid())), { ...d, ...ttlExtra })
        }}
      >
        <F l="Title" v={f.title} on={(v) => s({ ...f, title: v })} />
        <F l={`Amount (${cur})`} t="number" v={f.amt} on={(v) => s({ ...f, amt: v })} />
        <F l="Category" v={f.cat} opts={CATS.map((c) => [c, c[0].toUpperCase() + c.slice(1)])} on={(v) => s({ ...f, cat: v })} />
        <F l="Date" t="date" v={f.date} on={setDate} />
        <F l="Paid by" v={f.paidBy} opts={members.map((m) => [m.id, m.name])} on={(v) => s({ ...f, paidBy: v })} />
        <label className="pp">
          <input type="checkbox" checked={f.fixed} onChange={(e) => s({ ...f, fixed: e.target.checked })} /> Fixed / pre-booked cost (hotel, cab, rental)
        </label>
        <F
          l="Split type"
          v={f.split}
          opts={[
            ['equal', 'Equal among selected'],
            ['exact', 'Exact amounts per person'],
          ]}
          on={(v) => s({ ...f, split: v })}
        />
        <label>
          Participants{' '}
          {f.split === 'exact' && (
            <span className={sum === total ? 'ok' : 'bad'}>
              ({fmt(sum)} / {fmt(total)})
            </span>
          )}
        </label>
        {members.map((m) => {
          const ok = eligible(m, f.date), dis = !ok && !admin
          return (
            <div className="pp" key={m.id} style={{ opacity: dis ? 0.5 : 1 }}>
              {f.split === 'equal' ? (
                <input type="checkbox" disabled={dis} checked={f.people.includes(m.id)} onChange={() => tog(m.id)} />
              ) : (
                <input
                  type="number"
                  step="0.01"
                  disabled={dis}
                  style={{ width: 95 }}
                  placeholder="0.00"
                  value={f.exact[m.id] || ''}
                  onChange={(e) => s({ ...f, exact: { ...f.exact, [m.id]: e.target.value } })}
                />
              )}
              <span>
                {m.name} {!ok && <span className="mu">({f.date < m.joined ? 'joined ' + m.joined : 'left ' + m.left})</span>}
              </span>
            </div>
          )
        })}
      </Modal>
    )
  }

  const CAT_META = {
    stay: ['🏨', '#818cf8'],
    food: ['🍽️', '#ff7a59'],
    transport: ['🚕', '#2dd4bf'],
    activities: ['🎟️', '#f59e0b'],
    shopping: ['🛍️', '#f472b6'],
    other: ['🧾', '#94a3b8'],
  }

  const Exps = () => {
    const [cf, sc] = useState('all')
    const list = exps.filter((e) => (cf === 'all' ? true : cf === 'fixed' ? e.fixed : e.cat === cf))
    const tot = exps.reduce((s, e) => s + e.amt, 0)
    const shownTot = list.reduce((s, e) => s + e.amt, 0)
    const catTotals = CATS.map((c) => [c, exps.filter((e) => e.cat === c).reduce((s, e) => s + e.amt, 0)]).filter((x) => x[1] > 0)

    return (
      <>
        <div className="r sp">
          <h2>Expenses ({list.length})</h2>
          {!trip.closed && <button onClick={() => setModal(<ExpM />)}>＋ Add expense</button>}
        </div>

        {tot > 0 && (
          <div className="c">
            <div className="r sp" style={{ marginBottom: 10 }}>
              <div>
                <div className="mu">{cf === 'all' ? 'Total logged spend' : `Filtered (${cf})`}</div>
                <b style={{ fontSize: 22 }}>{fmt(shownTot)}</b>
              </div>
              <div className="r" style={{ gap: 6 }}>
                {members.map((m, idx) => {
                  const paid = exps.filter((e) => e.paidBy === m.id).reduce((s, e) => s + e.amt, 0)
                  return (
                    <div key={m.id} className="chip">
                      <span className="av" style={{ background: COL_PALETTE[idx % COL_PALETTE.length] }}>
                        {m.name[0]?.toUpperCase()}
                      </span>
                      <span>
                        <b>{m.name}</b> <span className="mu">{fmt(paid)}</span>
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
            <div style={{ display: 'flex', height: 8, borderRadius: 99, overflow: 'hidden', gap: 2, background: 'var(--bd)' }}>
              {catTotals.map(([c, v]) => (
                <div
                  key={c}
                  title={`${c}: ${fmt(v)}`}
                  style={{ width: `${(v / tot) * 100}%`, background: CAT_META[c]?.[1] || 'var(--pr)', transition: 'width .4s ease' }}
                />
              ))}
            </div>
            <div className="r" style={{ marginTop: 8, gap: 12 }}>
              {catTotals.map(([c, v]) => (
                <span key={c} className="mu" style={{ fontSize: 12 }}>
                  <b style={{ color: CAT_META[c]?.[1] }}>●</b> {CAT_META[c]?.[0]} {c} ({Math.round((v / tot) * 100)}%)
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="r" style={{ margin: '10px 0 4px' }}>
          {['all', 'fixed', ...CATS].map((c) => (
            <button key={c} className={cf === c ? 's' : 'g s'} onClick={() => sc(c)}>
              {CAT_META[c]?.[0] ? `${CAT_META[c][0]} ${c}` : c}
            </button>
          ))}
        </div>

        {list.length ? (
          list.map((e) => {
            const sp = splitOf(e)
            const [ico, colr] = CAT_META[e.cat] || ['🧾', '#94a3b8']
            const payerIdx = members.findIndex((m) => m.id === e.paidBy)
            return (
              <div className="c" key={e.id}>
                <div className="r sp" style={{ alignItems: 'flex-start' }}>
                  <div className="r" style={{ gap: 12, alignItems: 'center' }}>
                    <div
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 11,
                        display: 'grid',
                        placeItems: 'center',
                        fontSize: 19,
                        background: `color-mix(in srgb, ${colr} 18%, transparent)`,
                        border: `1px solid color-mix(in srgb, ${colr} 40%, transparent)`,
                      }}
                    >
                      {ico}
                    </div>
                    <div>
                      <div>
                        <b>{e.title}</b>
                        <span className="tag" style={{ color: colr }}>{e.cat}</span>
                        {e.fixed && <span className="tag">fixed</span>}
                      </div>
                      <div className="mu" style={{ marginTop: 3 }}>
                        Day {dayN(e.date)} ({e.date}) · Paid by{' '}
                        <span className="av sm" style={{ background: COL_PALETTE[Math.max(0, payerIdx) % COL_PALETTE.length] }}>
                          {nm(e.paidBy)[0]?.toUpperCase()}
                        </span>{' '}
                        <b>{nm(e.paidBy)}</b>
                      </div>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <b style={{ fontSize: 17 }}>{fmt(e.amt)}</b>
                    <div className="mu" style={{ fontSize: 11 }}>{Object.keys(sp).length} {Object.keys(sp).length === 1 ? 'person' : 'people'}</div>
                  </div>
                </div>

                <div className="r" style={{ marginTop: 10, gap: 6 }}>
                  {Object.entries(sp).map(([id, v]) => {
                    const mIdx = members.findIndex((m) => m.id === id)
                    return (
                      <span key={id} className="chip">
                        <span className="av sm" style={{ background: COL_PALETTE[Math.max(0, mIdx) % COL_PALETTE.length] }}>
                          {nm(id)[0]?.toUpperCase()}
                        </span>
                        {nm(id)} <b>{fmt(v)}</b>
                      </span>
                    )
                  })}
                </div>

                {!trip.closed && (me?.id === e.paidBy || admin) && (
                  <div className="r" style={{ marginTop: 10 }}>
                    <button className="g s" onClick={() => setModal(<ExpM x={e} />)}>
                      Edit
                    </button>
                    <button className="g s" onClick={() => deleteDoc(D(col('expenses/' + e.id)))}>
                      Delete
                    </button>
                  </div>
                )}
              </div>
            )
          })
        ) : (
          <div className="c mu">No expenses yet.</div>
        )}
      </>
    )
  }

  /* ----- people ----- */
  const AddM = () => {
    const [f, s] = useState({ n: '', j: trip.start || today(), upi: '' })
    return (
      <Modal
        title="Add member"
        onClose={close}
        onSave={async () => {
          if (!f.n) throw Error('Enter name')
          await setDoc(D(col('members/' + rid())), { name: f.n, uid: null, role: 'member', joined: f.j, left: null, upi: cleanUpi(f.upi), ...ttlExtra })
        }}
      >
        <F l="Name" v={f.n} on={(v) => s({ ...f, n: v })} />
        <F l="Joined date" t="date" v={f.j} on={(v) => s({ ...f, j: v })} />
        <F l="UPI ID (optional)" p="name@upi" v={f.upi} on={(v) => s({ ...f, upi: v })} />
      </Modal>
    )
  }

  const UpiM = ({ member }) => {
    const [u, setU] = useState(member.upi || '')
    return (
      <Modal
        title={`UPI ID for ${member.name}`}
        onClose={close}
        onSave={async () => {
          const val = cleanUpi(u)
          await updateDoc(D(col('members/' + member.id)), { upi: val })
          if (member.uid === uid) store('upi', val)
        }}
      >
        <F l="UPI ID (e.g. name@okicici)" p="name@upi" v={u} on={setU} />
      </Modal>
    )
  }

  const People = () => (
    <>
      <div className="r sp">
        <h2>Group ({members.length})</h2>
        <div className="r">
          <button
            className="g"
            onClick={(ev) => {
              const url = `${window.location.origin}${window.location.pathname}?join=${code}`
              navigator.clipboard?.writeText(url)
              const b = ev.currentTarget
              b.textContent = 'Link copied!'
              setTimeout(() => (b.textContent = 'Copy invite link'), 1500)
            }}
          >
            Copy invite link
          </button>
          {admin && <button onClick={() => setModal(<AddM />)}>＋ Add person</button>}
        </div>
      </div>
      {members.map((m) => (
        <div className="c r sp" key={m.id}>
          <div>
            <b>{m.name}</b> <span className="tag">{m.role}</span>
            {(m.id === uid || m.uid === uid) && <span className="tag">you</span>}
            {!m.uid && <span className="tag">unclaimed</span>}
            {m.upi && <span className="tag">UPI: {m.upi}</span>}
            <div className="mu">
              Joined {m.joined}
              {m.left ? ` · Left ${m.left}` : ' · Active'}
            </div>
          </div>
          <div className="r">
            {(m.uid === uid || admin) && (
              <button className="g s" onClick={() => setModal(<UpiM member={m} />)}>
                {m.upi ? 'Edit UPI' : '＋ Add UPI'}
              </button>
            )}
            {admin && m.id !== uid && m.uid !== uid && (
              <>
              <button
                className="g s"
                onClick={() => updateDoc(D(col('members/' + m.id)), { role: m.role === 'admin' ? 'member' : 'admin' })}
              >
                {m.role === 'admin' ? 'Make member' : 'Make admin'}
              </button>
              <button className="g s" onClick={() => updateDoc(D(col('members/' + m.id)), { left: m.left ? null : today() })}>
                {m.left ? 'Re-activate' : 'Mark left'}
              </button>
              </>
            )}
          </div>
        </div>
      ))}
    </>
  )

  /* ----- why do I owe this? breakdown modal ----- */
  const AuditModal = ({ member }) => {
    const paidList = exps.filter((e) => e.paidBy === member.id)
    const shareList = exps
      .map((e) => ({ e, share: splitOf(e)[member.id] || 0 }))
      .filter((x) => x.share > 0)
    const totPaid = paidList.reduce((s, e) => s + e.amt, 0)
    const totShare = shareList.reduce((s, x) => s + x.share, 0)
    const net = totPaid - totShare

    return (
      <Modal title={`${member.name}'s Ledger Breakdown`} onClose={close} hideSave>
        <div className="c r sp" style={{ marginTop: 10 }}>
          <div>
            <div className="mu">Total Paid</div>
            <b className="ok">{fmt(totPaid)}</b>
          </div>
          <div>
            <div className="mu">Total Consumed Share</div>
            <b>{fmt(totShare)}</b>
          </div>
          <div>
            <div className="mu">Net Balance</div>
            <b className={net >= 0 ? 'ok' : 'bad'}>
              {net >= 0 ? '+' : ''}
              {fmt(net)}
            </b>
          </div>
        </div>

        <h2 style={{ marginTop: 14 }}>Expenses Paid ({paidList.length})</h2>
        {paidList.length ? (
          paidList.map((e) => (
            <div key={e.id} className="r sp" style={{ padding: '6px 0', borderBottom: '1px solid var(--bd)' }}>
              <span>
                {e.title} <span className="mu">({e.date})</span>
              </span>
              <b className="ok">+{fmt(e.amt)}</b>
            </div>
          ))
        ) : (
          <div className="mu">Paid for no expenses.</div>
        )}

        <h2 style={{ marginTop: 14 }}>Your Share of Group Expenses ({shareList.length})</h2>
        {shareList.length ? (
          shareList.map(({ e, share }) => (
            <div key={e.id} className="r sp" style={{ padding: '6px 0', borderBottom: '1px solid var(--bd)' }}>
              <span>
                {e.title} <span className="mu">(paid by {nm(e.paidBy)}, {e.date})</span>
              </span>
              <b className="bad">−{fmt(share)}</b>
            </div>
          ))
        ) : (
          <div className="mu">No consumed shares.</div>
        )}
      </Modal>
    )
  }

  /* ----- settle & insights ----- */
  const Settle = () => {
    const b = balances(members, exps)
    const { optimal: pl, greedyCount, optimalCount } = settle(members, exps)
    const paidTransfers = trip.paidTransfers || {}
    const tot = exps.reduce((s, e) => s + e.amt, 0)
    const grp = (f) => {
      const o = {}
      exps.forEach((e) => {
        const k = f(e)
        o[k] = (o[k] || 0) + e.amt
      })
      return Object.entries(o)
    }
    const maxVal = Math.max(1, ...members.map((m) => Math.max(b[m.id]?.paid || 0, b[m.id]?.cons || 0)))
    return (
      <>
        <div className="c r sp">
          <div className="r" style={{ gap: 24 }}>
            <div>
              <div className="mu">Total trip cost</div>
              <b style={{ fontSize: 22 }}>{fmt(tot)}</b>
            </div>
            <div>
              <div className="mu">Avg. per-person spend</div>
              <b style={{ fontSize: 22 }}>{fmt(members.length ? Math.round(tot / members.length) : 0)}</b>
            </div>
          </div>
          <div className="r">
            <button
              className="g"
              onClick={(ev) => {
                const lines = [
                  `🧭 ${trip.name} — Settlement (${fmt(tot)} total, ${fmt(members.length ? Math.round(tot / members.length) : 0)}/person)`,
                  ...(pl.length ? pl.map((p) => `• ${nm(p.f)} pays ${nm(p.t)}: ${fmt(p.a)}`) : ['All settled!']),
                ].join('\n')
                navigator.clipboard?.writeText(lines)
                const btn = ev.currentTarget
                btn.textContent = 'Copied!'
                setTimeout(() => (btn.textContent = 'Copy summary'), 1500)
              }}
            >
              Copy summary
            </button>
            <button
              className="g"
              onClick={() => {
                const rows = [
                  ['Date', 'Title', 'Category', 'Paid By', 'Amount', 'Split', 'Fixed'],
                  ...exps.map((e) => [
                    e.date,
                    `"${e.title.replace(/"/g, '""')}"`,
                    e.cat,
                    `"${nm(e.paidBy)}"`,
                    (e.amt / 100).toFixed(2),
                    e.split,
                    e.fixed ? 'Yes' : 'No',
                  ]),
                ]
                const a = Object.assign(document.createElement('a'), {
                  href: URL.createObjectURL(new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' })),
                  download: `${trip.name.replace(/\s+/g, '_')}_expenses.csv`,
                })
                a.click()
              }}
            >
              Export CSV
            </button>
            {admin && (
              <>
                <button onClick={() => updateDoc(D('trips/' + code), { closed: !trip.closed })}>
                  {trip.closed ? 'Reopen trip' : 'Close trip & finalise'}
                </button>
                <button
                  className="g"
                  style={{ color: 'var(--bad)', borderColor: 'var(--bad)' }}
                  onClick={async () => {
                    if (!window.confirm(`Permanently delete "${trip.name}" for everyone?`)) return
                    await delTrip(code, uid)
                    store('ts', (store('ts') || []).filter((x) => x.c !== code))
                    setCode(null)
                  }}
                >
                  Delete trip
                </button>
              </>
            )}
          </div>
        </div>

        <div className="grid2">
          <div>
            <h2>Spend breakdown</h2>
            <div className="c">
              {tot > 0 ? (
                <Donut rows={grp((e) => e.cat).sort((x, y) => y[1] - x[1])} tot={tot} fmt={fmt} />
              ) : (
                <div className="mu">No expenses yet.</div>
              )}
            </div>
          </div>
          <div>
            <h2>Spending by day</h2>
            <div className="c">
              {tot > 0 ? (
                <DayChart rows={grp((e) => e.date).sort((x, y) => x[0].localeCompare(y[0]))} fmt={fmt} />
              ) : (
                <div className="mu">No expenses yet.</div>
              )}
            </div>
          </div>
        </div>

        <h2>{trip.closed ? 'Final' : 'Live'} Paid vs. Share (Click any person to audit)</h2>
        <div className="grid2">
          {members.map((m) => {
            const x = b[m.id] || { paid: 0, cons: 0 }, n = x.paid - x.cons
            return (
              <div
                className="c"
                key={m.id}
                role="button"
                tabIndex={0}
                aria-label={`Inspect ${m.name}'s ledger breakdown`}
                style={{ cursor: 'pointer' }}
                onClick={() => setModal(<AuditModal member={m} />)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setModal(<AuditModal member={m} />)
                  }
                }}
              >
                <div className="r sp">
                  <span>
                    <b>{m.name}</b> <span className="mu" style={{ fontSize: 11 }}>Why? →</span>
                  </span>
                  <b className={n >= 0 ? 'ok' : 'bad'}>
                    {n >= 0 ? '+' : ''}
                    {fmt(n)}
                  </b>
                </div>
                <div className="r sp mu" style={{ marginTop: 8 }}>
                  <span>Paid</span>
                  <span>{fmt(x.paid)}</span>
                </div>
                <div className="track">
                  <div className="fill okbg" style={{ width: `${(x.paid / maxVal) * 100}%` }} />
                </div>
                <div className="r sp mu" style={{ marginTop: 6 }}>
                  <span>Share</span>
                  <span>{fmt(x.cons)}</span>
                </div>
                <div className="track">
                  <div className="fill shbg" style={{ width: `${(x.cons / maxVal) * 100}%` }} />
                </div>
              </div>
            )
          })}
        </div>

        <div className="r sp">
          <h2>Optimal Settlement Plan ({optimalCount} transfers)</h2>
          {greedyCount > optimalCount && (
            <span className="tag ok">Bitmask DP saved {greedyCount - optimalCount} extra transfer(s) vs greedy ({greedyCount})</span>
          )}
        </div>
        {pl.length ? (
          pl.map((p, i) => {
            const key = `${p.f}_${p.t}`
            const done = !!paidTransfers[key]
            const payee = members.find((m) => m.id === p.t)
            const upiId = payee?.upi?.trim()
            const upiUrl = upiId && cur === 'INR' && `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(nm(p.t))}&am=${(p.a / 100).toFixed(2)}&cu=${cur}&tn=${encodeURIComponent(trip.name + ' TripSplit')}`
            return (
              <div className="c r sp" key={i} style={{ opacity: done ? 0.55 : 1 }}>
                <span>
                  <b style={{ textDecoration: done ? 'line-through' : 'none' }}>
                    {nm(p.f)} pays {nm(p.t)}
                  </b>{' '}
                  {done && <span className="tag ok">PAID</span>}
                </span>
                <div className="r">
                  <b style={{ color: 'var(--pt)' }}>{fmt(p.a)}</b>
                  {!done && !upiUrl && (
                    <button
                      className="g s"
                      onClick={(ev) => {
                        navigator.clipboard?.writeText((p.a / 100).toFixed(2))
                        const btn = ev.currentTarget
                        btn.textContent = 'Copied!'
                        setTimeout(() => (btn.textContent = 'Copy amount'), 1400)
                      }}
                    >
                      Copy amount
                    </button>
                  )}
                  {upiUrl && !done && (
                    <a
                      href={upiUrl}
                      style={{
                        textDecoration: 'none',
                        padding: '4px 10px',
                        borderRadius: 8,
                        background: 'color-mix(in srgb, var(--pr) 16%, transparent)',
                        color: 'var(--pt)',
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      Pay via UPI
                    </a>
                  )}
                  <button
                    className="g s"
                    onClick={() =>
                      updateDoc(D('trips/' + code), {
                        [`paidTransfers.${key}`]: !done,
                      })
                    }
                  >
                    {done ? 'Undo' : 'Mark paid'}
                  </button>
                </div>
              </div>
            )
          })
        ) : (
          <div className="c mu">All settled — nothing to pay.</div>
        )}
      </>
    )
  }

  /* ----- shell & landing gate ----- */
  let body
  if (user === undefined) {
    body = <div className="ld">Loading…</div>
  } else if (!user) {
    body = (
      <div className="hero">
        <div className="pill">✨ Collaborative Group Trip Planner</div>
        <h1>Plan multi-stop trips together. Settle in one tap.</h1>
        <p className="mu" style={{ maxWidth: 480, margin: '0 auto 20px', fontSize: 15 }}>
          Build shared routes with live road maps, split costs fairly when friends join late or leave early, and compute provably optimal settlements automatically.
        </p>
        <div className="c" style={{ maxWidth: 460, margin: '0 auto', padding: 18 }}>
          <div className="r" style={{ justifyContent: 'center' }}>
            <button
              style={{ flex: 1 }}
              onClick={() => {
                setAuthErr('')
                signInGoogle().catch((e) => setAuthErr(e.message))
              }}
            >
              Continue with Google
            </button>
            <button
              className="g"
              style={{ flex: 1 }}
              onClick={() => {
                setAuthErr('')
                getUid().catch((e) => setAuthErr(e.message))
              }}
            >
              Continue as Guest
            </button>
          </div>
          <div style={{ marginTop: 14, textAlign: 'center' }}>
            <button className="g s" disabled={busy} onClick={demo}>
              {busy ? 'Creating demo…' : '🧭 Evaluator Demo: Sample Rajasthan Trip →'}
            </button>
          </div>
          {authErr && (
            <div className="bad" role="alert" style={{ marginTop: 10, fontSize: 13 }}>
              {authErr}
            </div>
          )}
        </div>
      </div>
    )
  } else if (!code) {
    const l = store('ts') || []
    body = (
      <>
        <div className="r sp">
          <div>
            <h1>🧭 TripSplit</h1>
            <p className="mu">
              Signed in as <b>{user.displayName || user.email || 'Guest'}</b>
            </p>
          </div>
          <button
            className="g s"
            onClick={() => {
              logOut()
              setCode(null)
            }}
          >
            Sign out
          </button>
        </div>
        <div className="r" style={{ margin: '12px 0' }}>
          <button onClick={() => setModal(<NewTrip />)}>＋ New trip</button>
          <button className="g" onClick={() => setModal(<JoinTrip />)}>
            Join with code
          </button>
          <button className="g" disabled={busy} onClick={demo}>
            {busy ? 'Creating demo…' : 'Load demo trip'}
          </button>
        </div>
        <h2>Your trips</h2>
        {l.length ? (
          l.map((x) => (
            <div className="c r sp" key={x.c}>
              <b>{x.n || x.c}</b>
              <span className="r">
                <button className="s" onClick={() => open(x.c)}>
                  Open {x.c}
                </button>
                <button
                  type="button"
                  className="g s"
                  aria-label={`Remove ${x.n || x.c} from list`}
                  title="Remove from list"
                  onClick={() => {
                    const next = l.filter((t) => t.c !== x.c)
                    store('ts', next)
                    setCode('')
                    setTimeout(() => setCode(null), 0)
                  }}
                >
                  ✕
                </button>
              </span>
            </div>
          ))
        ) : (
          <div className="c mu">No trips yet. Create one, join with a code, or load the demo trip.</div>
        )}
      </>
    )
  } else if (T.err) {
    body = (
      <>
        <div className="c bad" role="alert">{T.err}</div>
        <button className="g" onClick={() => setCode(null)}>
          ← Back
        </button>
      </>
    )
    } else if (!T.ready || !trip) {
    body = <div className="ld">Loading trip…</div>
  } else if (members.length > 0 && !me) {
    body = (
      <div className="c">
        <b>You're not a member of this trip yet.</b>
        <div className="mu" style={{ margin: '6px 0 10px' }}>
          You're signed in as a different account than the one that joined. Join to view and edit.
        </div>
        <div className="r">
          <button onClick={() => setModal(<JoinTrip fixed={code} />)}>Join this trip</button>
          <button className="g" onClick={() => setCode(null)}>← Back</button>
        </div>
      </div>
    )
  } else {
    const tabs = [
      ['route', '🗺️ Route'],
      ['exp', '💸 Expenses'],
      ['ppl', '👥 People'],
      ['set', '📊 Insights & Settle'],
    ]
    body = (
      <>
        <div className="r sp">
          <button className="g s" onClick={() => setCode(null)}>
            ← Trips
          </button>
          <span className="r">
            <span className="mu">
              Join code <b style={{ color: 'var(--pt)', letterSpacing: 2 }}>{code}</b>
            </span>
            <button
              className="g s"
              onClick={(ev) => {
                const url = `${window.location.origin}${window.location.pathname}?join=${code}`
                navigator.clipboard?.writeText(url)
                const b = ev.currentTarget
                b.textContent = 'Copied!'
                setTimeout(() => (b.textContent = 'Copy link'), 1500)
              }}
            >
              Copy link
            </button>
          </span>
        </div>
        <h1>
          {trip.name} {trip.closed && <span className="tag">FINALISED</span>}
        </h1>
        <div className="mu">
          {trip.origin} → {trip.dest} · {trip.start} to {trip.end} · {cur}
        </div>
        <div className="tabs" role="tablist">
          {tabs.map(([k, x]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {x}
            </button>
          ))}
        </div>
        {tab === 'route' ? <Route /> : tab === 'exp' ? <Exps /> : tab === 'ppl' ? <People /> : <Settle />}
      </>
    )
  }

  return (
    <main id="app">
      <style>{CSS}</style>
      {body}
      {modal}
    </main>
  )
}

const CSS = `
:root{--bg:#f6f6fb;--cd:#fff;--tx:#1a1a2e;--mu:#525266;--pr:#c2410c;--pt:#c2410c;--nv:#1a1163;--bd:#d4d4e2;--ok:#15803d;--bad:#b91c1c;color-scheme:light dark}
@media(prefers-color-scheme:dark){:root{--bg:#0c0d10;--cd:#16181d;--tx:#f3f4f6;--mu:#a1a8b5;--bd:#2a2e39;--nv:#ff9478;--pr:#9a3412;--pt:#ff9478;--ok:#4ade80;--bad:#f87171}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--tx);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
#app{max-width:960px;margin:0 auto;padding:16px 18px 90px}
h1{font-size:24px;margin:6px 0;color:var(--tx)}
h2{font-size:16px;margin:18px 0 8px;color:var(--tx)}

.hero{text-align:center;padding:56px 12px 24px;animation:fadeIn .35s ease}
.hero h1{font-size:34px;max-width:560px;margin:14px auto;line-height:1.15}
.pill{display:inline-block;padding:5px 12px;border-radius:99px;background:color-mix(in srgb,var(--pr) 15%,transparent);color:var(--pr);font-size:13px;font-weight:600}

.grid2{display:grid;grid-template-columns:1fr;gap:14px}
@media(min-width:740px){.grid2{grid-template-columns:1fr 1fr}}

.c{background:var(--cd);border:1px solid var(--bd);border-radius:14px;padding:14px;margin:8px 0;animation:slideUp .25s ease both;transition:transform .16s ease,border-color .16s ease}
.c:hover{border-color:color-mix(in srgb,var(--pr) 45%,var(--bd))}
.r{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.sp{justify-content:space-between}
.mu{color:var(--mu);font-size:13px}.ok{color:var(--ok)}.bad{color:var(--bad)}

.pin{display:inline-block;width:22px;height:22px;line-height:22px;text-align:center;border-radius:50%;background:var(--pr);color:#fff;font-size:12px;font-weight:700;margin-right:8px}
.track{height:7px;background:var(--bd);border-radius:99px;overflow:hidden;margin-top:4px}
.fill{height:100%;border-radius:99px;transition:width .4s ease}
.okbg{background:#2dd4bf}.shbg{background:#818cf8}

.av{display:inline-grid;place-items:center;width:20px;height:20px;border-radius:50%;color:#fff;font-size:11px;font-weight:700;vertical-align:middle}
.av.sm{width:16px;height:16px;font-size:10px}
.chip{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:99px;background:color-mix(in srgb,var(--tx) 6%,transparent);border:1px solid var(--bd);font-size:12px}

button{background:var(--pr);color:#fff;border:0;border-radius:9px;padding:9px 14px;font:inherit;font-weight:600;cursor:pointer;transition:transform .12s ease,opacity .15s ease}
button:hover:not(:disabled){opacity:.92;transform:translateY(-1px)}
button:active:not(:disabled){transform:scale(.97)}
button:disabled{opacity:.5;cursor:not-allowed}
button.g{background:transparent;color:var(--tx);border:1px solid var(--bd)}
button.g:hover:not(:disabled){background:color-mix(in srgb,var(--tx) 6%,transparent)}
button.s{padding:5px 10px;font-size:13px}

input,select,textarea{width:100%;padding:9px;border:1px solid var(--bd);border-radius:8px;background:var(--cd);color:var(--tx);font:inherit}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--pr)}
label{display:block;font-size:13px;color:var(--mu);margin:8px 0 3px}

.tabs{position:sticky;top:0;background:var(--bg);display:flex;gap:6px;padding:10px 0;z-index:5;overflow-x:auto}
.tabs button{background:var(--cd);color:var(--tx);border:1px solid var(--bd);white-space:nowrap}
.tabs button.on{background:var(--pr);color:#fff;border-color:var(--pr)}

.leg{display:flex;gap:8px;align-items:center;padding:4px 14px;border-left:3px dashed var(--pr);margin-left:18px}
.leg select{width:auto}
.tag{font-size:11px;background:var(--bd);border-radius:6px;padding:2px 7px;margin-left:6px}

.mb{position:fixed;inset:0;background:rgba(0,0,0,.65);backdrop-filter:blur(3px);display:flex;align-items:flex-end;justify-content:center;z-index:2000}
button:focus-visible,a:focus-visible,[role="button"]:focus-visible{outline:3px solid var(--tx);outline-offset:2px}
input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid var(--tx);outline-offset:1px;border-color:var(--pr)}
.mc{background:var(--cd);width:100%;max-width:560px;max-height:92vh;overflow:auto;border-radius:16px 16px 0 0;padding:16px;animation:slideUp .22s ease}
@media(min-width:600px){.mb{align-items:center}.mc{border-radius:16px}}
.mc .r{margin-top:12px}
.pp{display:flex;gap:8px;align-items:center;margin:4px 0}.pp input[type=checkbox]{width:auto}
.ld{text-align:center;padding:60px;color:var(--mu)}
@media(prefers-color-scheme:dark){.leaflet-tile-pane{filter:invert(1) hue-rotate(180deg) brightness(.92) contrast(.9)}}
@keyframes fadeIn{from{opacity:0}to{opacity:1}}
@keyframes slideUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`