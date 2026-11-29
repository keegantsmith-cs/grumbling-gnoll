import { useState } from "react";
import { go, useStatus } from "../hooks";
import type { Campaign } from "../pages/Campaign";

/** A small, dismissible welcome strip the first time someone opens a campaign. Remembered per person in this browser. */
export function HelpBanner({ campaign }: { campaign: Campaign }) {
  const { status } = useStatus();
  const key = `gnoll-help-seen-${status.user?.id ?? 0}`;
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(key) === "1"; } catch { return false; } });
  if (hidden) return null;
  const dismiss = () => { setHidden(true); try { localStorage.setItem(key, "1"); } catch { /* private window: it will just show again next time */ } };
  return (
    <div className="notice help-banner" role="region" aria-label="Welcome">
      <span className="grow">
        {campaign.isDM
          ? <>👋 <span className="hide-phone">Running your first session? </span>The <b>DM quick-start</b> is one page.</>
          : <>👋 New here? The <b>How to play</b> guide<span className="hide-phone"> takes one minute</span><span className="hide-phone">: logging in, your sheet, rolling dice, whispers and the Combat tab</span>.</>}
      </span>
      <button className="small primary" onClick={() => { dismiss(); go(`c/${campaign.id}/help`); }}>Show me</button>
      <button className="small" onClick={dismiss} aria-label="Dismiss">Got it</button>
    </div>
  );
}
