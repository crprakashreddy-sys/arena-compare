import React, { useEffect, useRef, useState } from "react";
import { Animated, Easing, Modal, Pressable, Share, StyleSheet, Text, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { BADGES, rankFor, type Rank } from "../lib/community";
import { successHaptic, tapHaptic } from "../lib/motion";

const KEY = "zingd.lastRank";

/**
 * Celebrates a new rank once: compares today's rank with the one this phone last saw.
 * The first time it runs it just remembers the rank (no surprise popup for old points).
 */
export function LevelUp({ points, name }: { points: number; name: string }) {
  const [rank, setRank] = useState<Rank | null>(null);
  const scale = useRef(new Animated.Value(0.6)).current;
  const glow = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (points <= 0) return;
    const now = rankFor(points);
    (async () => {
      let seen: string | null = null;
      try { seen = await AsyncStorage.getItem(KEY); } catch {}
      try { await AsyncStorage.setItem(KEY, now.name); } catch {}
      if (!seen) return;
      const before = BADGES.findIndex((b) => b.name === seen);
      const after = BADGES.findIndex((b) => b.name === now.name);
      if (before >= 0 && after > before) {
        setRank(now);
        successHaptic();
        scale.setValue(0.6); glow.setValue(0);
        Animated.parallel([
          Animated.spring(scale, { toValue: 1, friction: 5, tension: 70, useNativeDriver: true }),
          Animated.loop(Animated.sequence([
            Animated.timing(glow, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
            Animated.timing(glow, { toValue: 0, duration: 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
          ])),
        ]).start();
      }
    })();
  }, [points]);

  if (!rank) return null;
  const share = () => {
    tapHaptic();
    Share.share({ message: `I just hit ${rank.name} ${rank.emoji} on zingd, the EV drivers' app. Come zing with me ⚡` }).catch(() => {});
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => setRank(null)}>
      <View style={st.scrim}>
        <Animated.View style={[st.card, { transform: [{ scale }] }]}>
          <Animated.View style={[st.halo, { backgroundColor: rank.color, opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0.25, 0.55] }) }]} />
          <View style={[st.ring, { borderColor: rank.color }]}>
            <Text style={{ fontSize: 64 }}>{rank.emoji}</Text>
          </View>
          <Text style={st.kicker}>NEW RANK</Text>
          <Text style={[st.title, { color: rank.color }]}>{rank.name}</Text>
          <Text style={st.sub}>Nice one, {name.split(" ")[0]}. You've unlocked:</Text>
          <View style={[st.perk, { borderColor: rank.color }]}>
            <Text style={st.perkText}>{rank.perk}</Text>
          </View>
          <View style={{ flexDirection: "row", gap: 10, alignSelf: "stretch", marginTop: 8 }}>
            <Pressable onPress={() => setRank(null)} style={[st.btn, st.ghost]}><Text style={st.ghostText}>Close</Text></Pressable>
            <Pressable onPress={share} style={[st.btn, { backgroundColor: rank.color }]}><Text style={st.btnText}>Share it</Text></Pressable>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: "rgba(6,8,10,0.82)", alignItems: "center", justifyContent: "center", padding: 24 },
  card: { width: "100%", maxWidth: 380, alignItems: "center", gap: 8, padding: 26, borderRadius: 32, backgroundColor: "#121417", overflow: "hidden" },
  halo: { position: "absolute", top: -120, width: 360, height: 360, borderRadius: 180 },
  ring: { width: 124, height: 124, borderRadius: 62, borderWidth: 4, alignItems: "center", justifyContent: "center", backgroundColor: "#0B0C0E", marginBottom: 6 },
  kicker: { color: "#A9B3BC", fontSize: 12, fontWeight: "800", letterSpacing: 2.4 },
  title: { fontSize: 40, fontWeight: "900", fontFamily: "SpaceGrotesk_700Bold", letterSpacing: -1 },
  sub: { color: "#D8DDE2", fontSize: 15, textAlign: "center" },
  perk: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, marginTop: 4 },
  perkText: { color: "#fff", fontWeight: "700", textAlign: "center" },
  btn: { flex: 1, height: 50, borderRadius: 25, alignItems: "center", justifyContent: "center" },
  btnText: { color: "#111", fontWeight: "900", fontSize: 16, fontFamily: "SpaceGrotesk_700Bold" },
  ghost: { backgroundColor: "#1E2227" },
  ghostText: { color: "#fff", fontWeight: "800", fontSize: 16 },
});
