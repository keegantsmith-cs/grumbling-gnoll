# What makes a well-liked D&D 5e character sheet (research notes, December 2026)

Sources: fan and review roundups of the most-recommended homebrew sheets (MorePurpleMoreBetter's auto-calculating sheet, Emmet Byrne's class-specific sheets, Jordan Jones's sheet, B.A. Morrier's "Fully Loaded" sheet, Dave Bowlin's Super Simple Beginner Sheets, the fan-made fillable 2024 sheet), EN World and D&D Beyond forum threads, reviews of the official 2024 redesign, and D&D Beyond / Roll20 digital sheet feedback. Opinion pieces and forums, not studies; the patterns below came up again and again.

## What people like
1. **Everything you need on your turn is on page 1.** AC, HP, speed, initiative, attacks (to-hit, damage, range) and, for casters, spell save DC, spell attack and slots. Players skip a separate spell page until it's their turn, so the key spell numbers belong on the front.
2. **Numbers already worked out.** The most recommended alternatives auto-calculate modifiers, saves, skills, passives and spell DCs. (Ours already does this from the site's math.)
3. **Less clutter, more white space.** Reviewers praise light, minimalist layouts; heavy boxes and borders feel tiring. The 2024 official redesign was praised for a "clean" look.
4. **Roleplay off the front page.** The 2024 sheet moved personality, ideals, bonds and flaws off page 1 into one open backstory area; beginner sheets make the roleplay page optional.
5. **Skills grouped under their ability** (2024 style) make the link between scores and skills clear. Some find it harder to scan than alphabetical, so show the bonus large and the name clearly.
6. **Spell pages with a header block** (spellcasting ability, save DC, attack bonus, number you can prepare) and spells grouped by level with slot checkboxes. The 2024 sheet's 30 blank lines with no detail were criticized: a short "what it does" column helps, and full descriptions (spell cards) help new players.
7. **Pencil-friendly trackers:** HP and temp HP boxes with room to write, death save circles, hit dice, inspiration, spell slot and limited-use feature checkboxes (Rage, Ki, Channel Divinity, Bardic Inspiration, Second Wind...) labelled with when they come back (short/long rest).
8. **Combat features and defenses section** (resistances, immunities, senses, special actions) — added in 2024 and welcomed.
9. **Attunement slots (3)** and coins near equipment; weapon mastery shown on each weapon (2024).
10. **Quick-reference back page:** combat actions and conditions for martial characters, spell details for casters.
11. **Fillable PDFs** are strongly preferred over print-only (the official 2024 PDF isn't fillable and people complained).
12. **Accessibility:** a dyslexia-friendly font option and generous text size; printer-friendly (no heavy background ink).
13. **Class-specific layouts** are loved, but a well-organized general sheet with optional pages gets most of the benefit.

## What people like in digital sheets (D&D Beyond, Roll20)
- An **Actions view** that gathers everything you can do on a turn (attacks, spells, limited-use features, bonus actions, reactions) — complaints are about things missing from it.
- **Short rest / Long rest buttons** that reset the right things, with a clear confirmation of what reset.
- **Conditions and exhaustion** on the sheet, with the definition one tap away.
- **Limited-use feature counters** that reset automatically on the right rest.
- **Works on phones:** the in-play bits (HP, slots, conditions, uses) must be easy to tap.

## How our site compares today
- PDF (`server/sheetpdf.ts`, pdf-lib): branded, parchment background, portrait, abilities, saves and skills with proficiency/expertise dots, inspiration, attacks, spells, inventory, roleplay text, full-body picture. Not fillable; standard PDF fonts (drops accented or non-Western letters); heavy background ink; no spell header block, slot checkboxes, limited-use trackers, conditions or quick reference.
- Online sheet (`client/src/pages/CharacterSheet.tsx`): edit-focused cards (stats, HP, saves, skills, features text, attacks, spells, equipment) with in-play HP, slots and death saves; rolls from the sheet; ⓘ lookups; journal, legend, suggestions. No rest buttons, no structured limited-use features, no conditions/exhaustion on the sheet, no "play" (turn-focused) view.
