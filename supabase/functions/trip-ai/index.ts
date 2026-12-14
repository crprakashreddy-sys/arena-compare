// AI trip planner: understands what the driver typed and writes the friendly plan.
// It never picks chargers or places itself; the app finds real ones and the AI only chooses among them.
// Uses the same GEMINI_API_KEY secret as AI cartoons. Limits: 5 new plans, 15 tweaks a day per person.
import { createClient } from "jsr:@supabase/supabase-js@2";

const MODELS = [Deno.env.get("TRIP_AI_MODEL"), "gemini-flash-lite-latest", "gemini-flash-latest", "gemini-2.5-flash"].filter(Boolean) as string[];
const NETWORKS = "tata (Tata Power), statiq, glida, jiobp (Jio-bp), chargezone, zeon, ather, kazam, bolt, electricpe, fuel (petrol pumps), tataev, mahindra, maruti, hyundai, mg, kia, byd";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function gemini(key: string, prompt: string): Promise<any> {
  let last = "The AI didn't answer. Try again.";
  for (const m of MODELS) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.4, maxOutputTokens: 1200 },
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 404 || r.status === 400 && /model/i.test(j?.error?.message ?? "")) { last = j?.error?.message ?? last; continue; }
    if (r.status === 429) throw new Error("The AI is busy right now. Try again in a minute.");
    const text = j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
    if (!text) throw new Error(j?.error?.message ?? last);
    return JSON.parse(text.replace(/^```(json)?|```$/g, "").trim());
  }
  throw new Error(last);
}

const str = (v: unknown, max = 80) => (typeof v === "string" ? v.trim().slice(0, max) : null) || null;
const pct = (v: unknown) => (typeof v === "number" && v >= 5 && v <= 100 ? Math.round(v) : null);
const list = (v: unknown, allowed?: string[]) =>
  Array.isArray(v) ? v.filter((x) => typeof x === "string" && (!allowed || allowed.includes(x))).slice(0, 6) : [];

function cleanIntent(i: any) {
  return {
    from: str(i?.from), to: str(i?.to),
    date: /^\d{4}-\d{2}-\d{2}$/.test(i?.date ?? "") ? i.date : null,
    departTime: /^\d{1,2}:\d{2}$/.test(i?.departTime ?? "") ? i.departTime : null,
    startPct: pct(i?.startPct), chargeToPct: pct(i?.chargeToPct), reservePct: pct(i?.reservePct),
    meals: list(i?.meals, ["breakfast", "lunch", "dinner", "coffee", "snacks"]),
    diet: ["veg", "nonveg", "any"].includes(i?.diet) ? i.diet : "any",
    cuisine: str(i?.cuisine, 40),
    kids: i?.kids === true,
    avoidNetworks: list(i?.avoidNetworks), preferNetworks: list(i?.preferNetworks),
    reply: str(i?.reply, 160),
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) return json({ error: "The AI trip planner isn't switched on yet." }, 503);

  const userClient = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: "Sign in to plan with AI." }, 401);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Bad request." }, 400); }
  const mode = body?.mode === "narrate" ? "narrate" : "parse";
  const kind = mode === "narrate" ? "note" : body?.prior ? "tweak" : "plan";
  const text = String(body?.text ?? "").slice(0, 500);
  if (mode === "parse" && text.trim().length < 3) return json({ error: "Tell me where you're going." }, 400);

  const admin = createClient(url, service);
  const { data: left } = await admin.rpc("take_trip_ai", { u: user.id, k: kind });
  if (left === -1 || left == null) {
    return json({ error: kind === "plan" ? "You've used today's 5 AI trip plans. The normal planner below still works, and AI plans reset at midnight." : "That's a lot of changes for today. Try again tomorrow." }, 429);
  }

  try {
    if (mode === "parse") {
      const prompt = `You help Indian EV drivers plan road trips. Today is ${String(body?.today ?? "")} and the time is ${String(body?.now ?? "")} (India).
Read the driver's message${body?.prior ? " and apply it as a change to their current trip. Return the FULL updated trip: copy every field they didn't change from the current trip" : ""} and reply with ONLY this JSON:
{"from": place name or null if starting from their current location, "to": destination place name (city, town or landmark in India) or null,
 "date": "YYYY-MM-DD" or null, "departTime": "HH:MM" 24h or null, "startPct": battery % now or null, "chargeToPct": % to charge to at stops or null, "reservePct": lowest % they're happy to arrive with or null,
 "meals": any of ["breakfast","lunch","dinner","coffee","snacks"], "diet": "veg"|"nonveg"|"any", "cuisine": short cuisine wish or null, "kids": true/false,
 "avoidNetworks": network ids to skip, "preferNetworks": network ids they like (ids: ${NETWORKS}),
 "reply": one short friendly sentence confirming what you understood, in the same language they wrote in}
Never invent chargers, restaurants or facts.
${body?.prior ? `Current trip: ${JSON.stringify(body.prior).slice(0, 1500)}\nChange asked:` : "Message:"} ${JSON.stringify(text)}`;
      const raw = await gemini(key, prompt);
      // A change keeps everything the driver didn't mention.
      if (body?.prior && typeof body.prior === "object") for (const [k, v] of Object.entries(body.prior)) if (raw?.[k] == null && k !== "reply") raw[k] = v;
      const intent = cleanIntent(raw);
      return json({ intent, left });
    }

    // narrate: the app sends the real plan; the AI picks a food spot from each stop's list and writes short lines.
    const plan = body?.plan ?? {};
    const prompt = `You are zingd's friendly trip assistant for Indian EV drivers. Here is a trip the app already planned with real chargers and real nearby food places:
${JSON.stringify(plan).slice(0, 6000)}
Reply with ONLY this JSON:
{"headline": a short catchy title for the trip (max 6 words),
 "summary": 2 short sentences about the day, mentioning total time and stops,
 "stops": [one entry per stop, in order: {"food": the exact name of ONE place from that stop's "food" list that best fits the meal, diet, kids and charge time, or null if none fits, "line": one short sentence on what to do during the charge}],
 "tip": one practical tip for this trip}
Use only names from the lists. Don't invent places, prices, ratings or opening hours. Keep it warm and brief, in ${str(body?.lang, 20) ?? "English"}.`;
    const out = await gemini(key, prompt);
    const stops = Array.isArray(plan?.stops) ? plan.stops : [];
    const lines = (Array.isArray(out?.stops) ? out.stops : []).slice(0, stops.length).map((s: any, i: number) => {
      const names: string[] = (stops[i]?.food ?? []).map((f: any) => f?.name);
      return { food: names.includes(s?.food) ? s.food : null, line: str(s?.line, 200) };
    });
    return json({ headline: str(out?.headline, 60), summary: str(out?.summary, 400), tip: str(out?.tip, 200), stops: lines, left });
  } catch (e) {
    await admin.rpc("refund_trip_ai", { u: user.id, k: kind });
    return json({ error: e instanceof Error ? e.message : "Something went wrong." }, 500);
  }
});
