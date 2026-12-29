// Items on a character sheet can carry a full description (homebrew and specialty items); older sheets without one still load.
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeCharacter } from "../shared/character.ts";

test("an item keeps its description, and older items get an empty one", () => {
  const d = normalizeCharacter({ name: "Baeron", inventory: [
    { name: "Pulverizer", qty: 1, weight: 10, equipped: true, attuned: true, notes: "+1 warhammer, sentient", description: "Once per day, on a hit, the target must succeed on a DC 14 Strength save or be knocked prone." },
    { name: "Rope", qty: 1, weight: 10, equipped: false, attuned: false },
  ] });
  assert.match(d.inventory[0].description ?? "", /knocked prone/);
  assert.equal(d.inventory[0].notes, "+1 warhammer, sentient");
  assert.equal(d.inventory[1].description, "");
  assert.equal(d.inventory[1].notes, "");
});
