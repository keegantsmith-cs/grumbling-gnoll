# Before game night (December 15): final checklist

A short list of what only you can check: with your real API key, and on a real phone and tablet. Everything else has been tested by computer (296 automated checks, several full pretend game nights in a browser, and a pretend table of 10 people). Do this a week ahead so there's time to fix surprises, and tell me anything odd.

## 1. Update the site (2 minutes)
```bash
bash /opt/grumbling-gnoll/deploy/update.sh
```
Then hard-refresh the site (Ctrl+Shift+R) and log in. To confirm the self-repair is on (it restarts the site 3 seconds after a crash, and a check every minute restarts it if it freezes), run these on the server. The first should say `active (running)`; the second should say "No such file" or show only a few old lines:
```bash
systemctl status grumbling-gnoll
cat /var/log/grumbling-gnoll-health.log
```
If that log says the disk is nearly full, delete old backups (`/var/backups/grumbling-gnoll`) or unused maps.

## 1b. Server safety (once, 15 minutes, not on game day)
Follow **docs/server-safety.md** one block at a time: automatic security updates, blocking SSH guessing, a memory limit and sandbox for the site, web security headers, private backup files, and (optional) SSH keys only. Afterwards `bash /opt/grumbling-gnoll/deploy/harden.sh status` should show every line `[on]`. If it says the server wants a restart, run `reboot` on a quiet day, then check the site comes back.

**Done on the droplet (5 Dec):** automatic updates, SSH guess-blocking, memory limit and sandbox, HTTPS security headers and the locked-down `.env` are all `[on]`; the site listens only on 127.0.0.1:3000 and answers over HTTPS with the security headers. Still to do:
- [ ] `reboot` on a quiet day (a new kernel is waiting), then open the site and check it comes back by itself.
- [ ] Optional, last: `harden.sh ssh` (SSH keys only). First open a second terminal and prove your SSH key login works, or you could lock yourself out.

## 1c. Two things to know from the security review
- [x] **Only you (the admin) can create campaigns now.** Players who sign up with an invite can join campaigns but don't see the "+ New campaign" button, and the server refuses it too. Campaigns that already exist keep their DMs. A DM who isn't you sees only their own campaign's AI request count in the Assistant, never the server-wide spending. Keep your monthly limit in **Account → AI settings** at a number you're happy with.
- [ ] **Port 3000 is now closed to the outside by the site itself, too.** After `deploy/update.sh` the site only listens on the server's private loopback address (127.0.0.1), so only Caddy can reach it, even if a firewall rule were wrong. Still never open port 3000 in the DigitalOcean firewall (only 22, 80 and 443). After updating, open the site in your browser and check the table loads; that proves Caddy still reaches it. To undo: add the line `Environment=HOST=0.0.0.0` to the service (`sudo systemctl edit grumbling-gnoll`), then `sudo systemctl restart grumbling-gnoll`.

## 2. With your real API key (about 30 minutes)
None of these were run against the real AI. Note the cost shown in **Account → AI settings** after each, and make sure your monthly limit is one you like.
- [ ] **AI Assistant:** ask for an NPC, a rules question and a scene. Try Share, Save NPC, Save as note.
- [ ] **AI character maker:** make a level-1 character, press "Try again" once, then "Create & send to DM". It should appear in Approvals.
- [ ] **A map:** upload an image, press Enrich, check the room key and markers. As a test player, confirm markers stay hidden until you reveal them.
- [ ] **An adventure PDF** (a few pages) and **Convert editions** (a few pages of a book you own).
- [ ] **Combat → Narrate** after a hit in a quick fight. Read it before posting.
- [ ] **Session recap** (🧙 AI Assistant → Session recaps): it should mention your fights and contain no DM secrets. Press **Share with players**; each player should get a "Previously on…" card once.
- [ ] **🎻 The Bard's line:** tick "The Bard's line" in campaign Settings (it's off by default). In a practice fight, roll a natural 20, let a hero drop to 0 HP, and finish the fight with someone standing. Each should get one short line in chat. Tell me if the style isn't to your taste and I'll tune it. It never hears monster names or your notes.
- [ ] **🔦 Spotlight → 💡 Idea for this spot:** try it with a real map and a hero standing in a described area. Only you see it.
- [ ] **AI-made NPCs have a "Secret" line.** When you tick "Players can see", players now see the NPC without the Secret line (you still see it). Check once with a test player.
- [ ] If an AI button ever says the account is out of credit, add credit at console.anthropic.com. The rest of the site keeps working.

## 3. On a real tablet or iPad
- [ ] Log in as a test player, open the table, drag a token, **hold a finger** on the map and on a token (menu opens), pinch and zoom.
- [ ] Open a character sheet and roll from it. In **⚔ Combat** press 🎲 Attack, then **✍ My own dice** and type a d20 with the on-screen keyboard: buttons must stay visible above the keyboard.

## 4. On a real phone (iPhone or Android; ask a player)
- [ ] The map opens zoomed on their token. **Tap** a token (details open); **hold** (only the menu opens). Drag a token with a thumb; pinch with two fingers; dragging the background pans.
- [ ] Open the chat and type: the page should shrink above the keyboard. (On a phone the chat area is fairly short because the map takes most of the screen. Tell me if that bothers you.)
- [ ] Swipe the tab row and the row of dice; roll a d20; open ❓ **How to play**.
- [ ] Check the **Characters** tab: pictures (or initials) show next to names and tapping opens the sheet.

## 5. Sound, on a real phone or tablet (the part an emulator can't test)
- [ ] **🎵 Ambience (DM tab):** upload one of your own songs (mp3 is best), give it a scene (Tavern), press the scene button; upload a short effect and press it. Only upload audio you own or may use.
- [ ] As a test player: nothing plays until they tap the page (a hint says so; on a phone it may sit close to the sound button, which is only cosmetic). Then the music is audible and the player's **🎶** Music, Effects and Mute work. A player who joins late hears the music after one tap. **⏹ Stop the music** works.
- [ ] Your-turn chime and glow, fall / back-on-feet / victory sounds, scene-card gong, break-time chime. Mute silences sounds but banners still show.

## 6. One full practice night with a friend (about 30 minutes)
Do it once end to end so game night is not the first time.
- [ ] 🎬 **Scene card** → 📜 **Handout** (try Chosen players) → 🎲 **Suspense roll** on a hero → ☕ **Break** → 🍺 toasts.
- [ ] A practice **fight**: initiative, attacks (type a real die), then **End encounter** in 📊 Stats and **Share with players**, then **End combat** in Initiative. (Two buttons say "End"; do both.)
- [ ] 🔦 **Spotlight** shows the quietest player; whisper them a prompt.
- [ ] 🚪 **Pull up a chair:** have a friend open the table while you watch **🧭 Tonight → Who's here**: they should go from "still on their way" to "here", and you should hear a soft door chime and see "… has arrived." in chat (tap the page once first so sound is allowed). It is not saved in the chat history. To turn it off: Settings → "Pull up a chair".
- [ ] 📌 **Notice board:** write a rumour and a quest, **post** one and keep the other as a **hidden draft**. The friend should see only the posted one (and a "New on the notice board" line in chat), and can press **Pin to my journal**. Then post the draft and take it down again.
- [ ] 🏅 **Hero legend:** open a character sheet after the practice fight: the legend card shows natural 20s, biggest hit, times knocked down and toasts. "Gold earned" shows only for that hero's player and you; check that another player's sheet does not show it.
- [ ] 🍻 **End the night** (🧭 Tonight): look over the awards, untick any you don't like, **Ring the bell**. The **Raise a mug** button (or Esc) closes the card.
- [ ] 📜 **Session history**: your practice night appears. You can delete it afterwards (it asks twice; that's expected). Monster names and your own rolls never show to players.
- [ ] Add monsters from the Encounter builder: they should land in free squares near the middle, not on a hero.

## 7. Discord (optional, 10 minutes)
- [ ] In Discord make a channel, then gear → Integrations → Webhooks → New Webhook → Copy URL. On the site: campaign **Settings → Discord**, paste, save. Optional second webhook for DM-only alerts.
- [ ] Set your **session date and time** (reminders go out the day before, an hour before, and at start) and your Discord invite for the "Join voice" button.
- [ ] Roll a die and check it appears in Discord. Whispers and your secret rolls must NOT appear.

## 8. Backups (5 minutes)
Nightly backups are automatic (kept 14 days on the server).
- [ ] **Account → Backups → Download a full backup now**, and keep it on your own computer. Do it again right before game night.
- [ ] Better: set up a free off-server copy (Cloudflare R2 or Backblaze B2) by filling in the `BACKUP_S3_...` lines in `/opt/grumbling-gnoll/.env`, then test with `bash /opt/grumbling-gnoll/deploy/backup.sh`.

## 9. Players
- [ ] On **Home → Invite players**, invite each person (by email or a copied link).
- [ ] Ask each to sign up, make a character and send it for approval **before** the session. Approve in Approvals.
- [ ] Check each can log in on the device they'll actually use. Point them to ❓ **How to play**.
- [ ] Tell them: click dice or numbers on the sheet to roll; whispers are `/w name message`, but **you can see every whisper**; you see the fog, they don't.
- [ ] Players sharing one internet connection can make up to 25 sign-ups an hour.
- [ ] Campaign **Settings** shows the rules you want (2014 or 2024).

## 10. Day of the game
- [ ] Open the table 30 minutes early, load the map, check fog, add tokens.
- [ ] Download a backup. Have a spare plan if the site is down: Discord for chat and a physical dice set.
- [ ] Afterwards, download another backup.

## Good to know (not problems)
- **How the server behaved in testing:** with ten people connected, dragging tokens, chatting and rolling constantly, the site used about 300 MB of memory (steady, not growing) and answered in a few thousandths of a second, even when squeezed onto a single processor. A $6 droplet should be comfortable. I couldn't test the real droplet; you can re-run the pretend-table test on it with `DURATION=60 node scripts/load-test.mjs` from `/opt/grumbling-gnoll`.
- Monster HP is always hidden from players; nobody but you sees monster AC. When you hand a monster to a player they run it and see its exact HP and attacks.
- The **⚡ Both** button (attack plus damage) posts two chat cards. If you use the Damage box while a monster is "Acting", damage is credited to that monster in the stats, so pick the right "Acting" creature first.
- Monster-attack announcements (Settings, on by default) tell players what your monsters' attacks did while your dice, AC and HP stay hidden. Untick to describe results yourself.
- Players can spend their own coins; each purchase is written in the ledger you can see. The "Where was it found?" note on loot is shown to the receiving player, so keep secrets out of it.
- Uploaded pictures and audio can be opened by any signed-in person who has the long random file address. Those addresses are never sent to players until you show them.
- The "Criminal" background's ⓘ lookup says "2024 rules" even in a 2014 campaign, because that background isn't in the free 5.1 content. "Conversion notes" in the Compendium form are private to you.
- The phone DM tab row scrolls sideways (swipe it).
- **Not tested with real services:** Discord delivery, the real AI (everything in section 2), real sound, and real phones and tablets (sections 3 to 5).

## From the pretend game night (playtest)
- [ ] Known and not fixed: a player who opens a DM-only tab by pasting its link sees a blank area instead of a "DM only" message. Harmless; tell me if you want it tidied.
- [ ] Known and not fixed: on a phone, the break-time banner plus the "New here?" tip squeeze the map to a small strip until the tip is dismissed.
- [ ] Not tested in the browser (no AI key there): the AI features, Discord, recaps, PDF download, fog/line of sight and the encounter builder screen. Worth a quick try on your own before the 15th.

