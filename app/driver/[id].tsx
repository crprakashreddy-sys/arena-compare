import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { Stack, router, useLocalSearchParams } from "expo-router";
import {
  acceptRequest, badgeFor, rankFor, connectionState, fetchConnectionCount, fetchPoints, fetchProfile, fetchUserStats, fetchUserZaps,
  removeConnection, sendRequest,
} from "../../lib/community";
import { snapUrl } from "../../lib/supabase";
import { timeAgo } from "../../lib/geo";
import { STATUS_LABEL, useTheme } from "../../lib/theme";
import { useAuth, canPost } from "../../lib/auth";
import { Avatar, Button, VerifiedBadge } from "../../components/ui";
import { openSafetyMenu } from "../../components/SafetyMenu";
import type { ConnectionState, Profile } from "../../lib/types";
import { startDm } from "../../lib/dms";
import { interestById } from "../../lib/interests";
import { PersonalityBadge } from "../../components/PersonalityBadge";
import { traitById } from "../../lib/traits";

export default function DriverProfile() {
  const t = useTheme();
  const auth = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = String(id);
  const isMe = auth.session?.user.id === userId;

  const [p, setP] = useState<(Profile & { created_at: string }) | null | undefined>(undefined);
  const [points, setPoints] = useState(0);
  const [conns, setConns] = useState(0);
  const [stats, setStats] = useState({ zaps: 0, reviews: 0 });
  const [state, setState] = useState<ConnectionState>("none");
  const [zaps, setZaps] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [pr, pts, cc, st, z, cs] = await Promise.all([
      fetchProfile(userId), fetchPoints(userId), fetchConnectionCount(userId), fetchUserStats(userId), fetchUserZaps(userId), connectionState(userId),
    ]);
    setP(pr); setPoints(pts); setConns(cc); setStats(st); setZaps(z); setState(cs);
  }, [userId]);
  useEffect(() => { load(); }, [load]);

  if (p === undefined) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={t.accent} /></View>;
  if (p === null) return <View style={{ flex: 1, padding: 24 }}><Text style={{ color: t.muted }}>This driver's profile isn't available.</Text></View>;

  const act = async () => {
    if (!canPost(auth)) return router.push("/login");
    setBusy(true);
    if (state === "none") await sendRequest(userId);
    else if (state === "received") await acceptRequest(userId);
    else await removeConnection(userId);
    await load();
    setBusy(false);
  };
  const message = async () => {
    setBusy(true);
    try { const tid = await startDm(userId); router.push(`/dm/${tid}`); }
    catch (e: any) { Alert.alert("Can't message yet", e.message); }
    setBusy(false);
  };
  const label = { none: "Connect", sent: "Request sent · Cancel", received: "Accept request", connected: "Connected · Remove" }[state];

  return (
    <>
      <Stack.Screen options={{ title: p.display_name }} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={{ alignItems: "center", gap: 6, padding: 24 }}>
          <Avatar name={p.display_name} photo={p.avatar_path} size={92} />
          <Text style={{ color: t.text, fontSize: 24, fontWeight: "800", fontFamily: "SpaceGrotesk_700Bold", marginTop: 6, letterSpacing: -0.6 }}>{p.display_name}</Text>
          <Text style={{ color: t.muted }}>{[p.car_model, p.city].filter(Boolean).join(" · ")}</Text>
          {!!p.bio && <Text style={{ color: t.text, textAlign: "center", lineHeight: 20, marginTop: 4, paddingHorizontal: 12 }}>{p.bio}</Text>}
          <VerifiedBadge verified={p.vehicle_verified} />
          {!!p.personality && <View style={{ marginTop: 8 }}><PersonalityBadge id={p.personality} size="md" /></View>}
          {!!p.traits?.length && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6, marginTop: 8 }}>
              {p.traits.map((id) => traitById(id)).filter(Boolean).map((tr) => (
                <View key={tr!.id} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1.5, borderColor: t.line }}>
                  <Text style={{ fontSize: 12 }}>{tr!.emoji}</Text><Text style={{ color: t.text, fontWeight: "700", fontSize: 12.5 }}>{tr!.label}</Text>
                </View>
              ))}
            </View>
          )}
          {!!p.interests?.length && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6, marginTop: 8 }}>
              {p.interests.map((id) => interestById(id)).filter(Boolean).map((i) => (
                <View key={i!.id} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: t.surface }}>
                  <Text style={{ fontSize: 12 }}>{i!.emoji}</Text><Text style={{ color: t.text, fontWeight: "700", fontSize: 12.5 }}>{i!.label}</Text>
                </View>
              ))}
            </View>
          )}
          {(p.prompts ?? []).map((pr) => (
            <View key={pr.q} style={{ alignSelf: "stretch", backgroundColor: t.surface, borderRadius: 20, padding: 14, gap: 4, marginTop: 8 }}>
              <Text style={{ color: t.muted, fontWeight: "800", fontSize: 12.5 }}>{pr.q}</Text>
              <Text style={{ color: t.text, fontWeight: "900", fontFamily: "SpaceGrotesk_700Bold", fontSize: 19, letterSpacing: -0.3 }}>{pr.a}</Text>
            </View>
          ))}
          <View style={{ flexDirection: "row", gap: 8, marginTop: 12, alignSelf: "stretch" }}>
            {[[String(points), "Zing Score"], [String(conns), "Connections"], [`${rankFor(points).emoji} ${badgeFor(points)}`, "Rank"]].map(([v, l]) => (
              <View key={l} style={[styles.stat, { backgroundColor: t.surface }]}>
                <Text style={{ color: t.text, fontWeight: "800", fontFamily: "SpaceGrotesk_700Bold", fontSize: v.length > 6 ? 14 : 20 }} numberOfLines={1}>{v}</Text>
                <Text style={{ color: t.muted, fontSize: 12 }}>{l}</Text>
              </View>
            ))}
          </View>
          {!isMe && (
            <>
              {state === "connected" && <Button title="Message" busy={busy} onPress={message} style={{ alignSelf: "stretch", marginTop: 10 }} />}
              <Button title={label} kind={state === "none" || state === "received" ? "primary" : "secondary"} busy={busy && state !== "connected"} onPress={act} style={{ alignSelf: "stretch", marginTop: state === "connected" ? 8 : 10 }} />
              <Pressable onPress={() => openSafetyMenu({ kind: "user", targetId: userId, userId, userName: p.display_name, onDone: () => router.back() })} style={{ padding: 10 }}>
                <Text style={{ color: t.muted }}>Report or block</Text>
              </Pressable>
            </>
          )}
        </View>

        <View style={{ paddingHorizontal: 16, gap: 10 }}>
          <Text style={{ color: t.muted, fontWeight: "600", fontSize: 13 }}>{stats.zaps} zings · {stats.reviews} reviews</Text>
          {zaps.length === 0 && <Text style={{ color: t.muted }}>No zings yet.</Text>}
          {zaps.map((z) => (
            <Pressable key={z.id} onPress={() => router.push(`/charger/${encodeURIComponent(z.charger_id)}`)} style={[styles.row, { borderColor: t.line }]}>
              <View style={styles.thumb}>
                {z.photo_path ? <Image source={{ uri: snapUrl(z.photo_path) }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.text, fontWeight: "600" }} numberOfLines={1}>{z.chargers?.name ?? z.place_name ?? "Charger"}</Text>
                <Text style={{ color: t.muted, fontSize: 12.5 }}>{STATUS_LABEL[z.status as keyof typeof STATUS_LABEL]} · {timeAgo(z.created_at)}</Text>
              </View>
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  stat: { flex: 1, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 6, alignItems: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  thumb: { width: 44, height: 58, borderRadius: 8, overflow: "hidden", backgroundColor: "#1A1A1A" },
});
