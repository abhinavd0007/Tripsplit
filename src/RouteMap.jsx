import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

const PRESET = {
  delhi: [28.6139, 77.209], 'new delhi': [28.6139, 77.209],
  jaipur: [26.9124, 75.7873], ajmer: [26.4499, 74.6399],
  pushkar: [26.4897, 74.5511], udaipur: [24.5854, 73.7125],
  patna: [25.5941, 85.1376], banaras: [25.3176, 82.9739],
  varanasi: [25.3176, 82.9739], mumbai: [19.076, 72.8777],
  goa: [15.2993, 74.124], manali: [32.2432, 77.1892],
  agra: [27.1767, 78.0081], jodhpur: [26.2389, 73.0243],
  shimla: [31.1048, 77.1734], rishikesh: [30.0869, 78.2676],
  bangalore: [12.9716, 77.5946], bengaluru: [12.9716, 77.5946],
}

async function coords(name) {
  const k = (name || '').trim().toLowerCase()
  if (!k) return null
  if (PRESET[k]) return PRESET[k]
  const cached = localStorage.getItem('geo_' + k)
  if (cached) return JSON.parse(cached)
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(name)}`)
    const d = await r.json()
    if (d[0]) {
      const pt = [+d[0].lat, +d[0].lon]
      localStorage.setItem('geo_' + k, JSON.stringify(pt))
      return pt
    }
  } catch {}
  return null
}

function haversineKm([lat1, lon1], [lat2, lon2]) {
  const R = 6371, dLat = ((lat2 - lat1) * Math.PI) / 180, dLon = ((lon2 - lon1) * Math.PI) / 180
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

export default function RouteMap({ stops, onStats }) {
  const el = useRef(null), mapRef = useRef(null), layerRef = useRef(null)
  const [pts, setPts] = useState([])
  const [roadLine, setRoadLine] = useState([])
  const [summary, setSummary] = useState(null)

  useEffect(() => {
    let live = true
    Promise.all((stops || []).map((s) => coords(s.name))).then(async (res) => {
      if (!live) return
      const valid = res.map((p, i) => p && ({ p, name: stops[i].name, i: i + 1 })).filter(Boolean)
      setPts(valid)
      if (valid.length < 2) {
        setRoadLine([])
        setSummary(null)
        onStats?.(null)
        return
      }
      try {
        const q = valid.map((x) => `${x.p[1]},${x.p[0]}`).join(';')
        const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${q}?overview=full&geometries=geojson`)
        const d = await r.json()
        if (live && d.routes?.[0]) {
          const rt = d.routes[0]
          const km = Math.round(rt.distance / 1000)
          const mins = Math.round(rt.duration / 60)
          const legs = (rt.legs || []).map((l) => ({ km: Math.round(l.distance / 1000), mins: Math.round(l.duration / 60) }))
          setRoadLine(rt.geometry.coordinates.map(([lon, lat]) => [lat, lon]))
          setSummary({ km, mins })
          onStats?.({ km, mins, legs })
          return
        }
      } catch {}
      let km = 0
      const legs = []
      for (let i = 1; i < valid.length; i++) {
        const d = Math.round(haversineKm(valid[i - 1].p, valid[i].p))
        km += d
        legs.push({ km: d, mins: Math.round((d / 55) * 60) })
      }
      if (live) {
        setRoadLine(valid.map((x) => x.p))
        setSummary({ km, mins: Math.round((km / 55) * 60) })
        onStats?.({ km, mins: Math.round((km / 55) * 60), legs })
      }
    })
    return () => { live = false }
  }, [stops])

  useEffect(() => {
    if (!el.current || mapRef.current) return
    const m = L.map(el.current, { zoomControl: true }).setView([26.5, 76.5], 5)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(m)
    mapRef.current = m
    layerRef.current = L.layerGroup().addTo(m)
    return () => { m.remove(); mapRef.current = null }
  }, [])

  useEffect(() => {
    const g = layerRef.current, m = mapRef.current
    if (!g || !m) return
    g.clearLayers()
    if (!pts.length) return
    if (roadLine.length > 1) {
      L.polyline(roadLine, { color: '#ff7a59', weight: 4, opacity: 0.9 }).addTo(g)
    }
    pts.forEach((x) => {
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:24px;height:24px;border-radius:50%;background:#ff7a59;color:#fff;font:700 12px/24px system-ui;text-align:center;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.45)">${x.i}</div>`,
        iconSize: [24, 24], iconAnchor: [12, 12],
      })
      L.marker(x.p, { icon }).bindPopup(`<b>${x.i}. ${x.name}</b>`).addTo(g)
    })
    m.fitBounds(pts.map((x) => x.p), { padding: [36, 36], maxZoom: 11 })
  }, [pts, roadLine])

  return (
    <div style={{ borderRadius: 14, overflow: 'hidden', border: '1px solid var(--bd)', background: 'var(--cd)' }}>
      <div ref={el} style={{ height: 300, width: '100%' }} />
      {summary ? (
        <div className="r sp mu" style={{ padding: '8px 12px', borderTop: '1px solid var(--bd)' }}>
          <span>🛣️ Total road distance: <b>{summary.km.toLocaleString()} km</b></span>
          <span>⏱️ Est. drive time: <b>{Math.floor(summary.mins / 60)}h {summary.mins % 60}m</b></span>
        </div>
      ) : (
        <div className="mu" style={{ padding: 10, textAlign: 'center' }}>Add stops with city names to plot the live route map.</div>
      )}
    </div>
  )
}