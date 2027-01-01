// Tonight's play mode (in person / online / mixed) and this person's own check-in, shared with every part of the campaign page.
import { createContext, useContext, useEffect, useState } from "react";
import { api } from "./api";
import { audio } from "./audio";

export type PlayMode = "online" | "in_person" | "mixed";
export type How = "in_person" | "online" | "away";
export interface Tonight {
  mode: PlayMode;
  /** my own check-in tonight (players only) */
  me: How | null;
  /** am I at the table in person tonight? (in person, or mixed and checked in at the table) */
  inPerson: boolean;
}
export const TonightContext = createContext<Tonight>({ mode: "online", me: null, inPerson: false });
export const useTonight = () => useContext(TonightContext);

/** Works out tonight for this person, and keeps a player's phone quiet when they're in the same room as the TV. */
export function useTonightState(campaignId: number, mode: PlayMode, isDM: boolean, changed: { what: string; at: number }): Tonight {
  const [me, setMe] = useState<How | null>(null);
  useEffect(() => {
    if (isDM || mode === "online") { setMe(null); return; }
    api.get<{ me: How | null }>(`/campaigns/${campaignId}/attendance`).then((r) => setMe(r.me)).catch(() => {});
  }, [campaignId, isDM, mode, changed.what === "attendance" ? changed.at : 0]);
  const inPerson = !isDM && (mode === "in_person" ? me !== "online" : mode === "mixed" ? me === "in_person" : false);
  useEffect(() => { audio.setRoomQuiet(inPerson); return () => audio.setRoomQuiet(false); }, [inPerson]);
  return { mode, me, inPerson };
}
