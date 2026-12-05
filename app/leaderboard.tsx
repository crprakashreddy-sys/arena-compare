import React, { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Stack, router } from "expo-router";
import { Ionicons } from "../components/SFIcon";
import { fetchLeaderboard, fetchRankBoard, rankFor, BADGES, type LeaderRow } from "../lib/community";
import { useMode } from "../lib/mode";
import { ModeSwitch } from "../components/ModeSwitch";
import { useAuth } from "../lib/auth";
import { DAILY_CAP, FRESH_BONUS, PHOTO_BONUS, TIERS } from "../lib/zapscore";
import { VerifiedBadge } from "../components/ui";

const BG = "#0B1117";
const MEDAL = ["#FCE38A", "#C7CED6", "#D08A4E"];

/** This week's top zappers in the viewer's city, with how scoring works. */
export default function Leaderboard() {
  const { profile, session } = useAuth();
  const [city, setCity] = useState<string | null>(profile?.city ?? null);
  const [rows, setRows] = useState<LeaderRow[]>([]);
  const [mode] = useMode();
  const [loading, setLoading] = useState(true);
  const [span, setSpan] = useState<"week" | "all">("week");

  const load = useCallback(async () => {
    setLoading(true);
    if (span === "week") setRows(await fetchLeaderboard(city, 30, mode));
    else setRows((await fetchRankBoard(city, 30)).map((r) => ({ ...r, week_score: r.points, week_zaps: r.zings } as any)));
    setLoading(false);
  }, [city, mode, span]);
  useEffect(() => { load(); }, [load]);

  const me = session?.user.id;

  return (
    <View style={{ flex: 1, backgroundColor: BG }}>
      <Stack.Screen options={{ title: "Leaderboard", headerStyle: { backgroundColor: BG }, headerTintColor: "#fff", headerTitleStyle: { color: "#fff" } }} />
      <FlatList
        data={rows}
        keyExtractor={(r) => r.user_id}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor="#FCE38A" />}
        contentContainerStyle={{ padding: 16, gap: 8, paddingBottom: 40 }}
        ListHeaderComponent={
          <View style={{ gap: 14, marginBottom: 8 }}>
            <View>
              <Text style={{ color: "#fff", fontSize: 32, fontWeight: "900", fontFamily: "SpaceGrotesk_700Bold", letterSpacing: -1 }}>{span === "week" ? "This week" : "All-time"}</Text>
              <Text style={{ color: "#A9B3BC" }}>{span === "week" ? "Resets every Monday" : "Lifetime Zing Score"} · {city ? city : "All of India"}</Text>
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {(["week", "all"] as const).map((k) => (
                <Pressable key={k} onPress={() => setSpan(k)} style={[styles.tab, span === k && { backgroundColor: "#fff", borderColor: "#fff" }]}>
                  <Text style={{ color: span === k ? "#111" : "#fff", fontWeight: "800" }}>{k === "week" ? "This week" : "All-time"}</Text>
                </Pressable>
              ))}
            </View>
            <ModeSwitch dark />
            {profile?.city ? (
              <View style={{ flexDirection: "row", gap: 8 }}>
                {[profile.city, null].map((c) => (
                  <Pressable key={c ?? "all"} onPress={() => setCity(c)}
                    style={[styles.tab, city === c && { backgroundColor: "#FCE38A", borderColor: "#FCE38A" }]}
                    accessibilityRole="button" accessibilityState={{ selected: city === c }}>
                    <Text style={{ color: city === c ? "#1A1A1A" : "#fff", fontWeight: "700" }}>{c ?? "All India"}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        }
        renderItem={({ item: r, index }) => (
          <Pressable onPress={() => router.push(`/driver/${r.user_id}`)}
            style={[styles.row, r.user_id === me && { borderColor: "#FCE38A" }]}>
            <Text style={[styles.rank, { color: MEDAL[index] ?? "#6E7882" }]}>{index + 1}</Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={{ color: "#fff", fontWeight: "700", flexShrink: 1 }} numberOfLines={1}>{r.display_name}{r.user_id === me ? " (you)" : ""}</Text>
                {span === "all" && (() => { const k = rankFor(r.week_score); return (
                  <View style={[styles.chip, { borderColor: k.color }]}><Text style={{ color: k.color, fontSize: 11, fontWeight: "800" }}>{k.emoji} {k.name}</Text></View>
                ); })()}
              </View>
              <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                <Text style={{ color: "#A9B3BC", fontSize: 12.5 }} numberOfLines={1}>
                  {[r.car_model, `${r.week_zaps} zing${r.week_zaps === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
                </Text>
                <VerifiedBadge verified={r.vehicle_verified} />
              </View>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Ionicons name="flash" size={14} color="#FCE38A" />
              <Text style={{ color: "#fff", fontWeight: "900", fontFamily: "SpaceGrotesk_700Bold", fontSize: 17, fontVariant: ["tabular-nums"] }}>{r.week_score}</Text>
            </View>
          </Pressable>
        )}
        ListEmptyComponent={loading ? null : (
          <Text style={{ color: "#A9B3BC", textAlign: "center", paddingVertical: 30 }}>No zings yet this week. Drop one and take the top spot.</Text>
        )}
        ListFooterComponent={
          <View style={styles.rules}>
            <Text style={{ color: "#fff", fontWeight: "800", fontFamily: "SpaceGrotesk_700Bold", fontSize: 16 }}>Ranks</Text>
            {BADGES.map((b) => (
              <View key={b.name} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Text style={{ fontSize: 18, width: 26 }}>{b.emoji}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: b.color, fontWeight: "800" }}>{b.name}</Text>
                  <Text style={{ color: "#A9B3BC", fontSize: 12.5 }}>{b.perk}</Text>
                </View>
                <Text style={{ color: "#D8DDE2", fontWeight: "700", fontVariant: ["tabular-nums"] }}>{b.min.toLocaleString("en-IN")}+</Text>
              </View>
            ))}
            <View style={{ height: 1, backgroundColor: "#24303A", marginVertical: 6 }} />
            <Text style={{ color: "#fff", fontWeight: "800", fontFamily: "SpaceGrotesk_700Bold", fontSize: 16 }}>How Zing Score works</Text>
            {TIERS.map((t) => (
              <Rule key={t.label} left={`${t.label} (within ${t.maxM} m)`} right={`+${t.points}`} />
            ))}
            <Rule left="Further away" right="+5" />
            <Rule left="Photo" right={`+${PHOTO_BONUS}`} />
            <Rule left="First zing at the charger in 3 hours (on site)" right={`+${FRESH_BONUS}`} />
            <Rule left="Report a charger went down or is working again (on site)" right="+15" />
            <Text style={styles.small}>
              Distance is measured from where your phone is when you drop the zing. Only the distance is saved, never your location.
              Same charger again within 3 hours earns nothing. Up to {DAILY_CAP} points a day. Zings hidden after reports lose their points.
            </Text>
          </View>
        }
      />
    </View>
  );
}

function Rule({ left, right }: { left: string; right: string }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
      <Text style={{ color: "#D8DDE2", flex: 1 }}>{left}</Text>
      <Text style={{ color: "#FCE38A", fontWeight: "800", fontFamily: "SpaceGrotesk_700Bold", fontVariant: ["tabular-nums"] }}>{right}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tab: { height: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: "#2A3540", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 14, backgroundColor: "#151E26", borderWidth: 1, borderColor: "transparent" },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 },
  rank: { width: 26, fontSize: 20, fontWeight: "900", fontFamily: "SpaceGrotesk_700Bold", textAlign: "center", fontVariant: ["tabular-nums"], letterSpacing: -0.6 },
  rules: { marginTop: 18, gap: 10, padding: 16, borderRadius: 14, backgroundColor: "#151E26" },
  small: { color: "#A9B3BC", fontSize: 12.5, lineHeight: 18, marginTop: 4 },
});
