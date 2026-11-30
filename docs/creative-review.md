# Creative director: first review and ranked ideas

Looked at: first login (sign-up, welcome strip, How to play), a full session (table, chat, dice, combat, nat 20/1 moments, stats), and the recap afterwards. Reviewed from the code and the screens; nothing here was tried on a real phone or with the real AI key.

## What already feels good
- The 3D dice with the flaming natural 20 are the best "moment" on the site. Everything else should aim for that standard: short, a little dramatic, skippable.
- The dark tavern look, Cinzel headings and gold accents are consistent across tabs.
- The welcome strip and How to play tab are friendly.

## What feels uneven
- **The site is silent** apart from dice clacks. A tavern is never silent. (Your ambience request fixes this.)
- **Big moments have no shared ritual.** A natural 20 is great, but a downed hero, a won fight, a level-up and the end of the night all pass quietly.
- **The recap is a document, not an event.** Players only find it if they open the right tab.
- **Wording drifts:** player screens are warm ("Got it", "Show me"), the DM screens are more like admin screens ("Approvals", "Convert editions"). Not a problem, but new features should lean warm.
- The quiet player has no way to be noticed by the table.

## Ranked ideas (best first)
Fun / Effort / AI money. Effort: small = an hour or two, medium = a session. AI money is per use with a cheap model.

| # | Idea | What people notice | Fun | Effort | AI money |
|---|------|--------------------|-----|--------|----------|
| 1 | **Last orders: end-of-night awards** | When you press "End the night", everyone sees a card: "Mightiest blow", "Luckiest roll", "Most fumbles (the Gnoll's Grumble award)", plus loot and gold earned. Built from fight stats the players are already allowed to see. | High | Small-medium | None |
| 2 | **Moment stingers** | Short synthesized sounds and a banner for: a hero falling, a hero getting back up, victory (fight ends with players standing), a first-blood chime. Rides on the new ambience engine. Muted with the player's mute. | High | Small | None |
| 3 | **Toasts (🍺 cheers)** | Any player can tap a token or a chat line to "raise a mug" to someone. A little mug floats up, and the recap counts toasts. Gives quiet players a way to be noticed. | High | Small | None |
| 4 | **"Previously on..." at the door** | When a player opens the campaign after a shared recap, a one-time card shows it (dismissible). Reuses recaps you already write. | Medium-high | Small | None extra |
| 5 | **Pull up a chair (arrivals)** | A soft door chime and "Mirabel has arrived" in chat as people join, plus a list of who's at the table. DM sees who's missing before starting. | Medium | Small | None |
| 6 | **Your-turn nudge** | A gentle chime and a pulsing border when it becomes your turn, so players on phones stop missing it. Optional per player. | Medium-high | Small | None |
| 7 | **Tavern notice board** | A board of rumours and quests you post (public to the party or DM-only drafts). Players can pin one. Fits the tavern theme and gives players things to chase between sessions. | Medium | Medium | None |
| 8 | **Suspense roll** | You call "Mirabel, roll Perception". Everyone sees a big waiting d20 for her, then the result lands with the usual flair. Great for dread. | Medium-high | Medium | None |
| 9 | **Hero legend page** | Each character gets a "legend" with lifetime crits, biggest hit, times downed, gold earned, favorite toast. Pulls from stats, journal and the new loot tracker. | Medium | Medium | None |
| 10 | **Bard's line** | After a natural 20, a fall, or a victory, one optional AI sentence in the style of a tavern bard (about 40 words, no DM context). | Medium | Small | About $0.001-0.003 each with a small model |

## My suggested first picks
Best value for the least risk before December 15: **#2 stingers, #6 your-turn nudge, #1 end-of-night awards, #4 "Previously on..."**. All are free to run, small, and they share the sound engine we're about to build.

Nothing from this list is being built until you choose.


---

## Update after the first builds
Built since this review: moment sounds (#2), your-turn nudge (#6), end-of-night awards (#1), "Previously on..." (#4) and the Bard's line (#10), plus ambience, handouts, the Tonight page and loot.

### Next ideas, best first (nothing is built until you choose)
| # | Idea | What people notice | Fun | Effort | AI money |
|---|------|--------------------|-----|--------|----------|
| A | **Toasts (🍺 cheers)** (was #3) | Tap a hero or a chat line to raise a mug to them. A little mug floats up and the night's awards card can count "most toasted". Gives quiet players a way to be noticed. | High | Small | None |
| B | **Suspense roll** (was #8) | You call "Mirabel, roll Perception". Everyone sees a big waiting d20 for her, then the result lands with the usual flair. Great for dread. | Medium-high | Medium | None |
| C | **Pull up a chair** (was #5) | A soft door chime and "Sam has arrived" as people join, plus a clear "who's here, who's missing" for you before you start. | Medium | Small | None |
| D | **Tavern notice board** (was #7) | A board of rumours and quests you post (to the party, or as hidden drafts). Players can pin one. Gives them things to chase between sessions. | Medium | Medium | None |
| E | **Hero legend page** (was #9) | Each character gets a "legend": lifetime natural 20s, biggest hit, times downed, gold earned, toasts. Fed by the stats, loot ledger and awards we already keep. | Medium | Medium | None |
| F | **Break time** (new) | You press "Round of drinks" and everyone sees a short break banner with a timer and soft music scene switch ("back at 8:45"). Helps a ten-person night run on time. | Medium | Small | None |
| G | **Quiet-player spotlight** (new) | The Tonight page shows who hasn't rolled or spoken in a while, so you can pull them into the scene. DM-only; players never see it. | Medium-high | Small | None |
| H | **Scene cards** (new) | A full-width "The Sunken Crypt" title card when you move to a new scene, with your music scene switching at the same moment. | Medium | Small | None |

### My suggested next three
**A (toasts), F (break time) and G (spotlight)**: all small, free to run, and they make the night feel warmer and easier to run. If you want one bigger thing, pick **B (suspense roll)**.
