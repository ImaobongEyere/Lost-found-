import React, { useState, useMemo, useEffect, useRef } from "react";
const L = window.L;
import { supabase, mapUser } from "./supabase";
import * as api from "./api";
import {
  Search, MapPin, CalendarDays, Shield, Scale, Plus, X, Check, Flag, UserRound, Trash2, EyeOff,
  ChevronDown, Package, Smartphone, CreditCard, KeyRound, Dog, Gem, Shirt,
  Wallet, Banknote, FileText, ArrowRight, CheckCircle2, AlertTriangle,
  Lock, SlidersHorizontal, Stamp, HandHeart, ImagePlus, LocateFixed,
} from "lucide-react";

/* ------------------------------------------------------------------ */
/* Reference data                                                      */
/* ------------------------------------------------------------------ */
const CATEGORIES = [
  { id: "electronics", label: "Electronics", Icon: Smartphone },
  { id: "documents", label: "Documents & ID", Icon: FileText },
  { id: "wallets", label: "Wallets & Bags", Icon: Wallet },
  { id: "cards", label: "Cards", Icon: CreditCard },
  { id: "keys", label: "Keys", Icon: KeyRound },
  { id: "jewelry", label: "Jewelry", Icon: Gem },
  { id: "clothing", label: "Clothing", Icon: Shirt },
  { id: "money", label: "Cash", Icon: Banknote },
  { id: "pets", label: "Pets", Icon: Dog },
  { id: "other", label: "Other", Icon: Package },
];
const catMap = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

const NAIRA = (n) => "\u20A6" + (n || 0).toLocaleString("en-NG");

/* Contact for privacy / account questions (set VITE_CONTACT_EMAIL). */
const CONTACT_EMAIL = (import.meta.env.VITE_CONTACT_EMAIL || "").trim();
const LegalLink = ({ href, children }) => (
  <a href={href} target="_blank" rel="noopener" className="font-medium text-teal-700 underline-offset-2 hover:underline">{children}</a>
);


/* Approximate coordinates for common Nigerian locations used by the live map. */
const CITY_COORDS = {
  "ikeja": [6.6018, 3.3515],
  "yaba": [6.5095, 3.3711],
  "lekki": [6.4355, 3.4654],
  "surulere": [6.5027, 3.3581],
  "wuse": [9.0765, 7.4898],
  "university of lagos": [6.5158, 3.3895],
  "unilag": [6.5158, 3.3895],
  "ojota": [6.5997, 3.3831],
  "gwarinpa": [9.1027, 7.4164],
  "national theatre": [6.4534, 3.3879],
  "victoria island": [6.4281, 3.4219],
  "ikoyi": [6.4474, 3.4348],
  "ajah": [6.4730, 3.5607],
  "festac": [6.4685, 3.2836],
  "maryland": [6.5705, 3.3631],
  "mushin": [6.5355, 3.3503],
  "oshodi": [6.5553, 3.3429],
  "abuja": [9.0579, 7.4951],
  "maitama": [9.0897, 7.4857],
  "garki": [9.0486, 7.4813],
  "kano": [12.0022, 8.5920],
  "port harcourt": [4.8156, 7.0498],
  "ibadan": [7.3776, 3.9470],
  "lagos": [6.5244, 3.3792],
};

const approxCoords = (location) => {
  if (!location) return null;
  const lower = location.toLowerCase();
  for (const [key, coords] of Object.entries(CITY_COORDS)) {
    if (lower.includes(key)) return coords;
  }
  return null;
};

/* Escape user-supplied text before it goes into Leaflet popup HTML. */
const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);

/* Shared map setup: OpenStreetMap tiles with the required attribution. */
const NIGERIA_CENTER = [9.08, 8.68];
const LAGOS_CENTER = [6.5244, 3.3792];
const PIN_COLORS = { lost: "#f59e0b", found: "#0f766e", returned: "#64748b" };

function addBaseLayer(map) {
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(map);
  L.control.attribution({ prefix: false })
    .addAttribution('&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors')
    .addTo(map);
}

/* Same small offset every render for listings that only have an area name, so pins in the same
   area don't sit exactly on top of each other and don't jump around when the board refreshes. */
const stableJitter = (id) => {
  let h = 0;
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return [((h & 0xff) / 255 - 0.5) * 0.01, (((h >> 8) & 0xff) / 255 - 0.5) * 0.01];
};

/* Where to put an item on the map: the reporter's pin, or an approximate spot from the area name. */
const itemPosition = (item) => {
  if (item.lat != null && item.lng != null) return { latlng: [item.lat, item.lng], exact: true };
  const c = approxCoords(item.location);
  if (!c) return null;
  const [dy, dx] = stableJitter(item.id);
  return { latlng: [c[0] + dy, c[1] + dx], exact: false };
};

function LiveMap({ items, onOpen }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const clusterRef = useRef(null);
  const meRef = useRef(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const map = L.map(containerRef.current, {
      zoomControl: true,
      scrollWheelZoom: false,
      attributionControl: false,
    }).setView(LAGOS_CENTER, 11);
    addBaseLayer(map);
    clusterRef.current = L.markerClusterGroup
      ? L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 40, spiderfyOnMaxZoom: true })
      : L.layerGroup(); // cluster script failed to load: plain pins still work
    clusterRef.current.addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      clusterRef.current = null;
      meRef.current = null;
    };
  }, []);

  // Redraw pins whenever the visible (searched / filtered) listings change, and zoom to them.
  useEffect(() => {
    const map = mapRef.current;
    const layer = clusterRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const points = [];
    items.forEach((item) => {
      const pos = itemPosition(item);
      if (!pos) return;
      const color = item.status === "returned" ? PIN_COLORS.returned : PIN_COLORS[item.type] || PIN_COLORS.returned;
      const marker = L.circleMarker(pos.latlng, {
        radius: 8, fillColor: color, color: "#fff", weight: 2, fillOpacity: pos.exact ? 0.92 : 0.6,
      });
      marker.bindTooltip(
        `<strong>${escapeHtml(item.title)}</strong><br>` +
        `<span style="color:#64748b">${escapeHtml(item.location)}${pos.exact ? "" : " (approximate area)"}</span>`,
        { direction: "top", offset: [0, -6] }
      );
      marker.on("click", () => onOpenRef.current?.(item));
      layer.addLayer(marker);
      points.push(pos.latlng);
    });
    if (points.length === 1) map.setView(points[0], 14);
    else if (points.length > 1) map.fitBounds(points, { padding: [24, 24], maxZoom: 14 });
  }, [items]);

  const nearMe = () => {
    if (!navigator.geolocation) {
      setNotice("Your browser can't share its location.");
      return;
    }
    setLocating(true);
    setNotice("");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        const map = mapRef.current;
        if (!map) return;
        const here = [coords.latitude, coords.longitude];
        if (meRef.current) meRef.current.remove();
        meRef.current = L.circleMarker(here, {
          radius: 7, fillColor: "#2563eb", color: "#fff", weight: 3, fillOpacity: 1,
        }).bindTooltip("You are here").addTo(map);
        map.setView(here, 14);
      },
      () => {
        setLocating(false);
        setNotice("Location is off or was blocked.");
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    );
  };

  return (
    <div className="relative h-full w-full overflow-hidden rounded-2xl shadow-lg ring-1 ring-white/20">
      <div ref={containerRef} style={{ height: "100%", width: "100%" }} />
      <button
        type="button"
        onClick={nearMe}
        disabled={locating}
        className="absolute right-2 top-2 z-[1000] inline-flex items-center gap-1.5 rounded-lg bg-white/95 px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow transition hover:bg-white disabled:opacity-60"
      >
        <LocateFixed className="h-3.5 w-3.5 text-blue-600" /> {locating ? "Finding you…" : "Near me"}
      </button>
      {notice && (
        <p className="absolute right-2 top-11 z-[1000] rounded-md bg-white/95 px-2 py-1 text-[11px] text-slate-600 shadow">{notice}</p>
      )}
      <div className="pointer-events-none absolute bottom-5 left-2 z-[1000] flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg bg-white/90 px-2 py-1 text-[11px] text-slate-700 shadow backdrop-blur">
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-400" /> Lost</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-teal-700" /> Found</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-slate-400" /> Returned</span>
      </div>
    </div>
  );
}

/* Where an item was lost/found: type to search places (OpenStreetMap data), then drag the pin or
   tap the map to fine-tune. The pin is optional; the database rounds it to about 100 m. */
const PIN_ICON_HTML =
  '<svg width="28" height="36" viewBox="0 0 28 36" xmlns="http://www.w3.org/2000/svg">' +
  '<path d="M14 0C6.3 0 0 6.2 0 13.9 0 24.3 14 36 14 36s14-11.7 14-22.1C28 6.2 21.7 0 14 0z" fill="#0f766e"/>' +
  '<circle cx="14" cy="14" r="5.5" fill="#fff"/></svg>';

function LocationPicker({ location, lat, lng, onChange }) {
  const mapBox = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const skipSearch = useRef(false);
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [locating, setLocating] = useState(false);

  const placePin = (latlng, zoom) => {
    const map = mapRef.current;
    if (!map) return;
    if (!markerRef.current) {
      markerRef.current = L.marker(latlng, {
        draggable: true,
        icon: L.divIcon({ html: PIN_ICON_HTML, className: "", iconSize: [28, 36], iconAnchor: [14, 36] }),
      }).addTo(map);
      markerRef.current.on("dragend", () => {
        const p = markerRef.current.getLatLng();
        onChangeRef.current({ lat: p.lat, lng: p.lng });
      });
    } else {
      markerRef.current.setLatLng(latlng);
    }
    if (zoom) map.setView(latlng, zoom);
  };

  useEffect(() => {
    const map = L.map(mapBox.current, { scrollWheelZoom: false, attributionControl: false })
      .setView(lat != null ? [lat, lng] : NIGERIA_CENTER, lat != null ? 16 : 5);
    addBaseLayer(map);
    map.on("click", (e) => {
      placePin(e.latlng);
      onChangeRef.current({ lat: e.latlng.lat, lng: e.latlng.lng });
    });
    mapRef.current = map;
    if (lat != null) placePin([lat, lng]);
    // The form opens in a modal; let Leaflet measure the box once it is on screen.
    const t = setTimeout(() => map.invalidateSize(), 150);
    return () => {
      clearTimeout(t);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  // Debounced search while typing (at least 3 characters); stale requests are cancelled.
  useEffect(() => {
    if (skipSearch.current) {
      skipSearch.current = false;
      return;
    }
    if (location.trim().length < 3) {
      setResults([]);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setSearching(true);
      setSearchError("");
      try {
        const r = await api.searchPlaces(location, ctrl.signal);
        setResults(r);
        setOpen(true);
      } catch (err) {
        if (err.name !== "AbortError") setSearchError(err.message);
      } finally {
        if (!ctrl.signal.aborted) setSearching(false);
      }
    }, 450);
    return () => {
      clearTimeout(t);
      ctrl.abort();
      setSearching(false);
    };
  }, [location]);

  const choose = (r) => {
    skipSearch.current = true;
    setOpen(false);
    setResults([]);
    placePin([r.lat, r.lng], 16);
    onChange({ location: r.label.slice(0, 160), lat: r.lat, lng: r.lng });
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setSearchError("Your browser can't share its location.");
      return;
    }
    setLocating(true);
    setSearchError("");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        placePin([coords.latitude, coords.longitude], 16);
        onChangeRef.current({ lat: coords.latitude, lng: coords.longitude });
      },
      () => {
        setLocating(false);
        setSearchError("Location is off or was blocked. Search or tap the map instead.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const clearPin = () => {
    if (markerRef.current) {
      markerRef.current.remove();
      markerRef.current = null;
    }
    onChange({ lat: null, lng: null });
  };

  return (
    <div>
      <div className="relative">
        <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
        <input
          className={inputCls + " pl-9"}
          value={location}
          onChange={(e) => onChange({ location: e.target.value })}
          onFocus={() => results.length > 0 && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
          placeholder="Search a place, e.g. Ikeja City Mall"
          autoComplete="off"
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-controls="place-results"
        />
        {searching && <span className="absolute right-3 top-2.5 text-xs text-slate-400">Searching…</span>}
        {open && results.length > 0 && (
          <ul id="place-results" role="listbox" className="absolute z-[1100] mt-1 max-h-60 w-full overflow-auto rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-lg">
            {results.map((r) => (
              <li key={r.label} role="option" aria-selected="false">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(r)}
                  className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-teal-50"
                >
                  <MapPin className="mt-0.5 h-4 w-4 flex-none text-teal-600" />
                  <span>
                    <span className="block text-slate-800">{r.name}</span>
                    {r.area && <span className="block text-xs text-slate-500">{r.area}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="relative mt-2 h-44 overflow-hidden rounded-lg border border-slate-200">
        <div ref={mapBox} style={{ height: "100%", width: "100%" }} />
        <button
          type="button"
          onClick={useMyLocation}
          disabled={locating}
          className="absolute right-2 top-2 z-[1000] inline-flex items-center gap-1.5 rounded-md bg-white/95 px-2 py-1 text-xs font-medium text-slate-700 shadow hover:bg-white disabled:opacity-60"
        >
          <LocateFixed className="h-3.5 w-3.5 text-blue-600" /> {locating ? "Finding you…" : "Use my location"}
        </button>
      </div>
      <p className="mt-1.5 text-xs text-slate-500">
        {lat != null ? (
          <>Pin set. Drag it to adjust. <button type="button" onClick={clearPin} className="text-teal-700 underline">Remove pin</button></>
        ) : (
          "Optional: pick a search result or tap the map to put this listing on the map."
        )}
      </p>
      {searchError && <p className="mt-1 text-xs text-amber-700">{searchError}</p>}
      <p className="mt-0.5 text-[11px] text-slate-400">
        The pin is shown to the nearest ~100 m. Place search &copy; OpenStreetMap contributors.
      </p>
    </div>
  );
}


/* ------------------------------------------------------------------ */
/* Small UI pieces                                                     */
/* ------------------------------------------------------------------ */
function StatusStamp({ type, status }) {
  if (status === "returned")
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 font-mono text-xs uppercase tracking-widest text-slate-500">
        <Stamp className="h-3 w-3" /> Returned
      </span>
    );
  if (type === "lost")
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-xs uppercase tracking-widest text-amber-700">
        Lost
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-mono text-xs uppercase tracking-widest text-emerald-700">
      Found
    </span>
  );
}

function Eyebrow({ children }) {
  return <p className="font-mono text-xs uppercase tracking-widest text-teal-600">{children}</p>;
}

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-400">{hint}</span>}
    </label>
  );
}

const inputCls =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-200";

function Check1({ checked, onChange, children }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex w-full items-start gap-3 rounded-lg border border-slate-200 bg-white p-3 text-left transition hover:border-teal-300 focus:outline-none focus:ring-2 focus:ring-teal-200"
    >
      <span
        className={
          "mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded border transition " +
          (checked ? "border-teal-600 bg-teal-600 text-white" : "border-slate-300 bg-white text-transparent")
        }
      >
        <Check className="h-3.5 w-3.5" />
      </span>
      <span className="text-sm text-slate-600">{children}</span>
    </button>
  );
}

function Modal({ children, onClose, wide }) {
  return (
    <div
      className="fixed inset-0 z-[2000] flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 sm:p-8"
      onClick={onClose}
    >
      <div
        className={"relative w-full rounded-2xl bg-white shadow-xl " + (wide ? "max-w-3xl" : "max-w-lg")}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-200"
        >
          <X className="h-5 w-5" />
        </button>
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Item photo (uploaded image, or a category placeholder tile)         */
/* ------------------------------------------------------------------ */
const CAT_EMOJI = {
  electronics: "\uD83D\uDCF1", documents: "\uD83E\uDEAA", wallets: "\uD83D\uDC5C",
  cards: "\uD83D\uDCB3", keys: "\uD83D\uDD11", jewelry: "\uD83D\uDC8D",
  clothing: "\uD83D\uDC55", money: "\uD83D\uDCB5", pets: "\uD83D\uDC3E", other: "\uD83D\uDCE6",
};
const CAT_GRAD = {
  electronics: "from-sky-100 to-teal-100", documents: "from-amber-100 to-orange-100",
  wallets: "from-rose-100 to-amber-100", cards: "from-indigo-100 to-sky-100",
  keys: "from-teal-100 to-emerald-100", jewelry: "from-fuchsia-100 to-rose-100",
  clothing: "from-violet-100 to-indigo-100", money: "from-emerald-100 to-teal-100",
  pets: "from-orange-100 to-amber-100", other: "from-slate-100 to-slate-200",
};

function ItemThumb({ item }) {
  if (item.image) return <img src={item.image} alt={item.title} className="h-full w-full object-cover" />;
  const grad = CAT_GRAD[item.category] || CAT_GRAD.other;
  const emoji = CAT_EMOJI[item.category] || CAT_EMOJI.other;
  return (
    <div className={"flex h-full w-full items-center justify-center bg-gradient-to-br " + grad}>
      <span className="text-5xl" role="img" aria-label={(catMap[item.category] || catMap.other).label}>{emoji}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Ticket card                                                         */
/* ------------------------------------------------------------------ */
function TicketCard({ item, onOpen }) {
  const cat = catMap[item.category] || catMap.other;
  const { Icon } = cat;
  const dim = item.status === "returned";
  return (
    <button
      onClick={() => onOpen(item)}
      className={
        "group relative flex flex-col rounded-2xl border bg-white text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-teal-300 " +
        (dim ? "border-slate-200 opacity-80" : "border-slate-200")
      }
    >
      {/* photo */}
      <div className="relative h-36 w-full overflow-hidden rounded-t-2xl">
        <ItemThumb item={item} />
        <span className="absolute left-3 top-3 rounded-md bg-white/90 px-2 py-0.5 font-mono text-xs tracking-wider text-teal-700 shadow-sm">{item.ref}</span>
        <span className="absolute right-3 top-3">
          <StatusStamp type={item.type} status={item.status} />
        </span>
        {item.hidden && (
          <span className="absolute bottom-2 left-3 inline-flex items-center gap-1 rounded-md bg-slate-900/80 px-2 py-0.5 text-[11px] font-medium text-white">
            <EyeOff className="h-3 w-3" /> Hidden
          </span>
        )}
      </div>

      {/* seam notches */}
      <span className="absolute -left-2 top-36 h-4 w-4 -translate-y-1/2 rounded-full bg-stone-100" />
      <span className="absolute -right-2 top-36 h-4 w-4 -translate-y-1/2 rounded-full bg-stone-100" />

      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 flex-none items-center justify-center rounded-lg bg-teal-50 text-teal-700">
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate font-serif text-base font-semibold leading-tight text-slate-800">{item.title}</h3>
            <p className="text-xs text-slate-400">{cat.label}</p>
          </div>
        </div>

        <p className="mt-3 line-clamp-2 text-sm text-slate-500">{item.note}</p>

        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-3.5 w-3.5 text-slate-400" /> {item.location}
          </span>
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="h-3.5 w-3.5 text-slate-400" /> {item.date}
          </span>
        </div>

        {item.reward ? (
          <div className="mt-3 inline-flex w-fit items-center gap-1 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-700">
            <HandHeart className="h-3.5 w-3.5" /> Reward {NAIRA(item.reward)}
          </div>
        ) : null}

        <div className="mt-4 flex items-center gap-1 text-sm font-medium text-teal-700 opacity-0 transition group-hover:opacity-100">
          {item.type === "lost" ? "I found this" : "This is mine"} <ArrowRight className="h-4 w-4" />
        </div>
      </div>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Report form                                                         */
/* ------------------------------------------------------------------ */
const emptyForm = {
  type: "lost",
  title: "",
  category: "electronics",
  location: "",
  lat: null,       // optional map pin
  lng: null,
  pickup: "",
  date: "",
  by: "",
  contact: "",
  note: "",
  value: "",
  reward: "",
  securityQ: "",
  image: "",      // preview URL
  imageBlob: null, // resized JPEG to upload
};

function ReportForm({ initialType, user, onCancel, onSubmit }) {
  const [f, setF] = useState({ ...emptyForm, type: initialType, by: user?.name || "", contact: user?.email || "" });
  const [checks, setChecks] = useState({ accurate: false, security: false, terms: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target ? e.target.value : e }));
  const handleFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    try {
      const blob = await api.shrinkImage(file);
      setF((s) => {
        if (s.image) URL.revokeObjectURL(s.image);
        return { ...s, image: URL.createObjectURL(blob), imageBlob: blob };
      });
    } catch (err) {
      setError(err.message);
    }
  };
  const removePhoto = () =>
    setF((s) => {
      if (s.image) URL.revokeObjectURL(s.image);
      return { ...s, image: "", imageBlob: null };
    });
  const allChecked = Object.values(checks).every(Boolean);
  const required =
    f.title.trim().length >= 3 && f.category && f.location.trim().length >= 2 && f.date &&
    f.securityQ.trim().length >= 5 && f.contact.trim().length >= 3;
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSubmit(f);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="p-6 sm:p-8">
      <Eyebrow>File a report</Eyebrow>
      <h2 className="mt-1 font-serif text-2xl font-semibold text-slate-800">
        {f.type === "lost" ? "Report a lost item" : "Report a found item"}
      </h2>

      <div className="mt-4 inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
        {["lost", "found"].map((t) => (
          <button
            key={t}
            onClick={() => setF((s) => ({ ...s, type: t }))}
            className={
              "rounded-md px-4 py-1.5 text-sm font-medium capitalize transition " +
              (f.type === t ? "bg-white text-teal-800 shadow-sm" : "text-slate-500 hover:text-slate-700")
            }
          >
            {t === "lost" ? "I lost something" : "I found something"}
          </button>
        ))}
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="What is it?">
            <input className={inputCls} value={f.title} onChange={set("title")} placeholder="e.g. Black backpack with laptop" />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Photo (optional)" hint="A clear photo helps the owner recognise the item.">
            {f.image ? (
              <div className="relative inline-block">
                <img src={f.image} alt="Item preview" className="h-28 w-28 rounded-lg border border-slate-200 object-cover" />
                <button
                  type="button"
                  onClick={removePhoto}
                  aria-label="Remove photo"
                  className="absolute -right-2 -top-2 rounded-full bg-slate-800 p-1 text-white transition hover:bg-slate-700"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-sm text-slate-500 transition hover:border-teal-400 hover:text-teal-700">
                <ImagePlus className="h-5 w-5" /> Add a photo
                <input type="file" accept="image/*" className="hidden" onChange={handleFile} />
              </label>
            )}
          </Field>
        </div>
        <Field label="Category">
          <div className="relative">
            <select className={inputCls + " appearance-none pr-9"} value={f.category} onChange={set("category")}>
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-2.5 h-4 w-4 text-slate-400" />
          </div>
        </Field>
        <div className="sm:col-span-2">
          <Field label={f.type === "lost" ? "Where did you lose it?" : "Where did you find it?"}>
            <LocationPicker
              location={f.location}
              lat={f.lat}
              lng={f.lng}
              onChange={(patch) => setF((s) => ({ ...s, ...patch }))}
            />
          </Field>
        </div>
        <Field label="Pickup / handover spot" hint="Shown only to a claimant you approve. Where can the owner collect it, or where would you meet?">
          <div className="relative">
            <MapPin className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input className={inputCls + " pl-9"} value={f.pickup} onChange={set("pickup")} placeholder="e.g. Ikeja Mall info desk, Yaba bus stop, UBA branch entrance" />
          </div>
        </Field>
        <Field label="Date">
          <input type="date" className={inputCls} value={f.date} onChange={set("date")} />
        </Field>
        {f.type === "lost" && (
          <Field label="Reward (optional)">
            <input type="number" min="0" className={inputCls} value={f.reward} onChange={set("reward")} placeholder="\u20A6" />
          </Field>
        )}
        <div className="sm:col-span-2">
          <Field label="Description" hint="Add helpful detail, but keep unique identifiers for the verification question below.">
            <textarea rows={3} className={inputCls} value={f.note} onChange={set("note")} placeholder="Colour, brand, contents, distinguishing marks…" />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field
            label="Verification question"
            hint="Only the true owner should know this answer. It is never shown publicly."
          >
            <input className={inputCls} value={f.securityQ} onChange={set("securityQ")} placeholder="e.g. What is engraved on the back? What is the lock-screen photo?" />
          </Field>
        </div>
        <Field label="Your name">
          <input className={inputCls} value={f.by} onChange={set("by")} placeholder="Shown on the listing" />
        </Field>
        <Field label="Contact" hint="Only shared with a claimant you approve.">
          <div className="relative">
            <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input className={inputCls + " pl-9"} value={f.contact} onChange={set("contact")} placeholder="Phone or email" />
          </div>
        </Field>
      </div>

      {/* Conditions */}
      <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700">
          <Shield className="h-4 w-4 text-teal-700" /> Conditions you agree to
        </p>
        <div className="grid gap-2">
          <Check1 checked={checks.accurate} onChange={(v) => setChecks((s) => ({ ...s, accurate: v }))}>
            The details are accurate and this item is lawful to report. I understand false reports may be treated as fraud.
          </Check1>
          <Check1 checked={checks.security} onChange={(v) => setChecks((s) => ({ ...s, security: v }))}>
            I agree to the security protocol — claims are released only after identity and ownership verification, at a safe handover.
          </Check1>
          <Check1 checked={checks.terms} onChange={(v) => setChecks((s) => ({ ...s, terms: v }))}>
            I agree to the <LegalLink href="/terms.html">Terms of Use</LegalLink> and{" "}
            <LegalLink href="/privacy.html">Privacy Policy</LegalLink>. My contact stays hidden until I approve a claim.
          </Check1>
        </div>
      </div>

      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button
          onClick={onCancel}
          className="rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-200"
        >
          Cancel
        </button>
        <button
          disabled={!required || !allChecked || busy}
          onClick={submit}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-teal-800 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-300 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? "Posting…" : <>Post to the board <ArrowRight className="h-4 w-4" /></>}
        </button>
      </div>
      {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {!required && (
        <p className="mt-2 text-right text-xs text-slate-400">Fill the item, category, location, date, verification question and contact to continue.</p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Item detail + claim                                                 */
/* ------------------------------------------------------------------ */
const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-teal-800 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-300 disabled:cursor-not-allowed disabled:opacity-40";
const btnSecondary =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-200 disabled:cursor-not-allowed disabled:opacity-40";

function ErrorNote({ error }) {
  return error ? <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null;
}

function HandoverProtocol() {
  return (
    <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
      <p className="flex items-center gap-2 font-semibold text-amber-900">
        <Shield className="h-4 w-4 flex-none" /> Handover protocol
      </p>
      <div className="mt-2 space-y-1 text-amber-800">
        <p className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 flex-none text-amber-600" /> <span>Meet in a public, busy place: the pickup spot, a security desk or a police station.</span></p>
        <p className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 flex-none text-amber-600" /> <span><strong>In person:</strong> the owner shows a valid NIN slip or passport that matches their name.</span></p>
        <p className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 flex-none text-amber-600" /> <span><strong>By proxy:</strong> the proxy shows their own ID <em>and</em> the owner's ID.</span></p>
        <p className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 flex-none text-amber-600" /> <span>Never send money before seeing the item. OwnerFound staff will never ask you for a transfer.</span></p>
      </div>
    </div>
  );
}

/* What a signed-in visitor sees: start a claim, then follow its status. */
function ClaimPanel({ item, user }) {
  const lostItem = item.type === "lost";
  const [loading, setLoading] = useState(true);
  const [claim, setClaim] = useState(null);
  const [handover, setHandover] = useState(null); // { contact, pickup } once approved
  const [question, setQuestion] = useState(null);
  const [step, setStep] = useState("idle"); // idle | form
  const [answer, setAnswer] = useState("");
  const [myContact, setMyContact] = useState(user.email || "");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const c = await api.getMyClaim(item.id, user.id);
        if (!live) return;
        setClaim(c);
        if (c?.status === "approved") {
          const h = await api.getHandoverDetails(item.id);
          if (live) setHandover(h);
        }
      } catch (err) {
        if (live) setError(err.message);
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [item.id, user.id]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      setQuestion(await api.getVerificationQuestion(item.id));
      setStep("form");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      setClaim(await api.submitClaim(item.id, { answer, name: user.name, contact: myContact }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.withdrawClaim(claim.id);
      setClaim(null);
      setStep("idle");
      setAnswer("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <p className="mt-6 text-sm text-slate-400">Loading…</p>;

  if (claim?.status === "pending")
    return (
      <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm">
        <p className="font-semibold text-amber-900">Claim sent: waiting for the reporter</p>
        <p className="mt-1 text-amber-800">
          The reporter will compare your answer with what they know about the item. If they approve it,
          their contact and the pickup spot appear here.
        </p>
        <button disabled={busy} onClick={withdraw} className={btnSecondary + " mt-4 bg-white"}>Withdraw claim</button>
        <ErrorNote error={error} />
      </div>
    );

  if (claim?.status === "rejected")
    return (
      <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600">
        <p className="font-semibold text-slate-700">The reporter didn't approve this claim</p>
        <p className="mt-1">Your answer didn't match what they know about the item.</p>
      </div>
    );

  if (claim?.status === "approved")
    return (
      <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
        <div className="text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
          <p className="mt-2 font-serif text-lg font-semibold text-slate-800">Claim approved</p>
          <p className="mt-1 text-sm text-slate-600">Contact the reporter below and arrange a safe handover.</p>
        </div>
        <div className="mt-4 rounded-lg border border-slate-200 bg-white p-4 text-sm">
          <p className="text-xs uppercase tracking-wide text-slate-400">Reporter</p>
          <p className="mt-0.5 font-medium text-slate-800">{item.by || "OwnerFound member"}</p>
          <p className="mt-2 text-xs uppercase tracking-wide text-slate-400">Contact</p>
          <p className="mt-0.5 font-mono text-slate-800">{handover?.contact || "Unavailable"}</p>
          {handover?.pickup && (
            <>
              <p className="mt-3 text-xs uppercase tracking-wide text-slate-400">Pickup / Handover spot</p>
              <p className="mt-0.5 flex items-start gap-1.5 font-medium text-teal-800">
                <MapPin className="mt-0.5 h-4 w-4 flex-none text-teal-600" />{handover.pickup}
              </p>
            </>
          )}
        </div>
        <HandoverProtocol />
        <ErrorNote error={error} />
      </div>
    );

  if (step === "idle")
    return (
      <>
        <button disabled={busy} onClick={start} className={btnPrimary + " mt-5 w-full py-3"}>
          {lostItem ? "I found this item" : "This is mine: start a claim"} <ArrowRight className="h-4 w-4" />
        </button>
        <ErrorNote error={error} />
      </>
    );

  return (
    <div className="mt-6">
      <p className="flex items-center gap-2 font-serif text-lg font-semibold text-slate-800"><Shield className="h-5 w-5 text-teal-700" /> Verification</p>
      <p className="mt-1 text-sm text-slate-500">
        {lostItem
          ? "Answer the owner's question to show you really have the item. Only the owner sees your answer."
          : "Answer the finder's question to show the item is yours. Only the finder sees your answer."}
      </p>
      <div className="mt-4 rounded-lg border border-teal-100 bg-teal-50 p-3 text-sm">
        <p className="text-xs uppercase tracking-wide text-teal-600">Their question</p>
        <p className="mt-1 font-medium text-slate-800">{question || "The reporter didn't set a question. Describe a detail only you would know."}</p>
      </div>
      <div className="mt-4 grid gap-4">
        <Field label="Your answer">
          <textarea rows={3} className={inputCls} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Be specific: marks, contents, engravings, lock-screen photo…" />
        </Field>
        <Field label="Your contact (optional)" hint="Shown only to the reporter, so they can reach you.">
          <input className={inputCls} value={myContact} onChange={(e) => setMyContact(e.target.value)} placeholder="Phone or email" />
        </Field>
      </div>
      <div className="mt-4">
        <Check1 checked={ack} onChange={setAck}>
          I will present a valid ID at a safe, public handover point before the item is released.
        </Check1>
      </div>
      <div className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" />
        High-value items and official documents may require reporting to the police before release, in line with local law.
      </div>
      <ErrorNote error={error} />
      <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button onClick={() => setStep("idle")} className={btnSecondary}>Back</button>
        <button disabled={answer.trim().length < 4 || !ack || busy} onClick={send} className={btnPrimary}>
          {busy ? "Sending…" : <>Send claim <ArrowRight className="h-4 w-4" /></>}
        </button>
      </div>
    </div>
  );
}

const CLAIM_BADGE = {
  pending: "border-amber-300 bg-amber-50 text-amber-700",
  approved: "border-emerald-300 bg-emerald-50 text-emerald-700",
  rejected: "border-slate-300 bg-slate-100 text-slate-500",
};

/* What the reporter sees on their own listing: review claims, then close the ticket. */
function OwnerPanel({ item, onReturned }) {
  const [claims, setClaims] = useState(null);
  const [handover, setHandover] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    let live = true;
    api.getClaimsForItem(item.id)
      .then((c) => live && setClaims(c))
      .catch((err) => live && setError(err.message));
    api.getHandoverDetails(item.id)
      .then((h) => live && setHandover(h))
      .catch(() => {});
    return () => { live = false; };
  }, [item.id]);

  const decide = async (claim, approve) => {
    setBusy(true);
    setError(null);
    try {
      const updated = await api.decideClaim(claim.id, approve);
      setClaims((cs) => cs.map((c) => (c.id === updated.id ? updated : c)));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    setBusy(true);
    setError(null);
    try {
      onReturned(await api.markReturned(item.id));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="mt-6">
      <p className="flex items-center gap-2 font-serif text-lg font-semibold text-slate-800">
        <Shield className="h-5 w-5 text-teal-700" /> Your listing: claims
      </p>
      <p className="mt-1 text-sm text-slate-500">
        Compare each answer with what you know about the item. Approving a claim shares your contact with that person.
      </p>
      {handover && (
        <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
          <p className="font-medium text-slate-700">Shared only with a claimant you approve</p>
          <p className="mt-1">Contact: <span className="font-mono text-slate-800">{handover.contact}</span></p>
          {handover.pickup && <p className="mt-0.5">Pickup spot: <span className="text-slate-800">{handover.pickup}</span></p>}
        </div>
      )}

      {claims === null && !error ? (
        <p className="mt-4 text-sm text-slate-400">Loading claims…</p>
      ) : claims && claims.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500">No claims yet. Check back here.</p>
      ) : (
        <div className="mt-4 grid gap-3">
          {(claims || []).map((c) => (
            <div key={c.id} className="rounded-xl border border-slate-200 p-4 text-sm">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium text-slate-800">{c.claimant_name || "OwnerFound member"}</p>
                <span className={"rounded-md border px-2 py-0.5 font-mono text-xs uppercase tracking-widest " + CLAIM_BADGE[c.status]}>{c.status}</span>
              </div>
              <p className="mt-1 text-xs text-slate-400">{new Date(c.created_at).toLocaleString("en-NG")}</p>
              <p className="mt-2 whitespace-pre-wrap text-slate-700">{c.answer}</p>
              {c.claimant_contact && (
                <p className="mt-2 text-xs text-slate-500">Contact: <span className="font-mono text-slate-700">{c.claimant_contact}</span></p>
              )}
              {c.status === "pending" && (
                <div className="mt-3 flex gap-2">
                  <button disabled={busy} onClick={() => decide(c, true)} className={btnPrimary + " px-4 py-2"}>
                    <Check className="h-4 w-4" /> Approve
                  </button>
                  <button disabled={busy} onClick={() => decide(c, false)} className={btnSecondary + " px-4 py-2"}>
                    <X className="h-4 w-4" /> Reject
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <HandoverProtocol />

      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
        {confirmClose ? (
          <>
            <p className="font-medium text-slate-700">Close this ticket? It will move to Returned and stop taking claims.</p>
            <div className="mt-3 flex gap-2">
              <button disabled={busy} onClick={close} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-600 disabled:opacity-40">
                <CheckCircle2 className="h-4 w-4" /> Yes, item returned
              </button>
              <button disabled={busy} onClick={() => setConfirmClose(false)} className={btnSecondary + " px-4 py-2"}>Cancel</button>
            </div>
          </>
        ) : (
          <button onClick={() => setConfirmClose(true)} className="inline-flex items-center gap-2 font-medium text-emerald-700 hover:underline">
            <CheckCircle2 className="h-4 w-4" /> Item handed over? Mark as returned
          </button>
        )}
      </div>
      <ErrorNote error={error} />
    </div>
  );
}

function ItemDetail({ item, onClose, user, onRequireAuth, onReturned }) {
  const cat = catMap[item.category] || catMap.other;
  const { Icon } = cat;
  const isOwner = !!user && user.id === item.ownerId;

  return (
    <Modal onClose={onClose} wide>
      <div className="p-6 sm:p-8">
        <div className="mb-5 h-52 w-full overflow-hidden rounded-xl bg-teal-50">
          <ItemThumb item={item} />
        </div>
        <div className="flex items-center justify-between pr-8">
          <span className="font-mono text-xs tracking-wider text-teal-600">{item.ref}</span>
          <StatusStamp type={item.type} status={item.status} />
        </div>
        <div className="mt-4 flex items-start gap-4">
          <span className="flex h-12 w-12 flex-none items-center justify-center rounded-xl bg-teal-50 text-teal-700">
            <Icon className="h-6 w-6" />
          </span>
          <div>
            <h2 className="font-serif text-2xl font-semibold leading-tight text-slate-800">{item.title}</h2>
            <p className="text-sm text-slate-400">{cat.label}</p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-slate-50 p-3 text-sm">
            <p className="text-xs uppercase tracking-wide text-slate-400">{item.type === "lost" ? "Last seen" : "Found at"}</p>
            <p className="mt-1 flex items-center gap-1 text-slate-700"><MapPin className="h-4 w-4 text-slate-400" /> {item.location}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 text-sm">
            <p className="text-xs uppercase tracking-wide text-slate-400">Date</p>
            <p className="mt-1 flex items-center gap-1 text-slate-700"><CalendarDays className="h-4 w-4 text-slate-400" /> {item.date}</p>
          </div>
        </div>

        {item.note && <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-slate-600">{item.note}</p>}
        <p className="mt-3 text-sm text-slate-500">Reported by <span className="font-medium text-slate-700">{item.by || "Anonymous"}</span>. Contact is shared only after the reporter approves a claim.</p>
        {item.reward ? (
          <div className="mt-3 inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-1 text-sm font-medium text-amber-700">
            <HandHeart className="h-4 w-4" /> Reward offered: {NAIRA(item.reward)}
          </div>
        ) : null}

        {item.status === "returned" ? (
          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            <p className="flex items-center gap-2 font-medium text-slate-700"><CheckCircle2 className="h-4 w-4 text-emerald-600" /> This case is closed: the item has been returned to its owner.</p>
          </div>
        ) : !user ? (
          <button onClick={onRequireAuth} className={btnPrimary + " mt-5 w-full py-3"}>
            <Lock className="h-4 w-4" /> Sign in to claim
          </button>
        ) : isOwner ? (
          <>
            {item.hidden && (
              <div className="mt-5 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                <EyeOff className="mt-0.5 h-4 w-4 flex-none" />
                <p>This listing is hidden from the board because several people reported it. It stays hidden until it is reviewed.</p>
              </div>
            )}
            <OwnerPanel item={item} onReturned={onReturned} />
          </>
        ) : (
          <ClaimPanel item={item} user={user} />
        )}

        {!isOwner && <ReportListing item={item} user={user} onRequireAuth={onRequireAuth} />}
      </div>
    </Modal>
  );
}

function ReportListing({ item, user, onRequireAuth }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [state, setState] = useState("idle"); // idle | sending | sent
  const [error, setError] = useState(null);

  if (state === "sent") {
    return (
      <p className="mt-6 flex items-center gap-2 border-t border-slate-100 pt-4 text-sm text-slate-500">
        <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Thanks. We'll review this listing.
      </p>
    );
  }
  if (!open) {
    return (
      <div className="mt-6 border-t border-slate-100 pt-4">
        <button
          onClick={() => (user ? setOpen(true) : onRequireAuth())}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 transition hover:text-red-600"
        >
          <Flag className="h-3.5 w-3.5" /> Report listing
        </button>
      </div>
    );
  }
  const send = async () => {
    setState("sending");
    setError(null);
    try {
      await api.reportListing(item.id, reason, details);
      setState("sent");
    } catch (err) {
      setError(err.message);
      setState("idle");
    }
  };
  return (
    <div className="mt-6 rounded-xl border border-slate-200 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-slate-700"><Flag className="h-4 w-4 text-red-500" /> Report this listing</p>
      <div className="mt-3 grid gap-2">
        {api.REPORT_REASONS.map((r) => (
          <label key={r.id} className="flex cursor-pointer items-center gap-2 text-sm text-slate-600">
            <input type="radio" name="report-reason" value={r.id} checked={reason === r.id} onChange={() => setReason(r.id)} className="accent-teal-700" />
            {r.label}
          </label>
        ))}
      </div>
      <textarea
        rows={2}
        maxLength={500}
        className={inputCls + " mt-3"}
        value={details}
        onChange={(e) => setDetails(e.target.value)}
        placeholder="Anything that helps us review it (optional)"
      />
      <ErrorNote error={error} />
      <div className="mt-3 flex justify-end gap-2">
        <button onClick={() => setOpen(false)} className={btnSecondary + " px-4 py-2"}>Cancel</button>
        <button disabled={!reason || state === "sending"} onClick={send} className={btnPrimary + " px-4 py-2"}>
          {state === "sending" ? "Sending…" : "Send report"}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Account: sign out, legal links, delete account                      */
/* ------------------------------------------------------------------ */
function AccountModal({ user, startOnDelete, onClose, onDeleted }) {
  const [confirming, setConfirming] = useState(!!startOnDelete);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const del = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteMyAccount(user.id);
      onDeleted();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal onClose={busy ? () => {} : onClose}>
      <div className="p-6 sm:p-8">
        <Eyebrow>Your account</Eyebrow>
        <h2 className="mt-1 font-serif text-2xl font-semibold text-slate-800">{user.name}</h2>
        <p className="text-sm text-slate-500">{user.email}</p>

        <button onClick={() => { supabase.auth.signOut(); onClose(); }} className={btnSecondary + " mt-5 w-full"}>
          Log out
        </button>

        <div className="mt-5 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <LegalLink href="/privacy.html">Privacy Policy</LegalLink>
          <LegalLink href="/terms.html">Terms of Use</LegalLink>
          {CONTACT_EMAIL && <a href={"mailto:" + CONTACT_EMAIL} className="font-medium text-teal-700 hover:underline">Contact us</a>}
        </div>

        <div className="mt-6 border-t border-slate-100 pt-5">
          {!confirming ? (
            <button onClick={() => setConfirming(true)} className="inline-flex items-center gap-1.5 text-sm font-medium text-red-600 hover:underline">
              <Trash2 className="h-4 w-4" /> Delete account
            </button>
          ) : (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4">
              <p className="flex items-center gap-2 font-semibold text-red-700"><AlertTriangle className="h-4 w-4" /> Delete your account?</p>
              <p className="mt-2 text-sm text-red-700">
                This permanently deletes your account, every listing you posted (with photos, contact and pickup details),
                claims you sent and claims on your listings. It cannot be undone.
              </p>
              <label className="mt-3 block text-sm text-red-700">
                Type <strong>DELETE</strong> to confirm
                <input className={inputCls + " mt-1 bg-white"} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
              </label>
              <ErrorNote error={error} />
              <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button disabled={busy} onClick={() => { setConfirming(false); setTyped(""); }} className={btnSecondary + " bg-white"}>Keep my account</button>
                <button
                  disabled={typed.trim().toUpperCase() !== "DELETE" || busy}
                  onClick={del}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {busy ? "Deleting…" : "Delete my account"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Conditions reference                                                */
/* ------------------------------------------------------------------ */
function Conditions({ onClose }) {
  const Section = ({ Icon, title, children }) => (
    <div className="rounded-xl border border-slate-200 p-5">
      <p className="flex items-center gap-2 font-serif text-lg font-semibold text-slate-800"><Icon className="h-5 w-5 text-teal-700" /> {title}</p>
      <div className="mt-2 space-y-1.5 text-sm text-slate-600">{children}</div>
    </div>
  );
  const Li = ({ children }) => (
    <p className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 flex-none text-teal-600" /> {children}</p>
  );
  return (
    <Modal onClose={onClose} wide>
      <div className="p-6 sm:p-8">
        <Eyebrow>The house rules</Eyebrow>
        <h2 className="mt-1 font-serif text-2xl font-semibold text-slate-800">How reclaiming works</h2>
        <p className="mt-1 text-sm text-slate-500">These rules keep the board safe, lawful and fair. Every report and claim agrees to them.</p>
        <div className="mt-5 grid gap-4">
          <Section Icon={Shield} title="Security protocol">
            <Li>Every reporter sets a private verification question; only the true owner should know the answer.</Li>
            <Li>Contact details stay hidden until a claim passes verification.</Li>
            <Li>Items are released only at a safe, verified handover with valid ID.</Li>
            <Li>Nothing is released on the strength of a description alone.</Li>
          </Section>
          <Section Icon={Scale} title="Legal compliance">
            <Li>Reports must be truthful; misrepresentation may be treated as fraud.</Li>
            <Li>Prohibited items — weapons, controlled substances, hazardous or illegal goods — may not be listed.</Li>
            <Li>High-value items and official documents may require a police report before release, per local law.</Li>
            <Li>Personal data is collected and shared only as needed to reunite an item with its owner.</Li>
          </Section>
          <Section Icon={HandHeart} title="Free to use">
            <Li>Posting, browsing, claiming and contacting are all free. OwnerFound never charges to return an item.</Li>
            <Li>Never pay a "release fee" or send money before you have the item. Report anyone who asks.</Li>
            <Li>Any reward is a voluntary, private arrangement between the owner and the finder.</Li>
          </Section>
        </div>
        <p className="mt-4 text-center text-sm text-slate-500">
          Full details: <LegalLink href="/terms.html">Terms of Use</LegalLink> · <LegalLink href="/privacy.html">Privacy Policy</LegalLink>
        </p>
        <button onClick={onClose} className="mt-4 w-full rounded-lg bg-teal-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-700">Got it</button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Sign up / log in                                                    */
/* ------------------------------------------------------------------ */
function AuthModal({ mode, intent, onClose, onAuth, onSwitch }) {
  const [subStep, setSubStep] = useState("form"); // "form" | "otp" | "forgot" | "forgot-sent"
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [otp, setOtp] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const isSignup = mode === "signup";
  const canSubmit = email.includes("@") && pw.length >= 6 && (!isSignup || name.trim());
  const intentLine =
    intent === "report"
      ? "You need an account to post a lost or found item."
      : intent === "claim"
      ? "Sign in to start a claim and reach the finder."
      : intent === "account"
      ? "Sign in to manage or delete your account."
      : "Sign in to post items and make claims.";

  const handleSubmitForm = async () => {
    setError(null);
    setLoading(true);
    try {
      if (isSignup) {
        const { data, error: err } = await supabase.auth.signUp({
          email,
          password: pw,
          options: { data: { full_name: name.trim() || email.split("@")[0] } },
        });
        if (err) {
          const msg = err.message && err.message !== "{}" ? err.message : "Sign-up failed — the service may be temporarily unavailable. Please try again in a moment.";
          setError(msg);
        } else if (!data.user || data.user.identities?.length === 0) {
          setError("An account with this email already exists. Please sign in instead.");
        } else if (data.session) {
          // Email confirmation disabled — user is logged in immediately
          onAuth(mapUser(data.user));
        } else {
          // Email confirmation enabled — show verification screen
          setSubStep("otp");
        }
      } else {
        const { data, error: err } = await supabase.auth.signInWithPassword({ email, password: pw });
        if (err) {
          setError("Incorrect email or password.");
        } else {
          onAuth(mapUser(data.user));
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    setError(null);
    setLoading(true);
    try {
      const { error: err } = await supabase.auth.resend({ type: "signup", email });
      if (err) {
        setError("Could not resend the code. " + err.message);
      } else {
        setOtp("");
        setError(null);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    setError(null);
    setLoading(true);
    try {
      const { error: err } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin,
      });
      if (err) {
        setError(err.message || "Could not send reset email. Please try again.");
      } else {
        setSubStep("forgot-sent");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    setError(null);
    setLoading(true);
    try {
      const { data, error: err } = await supabase.auth.verifyOtp({
        email,
        token: otp.trim(),
        type: "signup",
      });
      if (err) {
        setError("Invalid or expired code. Try requesting a new one below.");
      } else if (data.user) {
        onAuth(mapUser(data.user));
      }
      // If data.user is null the onAuthStateChange listener handles the session
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal onClose={onClose}>
      <div className="p-6 sm:p-8">
        <Eyebrow>{intent ? "One step first" : "Your account"}</Eyebrow>

        {subStep === "form" ? (
          <>
            <h2 className="mt-1 font-serif text-2xl font-semibold text-slate-800">
              {isSignup ? "Create your account" : "Welcome back"}
            </h2>
            <p className="mt-1 text-sm text-slate-500">{intentLine}</p>
            <div className="mt-5 grid gap-3">
              {isSignup && (
                <Field label="Full name">
                  <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
                </Field>
              )}
              <Field label="Email">
                <input type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
              </Field>
              <Field label="Password">
                <input type="password" className={inputCls} value={pw} onChange={(e) => setPw(e.target.value)} placeholder="At least 6 characters" />
              </Field>
            </div>
            {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <button
              disabled={!canSubmit || loading}
              onClick={handleSubmitForm}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loading ? "Please wait…" : isSignup ? "Create account" : "Log in"}
              {!loading && <ArrowRight className="h-4 w-4" />}
            </button>
            {isSignup && (
              <p className="mt-3 text-center text-xs text-slate-500">
                By creating an account you confirm you are 18 or older and agree to the{" "}
                <LegalLink href="/terms.html">Terms</LegalLink> and <LegalLink href="/privacy.html">Privacy Policy</LegalLink>.
              </p>
            )}
            {!isSignup && (
              <p className="mt-3 text-center text-xs text-slate-400">
                Forgot your password?{" "}
                <button
                  onClick={() => { setSubStep("forgot"); setError(null); }}
                  className="font-medium text-teal-700 hover:underline"
                >
                  Reset it
                </button>
              </p>
            )}
            <p className="mt-3 text-center text-sm text-slate-500">
              {isSignup ? "Already have an account?" : "New here?"}{" "}
              <button onClick={onSwitch} className="font-medium text-teal-700 hover:underline">
                {isSignup ? "Log in" : "Create one"}
              </button>
            </p>
          </>
        ) : subStep === "forgot" ? (
          <>
            <h2 className="mt-1 font-serif text-2xl font-semibold text-slate-800">Reset your password</h2>
            <p className="mt-1 text-sm text-slate-500">
              Enter your email and we'll send you a link to set a new password.
            </p>
            <div className="mt-5">
              <Field label="Email">
                <input
                  type="email"
                  className={inputCls}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoFocus
                />
              </Field>
            </div>
            {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <button
              disabled={!email.includes("@") || loading}
              onClick={handleForgotPassword}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loading ? "Sending…" : "Send reset link"} {!loading && <ArrowRight className="h-4 w-4" />}
            </button>
            <p className="mt-4 text-center text-xs text-slate-400">
              <button onClick={() => { setSubStep("form"); setError(null); }} className="text-teal-700 hover:underline">
                Back to sign in
              </button>
            </p>
          </>
        ) : subStep === "forgot-sent" ? (
          <>
            <div className="mt-2 flex flex-col items-center text-center">
              <CheckCircle2 className="h-12 w-12 text-emerald-500" />
              <h2 className="mt-3 font-serif text-2xl font-semibold text-slate-800">Check your email</h2>
              <p className="mt-2 text-sm text-slate-500">
                We sent a password reset link to{" "}
                <span className="font-semibold text-slate-700">{email}</span>.
                Click the link in the email to set a new password.
              </p>
              <p className="mt-2 text-xs text-slate-400">Don't see it? Check your spam folder.</p>
            </div>
            <button
              onClick={() => { setSubStep("form"); setError(null); }}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 px-5 py-3 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
            >
              Back to sign in
            </button>
          </>
        ) : (
          <>
            <div className="mt-2 flex flex-col items-center text-center">
              <CheckCircle2 className="h-10 w-10 text-emerald-500" />
              <h2 className="mt-3 font-serif text-2xl font-semibold text-slate-800">Check your email</h2>
              <p className="mt-2 text-sm text-slate-500">
                We sent a confirmation to <span className="font-semibold text-slate-700">{email}</span>.
              </p>
              <p className="mt-1 text-sm text-slate-500">
                <strong>Click the link</strong> in the email to verify your account — this page will update automatically.
              </p>
              <p className="mt-1 text-xs text-slate-400">If you received a numeric code instead, enter it below.</p>
            </div>
            <div className="mt-4">
              <input
                type="text"
                inputMode="numeric"
                maxLength={8}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                placeholder="Enter code (optional)"
                className="w-full rounded-xl border border-slate-200 py-4 text-center font-mono text-3xl tracking-[0.5em] text-slate-800 outline-none transition focus:border-teal-400 focus:ring-2 focus:ring-teal-200"
              />
            </div>
            {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <button
              disabled={otp.length < 6 || otp.length > 8 || loading}
              onClick={handleVerifyOtp}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loading ? "Verifying…" : "Verify code"} {!loading && <ArrowRight className="h-4 w-4" />}
            </button>
            <div className="mt-4 flex flex-col items-center gap-2">
              <p className="text-center text-xs text-slate-400">
                Didn't receive a code? Check your spam folder, or:
              </p>
              <div className="flex items-center gap-3">
                <button
                  disabled={loading}
                  onClick={handleResendOtp}
                  className="text-xs font-medium text-teal-700 hover:underline disabled:opacity-40"
                >
                  {loading ? "Sending…" : "Resend code"}
                </button>
                <span className="text-slate-300">·</span>
                <button
                  onClick={() => { setSubStep("form"); setOtp(""); setError(null); }}
                  className="text-xs text-slate-500 hover:underline"
                >
                  Change email
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Reset password modal (shown after clicking email reset link)        */
/* ------------------------------------------------------------------ */
function ResetPasswordModal({ onClose }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);

  const canSubmit = pw.length >= 6 && pw === pw2;

  const handleReset = async () => {
    setError(null);
    setLoading(true);
    try {
      const { error: err } = await supabase.auth.updateUser({ password: pw });
      if (err) {
        setError(err.message || "Could not update password. Please try again.");
      } else {
        setDone(true);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal onClose={onClose}>
      <div className="p-6 sm:p-8">
        <Eyebrow>Password reset</Eyebrow>
        {done ? (
          <div className="flex flex-col items-center text-center">
            <CheckCircle2 className="mt-2 h-12 w-12 text-emerald-500" />
            <h2 className="mt-3 font-serif text-2xl font-semibold text-slate-800">Password updated</h2>
            <p className="mt-2 text-sm text-slate-500">You're all set. You can now sign in with your new password.</p>
            <button
              onClick={onClose}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-700"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            <h2 className="mt-1 font-serif text-2xl font-semibold text-slate-800">Set a new password</h2>
            <p className="mt-1 text-sm text-slate-500">Choose a new password for your account.</p>
            <div className="mt-5 grid gap-3">
              <Field label="New password" hint="At least 6 characters">
                <input
                  type="password"
                  className={inputCls}
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  placeholder="New password"
                  autoFocus
                />
              </Field>
              <Field label="Confirm new password">
                <input
                  type="password"
                  className={inputCls}
                  value={pw2}
                  onChange={(e) => setPw2(e.target.value)}
                  placeholder="Repeat password"
                />
              </Field>
            </div>
            {pw2 && pw !== pw2 && (
              <p className="mt-2 text-xs text-red-600">Passwords do not match.</p>
            )}
            {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <button
              disabled={!canSubmit || loading}
              onClick={handleReset}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loading ? "Saving…" : "Save new password"} {!loading && <ArrowRight className="h-4 w-4" />}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Main app                                                            */
/* ------------------------------------------------------------------ */
export default function App() {
  const [items, setItems] = useState([]);
  const [loadState, setLoadState] = useState("loading"); // loading | ready | error
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get("q") || "");
  const [type, setType] = useState("all"); // all | lost | found | returned | mine
  const [cat, setCat] = useState("all");
  const [sort, setSort] = useState("newest");
  const [location, setLocation] = useState("");
  const [when, setWhen] = useState("any");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [selected, setSelected] = useState(null);
  const [report, setReport] = useState(null); // null | 'lost' | 'found'
  const [showConditions, setShowConditions] = useState(false);
  const [toast, setToast] = useState(null);
  const [user, setUser] = useState(null);
  const [auth, setAuth] = useState(null); // null | 'signin' | 'signup'
  const [authIntent, setAuthIntent] = useState(null); // 'report' | 'claim'
  const [pendingReport, setPendingReport] = useState(null);
  const [resetPw, setResetPw] = useState(false);
  const [account, setAccount] = useState(null); // null | 'open' | 'delete'
  const wantsAccount = useRef(new URLSearchParams(window.location.search).get("account"));

  // Restore session on load and listen for auth state changes
  useEffect(() => {
    // Detect password-recovery redirect from email link (hash or query param)
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const queryParams = new URLSearchParams(window.location.search);
    if (hashParams.get("type") === "recovery" || queryParams.get("type") === "recovery") {
      setResetPw(true);
      // Clean the token out of the URL bar
      window.history.replaceState(null, "", window.location.pathname);
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) setUser(mapUser(session.user));
      // Arrived from /delete-account.html: open the account window, signing in first if needed.
      if (wantsAccount.current) {
        window.history.replaceState(null, "", window.location.pathname);
        if (session?.user) {
          setAccount(wantsAccount.current === "delete" ? "delete" : "open");
          wantsAccount.current = null;
        } else {
          setAuthIntent("account");
          setAuth("signin");
        }
      }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        setResetPw(true);
        setAuth(null);
      } else if (session?.user) {
        setUser(mapUser(session.user));
        setAuth(null);
        setAuthIntent(null);
        if (wantsAccount.current) {
          setAccount(wantsAccount.current === "delete" ? "delete" : "open");
          wantsAccount.current = null;
        }
      } else {
        setUser(null);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  const loadItems = async () => {
    setLoadState("loading");
    try {
      setItems(await api.fetchItems());
      setLoadState("ready");
    } catch (err) {
      console.error(err);
      setLoadState("error");
    }
  };
  useEffect(() => { loadItems(); }, []);

  // Leaving "Mine" makes no sense once signed out.
  useEffect(() => { if (!user && type === "mine") setType("all"); }, [user, type]);

  // 30-minute sliding inactivity session
  useEffect(() => {
    if (!user) return;
    let timer;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => supabase.auth.signOut(), 30 * 60 * 1000);
    };
    const events = ["mousemove", "keydown", "click", "scroll", "touchstart"];
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [user]);

  const openReport = (t) => {
    if (user) setReport(t);
    else {
      setPendingReport(t);
      setAuthIntent("report");
      setAuth("signup");
    }
  };
  const handleAuth = (u) => {
    setUser(u);
    setAuth(null);
    setAuthIntent(null);
    if (pendingReport) {
      setReport(pendingReport);
      setPendingReport(null);
    }
  };

  const counts = useMemo(() => {
    const open = items.filter((i) => i.status !== "returned");
    return {
      all: open.length,
      lost: open.filter((i) => i.type === "lost").length,
      found: open.filter((i) => i.type === "found").length,
      returned: items.filter((i) => i.status === "returned").length,
      mine: user ? items.filter((i) => i.ownerId === user.id).length : 0,
    };
  }, [items, user]);

  const locations = useMemo(
    () => Array.from(new Set(items.map((i) => i.location))).sort(),
    [items]
  );

  // Relative time presets count back from today's local date (YYYY-MM-DD).
  const refDate = new Date().toLocaleDateString("en-CA");

  const shiftDays = (iso, n) => {
    const d = new Date(iso + "T00:00:00");
    d.setDate(d.getDate() - n);
    return d.toISOString().slice(0, 10);
  };

  const activeFilters = [cat !== "all", !!location, when !== "any", !!query].filter(Boolean).length;

  const clearFilters = () => {
    setCat("all");
    setLocation("");
    setWhen("any");
    setDateFrom("");
    setDateTo("");
    setQuery("");
  };

  const visible = useMemo(() => {
    let from = "", to = "";
    if (when === "today") { from = refDate; to = refDate; }
    else if (when === "7") { from = shiftDays(refDate, 6); to = refDate; }
    else if (when === "30") { from = shiftDays(refDate, 29); to = refDate; }
    else if (when === "custom") { from = dateFrom; to = dateTo; }

    let list = items.filter((i) => {
      if (type === "mine") {
        if (!user || i.ownerId !== user.id) return false;
      } else if (type === "returned") {
        if (i.status !== "returned") return false;
      } else {
        if (i.status === "returned") return false;
        if (type !== "all" && i.type !== type) return false;
      }
      if (cat !== "all" && i.category !== cat) return false;
      if (location && !i.location.toLowerCase().includes(location.toLowerCase())) return false;
      if (from && i.date < from) return false;
      if (to && i.date > to) return false;
      if (query) {
        const q = query.toLowerCase();
        if (!(i.title + i.note + i.location + i.ref).toLowerCase().includes(q)) return false;
      }
      return true;
    });
    list = [...list].sort((a, b) => {
      if (sort === "az") return a.title.localeCompare(b.title);
      const cmp = a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
      return sort === "newest" ? -cmp : cmp;
    });
    return list;
  }, [items, user, type, cat, query, sort, location, when, dateFrom, dateTo, refDate]);

  const handleReturned = (updated) => {
    setItems((s) => s.map((it) => (it.id === updated.id ? updated : it)));
    setSelected(null);
    setToast({ ref: updated.ref, type: "returned" });
    setTimeout(() => setToast(null), 5000);
  };

  // Throws on failure so the report form can show the error and stay open.
  const addItem = async (f) => {
    const item = await api.createListing(f, user.id);
    const ref = item.ref;
    setItems((s) => [item, ...s]);
    setReport(null);
    setType("mine");
    setCat("all");
    setLocation("");
    setWhen("any");
    setDateFrom("");
    setDateTo("");
    setQuery("");
    setToast({ ref, type: f.type });
    setTimeout(() => setToast(null), 5000);
  };

  return (
    <div className="min-h-screen bg-stone-100 font-sans text-slate-800">
      {/* Desk header */}
      <header className="bg-teal-900 text-white">
        <div className="mx-auto flex max-w-screen-2xl items-center justify-between px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="hidden h-9 w-9 items-center justify-center rounded-lg bg-white/10 sm:flex">
              <HandHeart className="h-5 w-5" />
            </span>
            <div className="leading-tight">
              <p className="font-serif text-[26px] font-bold tracking-tight sm:text-6xl lg:text-[84px]">Owner<span className="text-amber-400">Found</span></p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowConditions(true)}
              className="hidden rounded-lg px-3 py-2 text-sm font-medium text-teal-100 transition hover:bg-white/10 sm:block"
            >
              How it works
            </button>
            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden text-sm text-teal-100 sm:inline">Hi, {user.name.split(" ")[0]}</span>
                <button
                  onClick={() => setAccount("open")}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/20 px-3 py-2 text-sm font-medium text-white transition hover:bg-white/10"
                >
                  <UserRound className="h-4 w-4" /> Account
                </button>
              </div>
            ) : (
              <button
                onClick={() => { setAuthIntent(null); setAuth("signin"); }}
                className="whitespace-nowrap rounded-lg border border-white/20 px-3 py-2 text-sm font-medium text-white transition hover:bg-white/10"
              >
                Sign in
              </button>
            )}
            <button
              onClick={() => openReport("lost")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-teal-950 transition hover:bg-amber-300 focus:outline-none focus:ring-2 focus:ring-amber-200"
            >
              <Plus className="h-4 w-4" /> <span className="hidden sm:inline">Report an item</span><span className="sm:hidden">Report</span>
            </button>
          </div>
        </div>

        {/* Hero */}
        <div className="mx-auto max-w-screen-2xl px-4 pb-10 pt-2 sm:px-6">
          <div className="grid items-center gap-6 lg:grid-cols-[70%_30%] lg:gap-8">
            {/* Left: text + search */}
            <div>
              <h1 className="font-serif font-semibold leading-tight" style={{ fontSize: "40px" }}>
                Lost something? Found something? <span className="text-amber-300">Let's reunite them.</span>
              </h1>
              <p className="mt-2 text-sm text-teal-100">
                Nigeria's community board for lost &amp; found items.<br />
                Post a report | search | connect | recover your items. Free to use.
              </p>
              <div className="mt-5 flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="absolute left-3.5 top-3.5 h-5 w-5 text-slate-400" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search by item, place, or ticket code (e.g. LF-2381)"
                    className="w-full rounded-xl border border-transparent bg-white py-3 pl-11 pr-4 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-amber-300"
                  />
                </div>
                <button
                  onClick={() => openReport("found")}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/5 px-5 py-3 text-sm font-medium text-white transition hover:bg-white/10"
                >
                  I found something
                </button>
              </div>

            </div>

            {/* Right: live map */}
            <div className="h-48 pr-2 pb-4 sm:pr-6 lg:h-60">
              <LiveMap items={visible} onOpen={setSelected} />
            </div>
          </div>
        </div>
      </header>

      {/* Toolbar */}
      <div className="sticky top-0 z-30 border-b border-slate-200 bg-stone-100/90 backdrop-blur">
        <div className="mx-auto max-w-screen-2xl px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
            {[
              { id: "all", label: "All open", n: counts.all },
              { id: "lost", label: "Lost", n: counts.lost },
              { id: "found", label: "Found", n: counts.found },
              { id: "returned", label: "Returned", n: counts.returned },
              ...(user ? [{ id: "mine", label: "My listings", n: counts.mine }] : []),
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setType(t.id)}
                className={
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition " +
                  (type === t.id
                    ? "border-teal-700 bg-teal-800 text-white"
                    : "border-slate-300 bg-white text-slate-600 hover:border-teal-300")
                }
              >
                {t.label}
                <span className={"font-mono text-xs " + (type === t.id ? "text-teal-200" : "text-slate-400")}>{t.n}</span>
              </button>
            ))}

            <div className="ml-auto flex items-center gap-2">
              <button
                onClick={() => setShowFilters((v) => !v)}
                className={
                  "inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-teal-200 " +
                  (showFilters || activeFilters
                    ? "border-teal-700 bg-teal-50 text-teal-800"
                    : "border-slate-300 bg-white text-slate-600 hover:border-teal-300")
                }
              >
                <SlidersHorizontal className="h-4 w-4" /> Filters
                {activeFilters > 0 && (
                  <span className="ml-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-teal-700 px-1 font-mono text-xs text-white">
                    {activeFilters}
                  </span>
                )}
              </button>
              <div className="relative">
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                  className="appearance-none rounded-lg border border-slate-300 bg-white py-2 pl-3 pr-8 text-sm text-slate-600 outline-none focus:ring-2 focus:ring-teal-200"
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="az">A–Z</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-slate-400" />
              </div>
            </div>
          </div>

          {showFilters && (
            <div className="mt-3 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
              <label className="block">
                <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">Category</span>
                <div className="relative">
                  <select
                    value={cat}
                    onChange={(e) => setCat(e.target.value)}
                    className="w-full appearance-none rounded-lg border border-slate-300 bg-white py-2 pl-3 pr-8 text-sm text-slate-700 outline-none focus:ring-2 focus:ring-teal-200"
                  >
                    <option value="all">All categories</option>
                    {CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>{c.label}</option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-slate-400" />
                </div>
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">Location</span>
                <div className="relative">
                  <MapPin className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    list="loc-list"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Area or landmark"
                    className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-8 pr-3 text-sm text-slate-700 outline-none focus:ring-2 focus:ring-teal-200"
                  />
                  <datalist id="loc-list">
                    {locations.map((l) => (
                      <option key={l} value={l} />
                    ))}
                  </datalist>
                </div>
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">
                  When {type === "found" ? "found" : "lost"}
                </span>
                <div className="relative">
                  <select
                    value={when}
                    onChange={(e) => setWhen(e.target.value)}
                    className="w-full appearance-none rounded-lg border border-slate-300 bg-white py-2 pl-3 pr-8 text-sm text-slate-700 outline-none focus:ring-2 focus:ring-teal-200"
                  >
                    <option value="any">Any time</option>
                    <option value="today">Latest day</option>
                    <option value="7">Last 7 days</option>
                    <option value="30">Last 30 days</option>
                    <option value="custom">Custom range…</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-slate-400" />
                </div>
              </label>

              {when === "custom" ? (
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">From</span>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm text-slate-700 outline-none focus:ring-2 focus:ring-teal-200"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">To</span>
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm text-slate-700 outline-none focus:ring-2 focus:ring-teal-200"
                    />
                  </label>
                </div>
              ) : (
                <div className="flex items-end">
                  <button
                    onClick={clearFilters}
                    disabled={!activeFilters}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-200 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <X className="h-4 w-4" /> Clear filters
                  </button>
                </div>
              )}

              {when === "custom" && (
                <div className="flex justify-end sm:col-span-2 lg:col-span-4">
                  <button
                    onClick={clearFilters}
                    disabled={!activeFilters}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-200 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <X className="h-4 w-4" /> Clear filters
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Board */}
      <main className="mx-auto max-w-screen-2xl px-4 py-8 sm:px-6">
        <div className="mb-4 flex items-baseline justify-between">
          <p className="text-sm text-slate-500">
            <span className="font-semibold text-slate-700">{visible.length}</span> {visible.length === 1 ? "ticket" : "tickets"} on the board
          </p>
        </div>

        {loadState === "loading" ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-400">Loading the board…</div>
        ) : loadState === "error" ? (
          <div className="rounded-2xl border border-red-200 bg-white p-12 text-center">
            <AlertTriangle className="mx-auto h-10 w-10 text-red-300" />
            <p className="mt-3 font-serif text-lg font-semibold text-slate-700">Couldn't load the board</p>
            <p className="mt-1 text-sm text-slate-500">Check your connection and try again.</p>
            <button
              onClick={loadItems}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-teal-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-700"
            >
              Try again
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
            <Package className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 font-serif text-lg font-semibold text-slate-700">
              {items.length === 0 ? "The board is empty" : type === "mine" ? "You haven't posted anything yet" : "Nothing matches yet"}
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {items.length === 0 ? "Be the first: report something you lost or found." : "Try clearing the filters, or file a report to start a new ticket."}
            </p>
            <button
              onClick={() => openReport("lost")}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-teal-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-700"
            >
              <Plus className="h-4 w-4" /> Report an item
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-3 lg:grid-cols-4 xl:grid-cols-5">
            {visible.map((it) => (
              <TicketCard key={it.id} item={it} onOpen={setSelected} />
            ))}
          </div>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-screen-2xl flex-col items-start justify-between gap-2 px-4 py-6 text-sm text-slate-500 sm:flex-row sm:items-center sm:px-6">
          <p>OwnerFound — Nigeria's verified community lost &amp; found board.</p>
          <nav className="flex flex-wrap gap-x-4 gap-y-1">
            <button onClick={() => setShowConditions(true)} className="font-medium text-teal-700 hover:underline">How it works</button>
            <a href="/privacy.html" className="font-medium text-teal-700 hover:underline">Privacy</a>
            <a href="/terms.html" className="font-medium text-teal-700 hover:underline">Terms</a>
            <a href="/delete-account.html" className="font-medium text-teal-700 hover:underline">Delete account</a>
          </nav>
        </div>
      </footer>

      {/* Overlays */}
      {selected && (
        <ItemDetail
          item={selected}
          onClose={() => setSelected(null)}
          user={user}
          onRequireAuth={() => { setAuthIntent("claim"); setAuth("signin"); }}
          onReturned={handleReturned}
        />
      )}
      {showConditions && <Conditions onClose={() => setShowConditions(false)} />}
      {report && (
        <Modal onClose={() => setReport(null)} wide>
          <ReportForm initialType={report} user={user} onCancel={() => setReport(null)} onSubmit={addItem} />
        </Modal>
      )}
      {auth && (
        <AuthModal
          mode={auth}
          intent={authIntent}
          onClose={() => { setAuth(null); setPendingReport(null); setAuthIntent(null); }}
          onAuth={handleAuth}
          onSwitch={() => setAuth(auth === "signup" ? "signin" : "signup")}
        />
      )}
      {resetPw && <ResetPasswordModal onClose={() => setResetPw(false)} />}
      {account && user && (
        <AccountModal
          user={user}
          startOnDelete={account === "delete"}
          onClose={() => setAccount(null)}
          onDeleted={() => {
            setAccount(null);
            setUser(null);
            setItems((s) => s.filter((it) => it.ownerId !== user.id));
            setToast({ type: "deleted" });
            setTimeout(() => setToast(null), 6000);
          }}
        />
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-4 left-1/2 z-[2000] flex -translate-x-1/2 items-center gap-3 rounded-xl bg-teal-900 px-4 py-3 text-sm text-white shadow-lg">
          <CheckCircle2 className="h-5 w-5 text-emerald-400" />
          <span>
            {toast.type === "deleted"
              ? <>Your account and everything you posted have been deleted.</>
              : toast.type === "returned"
              ? <>Ticket <span className="font-mono text-amber-300">{toast.ref}</span> confirmed returned &amp; closed.</>
              : <>Ticket <span className="font-mono text-amber-300">{toast.ref}</span> posted to the board.</>}
          </span>
        </div>
      )}
    </div>
  );
}
