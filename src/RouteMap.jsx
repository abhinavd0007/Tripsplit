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

export default function RouteMap({ stops }) {
  const el = useRef(null), mapRef = useRef(null), layerRef = useRef(null)
  const [pts, setPts] = useState([])

  useEffect(() => {
    let live = true
    Promise.all((stops || []).map((s) => coords(s.name))).then((res) => {
      if (live) setPts(res.map((p, i) => p && ({ p, name: stops[i].name, i: i + 1 })).filter(Boolean))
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
    const latlngs = pts.map((x) => x.p)
    if (latlngs.length > 1) {
      L.polyline(latlngs, { color: '#ff7a59', weight: 3, dashArray: '6 6' }).addTo(g)
    }
    pts.forEach((x) => {
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:24px;height:24px;border-radius:50%;background:#ff7a59;color:#fff;font:700 12px/24px system-ui;text-align:center;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.45)">${x.i}</div>`,
        iconSize: [24, 24], iconAnchor: [12, 12],
      })
      L.marker(x.p, { icon }).bindPopup(`<b>${x.i}. ${x.name}</b>`).addTo(g)
    })
    m.fitBounds(latlngs, { padding: [36, 36], maxZoom: 11 })
  }, [pts])

  return (
    <div style={{ borderRadius: 14, overflow: 'hidden', border: '1px solid var(--bd)', background: 'var(--cd)' }}>
      <div ref={el} style={{ height: 280, width: '100%' }} />
      {!pts.length && <div className="mu" style={{ padding: 10, textAlign: 'center' }}>Add stops with city names to plot the live route map.</div>}
    </div>
  )
}