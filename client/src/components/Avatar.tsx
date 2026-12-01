import { useEffect, useState } from "react";
import { initialsOf } from "../../../shared/initials";

/** A small round portrait. With no picture (or a picture that won't load) it shows the initials instead. */
export function Avatar({ url, name, size = 48 }: { url?: string; name: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  const common = { width: size, height: size, borderRadius: "50%", flex: "none" as const };
  if (url && !broken) {
    return <img src={url} alt="" loading="lazy" decoding="async" width={size} height={size} onError={() => setBroken(true)}
      style={{ ...common, objectFit: "cover", border: "2px solid var(--gold)", background: "#0006", display: "block" }} />;
  }
  return (
    <div aria-hidden="true" style={{ ...common, display: "grid", placeItems: "center", border: "2px solid var(--line)", background: "#ffffff10", color: "var(--gold)", fontFamily: "Cinzel, serif", fontWeight: 700, fontSize: Math.round(size * 0.36) }}>
      {initialsOf(name)}
    </div>
  );
}
