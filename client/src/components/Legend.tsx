import { useEffect } from "react";
import { useLoad } from "../hooks";

interface Legend { name: string; nat20: number; biggestHit: { amount: number; with: string } | null; knockedDown: number; toasts: number; fights: number; goldEarned: number | null }

/** A hero's legend: lifetime highlights. Everything here is something the table has already seen (gold only shows for the hero's own player and the DM). */
export function LegendCard({ id, changed }: { id: number; changed?: { what: string; at: number } }) {
  const { data, reload } = useLoad<Legend>(`/characters/${id}/legend`);
  useEffect(() => { if (changed && ["fights", "loot", "characters"].includes(changed.what)) reload(); }, [changed?.at]);
  if (!data) return null;
  const empty = !data.nat20 && !data.biggestHit && !data.knockedDown && !data.toasts && !data.goldEarned;
  const tiles: { icon: string; value: string; label: string; show: boolean }[] = [
    { icon: "🔥", value: String(data.nat20), label: data.nat20 === 1 ? "natural 20" : "natural 20s", show: true },
    { icon: "💥", value: data.biggestHit ? String(data.biggestHit.amount) : "–", label: data.biggestHit ? `biggest hit${data.biggestHit.with ? ` (${data.biggestHit.with})` : ""}` : "biggest hit", show: true },
    { icon: "🪦", value: String(data.knockedDown), label: data.knockedDown === 1 ? "time knocked down" : "times knocked down", show: true },
    { icon: "🍻", value: String(data.toasts), label: data.toasts === 1 ? "toast received" : "toasts received", show: true },
    { icon: "💰", value: `${data.goldEarned ?? 0} gp`, label: "gold earned", show: data.goldEarned !== null },
  ];
  return (
    <details className="card legend-card" open={!empty}>
      <summary><b>🏅 The legend of {data.name}</b>{data.fights > 0 && <span className="muted" style={{ fontWeight: 400 }}> · {data.fights} fight{data.fights === 1 ? "" : "s"}</span>}</summary>
      <div className="legend-grid">
        {tiles.filter((t) => t.show).map((t) => (
          <div key={t.label} className="legend-tile"><span className="legend-icon" aria-hidden="true">{t.icon}</span><span className="legend-value">{t.value}</span><span className="muted legend-label">{t.label}</span></div>
        ))}
      </div>
      {empty && <p className="muted" style={{ margin: "6px 0 0" }}>The legend is still unwritten. Roll a natural 20, land a big hit or earn a toast and it will start to fill in.</p>}
    </details>
  );
}
