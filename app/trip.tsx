import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useColorScheme } from "react-native";
import MapView, { Marker, Polyline } from "react-native-maps";
import { Stack, router } from "expo-router";
import * as Location from "expo-location";
import { Ionicons } from "../components/SFIcon";
import { useTheme } from "../lib/theme";
import { searchPlaces, type PlaceHit } from "../lib/places";
import { planTrip, mapsUrl, type Plan } from "../lib/trip";
import { aiPlansLeft, appleMapsUrl, clock, departClock, findPlace, tellTheStory, understand, type Intent, type Story } from "../lib/tripAi";
import { FOOD_LABEL } from "../lib/places";
import { fmtMinutes, useGarage, vehicleName } from "../lib/vehicles";
import { networkById } from "../lib/networks";
import { MAP_PROVIDER, zappdStyle } from "../lib/maps";

type Place = { label: string; lat: number; lng: number };

/** Plan a trip: where to, battery now, and the charging stops on the way. */
export default function Trip() {
  const t = useTheme();
  const scheme = useColorScheme();
  const { active: v } = useGarage();
  const [from, setFrom] = useState<Place | null>(null);
  const [to, setTo] = useState<Place | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [battery, setBattery] = useState(80);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState("");
  const [intent, setIntent] = useState<Intent | null>(null);
  const [story, setStory] = useState<Story | null>(null);
  const [aiBusy, setAiBusy] = useState<string | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const map = useRef<MapView | null>(null);

  useEffect(() => {
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") return;
      const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setFrom({ label: "My location", lat: p.coords.latitude, lng: p.coords.longitude });
    })();
    aiPlansLeft().then(setLeft).catch(() => {});
  }, []);

  useEffect(() => {
    if (!query.trim() || query === to?.label) { setHits([]); return; }
    let live = true;
    const id = setTimeout(async () => {
      const res = await searchPlaces(query, from ?? undefined);
      if (live) setHits(res.slice(0, 6));
    }, 300);
    return () => { live = false; clearTimeout(id); };
  }, [query]);

  const go = async (dest = to, opts: { start?: Place | null; it?: Intent | null; pct?: number } = {}) => {
    if (!v) return router.push("/garage");
    const start = opts.start ?? from;
    if (!start) return setError("Turn on location so we know where you're starting.");
    if (!dest) return setError("Choose where you're going.");
    const it = opts.it === undefined ? null : opts.it;
    setBusy(true); setError(null); setPlan(null); setStory(null);
    if (!it) setIntent(null);
    try {
      const p = await planTrip({
        from: start, to: dest, vehicle: v, startPct: opts.pct ?? battery,
        chargeToPct: it?.chargeToPct ?? undefined, reservePct: it?.reservePct ?? undefined,
        avoidNetworks: it?.avoidNetworks, preferNetworks: it?.preferNetworks,
      });
      setPlan(p);
      setAiBusy(it ? "Finding food at each stop…" : null);
      tellTheStory(p, start.label, dest.label, it, !!it).then(setStory).catch(() => {}).finally(() => setAiBusy(null));
      setTimeout(() => map.current?.fitToCoordinates(p.route.coords, { edgePadding: { top: 40, bottom: 40, left: 40, right: 40 }, animated: true }), 300);
    } catch (e: any) {
      setError(e.message ?? "Couldn't plan this trip. Try again.");
    } finally {
      setBusy(false);
    }
  };

  /** "Plan with AI": understand the request (or a change to the current plan), then plan it for real. */
  const planWithAi = async (tweak = false) => {
    const text = ask.trim();
    if (!text) return;
    if (!v) return router.push("/garage");
    Keyboard.dismiss();
    setError(null); setAiBusy("Reading your trip…");
    try {
      const { intent: it, left: l } = await understand(text, tweak && intent ? intent : undefined);
      if (!tweak) setLeft(l);
      let start = from;
      if (it.from && !/^(my location|current location|here|home)$/i.test(it.from)) {
        start = await findPlace(it.from, from ?? undefined);
        if (!start) throw new Error(`I couldn't find "${it.from}". Try a nearby town name.`);
        setFrom(start);
      }
      let dest = to;
      if (it.to && (!to || it.to.toLowerCase() !== to.label.toLowerCase())) {
        dest = await findPlace(it.to, start ?? undefined);
        if (!dest) throw new Error(`I couldn't find "${it.to}". Try the town or city name.`);
      }
      if (!dest) throw new Error("Where are you going? Try: \"Hyderabad to Vijayawada tomorrow 7 am\".");
      setTo(dest); setQuery(dest.label); setHits([]);
      const pct = it.startPct ?? battery;
      setBattery(pct);
      setIntent(it); setAsk("");
      setAiBusy(null);
      await go(dest, { start, it, pct });
    } catch (e: any) {
      setError(e.message ?? "The AI planner didn't answer. Try again.");
      setAiBusy(null);
    }
  };

  const pickDest = (h: PlaceHit) => {
    Keyboard.dismiss();
    const p = { label: h.title, lat: h.lat, lng: h.lng };
    setTo(p); setQuery(h.title); setHits([]);
    go(p);
  };

  const dep = departClock(intent);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: "Plan a trip" }} />
      <View style={{ padding: 16, gap: 12 }}>
        <Pressable onPress={() => router.push("/garage")} style={[styles.vehicle, { backgroundColor: t.surface }]}>
          <Ionicons name={v?.kind === "car" || !v ? "car-sport" : "bicycle"} size={20} color={t.accent} />
          <Text style={{ color: t.text, flex: 1, fontWeight: "600" }}>
            {v ? `${vehicleName(v)} · ${v.rangeKm} km range` : "Add your EV to plan a trip"}
          </Text>
          <Text style={{ color: t.accent, fontWeight: "600" }}>{v ? "Change" : "Add"}</Text>
        </Pressable>

        <View style={[styles.ai, { backgroundColor: t.surface, borderColor: t.accent + "55" }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ fontSize: 18 }}>✨</Text>
            <Text style={{ color: t.text, fontWeight: "800", fontFamily: "SpaceGrotesk_700Bold", fontSize: 16, flex: 1 }}>
              {intent && plan ? "Change your plan" : "Plan with AI"}
            </Text>
            {left != null && !(intent && plan) && <Text style={{ color: t.muted, fontSize: 12 }}>{Math.max(0, left)} left today</Text>}
          </View>
          <TextInput value={ask} onChangeText={setAsk} multiline
            placeholder={intent && plan ? "Veg only · leave at 8 · skip Statiq · charge to 90%" : "Hyderabad to Bengaluru Saturday 6 am at 90%, good breakfast and a coffee stop, kids in the car"}
            placeholderTextColor={t.faint} style={{ color: t.text, fontSize: 15, minHeight: 64, textAlignVertical: "top" }} />
          <Pressable onPress={() => planWithAi(!!(intent && plan))} disabled={!!aiBusy || busy || !ask.trim()}
            style={[styles.aiBtn, { backgroundColor: t.accent, opacity: aiBusy || busy || !ask.trim() ? 0.55 : 1 }]}>
            {aiBusy ? <><ActivityIndicator color={t.onAccent} /><Text style={{ color: t.onAccent, fontWeight: "700" }}>{aiBusy}</Text></>
              : <Text style={{ color: t.onAccent, fontWeight: "800" }}>{intent && plan ? "Update plan" : "Plan it ✨"}</Text>}
          </Pressable>
          {intent && plan && (
            <Pressable onPress={() => { setIntent(null); setStory(null); setPlan(null); setAsk(""); }}>
              <Text style={{ color: t.muted, fontSize: 12.5, textAlign: "center" }}>Start a new AI trip</Text>
            </Pressable>
          )}
        </View>
        <Text style={{ color: t.muted, fontSize: 12.5, textAlign: "center" }}>or plan it yourself</Text>

        <View style={[styles.box, { borderColor: t.line }]}>
          <View style={styles.line}>
            <View style={[styles.pt, { backgroundColor: t.accent }]} />
            <Text style={{ color: t.text, flex: 1 }}>{from ? from.label : "Finding your location…"}</Text>
          </View>
          <View style={[styles.line, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
            <Ionicons name="location" size={14} color={t.bad} />
            <TextInput value={query} onChangeText={(s) => { setQuery(s); if (to && s !== to.label) setTo(null); }}
              placeholder="Where to? Vijayawada, Bengaluru…" placeholderTextColor={t.faint}
              style={{ flex: 1, color: t.text, fontSize: 16, height: 44 }} returnKeyType="search" />
          </View>
        </View>
        {hits.length > 0 && (
          <View style={[styles.box, { borderColor: t.line }]}>
            {hits.map((h, i) => (
              <Pressable key={h.id} onPress={() => pickDest(h)} style={[styles.hit, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
                <Text style={{ color: t.text, fontWeight: "600" }} numberOfLines={1}>{h.title}</Text>
                <Text style={{ color: t.muted, fontSize: 12.5 }} numberOfLines={1}>{h.subtitle}</Text>
              </Pressable>
            ))}
          </View>
        )}

        <View style={{ gap: 6 }}>
          <Text style={{ color: t.muted, fontSize: 13, fontWeight: "600" }}>Battery now</Text>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <Pressable onPress={() => setBattery((b) => Math.max(10, b - 5))} style={[styles.step, { backgroundColor: t.surface }]} accessibilityLabel="Less battery">
              <Ionicons name="remove" size={20} color={t.text} />
            </Pressable>
            <View style={[styles.track, { backgroundColor: t.surface }]}>
              <View style={{ width: `${battery}%`, height: "100%", borderRadius: 10, backgroundColor: battery > 30 ? t.good : t.bad }} />
              <Text style={styles.pct}>{battery}%</Text>
            </View>
            <Pressable onPress={() => setBattery((b) => Math.min(100, b + 5))} style={[styles.step, { backgroundColor: t.surface }]} accessibilityLabel="More battery">
              <Ionicons name="add" size={20} color={t.text} />
            </Pressable>
          </View>
        </View>

        <Pressable onPress={() => go()} disabled={busy} style={[styles.cta, { backgroundColor: t.accent, opacity: busy ? 0.7 : 1 }]}>
          {busy ? <ActivityIndicator color={t.onAccent} /> : <Text style={{ color: t.onAccent, fontWeight: "800", fontFamily: "SpaceGrotesk_700Bold", fontSize: 16 }}>Plan my charging stops</Text>}
        </Pressable>
        {error && <Text style={{ color: t.bad }}>{error}</Text>}
      </View>

      {plan && (
        <View style={{ gap: 12 }}>
          <MapView provider={MAP_PROVIDER} customMapStyle={zappdStyle(scheme)} ref={map} style={{ height: 300 }} mapType={MAP_PROVIDER ? "standard" : "mutedStandard"}
            initialRegion={{ latitude: plan.route.coords[0].latitude, longitude: plan.route.coords[0].longitude, latitudeDelta: 2, longitudeDelta: 2 }}>
            <Polyline coordinates={plan.route.coords} strokeColor="#FCE38A" strokeWidth={5} />
            <Marker coordinate={plan.route.coords[0]} title="Start" pinColor="green" />
            <Marker coordinate={plan.route.coords[plan.route.coords.length - 1]} title={to?.label ?? "Destination"} />
            {plan.stops.map((s, i) => (
              <Marker key={s.charger.id} coordinate={{ latitude: s.charger.lat, longitude: s.charger.lng }}
                onCalloutPress={() => router.push(`/charger/${encodeURIComponent(s.charger.id)}`)}
                title={`Stop ${i + 1}: ${s.charger.name}`} description={`${s.arrivePct}% → ${s.leavePct}% · ${fmtMinutes(s.chargeMin)}`}>
                <View style={[styles.stopPin, { backgroundColor: networkById(s.charger.network).color }]}>
                  <Text style={{ color: "#fff", fontWeight: "900", fontFamily: "SpaceGrotesk_700Bold" }}>{i + 1}</Text>
                </View>
              </Marker>
            ))}
          </MapView>

          <View style={{ paddingHorizontal: 16, gap: 10 }}>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {[
                [`${Math.round(plan.route.km)} km`, "Distance"],
                [fmtMinutes(plan.totalMin), "With charging"],
                [`${plan.stops.length}`, plan.stops.length === 1 ? "Stop" : "Stops"],
              ].map(([a, b]) => (
                <View key={b} style={[styles.stat, { backgroundColor: t.surface }]}>
                  <Text style={{ color: t.text, fontWeight: "800", fontFamily: "SpaceGrotesk_700Bold", fontSize: 18, fontVariant: ["tabular-nums"] }}>{a}</Text>
                  <Text style={{ color: t.muted, fontSize: 12 }}>{b}</Text>
                </View>
              ))}
            </View>

            {!plan.ok && <Text style={{ color: t.bad }}>{plan.problem}</Text>}

            {intent?.reply && <Text style={{ color: t.muted, fontSize: 13, fontStyle: "italic" }}>“{intent.reply}”</Text>}
            {story?.headline && (
              <View style={[styles.storyCard, { backgroundColor: t.accent + "18", borderColor: t.accent + "44" }]}>
                <Text style={{ color: t.text, fontWeight: "800", fontFamily: "SpaceGrotesk_700Bold", fontSize: 18 }}>✨ {story.headline}</Text>
                {story.summary && <Text style={{ color: t.text, fontSize: 14, lineHeight: 20 }}>{story.summary}</Text>}
              </View>
            )}

            <Leg icon="radio-button-on" title={from?.label ?? "Start"} sub={`Leave ${clock(dep)} with ${battery}%`} />
            {plan.stops.map((s, i) => {
              const x = story?.stops[i];
              return (
                <View key={s.charger.id}>
                  <Pressable onPress={() => router.push(`/charger/${encodeURIComponent(s.charger.id)}`)}>
                    <Leg icon="flash" color={networkById(s.charger.network).color} title={`Stop ${i + 1} · ${s.charger.name}`}
                      sub={`${clock(dep + s.arriveMin)} → ${clock(dep + s.leaveMin)} · km ${Math.round(s.atKm)}${s.detourKm > 0.5 ? ` · ${s.detourKm.toFixed(1)} km off the road` : ""} · ${networkById(s.charger.network).short}`}
                      detail={`Arrive ${s.arrivePct}%, charge to ${s.leavePct}% · about ${fmtMinutes(s.chargeMin)} at ${Math.round(s.powerKW)} kW`} />
                  </Pressable>
                  {x && (x.food.length > 0 || x.line) && (
                    <View style={[styles.food, { backgroundColor: t.surface }]}>
                      <Text style={{ color: t.warn, fontWeight: "800", fontSize: 12, letterSpacing: 0.5 }}>{MEAL_LABEL[x.meal] ?? "BREAK"} · {fmtMinutes(s.chargeMin)}</Text>
                      {x.line && <Text style={{ color: t.text, fontSize: 13.5 }}>{x.line}</Text>}
                      {x.food.map((f) => {
                        const top = f.place.name === x.pick;
                        return (
                          <View key={f.place.id} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                            <Ionicons name={f.place.kind === "cafe" ? "cafe" : "restaurant"} size={15} color={top ? t.warn : t.muted} />
                            <Text style={{ color: t.text, fontWeight: top ? "800" : "500", flex: 1 }} numberOfLines={1}>
                              {top ? "⭐ " : ""}{f.place.name}
                              <Text style={{ color: t.muted, fontWeight: "400", fontSize: 12.5 }}>{"  "}{[f.place.cuisine, f.place.veg === "only" ? "pure veg" : null, FOOD_LABEL[f.place.kind]].filter(Boolean).join(" · ")}</Text>
                            </Text>
                            {f.fromTip ? <Text style={{ color: t.accent, fontSize: 11, fontWeight: "700" }}>zingd tip</Text>
                              : <Text style={{ color: t.muted, fontSize: 12 }}>{Math.max(1, Math.round(f.place.distanceM / 75))} min walk</Text>}
                          </View>
                        );
                      })}
                      {!x.food.length && <Text style={{ color: t.muted, fontSize: 12.5 }}>No food mapped within a short walk. Carry snacks for this one.</Text>}
                    </View>
                  )}
                  {s.backup && (
                    <Pressable onPress={() => router.push(`/charger/${encodeURIComponent(s.backup!.id)}`)} style={{ flexDirection: "row", gap: 6, paddingLeft: 42, paddingVertical: 4 }}>
                      <Ionicons name="swap-horizontal" size={14} color={t.muted} />
                      <Text style={{ color: t.muted, fontSize: 12.5, flex: 1 }} numberOfLines={1}>Backup: {s.backup.name} · {networkById(s.backup.network).short}</Text>
                    </Pressable>
                  )}
                </View>
              );
            })}
            {plan.ok && <Leg icon="location" color={t.bad} title={to?.label ?? "Destination"} sub={`Arrive about ${clock(dep + plan.totalMin)} with ${Math.max(0, plan.arrivePct)}%`} />}
            {aiBusy && plan && <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}><ActivityIndicator color={t.accent} /><Text style={{ color: t.muted }}>{aiBusy}</Text></View>}
            {story?.tip && <Text style={{ color: t.text, fontSize: 13.5 }}>💡 {story.tip}</Text>}

            <Pressable onPress={() => from && to && Linking.openURL(mapsUrl(from, to, plan.stops))} style={[styles.cta, { backgroundColor: t.accent }]}>
              <Text style={{ color: t.onAccent, fontWeight: "800", fontFamily: "SpaceGrotesk_700Bold", fontSize: 16 }}>Start in Google Maps</Text>
            </Pressable>
            <Pressable onPress={() => from && to && Linking.openURL(appleMapsUrl(from, to, plan))} style={[styles.cta, { backgroundColor: t.surface }]}>
              <Text style={{ color: t.text, fontWeight: "700", fontSize: 15 }}>{plan.stops.length ? "First stop in Apple Maps" : "Open in Apple Maps"}</Text>
            </Pressable>
            <Text style={{ color: t.muted, fontSize: 12.5, lineHeight: 18 }}>
              Estimates assume highway driving and keep at least {intent?.reservePct ?? 15}% in reserve. We checked {plan.checked} chargers on this route; ones reported broken in recent zings are skipped. Food places from OpenStreetMap and zingd drivers.
            </Text>
          </View>
        </View>
      )}
    </ScrollView>
  );
}

const MEAL_LABEL: Record<string, string> = { breakfast: "BREAKFAST", lunch: "LUNCH", dinner: "DINNER", coffee: "COFFEE BREAK", snacks: "SNACK STOP" };

function Leg({ icon, title, sub, detail, color }: { icon: any; title: string; sub: string; detail?: string; color?: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 12, paddingVertical: 8 }}>
      <View style={{ width: 30, alignItems: "center" }}><Ionicons name={icon} size={20} color={color ?? t.accent} /></View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: t.text, fontWeight: "700" }} numberOfLines={2}>{title}</Text>
        <Text style={{ color: t.muted, fontSize: 12.5 }}>{sub}</Text>
        {detail && <Text style={{ color: t.text, fontSize: 13 }}>{detail}</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  vehicle: { flexDirection: "row", gap: 10, alignItems: "center", padding: 12, borderRadius: 12 },
  box: { borderWidth: 1, borderRadius: 14, overflow: "hidden" },
  line: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, minHeight: 48 },
  pt: { width: 10, height: 10, borderRadius: 5, marginHorizontal: 2 },
  hit: { padding: 12, gap: 2 },
  step: { width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  track: { flex: 1, height: 44, borderRadius: 12, overflow: "hidden", justifyContent: "center", padding: 3 },
  pct: { position: "absolute", alignSelf: "center", color: "#fff", fontWeight: "800", fontFamily: "SpaceGrotesk_700Bold", textShadowColor: "rgba(0,0,0,0.5)", textShadowRadius: 4 },
  cta: { height: 52, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  stat: { flex: 1, padding: 12, borderRadius: 12 },
  ai: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  aiBtn: { height: 46, borderRadius: 12, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 8 },
  storyCard: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 6 },
  food: { marginLeft: 42, borderRadius: 12, padding: 10, gap: 7, marginBottom: 4 },
  stopPin: { width: 30, height: 30, borderRadius: 15, borderWidth: 3, borderColor: "#fff", alignItems: "center", justifyContent: "center" },
});
