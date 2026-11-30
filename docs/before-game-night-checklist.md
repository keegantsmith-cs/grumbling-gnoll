# Before game night: checklist

Do these a week or so before December 15, so there's time to fix surprises.

## 1. Update the site (2 minutes)
```bash
bash /opt/grumbling-gnoll/deploy/update.sh
```
Then open the site, hard-refresh (Ctrl+Shift+R), and log in as yourself.

This update also turns on the site's **self-repair**: it restarts itself 3 seconds after any crash, and a check every minute restarts it if it ever freezes. To confirm it's running, log in to the server and run these two commands (the first should say `active (running)`; the second should say "No such file" or show only a few old lines, which means nothing has gone wrong):
```bash
systemctl status grumbling-gnoll
cat /var/log/grumbling-gnoll-health.log
```
If that log ever says the disk is nearly full, delete old backups (in `/var/backups/grumbling-gnoll`) or maps you no longer use.

## 2. Try these yourself with your real API key (about 30 minutes)
These were never run against the real AI, only checked for form and error messages.
- [ ] **Account → AI settings:** confirm your models and monthly limit are what you want. Note the cost figure after each test below.
- [ ] **AI Assistant:** ask for an NPC, a rules question and a scene description. Try "Share", "Save NPC" and "Save as note".
- [ ] **AI character maker:** make a level-1 character, read the preview, press "Try again" once, then "Create & send to DM". Check it appears in Approvals.
- [ ] **A map:** upload a map image, press Enrich, and check the room key and markers look sensible. Open the table as a test player and confirm markers stay hidden until you reveal them.
- [ ] **AI NPCs on the map:** right-click the map → "Create NPCs here (AI)".
- [ ] **An adventure PDF:** upload one short PDF (only a few pages), wait for "Reading page..." to finish, check the run guide.
- [ ] **Convert editions:** convert a few pages of a book you own, then look in the Compendium (entries start as drafts for you to approve).
- [ ] **Combat Narrate button:** run a quick fight and use Narrate after a hit; read it before posting.
- [ ] **Session recap:** after your test session, write a recap (🧙 AI Assistant tab → Session recaps) and check it has no DM secrets in it. It should mention your fights.
- [ ] **AI NPCs and "Players can see":** an AI-made NPC includes a line called **Secret**. NPCs are hidden from players by default. If you tick "Players can see" on one, players read the whole text, Secret line included (only the stat block is hidden). Edit the Secret line out first.
- [ ] **What the AI costs:** after the tests above, look at Account → AI settings and confirm the monthly limit is one you're happy with. If an AI button ever says the account is out of credit, add credit at console.anthropic.com. The rest of the site keeps working.

## 3. Try on a real tablet or iPad
- [ ] Log in as a test player, open the table, drag a token, **hold a finger down** on the map and on a token (the menu should open), pinch/zoom buttons work.
- [ ] Open a character sheet, roll from it, and open another player's sheet and roll an attack.
- [ ] In the **⚔ Combat** tab, press 🎲 Attack, then try **✍ My own dice**: type a d20 result with the on-screen keyboard and check the buttons stay visible above the keyboard.

## 3b. Try on a real phone
The phone layout was only checked with an emulated phone. Ask one player (or use your own) to try this on a real iPhone or Android:
- [ ] The map opens zoomed in on their token. **Tap** a token (the details panel opens). **Hold** a finger on a token (only the menu opens, not both).
- [ ] Drag a token with a thumb, and pinch with two fingers to zoom. Dragging the map's background should pan it.
- [ ] Open the chat box and type: the page should shrink above the keyboard, not hide behind it.
- [ ] Swipe the tab row and the row of dice. Roll a d20. Open the ❓ **How to play** tab.
- [ ] As DM: check "Show players" (for your dice rolls) is easy to find under the dice.

## 3c. Try the new game-night tools (about 20 minutes)
Added this session. These were checked in an emulated browser only, so **real sound and real phones are the part to test.**
- [ ] **🎵 Ambience (DM tab):** upload one of your own songs (mp3 is best), give it a scene such as Tavern, and press the scene button. Upload a short sound effect and press it. Only upload audio you own or have the right to use.
- [ ] **Sound on a real device:** log in as a test player on a phone or tablet. Nothing should play until they tap the page; a small hint says so. Then check the music is audible, and that the player's **🎶 button** (top right) has working Music and Effects sliders and a Mute. These settings are only for that player.
- [ ] Switch scenes and press **⏹ Stop the music** while a player listens. A player who joins late should hear the music after one tap.
- [ ] **📜 Handouts (DM tab):** write a short letter and press **Show now**. Check it fills the screen for a test player (Esc or Close dismisses it) and appears in their character's 📖 journal. Try a picture, and try **Chosen players** so only one person sees it.
- [ ] Write a **hidden draft** in a character's journal (visibility "DM draft") and reveal it from the Handouts tab.
- [ ] **🧭 Tonight (DM tab):** type your plan for the night, click away, reload: it should still be there. Change a test character's HP at the table and watch the dashboard follow.
- [ ] **💰 Loot (DM tab):** hand out some coins to two characters and an item to one. Check the previews, the sheets, and that each player got a private message only about their own share. Watch the **Treasure & spending** card on a player's sheet.
- [ ] As a player, press **🛒 Spent** with more coins than you have, to see the friendly "not enough" message.

- [ ] **Moment sounds and your-turn nudge (every player):** run a quick practice fight with a test player. On their turn they should get a soft two-note chime, a gold glowing border for a few seconds, a "Your turn" banner, a short buzz on phones that support it, and (if the tab is in the background) a flashing page title. A hero dropping to 0 HP, getting back up, and the end of a fight each play a short sound with a banner. Each player can switch these off in their 🎶 menu ("Nudge me on my turn", "Sounds for big moments"); Mute silences the sounds but the banners still show.
- [ ] **🍻 End the night (🧭 Tonight tab):** after a practice fight with a few rolls, press **End the night…**. You see the awards first (Mightiest blow, Hardest hitter, Keeper of the hearth, Took one for the team, Foe-felling, Kissed the floor, Luck of the dice, and the Gnoll's Grumble for the most natural 1s) and can untick any you'd rather skip. **Ring the bell** shows everyone a card, and each player gets a private line about their own treasure. The awards also appear as one chat message. Awards use only what players can already see: their side's fight numbers and public dice rolls, never monsters, secret rolls or your own rolls. The next night starts fresh.
- [ ] **"Previously on…" card:** after you write a recap (🧙 AI Assistant → Session recaps) and press **Share with players**, each player gets a story card once, the next time they open the campaign (or right away if they're already in). It shows only the players' version, never your private notes. It waits until a fight is over and never covers a handout. If you've already shared recaps, players will see the newest one once after this update.
- [ ] **🎻 The Bard's line (needs your real API key):** in campaign **Settings**, tick "The Bard's line" and save (it's off by default). In a practice fight, roll a natural 20 as a player, let a hero drop to 0 HP, and end the fight with someone standing. The house bard should post one short line in chat after each (at most one a minute and eight a night, though a won fight always gets its line). Read a few: if the style isn't to your taste, tell me and I'll tune the prompt. Each line uses the cheapest model and costs a small fraction of a cent. The cost shows in Account → AI settings as "Bard's line". It is told only the hero's name and what happened, never your notes or monster names. This was tested with a stand-in AI only, so the real wording is untested.
- [ ] **🎲 Suspense roll:** in the 🧭 Tonight tab (or the table's **Party** tab), press **Call a roll** next to a hero, pick a skill, save or ability check (and advantage if you like), and press **Call it**. Everyone sees a dimmed screen with a pulsing d20 and a slow heartbeat. Only that hero's player gets the **Roll!** button (or can type in a real d20). You can roll for them or cancel. The real 3D dice tumble, then the number is revealed, with the natural 20 and natural 1 flair. The modifier comes from the character sheet, and the result is posted in chat as a normal public roll. Players never see the DC.
- [ ] **☕ Break time (🧭 Tonight tab):** pick 5, 10 or 15 minutes (or type your own), add a note like "Pizza's here!", and press **Call a break**. Everyone gets a countdown bar with the time to be back, and the tavern music can start by itself (if you've uploaded a Tavern or Calm song). It chimes when time's up. **+5 minutes** and **Back to the table now** are there too.
- [ ] **🔦 Spotlight (🧭 Tonight tab):** shows the players who've said or rolled the least this evening, quietest first, with where their hero is standing on the map (the room on a generated map, or the nearest described area on an uploaded, enriched map). For each you can call a roll, or pick a ready-made **Scene** or **Ask for a plan** prompt, edit it, and **whisper** it to that player or say it to the table. Those ready-made prompts only use the hero's own sheet and markers you've already revealed, never your notes. **💡 Idea for this spot** (needs your API key) asks the AI for one idea using your notes about that spot; only you see it, and a few cents buy hundreds of them. Try it with a real map, with a hero standing in different places.
- [ ] **🍺 Toasts (everyone):** there's a 🍺 button in the chat bar (next to the dice sound buttons) and a small one beside each person's name on a chat message. Press it to raise a mug to that person. A little mug floats up for the whole table ("Sam raises a mug to Bram"), and the person toasted gets a bigger gold one ("Sam raises a mug to **you**!") with a soft clink. You can also toast a hero from its token's panel on the map. Limits keep it special: the same person only every 15 seconds, and six a minute. Players can toast you, and you can toast them. Toasts are counted in the end-of-night awards: **Toast of the table** (most mugs received) and **Biggest cheerleader** (most raised). You're never an award winner.
- [ ] **🎬 Scene cards (🧭 Tonight and 📜 Handouts tabs):** type a title ("The Sunken Crypt"), an optional line underneath ("Three days later…"), pick what the music should do (keep it, stop it, or switch to a scene such as Dungeon), and press **Show now**. Everyone's screen fades to a big gold title with a low gong for about six seconds (a click skips it), the music changes at the same moment, and a 🎬 line goes into chat so it's in the history. **Save for later** keeps a card in a "Ready to show" list so you can prepare a night's worth. If you pick a scene that has no songs yet, the card still shows and the music stays as it was.

**Things to know about the new tools**
- Players can now spend their own coins from the Treasure card without waiting for your approval. Every purchase is written in the ledger you can see. Tell me if you'd rather they go to approval.
- The "Where was it found?" note on loot is shown to the player who receives it. Don't put secrets in it.
- Uploaded pictures and audio can be opened by any signed-in person who knows the long random file address. Those addresses are never sent to players until you show them.
- On a phone the DM has many tabs and the tab row scrolls sideways (there's no scroll bar; swipe it).

## 4. Set up Discord (optional, 10 minutes)
- [ ] In Discord, make a channel (for example #table-rolls). Click its gear → Integrations → Webhooks → New Webhook → Copy URL.
- [ ] On the site: campaign **Settings → Discord**, paste it in the first box, and save. The setup help in that screen walks through it.
- [ ] Optional: a second webhook just for you (the "DM alerts" box) so private pings don't go to the players' channel.
- [ ] Set your **session date and time** in Settings so reminders go out the day before, an hour before, and at start.
- [ ] Add your Discord server invite so the "Join voice" button works.
- [ ] Roll a die and check it shows up in Discord. Whispers and secret DM rolls should NOT appear there.

## 5. Backups (5 minutes)
Nightly backups are automatic (kept 14 days on the server). Two extra safety steps:
- [ ] **Account → Backups → Download a full backup now** and keep the file on your own computer. Do this again right before game night.
- [ ] Better: set up a free off-server copy (Cloudflare R2 or Backblaze B2). Fill in the `BACKUP_S3_...` lines in `/opt/grumbling-gnoll/.env`, then test with:
```bash
bash /opt/grumbling-gnoll/deploy/backup.sh
```

## 6. Players
- [ ] On the **Home** page, under "Invite players", press "Invite by email" (or make a plain invite code and press "Copy link") and send it to each player. Invites made for a campaign add the player to it automatically.
- [ ] Ask each player to sign up, make a character, and send it for approval **before** the session. Approve them in the Approvals tab.
- [ ] Check each player can log in on the device they'll actually use (laptop, tablet, phone).
- [ ] Point new players to the **❓ How to play** tab (a small welcome strip also offers it the first time they open the campaign). It covers logging in, their sheet, rolling, whispers and the Combat tab. You have a one-page **DM quick-start** in the same tab (it opens on your side by default).
- [ ] Tell players: roll by clicking dice or numbers on their sheet; whispers (`/w name message`) are hidden from other players, but **you, the DM, can see every whisper**; the DM sees the fog, they don't.
- [ ] If your players share one internet connection (a household, an office), the site allows up to 25 sign-ups an hour from it.
- [ ] Check the campaign's **Settings** shows the rules you want (5e 2014 or 2024). Monster HP is always hidden from players.

## 7. Day of the game
- [ ] Open the table 30 minutes early, load your map, check fog, and add tokens.
- [ ] Run one practice fight with a friend or alone: roll initiative, attack once with real dice typed in, **End encounter** in the 📊 Stats tab and **Share with players**, then **End combat** in the Initiative tab. (Two buttons both say "End": the Stats one closes the numbers, the Initiative one clears the turn order. Do both.)
- [ ] Have a spare plan if the site is down: Discord for chat, a physical dice set.
- [ ] After the session, download a backup.

## Small things we know about (not urgent)
- Monsters you add from the Encounter builder or the Compendium land in the middle of the map, which can be on top of a player's token. Drag them aside.
- When you hand a monster to a player, they run it and see its exact HP and attacks. Other players see only "healthy / bloodied / near death", and nobody but you sees its AC. Chat lines about its healing and saves go to you only.
- The **⚡ Both** button (attack plus damage) posts two chat cards: the hit and then the damage.
- If you use the Damage box while a monster is selected as "Acting", the damage is credited to that monster in the fight stats (for example "Goblin 2 (by Ogre)"). Pick the right "Acting" creature first.
- The monster-attack announcements setting (campaign **Settings**, on by default) tells players what your monsters' attacks did ("Goblin attacks Mirabel with Scimitar: hits! 6 slashing damage") while your dice, monster AC and HP stay hidden. Untick it if you'd rather describe results yourself.
- The "Conversion notes (for you)" box in the Compendium form is private to you, even on entries players can see.
- The Tonight page shows journal previews as plain text, so you may see `**` marks around bold words.
- Not tested with real services yet: Discord delivery, the AI features with your key, and real phones and tablets. The lists above are how to check them.
