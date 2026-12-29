import { useState } from "react";
import { go } from "../hooks";
import type { Campaign } from "./Campaign";

/** First-timer help: a short guide for players and a one-page quick-start for the DM. */
export function Help({ campaign }: { campaign: Campaign }) {
  const dm = campaign.isDM;
  const [who, setWho] = useState<"player" | "dm">(dm ? "dm" : "player");
  return (
    <div className="help">
      <div className="row" style={{ alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <h1 className="grow" style={{ margin: 0 }}>{who === "dm" ? "Running a session: DM quick-start" : "How to play here"}</h1>
        {dm && (
          <span className="row" style={{ gap: 6 }}>
            <button className={who === "dm" ? "primary small" : "small"} onClick={() => setWho("dm")}>For the DM</button>
            <button className={who === "player" ? "primary small" : "small"} onClick={() => setWho("player")}>What players see</button>
          </span>
        )}
      </div>
      {who === "player" ? <PlayerGuide dm={dm} /> : <DMGuide id={campaign.id} />}
    </div>
  );
}

function PlayerGuide({ dm }: { dm: boolean }) {
  return (
    <>
      <p className="muted">A one-minute guide. Nothing here can break anything, so poke around. {dm && "This is what you can send to a player who asks \"how does this work?\""}</p>

      <section className="card">
        <h2>1. Logging in</h2>
        <ul>
          <li>The first time, open the <b>invite link</b> your DM sent. Pick a username and a password, then press <b>Join the table</b>.</li>
          <li>Next time, go to the same website address and press <b>Log in</b>. Your browser can remember the password for you.</li>
          <li>Forgot your password? Ask your DM; they can reset it in a few seconds.</li>
          <li>The small light at the top shows <b>🟢 online</b>. If it says <b>🔴 reconnecting</b>, just wait a moment; the page reconnects by itself.</li>
        </ul>
      </section>

      <section className="card">
        <h2>2. Your character</h2>
        <ul>
          <li>Open the <b>🧝 Characters</b> tab and press <b>+ New character</b>. The step-by-step maker walks you through it, or choose a blank sheet and fill it in yourself.</li>
          <li>New characters and changes to your sheet go to the DM for <b>approval</b>. You'll see them appear once approved.</li>
          <li>Things that change during play (<b>hit points, spell slots, your portrait</b>) save straight away. No approval needed.</li>
          <li>On the <b>🎲 Table</b>, press <b>+ My token</b> to put your character on the map.</li>
        </ul>
      </section>

      <section className="card">
        <h2>3. Moving around the table</h2>
        <ul>
          <li><b>Drag your token</b> to move it. The DM decides what's on the map and what's hidden in the fog.</li>
          <li><b>Right-click</b> (mouse) or <b>hold a finger down</b> (tablet or phone) on the map or a token for a menu: roll initiative, ping a spot so everyone looks there, or open a token's details.</li>
          <li>Use the <b>+</b> and <b>−</b> buttons, or pinch with two fingers, to zoom the map.</li>
          <li>On a phone, the map is small. Zoom in to tap tokens, then use the tabs under the map for chat and combat.</li>
        </ul>
      </section>

      <section className="card">
        <h2>4. Rolling dice</h2>
        <ul>
          <li><b>On your sheet:</b> click an ability, skill, saving throw or attack and the site rolls it with all your bonuses added. Everyone sees the result in the chat.</li>
          <li><b>In the chat:</b> type <code>/r 2d6+3</code> and press Enter. Or click a die (d20, d6…) in the row under the chat. <b>Adv</b> and <b>Dis</b> roll with advantage or disadvantage.</li>
          <li><b>Secret roll:</b> tick <b>Secret roll</b> (or type <code>/gmr 1d20</code>) and only the DM sees it.</li>
          <li><b>Prefer your real dice?</b> In the Combat tab tick <b>✍ My own dice</b>. The site asks what your d20 showed and works out hit or miss for you.</li>
        </ul>
      </section>

      <section className="card">
        <h2>5. Whispers (private messages)</h2>
        <ul>
          <li>Type <code>/w Sam I'll distract the guard</code> to whisper to a player, or <code>/w dm I check the door for traps</code> to whisper to the DM.</li>
          <li>Use <code>/w "Sam Smith" message</code> when the name has a space in it.</li>
          <li>Other players can't see your whispers. <b>The DM can.</b> Whispers are for secrets from the other characters.</li>
        </ul>
      </section>

      <section className="card">
        <h2>6. The Combat tab (best on a tablet or laptop)</h2>
        <p className="muted" style={{ marginTop: 0 }}>Next to the chat you'll see <b>Chat &amp; dice</b>, <b>Initiative</b>, <b>⚔ Combat</b> and <b>📊 Stats</b>.</p>
        <ul>
          <li><b>Initiative</b> shows whose turn it is. When it's your turn, the Combat tab opens by itself.</li>
          <li>In <b>⚔ Combat</b>, pick a target, then press <b>🎲 Attack</b>. <b>⚡ Both</b> rolls the attack and the damage together.</li>
          <li>Casting a spell uses up a spell slot for you. Choose a higher slot if you want to.</li>
          <li><b>💚 Heal</b> and <b>🛡 Temp HP</b> work on you and on your friends.</li>
          <li>At 0 HP you'll see <b>🎲 Roll death save</b>.</li>
          <li>You'll see monsters as <b>healthy, bloodied</b> or <b>near death</b>. The DM keeps their exact numbers secret.</li>
          <li><b>📊 Stats</b> shows each fight's damage and knockouts once the DM shares them.</li>
        </ul>
      </section>

      <p className="muted">Stuck? Ask in the chat or tell your DM. Nobody minds.</p>
    </>
  );
}

function DMGuide({ id }: { id: number }) {
  const to = (tab: string) => <a href={`#/c/${id}/${tab}`} onClick={(e) => { e.preventDefault(); go(`c/${id}/${tab}`); }}>{tab === "approvals" ? "🧝 Party → Approvals" : tab === "maps" ? "📚 Prep → Maps" : tab === "settings" ? "⚙️ Settings" : tab}</a>;
  return (
    <>
      <p className="muted">One page. Do the <b>Before</b> steps a day or two ahead, and open the table half an hour early.</p>

      <section className="card">
        <h2>Where things are</h2>
        <ul>
          <li><b>🎲 Table</b> and <b>🧭 Tonight</b>: game night.</li>
          <li><b>🧝 Party</b>: Characters, Approvals, Companions and Loot.</li>
          <li><b>📚 Prep</b>: Adventures, Maps, Handouts and Ambience.</li>
          <li><b>📖 Compendium</b> (and Convert editions), <b>🧙 AI Assistant</b>, and <b>🕰️ History</b> (with the Notice board).</li>
          <li><b>⚙️</b> on the right is Settings; <b>❓</b> is this guide.</li>
        </ul>
      </section>

      <section className="card">
        <h2>Before the session</h2>
        <ol>
          <li><b>Players are in.</b> On the Home page, under <b>Invite players</b>, send each player an invite. Ask them to make their character before game night.</li>
          <li><b>Approve characters</b> in {to("approvals")}. Send one back with a note if something looks off.</li>
          <li><b>Pick a map.</b> In {to("maps")}, upload an image or press <b>🎲 Random dungeon/cave</b>, then press <b>Show to players</b>. Turn on <b>Fog of war</b> if you want to reveal it bit by bit.</li>
          <li><b>Set the date.</b> In {to("settings")}, set your next session so Discord reminders go out (optional).</li>
          <li><b>Download a backup</b> (Account → Backups) so nothing is ever lost.</li>
        </ol>
      </section>

      <section className="card">
        <h2>Running the session</h2>
        <ol>
          <li><b>Open the 🎲 Table.</b> Players' tokens appear when they press <b>+ My token</b>. You can add or move any token.</li>
          <li><b>Reveal the map</b> with the Fog tools (🖌️ Reveal, ▭ Reveal area). Players never see what's still in the fog, and hidden tokens and notes stay yours.</li>
          <li><b>Add monsters:</b> <b>⚔️ Encounter</b> builds a fight from the SRD monsters, or right-click the map to add one. The Compendium holds your own monsters.</li>
          <li><b>Start a fight:</b> roll initiative from the right-click menu or the Initiative tab. Press <b>Next turn ▶</b> to move on. Monsters at 0 HP are skipped.</li>
          <li><b>Attacks:</b> in the <b>⚔ Combat</b> tab pick the monster (the <b>Acting</b> box), choose a target and press <b>🎲 Attack</b>. Tick <b>✍ My own dice</b> to type in what your real dice show. Players see what happened but never your dice, monster AC or monster HP.</li>
          <li><b>Whisper or roll in secret:</b> <code>/w name message</code> whispers, <code>/r 1d20</code> is a roll only you see, <code>/pr 1d20</code> shows it to everyone.</li>
          <li><b>Narrate:</b> after a big moment, <b>📖 Narrate</b> writes a few vivid sentences. You read it first, then post it or keep it private. (Needs the AI key.)</li>
        </ol>
      </section>

      <section className="card">
        <h2>After the fight and after the session</h2>
        <ol>
          <li>In <b>📊 Stats</b> press <b>End encounter</b> to close the numbers, then <b>📣 Share with players</b> if you want them to see damage and knockouts. Then press <b>End combat</b> in the Initiative tab to clear the turn order.</li>
          <li>Write a <b>session recap</b> (🧙 AI Assistant → Session recaps). The AI writes a "previously on…" for players and private notes for you. Read it before sharing.</li>
          <li>Download a backup again. Nightly backups also happen on their own.</li>
        </ol>
      </section>

      <section className="card">
        <h2>If something goes wrong</h2>
        <ul>
          <li><b>A page looks stuck?</b> Press Ctrl+Shift+R (or pull down to refresh on a tablet). Your game is saved on the server.</li>
          <li><b>The site is down?</b> It restarts itself within seconds. If it's still down after a few minutes, use Discord for chat and real dice, and run <code>bash /opt/grumbling-gnoll/deploy/update.sh</code> on the server.</li>
          <li><b>AI says something went wrong?</b> The rest of the site still works. Check Account → AI settings for your key and monthly limit.</li>
          <li><b>Disk full message?</b> Delete old backups or uploaded maps you don't use.</li>
        </ul>
      </section>
    </>
  );
}
