import { isConfigured, supabase } from "./supabase";
import { DEMO_CHARGERS } from "./demo";
import { bbox, distanceM } from "./geo";
import { isCommercial, matchNetwork } from "./networks";
import type { Charger, Speed } from "./types";

const OCM_KEY = process.env.EXPO_PUBLIC_OCM_KEY ?? "";

/** In-memory cache so a charger page opens instantly from the map. */
const cache = new Map<string, Charger>();
export const cacheCharger = (c: Charger) => cache.set(c.id, c);
export const cachedCharger = (id: string) => cache.get(id);

/** All commercial chargers within radiusKm of a point, from Open Charge Map, OpenStreetMap and the community database. */
export async function fetchChargers(lat: number, lng: number, radiusKm = 15): Promise<Charger[]> {
  const b = bbox(lat, lng, radiusKm);
  const [ocm, osm, db] = await Promise.all([
    fetchOCM(lat, lng, radiusKm).catch(() => [] as Charger[]),
    radiusKm <= 60 ? fetchOSM(b).catch(() => [] as Charger[]) : Promise.resolve([] as Charger[]),
    fetchCommunity(lat, lng, radiusKm).catch(() => [] as Charger[]),
  ]);
  const result = mergeSources(db, [...ocm, ...osm]).filter((c) => isCommercial(c.name, c.address, c.network));
  if (!result.length && radiusKm < 200) return fetchChargers(lat, lng, radiusKm < 50 ? 50 : 200);
  result.forEach(cacheCharger);
  return result;
}

/** Community and seed rows win; extra sources fill gaps and drop duplicates within 60 m. */
function mergeSources(base: Charger[], extra: Charger[]): Charger[] {
  const merged: Charger[] = [...base];
  for (const c of extra) {
    if (merged.some((m) => m.id === c.id)) continue;
    const near = merged.find((m) => distanceM(m.lat, m.lng, c.lat, c.lng) < 60);
    if (near) {
      if (near.powerKW == null && c.powerKW != null) near.powerKW = c.powerKW;
      if (!near.connectors?.length && c.connectors?.length) near.connectors = c.connectors;
      if (!near.guns?.length && c.guns?.length) near.guns = c.guns;
      if (near.network === "other" && c.network !== "other") near.network = c.network;
      continue;
    }
    merged.push(c);
  }
  return merged;
}

async function fetchCommunity(lat: number, lng: number, radiusKm: number): Promise<Charger[]> {
  const b = bbox(lat, lng, radiusKm);
  if (!isConfigured) {
    return DEMO_CHARGERS.filter((c) => c.lat >= b.minLat && c.lat <= b.maxLat && c.lng >= b.minLng && c.lng <= b.maxLng);
  }
  const { data, error } = await supabase
    .from("chargers")
    .select("id,name,network,lat,lng,address,power_kw,connectors,speed,source")
    .gte("lat", b.minLat).lte("lat", b.maxLat)
    .gte("lng", b.minLng).lte("lng", b.maxLng)
    .limit(600);
  if (error || !data) return [];
  return data.map(rowToCharger);
}

export function rowToCharger(r: any): Charger {
  return {
    id: r.id,
    name: r.name,
    network: r.network ?? "other",
    lat: r.lat,
    lng: r.lng,
    address: r.address,
    powerKW: r.power_kw,
    connectors: r.connectors ?? [],
    speed: (r.speed ?? "unknown") as Speed,
    source: r.source === "ocm" ? "ocm" : r.source === "osm" ? "osm" : r.source === "seed" ? "seed" : "community",
  };
}

// Open Charge Map usage types 2, 3 and 6 are private; statuses 150, 200 and 210 are planned or removed.
const PRIVATE_USAGE = new Set([2, 3, 6]);
const NOT_OPERATIONAL = new Set([150, 200, 210]);

async function fetchOCM(lat: number, lng: number, radiusKm: number, id?: string, extra?: Record<string, string>): Promise<Charger[]> {
  if (!OCM_KEY) return [];
  const params = new URLSearchParams({
    output: "json",
    countrycode: "IN",
    maxresults: "250",
    verbose: "false",
    key: OCM_KEY,
  });
  if (id) params.set("chargepointid", id);
  else if (extra) Object.entries(extra).forEach(([k, v]) => params.set(k, v));
  else {
    params.set("latitude", String(lat));
    params.set("longitude", String(lng));
    params.set("distance", String(Math.round(radiusKm)));
    params.set("distanceunit", "KM");
  }
  const res = await fetch(`https://api.openchargemap.io/v3/poi?${params.toString()}`);
  if (!res.ok) return [];
  const pois: any[] = await res.json();
  return pois
    .filter((p) => !(p.UsageTypeID && PRIVATE_USAGE.has(p.UsageTypeID)))
    .filter((p) => !(p.StatusTypeID && NOT_OPERATIONAL.has(p.StatusTypeID)))
    .map((p) => {
      const a = p.AddressInfo ?? {};
      const conns: any[] = p.Connections ?? [];
      const power = conns.reduce((m, c) => Math.max(m, c.PowerKW ?? 0), 0) || null;
      const types = Array.from(new Set(conns.map((c) => c.ConnectionType?.Title).filter(Boolean))) as string[];
      const fast = (power ?? 0) >= 25 || conns.some((c) => c.LevelID === 3);
      const title: string = a.Title ?? "EV charger";
      const op: string = p.OperatorInfo?.Title ?? "";
      return {
        id: `ocm-${p.ID}`,
        name: title,
        network: matchNetwork(`${op} ${title}`).id,
        lat: a.Latitude,
        lng: a.Longitude,
        address: [a.AddressLine1, a.Town, a.StateOrProvince].filter(Boolean).join(", "),
        powerKW: power,
        connectors: types.map((t) => t.replace(" (Socket Only)", "")),
        guns: conns.filter((c) => c.ConnectionType?.Title).map((c) => ({ type: String(c.ConnectionType.Title).replace(" (Socket Only)", ""), kw: c.PowerKW ?? null })),
        speed: (fast ? "dc" : power ? "ac" : "unknown") as Speed,
        source: "ocm" as const,
      };
    });
}


// ───────── OpenStreetMap (free, no key) ─────────
// Many Statiq, ChargeZone, Tata Power and fuel-station chargers are mapped here but missing
// from Open Charge Map, so we read both.
const OSM_SOCKETS: [string, string][] = [
  ["type2_combo", "CCS2"], ["ccs", "CCS2"], ["chademo", "CHAdeMO"], ["gb_t", "GB/T"], ["gbt", "GB/T"],
  ["type2", "Type 2"], ["type2_cable", "Type 2"], ["bharat_dc001", "Bharat DC-001"], ["bharat_ac001", "Bharat AC-001"],
  ["iec_60309_2_single_16", "15A socket"], ["schuko", "15A socket"], ["indian_3pin", "15A socket"],
];
const kwOf = (v?: string) => { const m = /([\d.]+)\s*(k?w)/i.exec(v ?? ""); return m ? (m[2].toLowerCase() === "w" ? +m[1] / 1000 : +m[1]) : null; };

export function osmToCharger(e: any): Charger | null {
  const t = e.tags ?? {};
  const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon;
  if (lat == null || lng == null) return null;
  if (["private", "no", "employees", "residents"].includes(t.access)) return null;
  if (t.motorcar === "no" && t.motorcycle !== "yes" && t.scooter !== "yes") return null;
  const guns: { type: string; kw: number | null }[] = [];
  for (const [k, label] of OSM_SOCKETS) {
    if (!t[`socket:${k}`] || t[`socket:${k}`] === "no") continue;
    guns.push({ type: label, kw: kwOf(t[`socket:${k}:output`]) });
  }
  const power = Math.max(0, ...guns.map((g) => g.kw ?? 0), kwOf(t["charging_station:output"]) ?? 0, kwOf(t.output) ?? 0) || null;
  const dc = guns.some((g) => ["CCS2", "CHAdeMO", "GB/T", "Bharat DC-001"].includes(g.type)) || (power ?? 0) >= 25;
  const brand = [t.network, t.operator, t.brand].filter(Boolean).join(" ");
  const name = t.name ?? (t.operator || t.brand || t.network ? `${t.operator ?? t.brand ?? t.network} charger` : "EV charger");
  return {
    id: `osm-${e.type[0]}${e.id}`,
    name,
    network: matchNetwork(`${brand} ${name}`).id,
    lat, lng,
    address: [t["addr:street"], t["addr:suburb"] ?? t["addr:city"]].filter(Boolean).join(", ") || null,
    powerKW: power,
    connectors: Array.from(new Set(guns.map((g) => g.type))),
    guns,
    speed: (dc ? "dc" : guns.length || power ? "ac" : "unknown") as Speed,
    source: "osm",
  };
}

async function overpass(q: string, timeoutMs = 7000): Promise<any[]> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const res = await fetch("https://overpass-api.de/api/interpreter", {
    signal: ctl.signal,
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "zingd/1.0" },
    body: "data=" + encodeURIComponent(q),
  }).finally(() => clearTimeout(timer));
  if (!res.ok) return [];
  return (await res.json()).elements ?? [];
}

async function fetchOSM(b: { minLat: number; maxLat: number; minLng: number; maxLng: number }): Promise<Charger[]> {
  const box = `${b.minLat},${b.minLng},${b.maxLat},${b.maxLng}`;
  const els = await overpass(`[out:json][timeout:20];nwr[amenity=charging_station](${box});out tags center 600;`);
  return els.map(osmToCharger).filter(Boolean) as Charger[];
}

/** OpenStreetMap chargers within `km` of a list of route points (lat,lng pairs). */
async function fetchOSMAlong(points: { lat: number; lng: number }[], km: number): Promise<Charger[]> {
  if (!points.length) return [];
  const line = points.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join(",");
  const els = await overpass(`[out:json][timeout:40];nwr[amenity=charging_station](around:${Math.round(km * 1000)},${line});out tags center 1500;`, 25000);
  return els.map(osmToCharger).filter(Boolean) as Charger[];
}

/** Load one charger by id: cache first, then database, then Open Charge Map. */
export async function getCharger(id: string): Promise<Charger | null> {
  const hit = cache.get(id) ?? DEMO_CHARGERS.find((c) => c.id === id);
  if (hit) return hit;
  const { data } = await supabase.from("chargers").select("*").eq("id", id).maybeSingle();
  if (data) {
    const c = rowToCharger(data);
    cacheCharger(c);
    return c;
  }
  if (id.startsWith("ocm-")) {
    const [c] = await fetchOCM(0, 0, 0, id.slice(4)).catch(() => []);
    if (c) { cacheCharger(c); return c; }
  }
  const m = /^osm-([nwr])(\d+)$/.exec(id);
  if (m) {
    const kind = { n: "node", w: "way", r: "relation" }[m[1] as "n" | "w" | "r"];
    const els = await overpass(`[out:json][timeout:15];${kind}(${m[2]});out tags center;`).catch(() => []);
    const c = els[0] ? osmToCharger(els[0]) : null;
    if (c) { cacheCharger(c); return c; }
  }
  return null;
}

/** Copy an Open Charge Map charger into the database before the first post about it. */
export async function ensureChargerSaved(c: Charger) {
  await supabase.from("chargers").upsert(
    {
      id: c.id,
      name: c.name,
      network: c.network,
      lat: c.lat,
      lng: c.lng,
      address: c.address ?? null,
      power_kw: c.powerKW ?? null,
      connectors: c.connectors ?? [],
      speed: c.speed,
      source: c.source,
    },
    { onConflict: "id", ignoreDuplicates: true },
  );
}

export const isFast = (c: Charger) => c.speed === "dc" || c.speed === "dcac" || (c.powerKW ?? 0) >= 25;

export function speedLabel(c: Charger) {
  if (isFast(c)) return c.powerKW ? `DC fast ${Math.round(c.powerKW)} kW` : "DC fast";
  if (c.speed === "ac") return c.powerKW ? `AC ${Math.round(c.powerKW)} kW` : "AC";
  return "Speed not listed";
}

/** Public chargers within `distanceKm` of a route, for the trip planner: Open Charge Map (encoded
 *  polyline), OpenStreetMap (route points) and drivers' own additions in the route's box. */
export async function fetchChargersAlong(polyline: string, distanceKm = 5, points: { lat: number; lng: number }[] = []): Promise<Charger[]> {
  const box = points.length ? {
    minLat: Math.min(...points.map((p) => p.lat)) - 0.05, maxLat: Math.max(...points.map((p) => p.lat)) + 0.05,
    minLng: Math.min(...points.map((p) => p.lng)) - 0.05, maxLng: Math.max(...points.map((p) => p.lng)) + 0.05,
  } : null;
  const [ocm, osm, db] = await Promise.all([
    fetchOCM(0, 0, 0, undefined, { polyline, distance: String(distanceKm), distanceunit: "KM", maxresults: "500" }).catch(() => [] as Charger[]),
    fetchOSMAlong(points, distanceKm).catch(() => [] as Charger[]),
    box && isConfigured
      ? Promise.resolve(supabase.from("chargers").select("id,name,network,lat,lng,address,power_kw,connectors,speed,source")
          .gte("lat", box.minLat).lte("lat", box.maxLat).gte("lng", box.minLng).lte("lng", box.maxLng).limit(1500))
          .then(({ data }) => (data ?? []).map(rowToCharger)).catch(() => [] as Charger[])
      : Promise.resolve([] as Charger[]),
  ]);
  const out = mergeSources(db, [...ocm, ...osm]).filter((c) => isCommercial(c.name, c.address, c.network));
  out.forEach(cacheCharger);
  return out;
}

// ───────── Drivers adding missing chargers ─────────

const changed = new Set<() => void>();
/** Run `fn` whenever a driver adds a charger, so the map can refresh. Returns an unsubscribe. */
export function onChargersChanged(fn: () => void) {
  changed.add(fn);
  return () => { changed.delete(fn); };
}

export type NewCharger = {
  name: string; network: string; lat: number; lng: number; address?: string;
  speed: Speed; powerKW?: number | null; connectors: string[];
};

/** Save a charger a driver added. Throws a readable message if it can't be saved. */
export async function addCommunityCharger(input: NewCharger, userId: string): Promise<Charger> {
  const id = `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const { error } = await supabase.from("chargers").insert({
    id,
    name: input.name.trim(),
    network: input.network,
    lat: input.lat,
    lng: input.lng,
    address: input.address?.trim() || null,
    power_kw: input.powerKW ?? null,
    connectors: input.connectors,
    speed: input.speed,
    source: "community",
    created_by: userId,
  });
  if (error) throw new Error(error.message);
  const c: Charger = { id, name: input.name.trim(), network: input.network, lat: input.lat, lng: input.lng,
    address: input.address?.trim() || null, powerKW: input.powerKW ?? null, connectors: input.connectors, speed: input.speed, source: "community" };
  cacheCharger(c);
  changed.forEach((f) => f());
  return c;
}

/** Chargers already listed within `m` metres of a point, to catch duplicates before adding. */
export async function chargersNear(lat: number, lng: number, m = 80): Promise<Charger[]> {
  const list = await fetchChargers(lat, lng, 1).catch(() => [] as Charger[]);
  return list.filter((c) => distanceM(lat, lng, c.lat, c.lng) <= m);
}
