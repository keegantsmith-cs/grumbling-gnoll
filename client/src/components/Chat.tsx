import { useEffect, useRef, useState } from "react";
import type { CampaignSocket, ChatMsg } from "../socket";
import type { Campaign } from "../pages/Campaign";
import { Markdown } from "./Markdown";
import { useStatus } from "../hooks";
import { diceSettings } from "./DiceTray";
import { api } from "../api";
import { ToastButton, ToastPicker } from "./Toasts";

const DICE = ["d4", "d6", "d8", "d10", "d12", "d20", "d100"];

export function ChatPanel({ campaign, live }: { campaign: Campaign; live: CampaignSocket }) {
  const { status } = useStatus();
  const [text, setText] = useState("");
  const [secret, setSecret] = useState(false);
  const [anim, setAnim] = useState(diceSettings.animation);
  const [sound, setSound] = useState(diceSettings.sound);
  const logRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [live.chat.length]);

  function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    live.socket?.emit("chat", text);
    setText("");
  }
  const roll = (expr: string, label = "") => live.socket?.emit("roll", campaign.isDM ? { expr, label, public: secret } : { expr, label, secret });

  return (
    <>
      <div className="chat-log" ref={logRef}>
        {live.chat.length === 0 && <p className="muted">No messages yet. Click a die below to roll, or type <code>/r 1d20+3</code> in the message box.</p>}
        {live.chat.map((m) => <Message key={m.id} m={m} live={live} isDM={campaign.isDM} campaignId={campaign.id} />)}
      </div>
      <div className="dice-bar" role="group" aria-label="Quick dice">
        {DICE.map((d) => <button key={d} onClick={() => roll(`1${d}`)} aria-label={`Roll ${d}`}>{d}</button>)}
        <button onClick={() => roll("2d20kh1", "advantage")} title="Roll a d20 with advantage">Adv</button>
        <button onClick={() => roll("2d20kl1", "disadvantage")} title="Roll a d20 with disadvantage">Dis</button>
        <span className="dice-opts">
          <ToastPicker campaign={campaign} me={status.user!.id} />
          {campaign.isDM ? (
            <label className="inline" style={{ fontSize: 13, margin: 0 }} title="Your rolls are hidden from players unless you tick this">
              <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} /> Show players
            </label>
          ) : (
            <label className="inline" style={{ fontSize: 13, margin: 0 }} title="Only you and the DM see the roll">
              <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} /> Secret roll
            </label>
          )}
          <button title={anim ? "Turn off dice animation" : "Turn on dice animation"} aria-label="Dice animation" aria-pressed={anim} style={{ opacity: anim ? 1 : 0.5 }} onClick={() => { diceSettings.animation = !anim; setAnim(!anim); }}>✨</button>
          <button title={sound ? "Mute dice sound" : "Turn on dice sound"} aria-label="Dice sound" aria-pressed={sound} style={{ opacity: anim && sound ? 1 : 0.5 }} onClick={() => { diceSettings.sound = !sound; setSound(!sound); }}>{sound ? "🔊" : "🔇"}</button>
        </span>
      </div>
      <form className="chat-input" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} aria-label="Message"
          title={campaign.isDM ? "/r 1d20 rolls hidden from players · /pr 1d20 shows them · /w name message whispers" : "/r 2d6+3 sword rolls dice · /w name message whispers"}
          placeholder={campaign.isDM ? "Say something, or /r 1d20" : "Say something, or /r 2d6+3"} />
        <button className="primary">Send</button>
      </form>
    </>
  );
}

function Message({ m, live, isDM, campaignId }: { m: ChatMsg; live: CampaignSocket; isDM: boolean; campaignId: number }) {
  const { status, toast } = useStatus();
  const whisper = m.whisperTo != null;
  const cls = `chat-msg${whisper ? " whisper" : ""}${m.kind === "share" ? " share" : ""}`;
  const time = new Date(m.createdAt.replace(" ", "T") + "Z").toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const header = (
    <div className="who">
      {m.name}
      {/* raise a mug to whoever said or rolled this */}
      {m.userId != null && m.userId !== status.user?.id && !whisper && m.kind !== "bard" && <ToastButton className="link journal-save" campaignId={campaignId} toUserId={m.userId} name={m.name} />}
      {/* players can keep any message (an NPC conversation, a handout) in their character's journal */}
      {!isDM && m.kind !== "roll" && <button type="button" className="link journal-save" title="Keep this in my character's journal" aria-label="Save to my character's journal"
        onClick={() => api.post(`/campaigns/${campaignId}/journal-from-chat`, { messageId: m.id }).then((r: any) => toast(`Saved to ${r.characterName}'s journal`)).catch((e) => toast((e as Error).message))}>📖</button>}
      {" "}{whisper && <span className="muted">{m.whisperTo === m.userId ? "🔒 hidden from players" : m.userId === status.user?.id || (m.body.toName && m.whisperTo !== status.user?.id) ? `→ ${m.body.toName ?? "DM"} (private)` : "(private)"}</span>} <span className="muted" style={{ float: "right", fontWeight: 400 }}>{time}</span>
    </div>
  );
  if (m.kind === "roll") {
    return (
      <div className={cls}>
        {header}
        <div className="row">
          <span className={`roll-total${m.body.crit === "success" ? " crit" : m.body.crit === "fail" ? " fumble" : ""}`}>{m.body.total}</span>
          <span className="grow">
            {m.body.label && <b>{m.body.label} </b>}
            <span className="muted">{m.body.expression}</span>
            <div className="muted" style={{ fontSize: 12 }}><Markdown text={m.body.detail} /></div>
          </span>
        </div>
        {m.body.combat && <CombatBadge c={m.body.combat} />}
        {isDM && m.body.combat?.apply && <ApplyBar c={m.body.combat} msgId={m.id} live={live} toast={toast} />}
        {m.body.combat?.applied && <div className="muted" style={{ fontSize: 12 }}>✔ Damage applied</div>}
        {m.body.crit === "success" && <div style={{ color: "#8fe07a", fontSize: 12 }}>Natural 20!</div>}
        {m.body.crit === "fail" && <div style={{ color: "#ff7a63", fontSize: 12 }}>Natural 1...</div>}
      </div>
    );
  }
  if (m.kind === "arrival") return <div className="chat-msg arrival">{String(m.body.text).startsWith("📌") ? "" : "🚪 "}{m.body.text}</div>;
  if (m.kind === "bard") {
    return <div className="chat-msg bard"><div className="who">🎻 The Bard</div><div style={{ whiteSpace: "pre-wrap", fontStyle: "italic" }}>{m.body.text}</div></div>;
  }
  if (m.kind === "share") {
    return (
      <div className={cls}>
        {header}
        {m.body.title && <b>{m.body.title}</b>}
        <Markdown text={m.body.text} />
      </div>
    );
  }
  return <div className={cls}>{header}<div style={{ whiteSpace: "pre-wrap" }}>{m.body.text}</div></div>;
}

/** The hit / miss / success line under a combat roll in the chat. */
function CombatBadge({ c }: { c: any }) {
  if (c.kind === "attack") {
    const o = c.outcome as string;
    const text = o === "crit" ? "💥 Critical hit!" : o === "hit" ? "✔ Hit" : o === "miss" ? "✘ Miss" : o === "fumble" ? "✘ Natural 1: miss" : "";
    if (!text) return null;
    return <div className={`combat-badge ${o === "crit" ? "crit" : o === "hit" ? "good" : "bad"}`}>{text}{c.target ? ` → ${c.target.name}` : ""}{c.ac != null ? ` (AC ${c.ac})` : ""}</div>;
  }
  if ((c.kind === "save" || c.kind === "check" || c.kind === "skill") && c.dc != null) return <div className={`combat-badge ${c.success ? "good" : "bad"}`}>{c.success ? "✔ Success" : "✘ Failure"} vs DC {c.dc}</div>;
  if (c.kind === "saveall") {
    return (
      <div className="combat-badge">
        {c.rows.map((r: any) => <div key={r.id}>{r.success ? "✔" : "✘"} {r.name}: {r.total != null ? `${r.total} vs ` : "vs "}DC {c.dc} {r.success ? (c.half ? "(half damage)" : "(no effect)") : ""}</div>)}
      </div>
    );
  }
  if (c.kind === "damage" && c.targets?.length) return <div className="combat-badge">→ {c.targets.map((t: any) => t.name).join(", ")}</div>;
  return null;
}

/** The DM's one-click "apply this damage" under an attack, damage roll or breath weapon. */
function ApplyBar({ c, msgId, live, toast }: { c: any; msgId: number; live: CampaignSocket; toast: (m: string) => void }) {
  if (c.applied) return null;
  const a = c.apply as { tokenIds: number[]; parts: { amount: number; type: string }[]; magical?: boolean; crit?: boolean; source?: string; halfFor?: number[]; noneFor?: number[]; attackerId?: number; action?: string };
  const names = new Map<number, string>((live.map?.tokens ?? []).map((t) => [t.id, t.name]));
  const send = (half: boolean) => {
    const targets = a.tokenIds.filter((id) => !(a.noneFor ?? []).includes(id)).map((id) => ({ tokenId: id, parts: a.parts, magical: a.magical, crit: a.crit && !half, source: a.source, half: half || (a.halfFor ?? []).includes(id), attackerId: a.attackerId, action: a.action }));
    live.socket?.emit("combat:apply", { msgId, targets }, (r: any) => {
      if (r?.error) return toast(r.error);
      toast((r.results as any[]).map((x) => `${x.name}: −${x.dealt} → ${x.hp}/${x.max}${x.dead ? " dead" : x.dropped ? " down" : ""}`).join(" · "));
    });
  };
  const total = a.parts.reduce((n, p) => n + p.amount, 0);
  const saves = c.kind === "saveall";
  return (
    <div className="row" style={{ gap: 4, marginTop: 4, flexWrap: "wrap" }}>
      <button className="small danger" onClick={() => send(false)} title="Resistance, vulnerability and immunity from the stat block are worked out for you">💥 Apply {total}{a.parts.length === 1 && a.parts[0].type ? ` ${a.parts[0].type}` : ""} to {a.tokenIds.map((id) => names.get(id) ?? "?").join(", ")}{saves ? " (saves counted)" : ""}</button>
      {!saves && <button className="small" onClick={() => send(true)} title="They made their save">½ half</button>}
    </div>
  );
}
