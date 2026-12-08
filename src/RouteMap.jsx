import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

/**
 * Offline-first coordinates for places that come up constantly, so the common
 * case never touches the network. Keys are lowercased and trimmed; anything
 * not listed falls through to Nominatim and is then cached in localStorage.
 */
const PRESET = {
  delhi: [28.6139, 77.209],
  'new delhi': [28.6139, 77.209],
  jaipur: [26.9124, 75.7873],
  ajmer: [26.4499, 74.6399],
  pushkar: [26.4897, 74.5511],
  udaipur: [24.5854, 73.7125],
  jodhpur: [26.2389, 73.0243],
  jaisalmer: [26.9157, 70.9083],
  agra: [27.1767, 78.0081],
  mumbai: [19.076, 72.8777],
  pune: [18.5204, 73.8567],
  bengaluru: [12.9716, 77.5946],
  bangalore: [12.9716, 77.5946],
  chennai: [13.0827, 80.2707],
  hyderabad: [17.385, 78.4867],
  kolkata: [22.5726, 88.3639],
  ahmedabad: [23.0225, 72.5714],
  patna: [25.5941, 85.1376],
  varanasi: [25.3176, 82.9739],
  goa: [15.2993, 74.124],
  manali: [32.2396, 77.1887],
  shimla: [31.1048, 77.1734],
  rishikesh: [30.0869, 78.2676],
}

const CACHE_PREFIX = 'geo_'
const AVG_KMPH = 55

const readCache = (k) => {
  try {
    return JSON.parse(localStorage.getItem(CACHE_PREFIX + k) || 'null')
  } catch {
    return null
  }
}

// Nominatim's usage policy allows at most one request per second.
let lastLookup = 0
const throttle = (signal) =>
  new Promise((resolve) => {
    const wait = Math.max(0, 1100 - (Date.now() - lastLookup))
    const t = setTimeout(resolve, wait)
    signal?.addEventListener('abort', () => {
      clearTimeout(t)
      resolve()
    })
  })

async function coords(name, signal) {
  const k = (name || '').trim().toLowerCase()
  if (!k) return null
  if (PRESET[k]) return PRESET[k]
  const cached = readCache(k)
  if (cached) return cached
  try {
    await throttle(signal)
    if (signal?.aborted) return null
    lastLookup = Date.now()
    const r = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(name)}`,
      { signal }
    )
    const d = await r.json()
    if (d[0]) {
      const pt = [+d[0].lat, +d[0].lon]
      try {
        localStorage.setItem(CACHE_PREFIX + k, JSON.stringify(pt))
      } catch {
        // Quota full or private mode — the lookup itself still succeeded.
      }
      return pt
    }
  } catch {
    // Offline or aborted: the caller falls back to great-circle distance.
  }
  return null
}

/** Great-circle distance in km — the offline fallback when OSRM is unreachable. */
function haversineKm([lat1, lon1], [lat2, lon2]) {
  const R = 6371
  const rad = (d) => (d * Math.PI) / 180
  const dLat = rad(lat2 - lat1)
  const dLon = rad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)))
}

const hhmm = (mins) => `${Math.floor(mins / 60)}h ${mins % 60}m`

function popupNode(i, name) {
  const b = document.createElement('b')
  b.textContent = `${i}. ${name}` // textContent: no HTML injection
  return b
}

export default function RouteMap({ stops, onStats }) {
  const el = useRef(null)
  const mapRef = useRef(null)
  const layerRef = useRef(null)
  const statsRef = useRef(onStats)
  const lastStats = useRef('')

  // One state object, written once per resolved route. `key` records which
  // itinerary it describes, so "still plotting" is derived rather than being
  // a second piece of state reset inside the effect.
  const [view, setView] = useState({ key: '', pts: [], roadLine: [], summary: null })

  useEffect(() => {
    statsRef.current = onStats
  })

  const report = (s) => {
    const key = JSON.stringify(s)
    if (key === lastStats.current) return // never re-notify with identical data
    lastStats.current = key
    statsRef.current?.(s)
  }

  // Only the stop names matter for geocoding and routing — not notes or times.
  const key = (stops || []).map((s) => (s.name || '').trim()).join('|')
  const current = view.key === key ? view : null
  const busy = key.split('|').filter(Boolean).length > 1 && !current
  const { pts = [], roadLine = [], summary = null } = current || {}

  useEffect(() => {
    const ctrl = new AbortController()
    const names = key ? key.split('|') : []
    ;(async () => {
      const res = []
      for (const n of names) {
        res.push(await coords(n, ctrl.signal)) // sequential, Nominatim-friendly
        if (ctrl.signal.aborted) return
      }
      const valid = res.map((p, i) => p && { p, name: names[i], i: i + 1 }).filter(Boolean)

      if (valid.length < 2) {
        setView({ key, pts: valid, roadLine: [], summary: null })
        report(null)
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
          const legs = (rt.legs || []).map((l) => ({
            km: Math.round(l.distance / 1000),
            mins: Math.round(l.duration / 60),
          }))
          setView({
            key,
            pts: valid,
            roadLine: rt.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
            summary: { km, mins, road: true },
          })
          report({ km, mins, legs })
          return
        }
      } catch {
        if (ctrl.signal.aborted) return
      }

      // OSRM unreachable: straight-line distance at an average road speed.
      let km = 0
      const legs = []
      for (let i = 1; i < valid.length; i++) {
        const d = Math.round(haversineKm(valid[i - 1].p, valid[i].p))
        km += d
        legs.push({ km: d, mins: Math.round((d / AVG_KMPH) * 60) })
      }
      const mins = Math.round((km / AVG_KMPH) * 60)
      setView({
        key,
        pts: valid,
        roadLine: valid.map((x) => x.p),
        summary: { km, mins, road: false },
      })
      report({ km, mins, legs })
    })()
    return () => ctrl.abort()
  }, [key])

  // Create the Leaflet instance exactly once.
  useEffect(() => {
    if (!el.current || mapRef.current) return
    const m = L.map(el.current, {
      zoomControl: true,
      // Let the page scroll normally; the +/- controls and keyboard still zoom.
      scrollWheelZoom: false,
    }).setView([26.5, 76.5], 5)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors · routing by OSRM',
      maxZoom: 18,
    }).addTo(m)
    mapRef.current = m
    layerRef.current = L.layerGroup().addTo(m)
    return () => {
      m.remove()
      mapRef.current = null
      layerRef.current = null
    }
  }, [])

  useEffect(() => {
    const g = layerRef.current
    const m = mapRef.current
    if (!g || !m) return
    g.clearLayers()
    if (!pts.length) return

    if (roadLine.length > 1) {
      L.polyline(roadLine, { color: '#c2410c', weight: 4, opacity: 0.9 }).addTo(g)
    }
    pts.forEach((x) => {
      const icon = L.divIcon({
        className: '',
        // aria-hidden: the marker element carries the accessible name via `title`.
        html:
          `<div aria-hidden="true" style="width:24px;height:24px;border-radius:50%;` +
          `background:#c2410c;color:#fff;font:700 12px/24px system-ui;text-align:center;` +
          `border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.45)">${x.i}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      })
      L.marker(x.p, {
        icon,
        keyboard: true,
        title: `Stop ${x.i}: ${x.name}`,
        alt: `Stop ${x.i}: ${x.name}`,
      })
        .bindPopup(popupNode(x.i, x.name))
        .addTo(g)
    })
    m.fitBounds(
      pts.map((x) => x.p),
      { padding: [36, 36], maxZoom: 11 }
    )
  }, [pts, roadLine])

  return (
    <div className="mapwrap">
      <section aria-label="Route map. The itinerary list beside it has the same stops in the same order.">
        <div ref={el} className="mapcanvas" />
      </section>
      <output className="mapfoot">
        {summary ? (
          <span className="r sp mu">
            <span>
              <span aria-hidden="true">🛣️ </span>
              Total {summary.road ? 'road' : 'straight-line'} distance:{' '}
              <b>{summary.km.toLocaleString()} km</b>
            </span>
            <span>
              <span aria-hidden="true">⏱️ </span>
              Est. drive time: <b>{hhmm(summary.mins)}</b>
            </span>
          </span>
        ) : (
          <span className="mu empty">
            {busy ? 'Plotting route…' : 'Add stops with city names to plot the live route map.'}
          </span>
        )}
      </output>
    </div>
  )
}