// Big moments at the table: a hero falls, a hero gets back up, a fight ends, and "it's your turn".
// Everything here is worked out in each person's own browser from what they are already allowed to see
// (player characters' hit points, the turn order), so nothing new is sent and no DM-only information is involved.
import { useEffect, useRef, useState } from "react";
import { audio, useAudio } from "./audio";
import { tokenForEntry, useOwnedCharacterIds } from "./components/CombatPanel";
import type { CampaignSocket } from "./socket";

interface Banner { id: number; kind: "fall" | "rise" | "victory" | "turn"; text: string }
const ICON = { fall: "💀", rise: "✨", victory: "🏆", turn: "⚔️" };

export function useMoments(live: CampaignSocket, campaignId: number, me: number, isDM: boolean) {
  const [banner, setBanner] = useState<Banner | null>(null);
  const owned = useOwnedCharacterIds(campaignId, me);
  const hp = useRef<Map<number, number> | null>(null);
  const turn = useRef<string | null>(null);
  const count = useRef<number | null>(null);
  const settings = useAudio().settings;
  const show = (kind: Banner["kind"], text: string) => { setBanner({ id: Date.now(), kind, text }); audio.moment(kind); };

  // heroes falling and rising (player characters' HP is public at the table)
  useEffect(() => {
    const tokens = (live.map?.tokens ?? []).filter((t) => t.characterId != null && t.hp != null);
    const prev = hp.current;
    hp.current = new Map(tokens.map((t) => [t.id, t.hp as number]));
    if (!prev || !settings.moments) return;
    for (const t of tokens) {
      const was = prev.get(t.id);
      if (was == null) continue;
      if (was > 0 && t.hp === 0) show("fall", `${t.name} is down!`);
      else if (was === 0 && (t.hp as number) > 0) show("rise", `${t.name} is back on their feet.`);
    }
  }, [live.map, settings.moments]);

  // the fight ending (turn order cleared) while somebody is still standing
  useEffect(() => {
    const n = live.initiative.entries.length;
    const was = count.current;
    count.current = n;
    if (was && was > 0 && n === 0 && settings.moments && (live.map?.tokens ?? []).some((t) => t.characterId != null && (t.hp ?? 1) > 0)) show("victory", "The fight is over. The tavern drinks to you!");
  }, [live.initiative.entries.length]);

  // "your turn" (players only: the DM runs everyone's turns anyway)
  const { turn: idx, entries, round } = live.initiative;
  const key = `${round}:${idx}:${entries[idx]?.id ?? ""}`;
  useEffect(() => {
    const was = turn.current;
    turn.current = key;
    if (was === null || was === key || isDM || !settings.turn || !live.map) return;
    const e = entries[idx];
    const t = e && !e.hidden ? tokenForEntry(e, live.map.tokens) : undefined;
    if (!t || !(t.controlledBy === me || (t.characterId != null && owned.has(t.characterId)))) return;
    show("turn", `Your turn, ${t.name}!`);
    document.body.classList.add("your-turn");
    setTimeout(() => document.body.classList.remove("your-turn"), 4000);
    try { navigator.vibrate?.(200); } catch { /* not supported */ }
    if (document.hidden) {
      const title = document.title;
      document.title = "⚔️ Your turn!";
      const back = () => { if (!document.hidden) { document.title = title; document.removeEventListener("visibilitychange", back); } };
      document.addEventListener("visibilitychange", back);
    }
  }, [key]);

  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner((b) => (b?.id === banner.id ? null : b)), 4000);
    return () => clearTimeout(t);
  }, [banner?.id]);

  return { banner, dismiss: () => setBanner(null) };
}

export function MomentBanner({ banner, dismiss }: { banner: Banner | null; dismiss: () => void }) {
  return (
    <div className="moment-slot" role="status" aria-live="polite">
      {banner && <button key={banner.id} className={`moment-banner ${banner.kind}`} onClick={dismiss}>{ICON[banner.kind]} {banner.text}</button>}
    </div>
  );
}
