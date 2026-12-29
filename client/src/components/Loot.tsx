import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { go, useLoad, useStatus } from "../hooks";
import type { Campaign } from "../pages/Campaign";
import { COINS, cleanCoins, describeCoins, hasCoins, splitCoins, type Coins } from "../../../shared/loot";

interface LogRow { id: number; batch: number; kind: "award" | "spend"; characterId: number; characterName: string; coins: Coins; items: { name: string; qty: number }[]; note: string; createdAt: string }
const when = (s: string) => s.slice(0, 10);
const rowText = (r: LogRow) => [hasCoins(r.coins) ? describeCoins(r.coins) : "", ...r.items.map((i) => (i.qty > 1 ? `${i.qty}× ${i.name}` : i.name))].filter(Boolean).join(" and ") || "nothing";
const COIN_NAME: Record<string, string> = { pp: "Platinum", gp: "Gold", ep: "Electrum", sp: "Silver", cp: "Copper" };

/** DM: hand out treasure, split coins fairly, and see what everyone is carrying. */
export function LootTab({ campaign, changed }: { campaign: Campaign; changed: { what: string; at: number } }) {
  const { toast } = useStatus();
  const { data, reload } = useLoad<{ party: { id: number; name: string; player: string; purse: Coins; purseGp: number; earnedGp: number; spentGp: number }[]; log: LogRow[] }>(`/campaigns/${campaign.id}/loot`);
  useEffect(() => { if (changed.what === "loot" || changed.what === "characters") reload(); }, [changed.at]);
  const [coins, setCoins] = useState<Record<string, string>>({});
  const [who, setWho] = useState<number[] | null>(null); // null = everyone
  const [items, setItems] = useState<{ name: string; qty: string; to: string }[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const party = data?.party ?? [];
  const sharing = who ?? party.map((p) => p.id);
  const pile = cleanCoins(coins);
  const shares = useMemo(() => (hasCoins(pile) && sharing.length ? splitCoins(pile, sharing.length) : []), [JSON.stringify(pile), sharing.join(",")]);
  if (!data) return <div className="page muted">Loading...</div>;

  const give = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/campaigns/${campaign.id}/loot`, { coins: pile, recipients: sharing, items: items.filter((i) => i.name.trim()).map((i) => ({ name: i.name, qty: Number(i.qty) || 1, to: i.to ? Number(i.to) : undefined })), note });
      toast(`Handed out! ${r.shares.length} character${r.shares.length === 1 ? "" : "s"} updated. Each player was told privately.`);
      setCoins({}); setItems([]); setNote(""); reload();
    } catch (e) { toast((e as Error).message); }
    setBusy(false);
  };
  const toggle = (id: number) => setWho((w) => { const cur = w ?? party.map((p) => p.id); return cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]; });
  const batches = [...new Set(data.log.map((r) => r.batch))];

  return (
    <div className="page">
      <h2>💰 Loot & gold</h2>
      <p className="muted" style={{ marginTop: 0 }}>Hand out treasure and it lands on the character sheets right away. Each player sees only their own character's treasure; you see everyone's.</p>

      {!party.length && <div className="notice">No approved characters yet. Approve some in the 🧝 Party → ✅ Approvals first.</div>}

      <div className="card">
        <b>Found treasure</b>
        <div className="row top" style={{ margin: "6px 0", flexWrap: "wrap" }}>
          {COINS.map((k) => <label key={k} className="coin">{COIN_NAME[k]}<input type="number" min={0} inputMode="numeric" value={coins[k] ?? ""} onChange={(e) => setCoins({ ...coins, [k]: e.target.value })} placeholder="0" /></label>)}
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
          <b style={{ fontSize: 13 }}>Share the coins between:</b>
          {party.map((p) => <label key={p.id} className="row pill" style={{ gap: 4 }}><input type="checkbox" checked={sharing.includes(p.id)} onChange={() => toggle(p.id)} /> {p.name}</label>)}
        </div>
        {shares.length > 0 && (
          <div className="notice" style={{ fontSize: 13 }}>
            Each share: {sharing.map((id, i) => <span key={id} style={{ marginRight: 10 }}><b>{party.find((p) => p.id === id)?.name}</b> {describeCoins(shares[i])}</span>)}
            <div className="muted">Odd coins are changed into smaller ones so nobody is shortchanged.</div>
          </div>
        )}

        <b style={{ fontSize: 14 }}>Items</b>
        {items.map((it, i) => (
          <div key={i} className="row" style={{ margin: "4px 0", flexWrap: "wrap" }}>
            <input className="grow" value={it.name} placeholder="Potion of healing" aria-label="Item name" onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <input type="number" min={1} style={{ width: 64 }} value={it.qty} aria-label="How many" onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
            <select value={it.to} aria-label="Who gets it" style={{ width: "auto" }} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))}>
              <option value="">Who gets it?</option>
              {party.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <button className="small danger" aria-label="Remove item" onClick={() => setItems(items.filter((_, j) => j !== i))}>✕</button>
          </div>
        ))}
        <button className="small" onClick={() => setItems([...items, { name: "", qty: "1", to: party[0] ? String(party[0].id) : "" }])}>+ Add an item</button>
        <label style={{ marginTop: 8 }}>Where was it found? (optional, players see this)<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Goblin cave hoard" maxLength={200} /></label>
        <button className="primary" disabled={busy || (!hasCoins(pile) && !items.some((i) => i.name.trim()))} onClick={give}>💰 Hand it out</button>
      </div>

      <h3>What the party is carrying</h3>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="loot-table">
          <thead><tr><th>Hero</th><th>Purse</th><th title="Total treasure received, in gold">Earned</th><th title="Total spent, in gold">Spent</th></tr></thead>
          <tbody>
            {party.map((p) => (
              <tr key={p.id}>
                <td><button className="link" onClick={() => go(`c/${campaign.id}/characters/${p.id}`)}>{p.name}</button><div className="muted" style={{ fontSize: 12 }}>{p.player}</div></td>
                <td>{describeCoins(p.purse)} <span className="muted">(≈{p.purseGp} gp)</span></td>
                <td>{p.earnedGp} gp</td><td>{p.spentGp} gp</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>History</h3>
      {!data.log.length && <p className="muted">No treasure handed out yet.</p>}
      {batches.map((b) => {
        const rows = data.log.filter((r) => r.batch === b);
        if (b === 0) return rows.map((r) => <div key={r.id} className="muted" style={{ fontSize: 13, padding: "2px 0" }}>🛒 {when(r.createdAt)} · {r.characterName} spent {rowText(r)}{r.note ? ` (${r.note})` : ""}</div>);
        return (
          <div key={b} className="card" style={{ padding: 10 }}>
            <b>💰 {when(rows[0].createdAt)}</b>{rows[0].note && <span className="muted"> · {rows[0].note}</span>}
            {rows.map((r) => <div key={r.id} style={{ fontSize: 14 }}>{r.characterName}: {rowText(r)}</div>)}
          </div>
        );
      })}
    </div>
  );
}

/** On a character sheet: the treasure this character has received and spent. Only the player and the DM ever get this. */
export function TreasureCard({ id, name, changed }: { id: number; name: string; changed?: { what: string; at: number } }) {
  const { toast } = useStatus();
  const { data, reload, error } = useLoad<{ log: LogRow[]; earnedGp: number; spentGp: number }>(`/characters/${id}/loot`, [id]);
  const [open, setOpen] = useState(false);
  const [spend, setSpend] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  useEffect(() => { if (changed?.what === "loot" || changed?.what === "characters") reload(); }, [changed?.at]);
  if (error || !data) return null;
  const doSpend = async () => {
    try { await api.post(`/characters/${id}/spend`, { coins: cleanCoins(spend), note }); setSpend({}); setNote(""); reload(); toast("Written down. Your purse is updated."); }
    catch (e) { toast((e as Error).message); }
  };
  return (
    <div className="card">
      <button type="button" className="link" style={{ textDecoration: "none", color: "var(--text)", fontWeight: 700 }} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "▾" : "▸"} 💰 Treasure & spending {data.log.length > 0 && <span className="badge">{data.log.length}</span>}
      </button>
      <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>Received {data.earnedGp} gp worth · spent {data.spentGp} gp. Only you and the DM see this.</span>
      {open && (
        <div style={{ marginTop: 8 }}>
          <div className="row top" style={{ flexWrap: "wrap" }}>
            {COINS.map((k) => <label key={k} className="coin">{k.toUpperCase()}<input type="number" min={0} inputMode="numeric" value={spend[k] ?? ""} placeholder="0" onChange={(e) => setSpend({ ...spend, [k]: e.target.value })} /></label>)}
            <label className="grow">Spent on (optional)<input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Room at the inn" /></label>
            <button disabled={!hasCoins(cleanCoins(spend))} onClick={doSpend}>🛒 Spent</button>
          </div>
          <p className="muted" style={{ fontSize: 12, margin: "4px 0 8px" }}>Every purchase is written in this list, so the DM can always see it. Silver and copper are changed for you.</p>
          {!data.log.length && <p className="muted">Nothing yet. When the DM hands out treasure, it appears here.</p>}
          {data.log.map((r) => <div key={r.id} style={{ fontSize: 14, padding: "2px 0" }}>{r.kind === "award" ? "💰" : "🛒"} <span className="muted">{when(r.createdAt)}</span> · {r.kind === "award" ? `${name} received` : "Spent"} {rowText(r)}{r.note ? <span className="muted"> ({r.note})</span> : null}</div>)}
        </div>
      )}
    </div>
  );
}
