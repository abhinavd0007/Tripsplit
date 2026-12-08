import { useEffect, useState } from 'react'
import { db, getUid } from './firebase'
import { doc, collection, onSnapshot, setDoc, updateDoc, deleteDoc, getDoc, getDocs, writeBatch } from 'firebase/firestore'

const MODES = { car: '🚗 Car/Cab', bus: '🚌 Bus', train: '🚆 Train', flight: '✈️ Flight', bike: '🏍️ Bike', walk: '🚶 Walk' }
const CATS = ['stay', 'food', 'transport', 'activities', 'shopping', 'other']
const today = () => new Date().toISOString().slice(0, 10)
const rid = () => Math.random().toString(36).slice(2, 10)
const newCode = () => Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[(Math.random() * 32) | 0]).join('')
const store = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || 'null'); localStorage.setItem(k, JSON.stringify(v)) } catch { return null } }
const D = (p) => doc(db, p), C = (p) => collection(db, p)

/* ---------- deterministic money logic (integer minor units, no LLM) ---------- */
const eligible = (m, d) => d >= m.joined && (!m.left || d <= m.left)
function shares(e) {
  if (e.split === 'exact') return e.exact || {}
  const ids = [...e.people].sort(), n = ids.length, b = Math.floor(e.amt / n), r = e.amt - b * n, o = {}
  ids.forEach((id, i) => (o[id] = b + (i < r ? 1 : 0))) // leftover units go to first people: sum is exact
  return o
}
function balances(members, exps) {
  const b = {}
  members.forEach((m) => (b[m.id] = { paid: 0, cons: 0 }))
  exps.forEach((e) => {
    if (b[e.paidBy]) b[e.paidBy].paid += e.amt
    const s = shares(e)
    for (const k in s) if (b[k]) b[k].cons += s[k]
  })
  return b // net = paid - cons; a payer's own share cancels out
}
function settle(members, exps) {
  const b = balances(members, exps), cr = [], dr = [], out = []
  for (const id in b) { const n = b[id].paid - b[id].cons; if (n > 0) cr.push([id, n]); else if (n < 0) dr.push([id, -n]) }
  while (cr.length && dr.length) {
    cr.sort((x, y) => y[1] - x[1]); dr.sort((x, y) => y[1] - x[1])
    const a = Math.min(cr[0][1], dr[0][1])
    out.push({ f: dr[0][0], t: cr[0][0], a }); cr[0][1] -= a; dr[0][1] -= a
    if (!cr[0][1]) cr.shift(); if (!dr[0][1]) dr.shift()
  }
  return out
}

/* ---------- data ---------- */
function useTrip(code) {
  const [s, setS] = useState({ trip: null, members: [], stops: [], exps: [], err: '', ready: false })
  useEffect(() => {
    if (!code) return
    setS({ trip: null, members: [], stops: [], exps: [], err: '', ready: false })
    const B = 'trips/' + code, up = (p) => setS((x) => ({ ...x, ...p })), E = (e) => up({ err: e.message, ready: true })
    const list = (q) => q.docs.map((d) => ({ id: d.id, ...d.data() }))
    const u = [
      onSnapshot(D(B), (d) => (d.exists() ? up({ trip: d.data(), ready: true }) : up({ err: 'Trip not found', ready: true })), E),
      onSnapshot(C(B + '/members'), (q) => up({ members: list(q) }), E),
      onSnapshot(C(B + '/stops'), (q) => up({ stops: list(q).sort((a, b) => a.ord - b.ord) }), E),
      onSnapshot(C(B + '/expenses'), (q) => up({ exps: list(q).sort((a, b) => (a.date < b.date ? -1 : 1)) }), E),
    ]
    return () => u.forEach((f) => f())
  }, [code])
  return s
}
async function mkTrip(id, trip, members, stops, exps) {
  const B = 'trips/' + id
  await setDoc(D(B), trip)
  await Promise.all([
    ...members.map((m) => setDoc(D(`${B}/members/${m.id}`), m.d)),
    ...stops.map((x) => setDoc(D(`${B}/stops/${x.id}`), x.d)),
    ...exps.map((e) => setDoc(D(`${B}/expenses/${e.id}`), e.d)),
  ])
}

async function mkTrip(id, trip, members, stops, exps) {
  const B = 'trips/' + id, batch = writeBatch(db)
  batch.set(D(B), trip)
  members.forEach((m) => batch.set(D(`${B}/members/${m.id}`), m.d))
  stops.forEach((x) => batch.set(D(`${B}/stops/${x.id}`), x.d))
  exps.forEach((e) => batch.set(D(`${B}/expenses/${e.id}`), e.d))
  await batch.commit()
}

/* ---------- small UI pieces ---------- */
const useF = (init) => { const [f, s] = useState(init); return [f, (k) => (e) => s((p) => ({ ...p, [k]: e.target.value })), s] }
const F = ({ l, v, on, t = 'text' }) => (<><label>{l}</label><input type={t} value={v ?? ''} onChange={on} /></>)
function Modal({ title, onSave, onClose, children }) {
  const [err, setErr] = useState('')
  const go = async () => { try { await onSave(); onClose() } catch (e) { setErr(e.message || 'Something went wrong') } }
  return (
    <div className="mb"><div className="mc"><h2>{title}</h2>{children}
      {err && <div className="bad" style={{ marginTop: 8 }}>{err}</div>}
      <div className="r sp"><button className="g" onClick={onClose}>Cancel</button><button onClick={go}>Save</button></div>
    </div></div>
  )
}

export default function App() {
  const [uid, setUid] = useState(null), [code, setCode] = useState(null), [tab, setTab] = useState('route'), [modal, setModal] = useState(null), [authErr, setAuthErr] = useState('')
  const [busy, setBusy] = useState(false)
  const T = useTrip(code), { trip, members, stops, exps } = T
  useEffect(() => { getUid().then(setUid).catch((e) => setAuthErr(e.message)) }, [])
  useEffect(() => {
    const j = new URLSearchParams(window.location.search).get('join')
    if (j) {
      setModal(<JoinTrip fixed={j.trim().toUpperCase()} />)
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [])
  const me = members.find((m) => m.uid === uid), admin = me?.role === 'admin'
  const cur = trip?.cur || 'INR', nm = (id) => members.find((m) => m.id === id)?.name || '?'
  const fmt = (p) => { try { return (p / 100).toLocaleString(undefined, { style: 'currency', currency: cur }) } catch { return (p / 100).toFixed(2) } }
  const dayN = (d) => (trip?.start ? Math.round((new Date(d) - new Date(trip.start)) / 864e5) + 1 : '')
  const col = (n) => 'trips/' + code + '/' + n
  const close = () => setModal(null)
  const open = (c) => { setCode(c); setTab('route'); const l = store('ts') || []; if (!l.find((x) => x.c === c)) store('ts', [...l, { c, n: '' }]) }

  /* ----- home ----- */
  const NewTrip = () => {
    const [f, s] = useF({ n: '', o: '', d: '', st: today(), en: today(), c: 'INR', u: store('nm') || '' })
    return (
      <Modal title="New trip" onClose={close} onSave={async () => {
        if (!f.n || !f.o || !f.d || !f.u) throw Error('Fill name, origin, destination and your name')
        store('nm', f.u); const id = newCode(), st = (name, ord) => ({ id: rid(), d: { name, ord, mode: 'car', arr: '', dep: '', stay: '', notes: '' } })
        await mkTrip(id, { name: f.n, origin: f.o, dest: f.d, start: f.st, end: f.en, cur: (f.c || 'INR').toUpperCase(), closed: false },
          [{ id: rid(), d: { name: f.u, uid, role: 'admin', joined: f.st, left: null } }], [st(f.o, 0), st(f.d, 1000)], [])
        store('ts', [...(store('ts') || []), { c: id, n: f.n }]); open(id)
      }}>
        <F l="Trip name" v={f.n} on={s('n')} /><F l="Origin" v={f.o} on={s('o')} /><F l="Destination" v={f.d} on={s('d')} />
        <F l="Start date" t="date" v={f.st} on={s('st')} /><F l="End date" t="date" v={f.en} on={s('en')} />
        <F l="Base currency (ISO code)" v={f.c} on={s('c')} /><F l="Your name" v={f.u} on={s('u')} />
      </Modal>
    )
  }
  const JoinTrip = ({ fixed }) => {
    const [f, s] = useF({ c: fixed || '', u: store('nm') || '' })
    return (
      <Modal title="Join a trip" onClose={close} onSave={async () => {
        const c = f.c.trim().toUpperCase()
        if (!c || !f.u) throw Error('Enter code and name')
        if (!(await getDoc(D('trips/' + c))).exists()) throw Error('No trip with that code')
        store('nm', f.u)
        const ex = await getDocs(C(`trips/${c}/members`))
        if (!ex.docs.find((d) => d.data().uid === uid)) await setDoc(D(`trips/${c}/members/${rid()}`), { name: f.u, uid, role: 'member', joined: today(), left: null })
        open(c)
      }}>
        {!fixed && <F l="Join code" v={f.c} on={s('c')} />}<F l="Your name" v={f.u} on={s('u')} />
      </Modal>
    )
  }
  const demo = async () => {
    if (busy) return
    setBusy(true)
    try {
      const u = store('nm') || 'Aman', id = newCode(), mem = (name, joined, role = 'member', id2 = rid()) => ({ id: id2, d: { name, uid: null, role, joined, left: null } })
      const am = { id: rid(), d: { name: u, uid, role: 'admin', joined: '2026-12-01', left: null } }, R = mem('Riya', '2026-12-01'), K = mem('Karan', '2026-12-01'), N = mem('Neha', '2026-12-04')
      const P = ['Delhi', 'Jaipur', 'Ajmer', 'Pushkar', 'Udaipur'], md = ['train', 'car', 'car', 'bus', 'car']
      const st = P.map((n, i) => ({ id: rid(), d: { name: n, ord: i * 100, mode: md[i], arr: '', dep: '', stay: '', notes: '' } }))
      const x = (title, a, cat, d, p, w, fixed) => ({ id: rid(), d: { title, amt: a * 100, cat, date: '2026-12-0' + d, paidBy: p.id, split: 'equal', fixed: !!fixed, people: w.map((z) => z.id), exact: {} } })
      const all3 = [am, R, K]
      await mkTrip(id, { name: 'Rajasthan Trip (demo)', origin: 'Delhi', dest: 'Udaipur', start: '2026-12-01', end: '2026-12-06', cur: 'INR', closed: false }, [am, R, K, N], st,
        [x('Jaipur hotel', 9000, 'stay', 1, am, all3, 1), x('Dinner in Jaipur', 2400, 'food', 2, R, all3), x('Ajmer cab', 3000, 'transport', 3, am, all3), x('Scooter rental', 1200, 'transport', 4, K, [am, R, K, N]), x('Pushkar lunch', 1000, 'food', 5, N, [am, R, K, N])])
      store('ts', [...(store('ts') || []), { c: id, n: 'Rajasthan Trip (demo)' }]); open(id)
    } finally {
      setBusy(false)
    }
  }

  /* ----- route ----- */
  const StopForm = ({ title, init, onDone }) => {
    const [f, s] = useF(init)
    return (
      <Modal title={title} onClose={close} onSave={async () => { if (!f.name) throw Error('Name required'); await onDone(f) }}>
        <F l="Name" v={f.name} on={s('name')} /><F l="Planned arrival" t="datetime-local" v={f.arr} on={s('arr')} />
        <F l="Planned departure" t="datetime-local" v={f.dep} on={s('dep')} /><F l="Duration of stay" v={f.stay} on={s('stay')} />
        <label>Notes</label><textarea value={f.notes} onChange={s('notes')} />
      </Modal>
    )
  }
  const move = async (i, d) => {
    const a = stops[i], b = stops[i + d]; if (!b) return
    await updateDoc(D(`${col('stops')}/${a.id}`), { ord: b.ord }); await updateDoc(D(`${col('stops')}/${b.id}`), { ord: a.ord })
  }
  const Route = () => !stops.length ? <div className="c mu">No stops yet.</div> : stops.map((s, i) => {
    const n = stops[i + 1]
    return (
      <div key={s.id}>
        <div className="c">
          <div className="r sp"><b>{i + 1}. {s.name}</b>
            <span className="r">
              <button className="g s" onClick={() => move(i, -1)}>▲</button><button className="g s" onClick={() => move(i, 1)}>▼</button>
              <button className="g s" onClick={() => setModal(<StopForm title="Edit stop" init={s} onDone={(f) => updateDoc(D(`${col('stops')}/${s.id}`), { name: f.name, arr: f.arr, dep: f.dep, stay: f.stay, notes: f.notes })} />)}>✎</button>
              {i > 0 && n && <button className="g s" onClick={() => deleteDoc(D(`${col('stops')}/${s.id}`))}>✕</button>}
            </span></div>
          <div className="mu">{s.arr && 'Arrive ' + s.arr.replace('T', ' ')}{s.dep && ' · Depart ' + s.dep.replace('T', ' ')}{s.stay && ' · Stay ' + s.stay}</div>
          {s.notes && <div>{s.notes}</div>}
        </div>
        {n && (
          <div className="leg">
            <select value={s.mode} onChange={(e) => updateDoc(D(`${col('stops')}/${s.id}`), { mode: e.target.value })}>
              {Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <button className="g s" onClick={() => setModal(<StopForm title={'New stop after ' + s.name} init={{ name: '', arr: '', dep: '', stay: '', notes: '' }}
              onDone={(f) => setDoc(D(`${col('stops')}/${rid()}`), { ...f, mode: s.mode || 'car', ord: (s.ord + n.ord) / 2 })} />)}>＋ stop here</button>
          </div>
        )}
      </div>
    )
  })

  /* ----- expenses ----- */
  const ExpForm = ({ e }) => {
    const d0 = e.date || today(), ids = new Set(e.people || [])
    const [f, s, setF] = useF({ title: e.title || '', amt: e.amt != null ? e.amt / 100 : '', cat: e.cat || 'food', date: d0, paidBy: e.paidBy || me?.id || members[0]?.id, split: e.split || 'equal', fixed: !!e.fixed })
    const [sel, setSel] = useState(() => Object.fromEntries(members.map((m) => [m.id, e.id ? ids.has(m.id) : eligible(m, d0)])))
    const [ex, setEx] = useState(() => Object.fromEntries(members.map((m) => [m.id, e.exact?.[m.id] != null ? e.exact[m.id] / 100 : ''])))
    const onDate = (ev) => { const d = ev.target.value; setF((p) => ({ ...p, date: d })); setSel(Object.fromEntries(members.map((m) => [m.id, eligible(m, d)]))) }
    const save = async () => {
      const amt = Math.round(parseFloat(f.amt) * 100), o = { title: f.title, amt, cat: f.cat, date: f.date, paidBy: f.paidBy, split: f.split, fixed: f.fixed, people: [], exact: {}, by: e.by || uid }
      if (!o.title || !(amt > 0) || !o.date) throw Error('Enter title, amount and date')
      if (f.split === 'exact') {
        let t = 0
        members.forEach((m) => { const v = Math.round(parseFloat(ex[m.id]) * 100); if (v > 0) { o.exact[m.id] = v; o.people.push(m.id); t += v } })
        if (!o.people.length || t !== amt) throw Error(`Exact amounts must add up to ${fmt(amt)} (now ${fmt(t)})`)
      } else { o.people = members.filter((m) => sel[m.id]).map((m) => m.id); if (!o.people.length) throw Error('Pick at least one person') }
      await setDoc(D(`${col('expenses')}/${e.id || rid()}`), o)
    }
    return (
      <Modal title={e.id ? 'Edit expense' : 'Add expense'} onClose={close} onSave={save}>
        <F l="Title" v={f.title} on={s('title')} /><F l={`Amount (${cur})`} t="number" v={f.amt} on={s('amt')} />
        <label>Category</label><select value={f.cat} onChange={s('cat')}>{CATS.map((c) => <option key={c}>{c}</option>)}</select>
        <F l="Date" t="date" v={f.date} on={onDate} />
        <label>Paid by</label><select value={f.paidBy} onChange={s('paidBy')}>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <label>Split</label><select value={f.split} onChange={s('split')}><option value="equal">Equally among selected</option><option value="exact">Exact amounts</option></select>
        <label><input type="checkbox" style={{ width: 'auto' }} checked={f.fixed} onChange={(ev) => setF((p) => ({ ...p, fixed: ev.target.checked }))} /> Fixed / pre-booked cost</label>
        <label>Split among{admin ? ' (admin can include inactive people)' : ''}</label>
        {members.map((m) => {
          const el = eligible(m, f.date)
          return (
            <div className="pp" key={m.id}>
              {f.split === 'equal' && <input type="checkbox" checked={!!sel[m.id]} disabled={!admin && !el} onChange={(ev) => setSel((p) => ({ ...p, [m.id]: ev.target.checked }))} />}
              <span style={{ flex: 1 }}>{m.name} <span className="mu">{!el && '(not active on this date)'}</span></span>
              {f.split === 'exact' && <input style={{ width: 100 }} type="number" step="0.01" value={ex[m.id]} onChange={(ev) => setEx((p) => ({ ...p, [m.id]: ev.target.value }))} />}
            </div>
          )
        })}
        {e.id && <button className="g s" style={{ marginTop: 10, color: 'var(--bad)' }} onClick={async () => { await deleteDoc(D(`${col('expenses')}/${e.id}`)); close() }}>Delete expense</button>}
      </Modal>
    )
  }
  const Expenses = () => (
    <>
      <button disabled={trip.closed} onClick={() => setModal(<ExpForm e={{}} />)}>＋ Add expense</button>
      {!exps.length ? <div className="c mu" style={{ marginTop: 10 }}>No expenses yet.</div> : [...exps].reverse().map((e) => (
        <div className="c r sp" key={e.id}>
          <div><b>{e.title}</b>{e.fixed && <span className="tag">fixed</span>}<span className="tag">{e.cat}</span>
            <div className="mu">{e.date} (Day {dayN(e.date)}) · {nm(e.paidBy)} paid · {e.split} · {Object.keys(shares(e)).length} people</div></div>
          <div className="r"><b>{fmt(e.amt)}</b><button className="g s" onClick={() => setModal(<ExpForm e={e} />)}>✎</button></div>
        </div>
      ))}
    </>
  )

  /* ----- people ----- */
  const People = () => (
    <>
      <div className="c mu">Share the code <b>{code}</b>. Joining records today as the join date; people are only charged for expenses dated on or after it (and on or before their leave date).</div>
      {members.map((m) => (
        <div className="c r sp" key={m.id}>
          <div><b>{m.name}</b>{m.role === 'admin' && <span className="tag">admin</span>}{m.uid === uid && <span className="tag">you</span>}
            <div className="mu">Joined {m.joined}{m.left && ' · Left ' + m.left}</div></div>
          {admin && <div className="r">
            <button className="g s" onClick={() => updateDoc(D(`${col('members')}/${m.id}`), { left: m.left ? null : today() })}>{m.left ? 'Rejoin' : 'Mark left'}</button>
            {m.role !== 'admin' && <button className="g s" onClick={() => updateDoc(D(`${col('members')}/${m.id}`), { role: 'admin' })}>Make admin</button>}
          </div>}
        </div>
      ))}
      {admin ? <button onClick={() => setModal(<AddPerson />)}>＋ Add person</button> : !me && <button onClick={() => setModal(<JoinTrip fixed={code} />)}>Join this trip</button>}
    </>
  )
  const AddPerson = () => {
    const [f, s] = useF({ n: '', j: today() })
    return (
      <Modal title="Add person" onClose={close} onSave={async () => { if (!f.n) throw Error('Enter a name'); await setDoc(D(`${col('members')}/${rid()}`), { name: f.n, uid: null, role: 'member', joined: f.j, left: null }) }}>
        <F l="Name" v={f.n} on={s('n')} /><F l="Join date" t="date" v={f.j} on={s('j')} />
      </Modal>
    )
  }

  /* ----- settle / analysis ----- */
  const Bars = ({ rows }) => {
    const mx = Math.max(1, ...rows.map((r) => r[1]))
    return rows.length ? rows.map((r) => (
      <div className="r" style={{ flexWrap: 'nowrap' }} key={r[0]}>
        <span style={{ width: 110 }} className="mu">{r[0]}</span>
        <div style={{ flex: 1 }}><div className="bar" style={{ width: (r[1] / mx) * 100 + '%' }} /></div>
        <span style={{ width: 90, textAlign: 'right' }}>{fmt(r[1])}</span>
      </div>
    )) : <span className="mu">No data</span>
  }
  const Settle = () => {
    const b = balances(members, exps), pl = settle(members, exps), tot = exps.reduce((s, e) => s + e.amt, 0)
    const grp = (f) => { const o = {}; exps.forEach((e) => { const k = f(e); o[k] = (o[k] || 0) + e.amt }); return Object.entries(o) }
    return (
      <>
        <div className="c r sp">
          <div className="r" style={{ gap: 20 }}>
            <div><div className="mu">Total trip cost</div><b style={{ fontSize: 22 }}>{fmt(tot)}</b></div>
            <div><div className="mu">Avg. per-person spend</div><b style={{ fontSize: 22 }}>{fmt(members.length ? Math.round(tot / members.length) : 0)}</b></div>
          </div>
          <div className="r">
            <button className="g" onClick={(ev) => {
              const lines = [
                `🧭 ${trip.name} — Settlement (${fmt(tot)} total, ${fmt(members.length ? Math.round(tot / members.length) : 0)}/person)`,
                ...(pl.length ? pl.map((p) => `• ${nm(p.f)} pays ${nm(p.t)}: ${fmt(p.a)}`) : ['All settled!'])
              ].join('\n')
              navigator.clipboard?.writeText(lines)
              const b = ev.currentTarget; b.textContent = 'Copied!'; setTimeout(() => (b.textContent = 'Copy summary'), 1500)
            }}>Copy summary</button>

            <button className="g" onClick={() => {
              const rows = [['Date', 'Title', 'Category', 'Paid By', 'Amount', 'Split', 'Fixed'],
                ...exps.map((e) => [e.date, `"${e.title.replace(/"/g, '""')}"`, e.cat, `"${nm(e.paidBy)}"`, (e.amt / 100).toFixed(2), e.split, e.fixed ? 'Yes' : 'No'])]
              const a = Object.assign(document.createElement('a'), {
                href: URL.createObjectURL(new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' })),
                download: `${trip.name.replace(/\s+/g, '_')}_expenses.csv`
              })
              a.click()
            }}>Export CSV</button>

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
                    await delTrip(code)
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
        <h2>{trip.closed ? 'Final' : 'Live'} balances</h2>
        <div className="c"><table><thead><tr><th>Person</th><th>Paid</th><th>Consumed</th><th>Net</th></tr></thead><tbody>
          {members.map((m) => { const x = b[m.id], n = x.paid - x.cons; return <tr key={m.id}><td>{m.name}</td><td>{fmt(x.paid)}</td><td>{fmt(x.cons)}</td><td className={n > 0 ? 'ok' : n < 0 ? 'bad' : ''}>{n > 0 ? '+' : ''}{fmt(n)}</td></tr> })}
        </tbody></table><div className="mu">+ is owed to them, − means they owe.</div></div>
        <h2>Settlement plan</h2>
        {pl.length ? <>{pl.map((p, i) => <div className="c r sp" key={i}><span><b>{nm(p.f)}</b> pays <b>{nm(p.t)}</b></span><b>{fmt(p.a)}</b></div>)}
          <div className="mu">{pl.length} payment{pl.length > 1 ? 's' : ''} settle everything.</div></> : <div className="c mu">All settled — nothing to pay.</div>}
        <h2>By category</h2><div className="c"><Bars rows={grp((e) => e.cat).sort((x, y) => y[1] - x[1])} /></div>
        <h2>Day-wise spend</h2><div className="c"><Bars rows={grp((e) => e.date).sort().map((x) => ['Day ' + dayN(x[0]) + ' · ' + x[0].slice(5), x[1]])} /></div>
      </>
    )
  }

  /* ----- shell ----- */
  let body
  if (authErr) body = <div className="c bad">Sign-in failed: {authErr}. Enable Anonymous auth in Firebase.</div>
  else if (!uid) body = <div className="ld">Loading…</div>
  else if (!code) {
    const l = store('ts') || []
    body = (
      <>
        <h1>🧭 TripSplit</h1><p className="mu">Plan a route, share costs fairly, settle with the fewest payments.</p>
        <div className="r">
          <button onClick={() => setModal(<NewTrip />)}>＋ New trip</button>
          <button className="g" onClick={() => setModal(<JoinTrip />)}>Join with code</button>
          <button className="g" disabled={busy} onClick={demo}>{busy ? 'Creating demo…' : 'Load demo trip'}</button>
        </div>
        <h2>Your trips</h2>
        {l.length ? l.map((x) => (
          <div className="c r sp" key={x.c}>
            <b>{x.n || x.c}</b>
            <span className="r">
              <button className="s" onClick={() => open(x.c)}>Open {x.c}</button>
              <button className="g s" title="Remove from list" onClick={() => {
                const next = l.filter((t) => t.c !== x.c)
                store('ts', next)
                setCode('')
                setTimeout(() => setCode(null), 0)
              }}>✕</button>
            </span>
          </div>
        )) : <div className="c mu">No trips yet. Create one or join with a code.</div>}
      </>
    )
  } else if (T.err) body = <><div className="c bad">{T.err}</div><button className="g" onClick={() => setCode(null)}>← Back</button></>
  else if (!T.ready || !trip) body = <div className="ld">Loading trip…</div>
  else {
    const tabs = [['route', '🗺️ Route'], ['exp', '💸 Expenses'], ['ppl', '👥 People'], ['set', '⚖️ Settle']]
    body = (
      <>
        <div className="r sp">
          <button className="g s" onClick={() => setCode(null)}>←</button>
          <span className="r">
            <span className="mu">Join code <b style={{ color: 'var(--pr)', letterSpacing: 2 }}>{code}</b></span>
            <button className="g s" onClick={(ev) => {
              navigator.clipboard?.writeText(`${window.location.origin}?join=${code}`)
              const b = ev.currentTarget; b.textContent = 'Copied!'; setTimeout(() => (b.textContent = 'Copy link'), 1500)
            }}>Copy link</button>
          </span>
        </div>
        <h1>{trip.name}{trip.closed && <span className="tag">closed</span>}</h1>
        <div className="mu">{trip.origin} → {trip.dest} · {trip.start} to {trip.end} · {trip.cur}</div>
        <div className="tabs">{tabs.map(([k, v]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{v}</button>)}</div>
        {tab === 'route' ? <Route /> : tab === 'exp' ? <Expenses /> : tab === 'ppl' ? <People /> : <Settle />}
      </>
    )
  }
  return <><style>{CSS}</style><div id="app">{body}</div>{modal}</>
}

const CSS = `
:root{--bg:#f6f6fb;--cd:#fff;--tx:#1a1a2e;--mu:#6b6b80;--pr:#ff8a2b;--nv:#1a1163;--bd:#e3e3ee;--ok:#16a34a;--bad:#dc2626;color-scheme:light dark}
@media(prefers-color-scheme:dark){:root{--bg:#0e0e1a;--cd:#1a1a2e;--tx:#f0f0f8;--mu:#9a9ab0;--bd:#2c2c44;--nv:#b3adff}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--tx);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
#app{max-width:720px;margin:0 auto;padding:12px 14px 90px}
h1{font-size:22px;margin:6px 0;color:var(--nv);animation:fadeIn .25s ease-out}
h2{font-size:16px;margin:16px 0 8px;color:var(--nv);animation:fadeIn .3s ease-out}

.c{background:var(--cd);border:1px solid var(--bd);border-radius:12px;padding:12px;margin:8px 0;animation:slideUp .28s cubic-bezier(.16,1,.3,1) both;transition:transform .18s ease,box-shadow .18s ease,border-color .18s ease}
.c:hover{transform:translateY(-2px);box-shadow:0 6px 18px rgba(0,0,0,.06);border-color:color-mix(in srgb,var(--pr) 40%,var(--bd))}
.c:nth-child(2){animation-delay:.03s}.c:nth-child(3){animation-delay:.06s}.c:nth-child(4){animation-delay:.09s}.c:nth-child(5){animation-delay:.12s}

.r{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.sp{justify-content:space-between}
.mu{color:var(--mu);font-size:13px}.ok{color:var(--ok)}.bad{color:var(--bad)}

button{background:var(--pr);color:#fff;border:0;border-radius:9px;padding:9px 14px;font:inherit;font-weight:600;cursor:pointer;transition:transform .12s ease,opacity .15s ease,box-shadow .15s ease,background-color .15s ease}
button:hover:not(:disabled){transform:translateY(-1px);box-shadow:0 4px 12px rgba(255,138,43,.3)}
button:active:not(:disabled){transform:scale(.96)}
button:disabled{opacity:.5;cursor:not-allowed}
button.g{background:transparent;color:var(--nv);border:1px solid var(--bd)}
button.g:hover:not(:disabled){background:color-mix(in srgb,var(--nv) 6%,transparent);box-shadow:none}
button.s{padding:4px 9px;font-size:13px}

input,select,textarea{width:100%;padding:9px;border:1px solid var(--bd);border-radius:8px;background:var(--cd);color:var(--tx);font:inherit;transition:border-color .15s ease,box-shadow .15s ease}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--pr);box-shadow:0 0 0 3px rgba(255,138,43,.18)}
label{display:block;font-size:13px;color:var(--mu);margin:8px 0 3px}

.tabs{position:sticky;top:0;background:var(--bg);display:flex;gap:6px;padding:8px 0;z-index:5;overflow-x:auto}
.tabs button{background:var(--cd);color:var(--tx);border:1px solid var(--bd);white-space:nowrap}
.tabs button.on{background:var(--nv);color:var(--bg);border-color:var(--nv);box-shadow:0 3px 10px rgba(26,17,99,.2)}

.leg{display:flex;gap:8px;align-items:center;padding:4px 14px;border-left:3px dashed var(--pr);margin-left:18px;animation:fadeIn .3s ease}
.leg select{width:auto}
.tag{font-size:11px;background:var(--bd);border-radius:6px;padding:1px 6px;margin-left:4px;display:inline-block;transition:transform .15s ease}
.tag:hover{transform:scale(1.06)}

.mb{position:fixed;inset:0;background:rgba(0,0,0,.55);backdrop-filter:blur(3px);display:flex;align-items:flex-end;justify-content:center;z-index:20;animation:fadeIn .18s ease-out}
.mc{background:var(--cd);width:100%;max-width:560px;max-height:92vh;overflow:auto;border-radius:16px 16px 0 0;padding:16px;animation:sheetUp .26s cubic-bezier(.16,1,.3,1)}
@media(min-width:600px){.mb{align-items:center}.mc{border-radius:16px;animation:popIn .22s cubic-bezier(.16,1,.3,1)}}
.mc .r{margin-top:12px}

.bar{height:10px;background:linear-gradient(90deg,var(--pr),#ffb36b);border-radius:5px;min-width:2px;transform-origin:left;animation:growBar .55s cubic-bezier(.16,1,.3,1) both}
.pp{display:flex;gap:8px;align-items:center;margin:4px 0;padding:3px 0;transition:opacity .15s ease}.pp input[type=checkbox]{width:auto}

table{width:100%;border-collapse:collapse}
td,th{padding:6px 4px;text-align:right;border-bottom:1px solid var(--bd);transition:background-color .15s ease}
tbody tr:hover td{background:color-mix(in srgb,var(--pr) 5%,transparent)}
td:first-child,th:first-child{text-align:left}

.ld{text-align:center;padding:40px;color:var(--mu);animation:pulse 1.4s ease-in-out infinite}

@keyframes fadeIn{from{opacity:0}to{opacity:1}}
@keyframes slideUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
@keyframes sheetUp{from{opacity:0;transform:translateY(36px)}to{opacity:1;transform:translateY(0)}}
@keyframes popIn{from{opacity:0;transform:scale(.95) translateY(8px)}to{opacity:1;transform:scale(1) translateY(0)}}
@keyframes growBar{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes pulse{0%,100%{opacity:.45}50%{opacity:1}}
`