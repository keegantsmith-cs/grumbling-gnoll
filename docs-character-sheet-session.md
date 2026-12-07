# Starting a Claude Code session: better PDF and online character sheets

Copy everything in the box below into a new session (with the `keegantsmith-cs/grumbling-gnoll` repository selected).

```
I'm the DM and owner of The Grumbling Gnoll, a private D&D 5e virtual tabletop in this repository. I'm not a programmer, so please explain things in plain language. Read CLAUDE.md and docs/character-sheet-research.md first: it summarizes what players like in well-designed character sheets and how ours compares. Don't redo the research.

The site is live on my DigitalOcean droplet. I update it with: bash /opt/grumbling-gnoll/deploy/update.sh
Our first real session is December 15: nothing may break existing characters or the table. Ship only SRD text (rules descriptions, spell text, conditions).

Part 1: the printable PDF (server/sheetpdf.ts). Redesign it using the research:
- Page 1 "at the table": AC, HP with room to pencil current/temp HP, speed, initiative, proficiency bonus, passive Perception/Insight/Investigation, death saves, hit dice, Heroic Inspiration, attacks with to-hit/damage/range (and weapon mastery for 2024 characters), conditions/exhaustion boxes, and for casters the spell save DC, spell attack and slot checkboxes.
- Skills grouped under their ability with clear proficiency/expertise marks; saves next to abilities.
- Limited-use features with checkboxes and "short rest / long rest" labels; a "combat features & defenses" box (resistances, senses, special actions).
- Equipment with coins and 3 attunement slots.
- Spell page(s): header block (ability, DC, attack, number prepared), spells grouped by level with slot checkboxes and a short "what it does" column; optional spell cards with full SRD text.
- A roleplay page (portrait/full-body picture, personality, ideals, bonds, flaws, backstory) instead of crowding page 1.
- A quick-reference page: combat actions and the conditions (SRD text).
- Options when downloading: printer-friendly (no parchment background), include spell cards, include the quick reference, larger text, and fillable form fields (HP, temp HP, slots, uses, notes) so it can be filled in on a computer or tablet.
- Use an embedded font that handles accented and non-English names. Keep the Grumbling Gnoll branding, light and tasteful.

Part 2: the online sheet (client/src/pages/CharacterSheet.tsx), smallest and safest first:
a. Short rest / Long rest buttons that reset the right things (spell slots, pact slots, hit dice rules, feature uses, HP on a long rest), show what reset, and can be undone right away.
b. Conditions and exhaustion on the sheet (matching the table's conditions), with the SRD definition one tap away.
c. Limited-use features (name, uses, resets on short or long rest) with tap-to-use pips, kept in sync with the Combat tab.
d. A "Play" view (turn-focused: attacks, spells you can cast now, features with uses, bonus actions, reactions) next to the current "Edit" view, working well on a phone. If this is too big to finish safely before December 15, build a–c, tell me, and leave d for after.
Players' changes keep going through DM approval as today; in-play values (HP, slots, uses, conditions) save directly like HP does now.

How I'd like you to work:
- Show me a quick mock-up (screenshots of the new PDF pages and the new sheet parts) before polishing, and let me pick options if there are choices.
- Small, tested steps: tests for the rest rules and resets (use the rules-lawyer agent in .claude/agents/ to check them), run npm run typecheck, npm test and npm run build, and check in a browser with Playwright at laptop and phone sizes. Use the website-designer agent for the look.
- Make sure old characters still open and print correctly.
- Commit and push to main after each step (pull the latest main first), with a short plain-language summary and screenshots. Remind me to run the update script.
```
