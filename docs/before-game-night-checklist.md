# Before game night: checklist

Do these a week or so before December 15, so there's time to fix surprises.

## 1. Update the site (2 minutes)
```bash
bash /opt/grumbling-gnoll/deploy/update.sh
```
Then open the site, hard-refresh (Ctrl+Shift+R), and log in as yourself.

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
- [ ] **Session recap:** after your test session, write a recap and check it has no DM secrets in it.

## 3. Try on a real tablet or iPad
- [ ] Log in as a test player, open the table, drag a token, **hold a finger down** on the map and on a token (the menu should open), pinch/zoom buttons work.
- [ ] Open a character sheet, roll from it, and open another player's sheet and roll an attack.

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
- [ ] Tell players: roll by clicking dice or numbers on their sheet; whispers are private; the DM sees the fog, they don't.
- [ ] Check the campaign's **Settings** shows the rules you want (5e 2014 or 2024). Monster HP is always hidden from players.

## 7. Day of the game
- [ ] Open the table 30 minutes early, load your map, check fog, and add tokens.
- [ ] Have a spare plan if the site is down: Discord for chat, a physical dice set.
- [ ] After the session, download a backup.

## Small things we know about (not urgent)
- Nothing on the list right now. The four earlier ones are fixed: Escape closes the "+ Token" popup, the Compendium has a proper form for monsters and items, map cropping works by touch, and a monster you hand to a player no longer shows them its AC.
- New setting (campaign **Settings**, on by default): players are told what your monsters' attacks did ("Goblin attacks Mirabel with Scimitar: hits! 6 slashing damage") while your dice, monster AC and HP stay hidden. Untick it if you'd rather describe results yourself.
