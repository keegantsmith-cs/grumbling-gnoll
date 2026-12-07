// The printable character sheet PDF: every download option, accents, very long text, and sheets saved before new fields existed.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-pdf-"));
process.env.DATA_DIR = dataDir; // set before the site's code is loaded, so no real data folder is touched
const { characterSheetPdf } = await import("../server/sheetpdf.ts");
const { blankCharacter } = await import("../shared/character.ts");
const { PDFDocument, PDFCheckBox, PDFTextField } = await import("pdf-lib");
after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

const info = { player: "Jo Ångström", campaign: "Curse of the Gnoll", status: "approved" };
const spell = (name: string, level: number, prepared = true) => ({ name, level, prepared, notes: "" });
function caster(rules: "2014" | "2024" = "2014") {
  const c = blankCharacter(rules);
  c.name = "Zoë Łukasz Ñandú Дмитрий";
  c.classes = [{ name: "Wizard", subclass: "Evocation", level: 5 }];
  c.abilities = { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 };
  c.attacks = [{ name: "Quarterstaff", bonus: "", damage: "", notes: "", mastery: "Topple" }];
  c.spells = [spell("Fire Bolt", 0), spell("Shield", 1), spell("Fireball", 3), spell("Homebrew Zap 🔥", 2)];
  c.resources = [{ id: "ar", name: "Arcane Recovery", max: 1, used: 1, reset: "long", note: "" }];
  c.conditions = ["Poisoned"]; c.exhaustion = 2; c.inspiration = true; c.hp = { max: null, current: 12, temp: 4 };
  c.spellSlotsUsed = [2, 0, 0, 0, 0, 0, 0, 0, 0];
  return c;
}
const pages = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount();

test("every combination of download options makes a valid PDF, and extras add pages", async () => {
  const base = await pages(await characterSheetPdf(caster(), info));
  assert.ok(base >= 4, `plain sheet has ${base} pages`); // front, features, spells, roleplay
  for (const printer of [false, true]) for (const large of [false, true]) for (const fillable of [false, true]) {
    const bytes = await characterSheetPdf(caster(), info, { printer, large, fillable, quickRef: true, spellCards: true });
    assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), "%PDF-");
    assert.ok(await pages(bytes) > base);
  }
  assert.ok(await pages(await characterSheetPdf(caster(), info, { quickRef: true })) > base);
  assert.ok(await pages(await characterSheetPdf(caster(), info, { spellCards: true })) > base);
});

test("a character with no spells gets no spell page, and 2024 sheets print too", async () => {
  const fighter = blankCharacter("2024");
  fighter.classes = [{ name: "Fighter", subclass: "Champion", level: 3 }];
  fighter.attacks = [{ name: "Longsword", bonus: "", damage: "", notes: "", mastery: "Sap" }];
  const a = await pages(await characterSheetPdf(fighter, info, { quickRef: true }));
  const b = await pages(await characterSheetPdf({ ...fighter, spells: [{ name: "Shield", level: 1, prepared: true, notes: "" }] }, info, { quickRef: true }));
  assert.equal(b, a + 1);
});

test("fillable sheets have real type-in boxes, pre-filled to match the character", async () => {
  const bytes = await characterSheetPdf(caster(), info, { fillable: true });
  const form = (await PDFDocument.load(bytes)).getForm();
  const names = form.getFields().map((f) => f.getName());
  for (const want of ["hp_current", "hp_temp", "notes", "ds_ok", "exh", "res_ar", "sp_slot1", "slot1"]) assert.ok(names.some((n) => n.startsWith(want)), `missing ${want}`);
  assert.equal((form.getFields().find((f) => f.getName().startsWith("hp_current")) as any).getText(), "12");
  assert.equal((form.getFields().find((f) => f.getName().startsWith("hp_temp")) as any).getText(), "4");
  // two of the five exhaustion... the first two exhaustion boxes are ticked, the third is not
  const exh = form.getFields().filter((f) => f.getName().startsWith("exh_")) as InstanceType<typeof PDFCheckBox>[];
  assert.deepEqual(exh.map((c) => c.isChecked()), [true, true, false, false, false, false]);
  assert.ok(form.getFields().some((f) => f instanceof PDFTextField));
  // A printed (not fillable) sheet has no form at all
  assert.equal((await PDFDocument.load(await characterSheetPdf(caster(), info))).getForm().getFields().length, 0);
});

test("accents, other alphabets and emoji never break the sheet", async () => {
  const c = caster();
  c.backstory = "Zażółć gęślą jaźń — Привет, мир — ¿Qué tal? 你好 🐉 ".repeat(5);
  await characterSheetPdf(c, info, { fillable: true, quickRef: true });
  await characterSheetPdf({ ...c, name: "日本語の名前" }, { ...info, player: "Ælfwyn" });
});

test("very long text can't stall the page: a fillable sheet with huge notes still finishes quickly", async () => {
  const c = caster();
  c.notes = "A note line. ".repeat(4000); c.backstory = "Long story. ".repeat(4000); c.features = "A feature. ".repeat(3000);
  c.spells = Array.from({ length: 70 }, (_, i) => spell(["Fireball", "Shield", "Bless"][i % 3] + (i > 2 ? ` ${i}` : ""), (i % 9) + 1));
  c.inventory = Array.from({ length: 80 }, (_, i) => ({ name: `Item ${i}`, qty: 1, weight: 1, equipped: false, attuned: false, notes: "" }));
  const t = Date.now();
  const bytes = await characterSheetPdf(c, info, { fillable: true, large: true, spellCards: true, quickRef: true });
  assert.ok(Date.now() - t < 15000, `took ${Date.now() - t} ms`);
  assert.ok(await pages(bytes) > 8);
});

test("sheets saved before conditions, feature uses and exhaustion existed still print", async () => {
  const old: any = JSON.parse(JSON.stringify(blankCharacter("2014")));
  for (const k of ["resources", "conditions", "exhaustion", "hitDiceUsed", "pactSlotsUsed"]) delete old[k];
  old.name = "Old Timer";
  assert.ok(await pages(await characterSheetPdf(old, info, { fillable: true, quickRef: true, spellCards: true })) >= 3);
});

test("the PDF never contains DM-only notes (it is only given the player-visible sheet)", async () => {
  const c: any = caster();
  c.dmNotes = "SECRET: is a vampire"; // even if one sneaked into the data, it is not printed
  const bytes = await characterSheetPdf(c, info, { fillable: true });
  assert.ok(!Buffer.from(bytes).toString("latin1").includes("vampire"));
});
