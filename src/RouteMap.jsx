import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

const PRESET = { /* …keep your existing table… */ }

const readCache = (k) => {
  try { return JSON.parse(localStorage.getItem('geo_' + k) || 'null') } catch { return null }
}

async function coords(name, signal) {
  const k = (name || '').trim().toLowerCase()
  if (!k) return null
  if (PRESET[k]) return PRESET[k]
  const cached = readCache(k)
  if (cached) return cached
  try {
    const r = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(name)}`,
      { signal }
    )
    const d = await r.json()
    if (d[0]) {
      const pt = [+d[0].lat, +d[0].lon]
      try { localStorage.setItem('geo_' + k, JSON.stringify(pt)) } catch {}
      return pt
    }
  } catch {}
  return null
}

function haversineKm([lat1, lon1], [lat2, lon2]) { /* unchanged */ }

function popupNode(i, name) {
  const b = document.createElement('b')
  b.textContent = `${i}. ${name}`          // textContent: no HTML injection
  return b
}

export default function RouteMap({ stops, onStats }) {
  const el = useRef(null), mapRef = useRef(null), layerRef = useRef(null)
  const statsRef = useRef(onStats), lastStats = useRef('')
  const [pts, setPts] = useState([])
  const [roadLine, setRoadLine] = useState([])
  const [summary, setSummary] = useState(null)

  useEffect(() => { statsRef.current = onStats })

  const report = (s) => {
    const key = JSON.stringify(s)
    if (key === lastStats.current) return     // never re-notify with identical data
    lastStats.current = key
    statsRef.current?.(s)
  }

  // Only the names matter for geocoding/routing, not notes, times, etc.
  const key = (stops || []).map((s) => (s.name || '').trim()).join('|')

  useEffect(() => {
    const ctrl = new AbortController()
    const names = key ? key.split('|') : []
    ;(async () => {
      const res = []
      for (const n of names) {
        res.push(await coords(n, ctrl.signal))     // sequential, Nominatim-friendly
        if (ctrl.signal.aborted) return
      }
      const valid = res.map((p, i) => p && { p, name: names[i], i: i + 1 }).filter(Boolean)
      setPts(valid)
      if (valid.length < 2) {
        setRoadLine([]); setSummary(null); report(null)
        return
      }
      try {
        const q = valid.map((x) => `${x.p[1]},${x.p[0]}`).join(';')
        const r = await fetch(
          `https://router.project-osrm.org/route/v1/driving/${q}?overview=full&geometries=geojson`,
          { signal: ctrl.signal }
        )
        const d = await r.json()
        const rt = d.routes?.[0]
        if (rt) {
          const km = Math.round(rt.distance / 1000)
          const mins = Math.round(rt.duration / 60)
          const legs = (rt.legs || []).map((l) => ({ km: Math.round(l.distance / 1000), mins: Math.round(l.duration / 60) }))
          setRoadLine(rt.geometry.coordinates.map(([lon, lat]) => [lat, lon]))
          setSummary({ km, mins })
          report({ km, mins, legs })
          return
        }
      } catch {
        if (ctrl.signal.aborted) return
      }
      // Haversine fallback
      let km = 0
      const legs = []
      for (let i = 1; i < valid.length; i++) {
        const d = Math.round(haversineKm(valid[i - 1].p, valid[i].p))
        km += d
        legs.push({ km: d, mins: Math.round((d / 55) * 60) })
      }
      const mins = Math.round((km / 55) * 60)
      setRoadLine(valid.map((x) => x.p))
      setSummary({ km, mins })
      report({ km, mins, legs })
    })()
    return () => ctrl.abort()
  }, [key])

  useEffect(() => {
    if (!el.current || mapRef.current) return
    const m = L.map(el.current, { zoomControl: true }).setView([26.5, 76.5], 5)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(m)
    mapRef.current = m
    layerRef.current = L.layerGroup().addTo(m)
    return () => { m.remove(); mapRef.current = null; layerRef.current = null }
  }, [])

  useEffect(() => {
    const g = layerRef.current, m = mapRef.current
    if (!g || !m) return
    g.clearLayers()
    if (!pts.length) return
    if (roadLine.length > 1) L.polyline(roadLine, { color: '#c2410c', weight: 4, opacity: 0.9 }).addTo(g)
    pts.forEach((x) => {
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:24px;height:24px;border-radius:50%;background:#c2410c;color:#fff;font:700 12px/24px system-ui;text-align:center;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.45)">${x.i}</div>`,
        iconSize: [24, 24], iconAnchor: [12, 12],
      })
      L.marker(x.p, { icon, title: `Stop ${x.i}: ${x.name}`, alt: `Stop ${x.i}: ${x.name}` })
        .bindPopup(popupNode(x.i, x.name))
        .addTo(g)
    })
    m.fitBounds(pts.map((x) => x.p), { padding: [36, 36], maxZoom: 11 })
  }, [pts, roadLine])

  return (
    <div style={{ borderRadius: 14, overflow: 'hidden', border: '1px solid var(--bd)', background: 'var(--cd)' }}>
      <div
        ref={el}
        role="region"
        aria-label="Route map. The itinerary list beside it has the same stops in order."
        style={{ height: 300, width: '100%' }}
      />
      {summary ? (
        <div className="r sp mu" role="status" style={{ padding: '8px 12px', borderTop: '1px solid var(--bd)' }}>
          <span><span aria-hidden="true">🛣️ </span>Total road distance: <b>{summary.km.toLocaleString()} km</b></span>
          <span><span aria-hidden="true">⏱️ </span>Est. drive time: <b>{Math.floor(summary.mins / 60)}h {summary.mins % 60}m</b></span>
        </div>
      ) : (
        <div className="mu" style={{ padding: 10, textAlign: 'center' }}>
          Add stops with city names to plot the live route map.
        </div>
      )}
    </div>
  )
}