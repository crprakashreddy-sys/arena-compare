import { supabase } from "./supabase";
import { nearbyFood, searchPlaces } from "./places";
import { fetchFoodTips } from "./community";
import { networkById } from "./networks";
import type { Plan, Stop } from "./trip";
import type { FoodPlace } from "./types";

/**
 * "Plan with AI": the AI only reads what the driver typed and writes the friendly summary.
 * Route, chargers, charge times and food places all come from zingd's own code and real data,
 * so the AI can't invent a charger or a restaurant.
 */

export type Intent = {
  from: string | null; to: string | null; date: string | null; departTime: string | null;
  startPct: number | null; chargeToPct: number | null; reservePct: number | null;
  meals: string[]; diet: "veg" | "nonveg" | "any"; cuisine: string | null; kids: boolean;
  avoidNetworks: string[]; preferNetworks: string[]; reply: string | null;
};

export type FoodPick = { place: FoodPlace; fromTip: boolean };
export type StopExtra = { meal: string; food: FoodPick[]; pick: string | null; line: string | null };
export type Story = { headline: string | null; summary: string | null; tip: string | null; stops: StopExtra[] };

async function call(body: object) {
  const { data, error } = await supabase.functions.invoke("trip-ai", { body });
  if (error) {
    let msg = "The AI planner didn't answer. Try again.";
    try { const b = await (error as any).context?.json(); msg = b?.error ?? msg; } catch {}
    throw new Error(msg);
  }
  return data;
}

const pad = (n: number) => String(n).padStart(2, "0");
const nowParts = () => {
  const d = new Date();
  return { today: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, now: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
};

/** Understand a request, or a change to the current trip when `prior` is given. */
export async function understand(text: string, prior?: Intent): Promise<{ intent: Intent; left: number }> {
  return call({ mode: "parse", text, prior, ...nowParts() });
}

export async function aiPlansLeft(): Promise<number | null> {
  const { data, error } = await supabase.rpc("my_trip_ai_left");
  return error ? null : (data as number);
}

/** Turn place names into coordinates (searching near where the driver is). */
export async function findPlace(name: string, near?: { lat: number; lng: number }) {
  const [hit] = await searchPlaces(name, near);
  return hit ? { label: hit.title, lat: hit.lat, lng: hit.lng } : null;
}

/** Departure time as minutes after midnight: the time asked for, or now. */
export function departClock(intent?: Intent | null) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(intent?.departTime ?? "");
  if (m) return +m[1] * 60 + +m[2];
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

export function clock(min: number) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60), mm = m % 60;
  return `${h % 12 || 12}:${pad(mm)} ${h < 12 ? "am" : "pm"}`;
}

/** What the stop is good for, from the time of day and what the driver asked for. */
export function mealAt(min: number, asked: string[]) {
  const h = (((min % 1440) + 1440) % 1440) / 60;
  const natural = h >= 6 && h < 10.5 ? "breakfast" : h >= 12 && h < 15 ? "lunch" : h >= 19 && h < 22.5 ? "dinner" : h >= 22.5 || h < 6 ? "snacks" : "coffee";
  // Between meals, a driver who asked for coffee gets coffee rather than snacks.
  return natural === "snacks" && asked.includes("coffee") ? "coffee" : natural;
}

const MEAL_KINDS: Record<string, string[]> = {
  breakfast: ["restaurant", "cafe", "fast_food", "food_court"],
  lunch: ["restaurant", "food_court", "fast_food"],
  dinner: ["restaurant", "food_court", "fast_food"],
  coffee: ["cafe", "fast_food", "ice_cream", "restaurant"],
  snacks: ["fast_food", "cafe", "food_court", "ice_cream", "restaurant"],
};

/** Real food places within a short walk of a stop, ordered for the meal, diet and charge time. */
export async function foodForStop(s: Stop, meal: string, intent?: Intent | null): Promise<FoodPick[]> {
  const [places, tips] = await Promise.all([
    nearbyFood(s.charger.lat, s.charger.lng, 600),
    fetchFoodTips(s.charger.id).catch(() => []),
  ]);
  const tipNames = new Set(tips.map((t) => t.name.trim().toLowerCase()));
  const kinds = MEAL_KINDS[meal] ?? MEAL_KINDS.coffee;
  const cuisine = intent?.cuisine?.toLowerCase().split(/[\s,]+/).filter((w) => w.length > 2) ?? [];
  const score = (f: FoodPlace) => {
    let x = 0;
    const k = kinds.indexOf(f.kind);
    x += k < 0 ? -30 : 20 - k * 5;
    if (tipNames.has(f.name.toLowerCase())) x += 40;                    // a zingd driver recommended it
    if (intent?.diet === "veg") x += f.veg === "only" ? 25 : f.veg === "yes" ? 12 : 0;
    if (cuisine.length && cuisine.some((w) => `${f.cuisine ?? ""} ${f.name}`.toLowerCase().includes(w))) x += 18;
    if (s.chargeMin < 30 && f.kind === "restaurant") x -= 8;              // short charge: grab-and-go
    if (s.chargeMin >= 40 && f.kind === "restaurant") x += 8;             // long charge: sit down
    x -= f.distanceM / 60;                                                 // a minute's walk ≈ 1 point
    return x;
  };
  const picks: FoodPick[] = places
    .filter((f) => f.distanceM <= 600)
    .sort((a, b) => score(b) - score(a))
    .slice(0, 4)
    .map((place) => ({ place, fromTip: tipNames.has(place.name.toLowerCase()) }));
  // Driver tips that aren't on the map yet still count.
  for (const t of tips.slice(0, 2)) {
    if (!picks.some((p) => p.place.name.toLowerCase() === t.name.trim().toLowerCase())) {
      picks.push({ place: { id: `tip-${t.id}`, name: t.name, kind: "restaurant", lat: s.charger.lat, lng: s.charger.lng, distanceM: 0, cuisine: t.note ?? undefined }, fromTip: true });
    }
  }
  return picks.slice(0, 4);
}

/** Food for every stop, then the AI's friendly write-up (falls back to plain text if the AI is down). */
export async function tellTheStory(plan: Plan, from: string, to: string, intent: Intent | null, ai = true): Promise<Story> {
  const start = departClock(intent);
  const extras: StopExtra[] = await Promise.all(plan.stops.map(async (s) => {
    const meal = mealAt(start + s.arriveMin, intent?.meals ?? []);
    return { meal, food: await foodForStop(s, meal, intent), pick: null, line: null };
  }));
  const compact = {
    from, to, leave: clock(start), arrive: clock(start + plan.totalMin), totalMin: plan.totalMin, km: Math.round(plan.route.km),
    arrivePct: plan.arrivePct, diet: intent?.diet, kids: intent?.kids, cuisine: intent?.cuisine, meals: intent?.meals,
    stops: plan.stops.map((s, i) => ({
      charger: s.charger.name, network: networkById(s.charger.network).short, arrive: clock(start + s.arriveMin),
      chargeMin: s.chargeMin, battery: `${s.arrivePct}% to ${s.leavePct}%`, meal: extras[i].meal,
      food: extras[i].food.map((f) => ({ name: f.place.name, kind: f.place.kind, cuisine: f.place.cuisine, veg: f.place.veg, walkMin: Math.max(1, Math.round(f.place.distanceM / 75)), zingdTip: f.fromTip })),
    })),
  };
  try {
    if (!ai || !plan.stops.length) throw new Error("plain");
    const r = await call({ mode: "narrate", plan: compact });
    r.stops?.forEach((x: any, i: number) => { if (extras[i]) { extras[i].pick = x.food ?? null; extras[i].line = x.line ?? null; } });
    return { headline: r.headline ?? null, summary: r.summary ?? null, tip: r.tip ?? null, stops: extras };
  } catch {
    extras.forEach((e) => { e.pick = e.food[0]?.place.name ?? null; });
    return { headline: null, summary: null, tip: null, stops: extras };
  }
}

/** Apple Maps directions through each stop (Apple Maps takes one stop at a time, so we hand over the first leg). */
export function appleMapsUrl(from: { lat: number; lng: number }, to: { lat: number; lng: number }, plan: Plan) {
  const first = plan.stops[0]?.charger;
  const dest = first ? `${first.lat},${first.lng}` : `${to.lat},${to.lng}`;
  return `http://maps.apple.com/?saddr=${from.lat},${from.lng}&daddr=${dest}&dirflg=d`;
}
