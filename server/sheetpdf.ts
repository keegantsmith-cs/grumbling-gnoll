// Printable (and optionally fillable) character sheet PDF, branded for The Grumbling Gnoll.
// Pages: 1 "at the table", 2 features / gear / notes, then spells (+ optional spell cards), roleplay, quick reference.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage, type PDFImage } from "pdf-lib";
import { UPLOAD_DIR } from "./db.ts";
import { srdEquipment, srdSpell } from "./routes/srd.ts";
import {
  ABILITIES, ABILITY_NAMES, SKILLS, classInfo, classSummary, derive, fmtMod, hitDicePools, normalizeCharacter, type Ability, type CharacterData, type Derived,
} from "../shared/character.ts";
import {
  COMBAT_ACTIONS, COMBAT_RULES, CONDITIONS_2014, CONDITIONS_2024, SRD_ATTRIBUTION, WEAPON_MASTERY, exhaustionRule,
} from "../shared/srd-reference.ts";

export interface SheetPdfOptions {
  /** No parchment background or dark banner: saves ink */
  printer?: boolean;
  /** Add a page of cards with the full SRD text of each spell */
  spellCards?: boolean;
  /** Add the quick-reference page (combat actions and conditions) */
  quickRef?: boolean;
  /** Bigger text */
  large?: boolean;
  /** Type-in boxes for HP, slots, uses and notes */
  fillable?: boolean;
}

const W = 612, H = 792, M = 34;
/** pdf-lib slows to a crawl laying out long text in a type-in box (3,000 characters ~ 3 s, 6,000 ~ 22 s), so longer text is printed instead. */
const MAX_FIELD_TEXT = 1200;
const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "fonts");
const fontBytes: Record<string, Promise<Buffer>> = {};
const readFont = (file: string) => (fontBytes[file] ??= fs.readFile(path.join(FONT_DIR, file)));

const RED = rgb(0.48, 0.12, 0.07), GOLD = rgb(0.85, 0.65, 0.3), INK = rgb(0.13, 0.1, 0.08), MUTED = rgb(0.4, 0.35, 0.3);
const DARK = rgb(0.16, 0.12, 0.09), WHITE = rgb(1, 1, 1);

interface Theme { page: ReturnType<typeof rgb> | null; box: ReturnType<typeof rgb>; line: ReturnType<typeof rgb>; band: boolean; soft: ReturnType<typeof rgb> }
const PARCHMENT: Theme = { page: rgb(0.995, 0.985, 0.955), box: rgb(0.975, 0.945, 0.87), line: rgb(0.72, 0.6, 0.45), band: true, soft: rgb(0.93, 0.89, 0.8) };
const PRINTER: Theme = { page: null, box: WHITE, line: rgb(0.55, 0.52, 0.5), band: false, soft: rgb(0.93, 0.93, 0.93) };

const CONDITION_BOXES = ["Blinded", "Charmed", "Deafened", "Frightened", "Grappled", "Incapacitated", "Invisible", "Paralyzed", "Petrified", "Poisoned", "Prone", "Restrained", "Stunned", "Unconscious"];

function wrap(text: string, font: PDFFont, size: number, width: number, clean: (s: string) => string): string[] {
  const out: string[] = [];
  for (const para of clean(text).split("\n")) {
    if (!para.trim()) { out.push(""); continue; }
    let line = "";
    for (const word of para.split(/ +/)) {
      const test = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(test, size) <= width) { line = test; continue; }
      if (line) out.push(line);
      let w = word;
      while (font.widthOfTextAtSize(w, size) > width) {
        let i = w.length;
        while (i > 1 && font.widthOfTextAtSize(w.slice(0, i), size) > width) i--;
        out.push(w.slice(0, i));
        w = w.slice(i);
      }
      line = w;
    }
    out.push(line);
  }
  return out;
}

/** Notes players type are sometimes lightly formatted (markdown): keep the words, drop the symbols. */
const plain = (s: string) => String(s ?? "").replace(/\*\*|__/g, "").replace(/^\s*#{1,6}\s*/gm, "").replace(/^(\s*)[-*]\s+/gm, "$1• ");

async function loadImage(pdf: PDFDocument, url: string): Promise<PDFImage | null> {
  const m = url?.match(/^\/uploads\/([\w.-]+)$/);
  if (!m) return null;
  try {
    const bytes = await fs.readFile(path.join(UPLOAD_DIR, m[1]));
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return await pdf.embedPng(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await pdf.embedJpg(bytes);
  } catch { /* missing or unreadable image: leave it out */ }
  return null;
}

const ordinal = (n: number) => (n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);

interface SpellInfo { time: string; range: string; duration: string; brief: string; concentration: boolean; ritual: boolean; srd: any | null }

/** The short "what it does" line: the player's own note if there is one, otherwise worked out from the SRD entry. */
function spellInfo(name: string, notes: string, d: CharacterData, dv: Derived): SpellInfo {
  const s: any = srdSpell(name);
  if (!s) return { time: "", range: "", duration: "", brief: notes, concentration: false, ritual: false, srd: null };
  const bits: string[] = [];
  if (s.attack) bits.push(`${s.attack === "melee" ? "Melee" : "Ranged"} spell attack ${fmtMod(dv.spellAttack ?? 0)}`);
  if (s.save) bits.push(`${String(s.save).toUpperCase()} save DC ${dv.spellSaveDC ?? "?"}`);
  if (s.damage) bits.push(`${s.damage} ${String(s.damageType || "").toLowerCase()}`.trim());
  const first = String(s.desc).split(/(?<=[.!?])\s/)[0] ?? "";
  const detail = first.length > 120 ? `${first.slice(0, 117).trim()}...` : first;
  const brief = notes.trim() && !/^(Evocation|Abjuration|Conjuration|Divination|Enchantment|Illusion|Necromancy|Transmutation)\b/.test(notes) ? notes : [bits.join(", "), bits.length ? "" : detail].filter(Boolean).join(": ").replace(/: $/, "") || detail;
  return {
    time: String(s.castingTime).replace("bonus action", "bonus"), range: String(s.range).replace(" feet", " ft").replace("Self (", "Self ("), duration: String(s.duration).replace("Concentration, up to ", "Conc. ").replace(/ (minutes?|hours?)/, (m) => (m.trim() === "minute" || m.trim() === "minutes" ? " min" : " hr")),
    brief, concentration: /concentration/i.test(s.duration), ritual: !!s.ritual, srd: s,
  };
}

/** To-hit, damage and range for an attack row. Blank numbers are worked out for SRD weapons and spells. */
function attackLine(a: CharacterData["attacks"][number], dv: Derived) {
  let hit = a.bonus, dmg = a.damage, range = a.notes || "";
  const w: any = a.name ? srdEquipment(a.name) : null;
  if (w && w.category === "Weapon" && (!hit || !dmg)) {
    const ability = w.ranged ? dv.mods.dex : w.finesse ? Math.max(dv.mods.str, dv.mods.dex) : dv.mods.str;
    if (!hit) hit = fmtMod(ability + dv.proficiencyBonus);
    if (!dmg) { const [dice, ...type] = String(w.damage).split(" "); dmg = `${dice}${ability ? fmtMod(ability) : ""} ${type.join(" ")}`.trim(); }
    if (!range) range = [w.range ? `range ${w.range}` : "reach 5 ft.", (w.properties ?? []).join(", ")].filter(Boolean).join(" · ");
  } else if (!w && a.name) {
    const sp: any = srdSpell(a.name);
    if (sp) {
      if (!hit && sp.attack) hit = fmtMod(dv.spellAttack ?? dv.proficiencyBonus);
      if (!dmg && sp.damage) dmg = `${sp.damage} ${String(sp.damageType).toLowerCase()}`;
      if (!range) range = [String(sp.range).replace(" feet", " ft"), sp.save ? `DC ${dv.spellSaveDC ?? "?"} ${String(sp.save).toUpperCase()} save` : ""].filter(Boolean).join(" · ");
    }
  }
  return { hit: hit || "", dmg: dmg || "", range };
}

/** How many spells a character can prepare, for the few prepared-caster classes where the 2014 rule is simple. */
function canPrepare(d: CharacterData, dv: Derived): number | null {
  if (d.rulesVersion === "2024" || d.classes.length !== 1) return null;
  const cl = d.classes[0], lv = Number(cl.level) || 0, ab = classInfo(cl.name)?.spellAbility;
  if (!ab) return null;
  const n = cl.name.trim().toLowerCase();
  if (n === "cleric" || n === "druid" || n === "wizard") return Math.max(1, lv + dv.mods[ab]);
  if (n === "paladin") return Math.max(1, Math.floor(lv / 2) + dv.mods[ab]);
  if (n === "artificer") return Math.max(1, Math.floor(lv / 2) + dv.mods[ab]);
  return null;
}

export async function characterSheetPdf(sheet: CharacterData, info: { player: string; campaign: string | null; status: string }, opts: SheetPdfOptions = {}): Promise<Uint8Array> {
  const d = normalizeCharacter(sheet, sheet?.rulesVersion === "2024" ? "2024" : "2014"); // sheets saved before newer fields existed still print
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const embed = async (file: string) => pdf.embedFont(await readFont(file), { subset: true });
  const serif = await embed("LiberationSerif-Regular.ttf"), serifB = await embed("LiberationSerif-Bold.ttf"), serifI = await embed("LiberationSerif-Italic.ttf");
  const sans = await embed("LiberationSans-Regular.ttf"), sansB = await embed("LiberationSans-Bold.ttf");

  // Anything the font can't draw (emoji, scripts it has no letters for) becomes "?" instead of breaking the page
  const known = new Set<number>(serif.getCharacterSet());
  const clean = (s: string) => Array.from(String(s ?? "").replace(/\t/g, "  ").replace(/\r/g, "")).filter((ch) => { const c = ch.codePointAt(0)!; return !(c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f)); })
    .map((ch) => (ch === "\n" || known.has(ch.codePointAt(0)!) ? ch : "?")).join("");

  const T = opts.large ? 1.2 : 1;
  const f = (n: number) => n * T;
  const th = opts.printer ? PRINTER : PARCHMENT;
  const form = opts.fillable ? pdf.getForm() : null;
  const dv = derive(d);
  const is2024 = d.rulesVersion === "2024";
  pdf.setTitle(`${clean(d.name)} - The Grumbling Gnoll`);
  pdf.setAuthor(clean(info.player));
  pdf.setCreator("The Grumbling Gnoll");
  const portrait = await loadImage(pdf, d.portraitUrl);
  const fullBody = await loadImage(pdf, d.fullBodyUrl);

  let page!: PDFPage;
  let pageNo = 0;
  let uid = 0;
  const top2y = (t: number) => H - t;

  // ---------- drawing helpers (all positions are measured from the TOP of the page) ----------
  const text = (s: string, x: number, t: number, size: number, font = serif, color = INK) => { page.drawText(clean(s), { x, y: top2y(t), size, font, color }); };
  const width = (s: string, size: number, font = serif) => font.widthOfTextAtSize(clean(s), size);
  const center = (s: string, cx: number, t: number, size: number, font = serif, color = INK) => text(s, cx - width(s, size, font) / 2, t, size, font, color);
  const right = (s: string, rx: number, t: number, size: number, font = serif, color = INK) => text(s, rx - width(s, size, font), t, size, font, color);
  /** Text shrunk (never below 6pt) so it fits the width it has */
  const fit = (s: string, maxW: number, size: number, font = serif) => { let z = size; while (z > 6 && width(s, z, font) > maxW) z -= 0.4; return z; };
  const rect = (x: number, t: number, w: number, h: number, o: { fill?: ReturnType<typeof rgb>; border?: ReturnType<typeof rgb>; bw?: number } = {}) =>
    page.drawRectangle({ x, y: top2y(t + h), width: w, height: h, color: o.fill, borderColor: o.border, borderWidth: o.border ? o.bw ?? 0.8 : 0 });
  const hline = (x1: number, x2: number, t: number, color = th.line, thick = 0.6) => page.drawLine({ start: { x: x1, y: top2y(t) }, end: { x: x2, y: top2y(t) }, thickness: thick, color });
  const box = (x: number, t: number, w: number, h: number, label?: string) => {
    rect(x, t, w, h, { fill: th.box, border: th.line, bw: 0.9 });
    if (label) center(label.toUpperCase(), x + w / 2, t + h - 4.5, f(6.2), sansB, MUTED);
  };
  const heading = (s: string, x: number, t: number, w: number) => {
    text(s, x, t, f(11.5), serifB, RED);
    hline(x, x + w, t + 3, RED, 1);
  };
  const dot = (cx: number, t: number, r: number, on: boolean, color = INK) => page.drawCircle({ x: cx, y: top2y(t), size: r, borderColor: INK, borderWidth: 0.7, color: on ? color : undefined });

  /** A tick box: a real checkbox in a fillable PDF (pre-ticked to match the live character), a plain square otherwise. */
  function tick(name: string, x: number, t: number, size: number, on = false, round = false) {
    if (form) {
      const cb = form.createCheckBox(`${name}_${++uid}`);
      cb.addToPage(page, { x, y: top2y(t + size), width: size, height: size, borderColor: INK, borderWidth: 0.8, backgroundColor: WHITE });
      if (on) cb.check();
    } else if (round) {
      page.drawCircle({ x: x + size / 2, y: top2y(t + size / 2), size: size / 2, borderColor: INK, borderWidth: 0.8, color: WHITE });
    } else {
      rect(x, t, size, size, { fill: WHITE, border: INK, bw: 0.8 });
    }
  }
  /** A write-in line or box: a real text field in a fillable PDF, a plain underline otherwise. */
  function field(name: string, x: number, t: number, w: number, h: number, value = "", size = 10, o: { multiline?: boolean; underline?: boolean; align?: "c" } = {}) {
    if (form) {
      const tf = form.createTextField(`${name}_${++uid}`);
      if (o.multiline) tf.enableMultiline();
      tf.setText(clean(value));
      tf.addToPage(page, { x, y: top2y(t + h), width: w, height: h, borderWidth: 0, borderColor: undefined, backgroundColor: undefined, textColor: INK, font: sans });
      tf.setFontSize(size);
      if (o.align === "c") tf.setAlignment(1);
    }
    if (o.underline !== false && !o.multiline) hline(x, x + w, t + h - 1, th.line, 0.6);
  }

  function logo(cx: number, cy: number, r: number) {
    const hex = Array.from({ length: 6 }, (_, i) => { const a = Math.PI / 3 * i + Math.PI / 6; return `${(r * Math.cos(a)).toFixed(2)},${(-r * Math.sin(a)).toFixed(2)}`; });
    page.drawSvgPath(`M ${hex.join(" L ")} Z`, { x: cx, y: top2y(cy), color: RED, borderColor: GOLD, borderWidth: 1.6 });
    const k = r / 22;
    page.drawRectangle({ x: cx - 7 * k, y: top2y(cy) - 10 * k, width: 12 * k, height: 16 * k, color: GOLD });
    page.drawRectangle({ x: cx - 7 * k, y: top2y(cy) + 4 * k, width: 12 * k, height: 4 * k, color: rgb(1, 0.97, 0.9) });
    page.drawEllipse({ x: cx + 7 * k, y: top2y(cy) - 2 * k, xScale: 4 * k, yScale: 5 * k, borderColor: GOLD, borderWidth: 1.6 * k });
  }

  /** A slim banner: the tavern's sign, the name of the place, and the campaign. */
  function banner(subtitle: string) {
    if (th.band) {
      rect(0, 0, W, 44, { fill: DARK });
      rect(0, 44, W, 1.6, { fill: GOLD });
      logo(M + 16, 22, 15);
      text("THE GRUMBLING GNOLL", M + 40, 22, 15, serifB, GOLD);
      text(subtitle, M + 40, 35, 8.5, serifI, rgb(0.93, 0.89, 0.81));
      if (info.campaign) right(info.campaign, W - M, 27, 9.5, serifI, rgb(0.93, 0.89, 0.81));
    } else {
      logo(M + 12, 20, 11);
      text("THE GRUMBLING GNOLL", M + 30, 20, 12, serifB, RED);
      text(subtitle, M + 30, 32, 8, serifI, MUTED);
      if (info.campaign) right(info.campaign, W - M, 24, 9, serifI, MUTED);
      hline(M, W - M, 40, RED, 1.2);
    }
  }
  function footer() {
    hline(M, W - M, H - 28, th.line, 0.5);
    center(`${d.name}  ·  The Grumbling Gnoll character sheet  ·  page ${pageNo}`, W / 2, H - 17, 7.5, serifI, MUTED);
  }
  function newPage(subtitle: string) {
    if (pageNo) footer();
    page = pdf.addPage([W, H]);
    pageNo++;
    if (th.page) page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: th.page });
    banner(subtitle);
    return 62; // where content starts
  }
  const BOTTOM = H - 40;

  // =====================================================================================================
  // PAGE 1: at the table
  // =====================================================================================================
  let t = newPage("At the table");

  // Who
  const nameX = portrait ? M + 70 : M;
  if (portrait) {
    rect(M - 1.5, t - 1.5, 63, 63, { fill: GOLD });
    page.drawImage(portrait, { x: M, y: top2y(t + 60), width: 60, height: 60 });
  }
  text(d.name || "Unnamed", nameX, t + 20, 22, serifB, RED);
  text(`Level ${dv.level} ${d.species || ""} ${classSummary(d)}`.replace(/\s+/g, " "), nameX, t + 35, f(11));
  const facts: [string, string][] = [["Background", d.background], ["Alignment", d.alignment], ["Player", info.player], ["XP", String(d.experience || 0)], ["Rules", `5e ${d.rulesVersion}`]];
  let fx = nameX;
  for (const [k, v] of facts) {
    text(k.toUpperCase(), fx, t + 48, 6, sansB, MUTED);
    text(v || "-", fx, t + 58, f(8.5), sans);
    fx += Math.max(58, width(v || "-", f(8.5), sans) + 14);
  }
  if (info.status !== "approved") right("DRAFT - not yet approved by the DM", W - M, t + 12, 8, sansB, RED);
  t += 72;
  const top1 = t;

  // ---- left column: abilities with their saves and skills ----
  const LW = 196, RX = M + LW + 12, RW = W - M - RX;
  const rowH = f(12.2);
  let ly = top1;
  for (const a of ABILITIES) {
    const skills = SKILLS.filter((s) => s.ability === a);
    const h = Math.max(f(50), 10 + (1 + skills.length) * rowH + 6);
    rect(M, ly, LW, h, { fill: th.box, border: th.line, bw: 0.9 });
    // ability "gem"
    text(ABILITY_NAMES[a].toUpperCase(), M + 6, ly + 10, 6.5, sansB, MUTED);
    center(fmtMod(dv.mods[a]), M + 32, ly + 34, f(22), serifB);
    page.drawEllipse({ x: M + 32, y: top2y(ly + 42), xScale: 13, yScale: 6.5, color: WHITE, borderColor: th.line, borderWidth: 0.8 });
    center(String(d.abilities[a]), M + 32, top1 > 0 ? ly + 44.6 : 0, 7.5, sansB);
    // saving throw + skills
    let ry = ly + 12 + (rowH - 4);
    const colX = M + 70;
    const line = (label: string, val: number, prof: boolean, expert: boolean, bold = false) => {
      dot(colX + 4, ry - 3, 3.1, prof || expert, expert ? GOLD : INK);
      if (expert) page.drawCircle({ x: colX + 4, y: top2y(ry - 3), size: 4.4, borderColor: GOLD, borderWidth: 0.8 });
      text(fmtMod(val), colX + 13, ry, f(9), sansB);
      text(label, colX + 33, ry, f(9), bold ? serifB : serif);
      ry += rowH;
    };
    line("Saving throw", dv.saves[a], d.saveProficiencies.includes(a), false, true);
    hline(colX, M + LW - 6, ry - rowH + 3.4, th.line, 0.4);
    for (const s of skills) line(s.name, dv.skills[s.key], d.skillProficiencies.includes(s.key), d.skillExpertise.includes(s.key));
    ly += h + 5;
  }
  text("filled dot = proficient, ringed gold = expertise", M, ly + 5, 6.5, serifI, MUTED);
  ly += 12;
  // passive senses
  const pw = (LW - 8) / 3;
  const passives: [string, number][] = [["Perception", dv.passivePerception], ["Insight", 10 + dv.skills.insight], ["Investigation", 10 + dv.skills.investigation]];
  passives.forEach(([k, v], i) => {
    const x = M + i * (pw + 4);
    box(x, ly, pw, 38, k);
    center("PASSIVE", x + pw / 2, ly + 8, 5.6, sansB, MUTED);
    center(String(v), x + pw / 2, ly + 24, f(15), serifB);
  });
  ly += 44;
  // proficiencies on whatever is left of the column
  const profH = BOTTOM - ly - 4;
  if (profH > 50) {
    box(M, ly, LW, profH);
    text("PROFICIENCIES & LANGUAGES", M + 6, ly + 10, 6.3, sansB, MUTED);
    const lines = wrap(plain(d.proficienciesText) || "", serif, f(8), LW - 12, clean);
    const room = Math.floor((profH - 18) / f(9.4));
    lines.slice(0, room).forEach((l, i) => text(l, M + 6, ly + 21 + i * f(9.4), f(8)));
    if (lines.length > room) text("(continues on page 2)", M + 6, ly + profH - 5, 6.5, serifI, MUTED);
    else if (!lines.length && form) field("prof", M + 4, ly + 14, LW - 8, profH - 18, "", 8, { multiline: true });
  }
  const profOverflow = (() => { const lines = wrap(plain(d.proficienciesText) || "", serif, f(8), LW - 12, clean); const room = Math.max(0, Math.floor((profH - 18) / f(9.4))); return profH > 50 ? lines.slice(room) : lines; })();

  // ---- right column: a stack of blocks; whatever doesn't fit goes to the top of page 2 ----
  interface Block { h: number; draw: (x: number, t: number, w: number) => void }
  const blocks: Block[] = [];
  const deferred: Block[] = [];
  let ry1 = top1;
  const place = (b: Block, gap = 6) => {
    if (ry1 + b.h > BOTTOM) { deferred.push(b); return; }
    b.draw(RX, ry1, RW);
    ry1 += b.h + gap;
  };

  // Armor class, initiative, speed, proficiency bonus
  place({ h: 48, draw: (x, y, w) => {
    const items: [string, string][] = [["Armor Class", String(dv.ac)], ["Initiative", fmtMod(dv.initiative)], ["Speed", `${d.speed} ft`], ["Prof. Bonus", fmtMod(dv.proficiencyBonus)]];
    const bw = (w - 3 * 5) / 4;
    items.forEach(([k, v], i) => { const bx = x + i * (bw + 5); box(bx, y, bw, 48, k); center(v, bx + bw / 2, y + 30, f(19), serifB); });
  } });

  // Hit points, hit dice
  place({ h: 64, draw: (x, y, w) => {
    const hw = w * 0.58;
    box(x, y, hw, 64, "Hit Points");
    text(`Maximum`, x + 8, y + 12, 6.5, sansB, MUTED);
    text(String(dv.maxHp), x + 8, y + 30, f(17), serifB);
    text("CURRENT", x + 56, y + 12, 6.5, sansB, MUTED);
    rect(x + 56, y + 15, hw * 0.4, 30, { fill: WHITE, border: th.line });
    field("hp_current", x + 58, y + 17, hw * 0.4 - 4, 26, form ? String(d.hp.current) : "", 16, { underline: false, align: "c" });
    text("TEMP", x + 56 + hw * 0.4 + 8, y + 12, 6.5, sansB, MUTED);
    rect(x + 56 + hw * 0.4 + 8, y + 15, hw - 56 - hw * 0.4 - 16, 30, { fill: WHITE, border: th.line });
    field("hp_temp", x + 56 + hw * 0.4 + 10, y + 17, hw - 56 - hw * 0.4 - 20, 26, form && d.hp.temp ? String(d.hp.temp) : "", 16, { underline: false, align: "c" });
    // Hit dice
    const hx = x + hw + 5, hwid = w - hw - 5;
    box(hx, y, hwid, 64, "Hit Dice (tick when spent)");
    const pools = hitDicePools(d);
    let py = y + 14;
    for (const p of pools.slice(0, 3)) {
      text(`d${p.die}`, hx + 7, py + 8, f(9), sansB);
      const shown = Math.min(p.total, 10), bs = 8.5;
      for (let i = 0; i < shown; i++) tick(`hd_d${p.die}`, hx + 30 + i * (bs + 2.6), py, bs, form ? i < (d.hitDiceUsed[`d${p.die}`] ?? 0) : false);
      if (p.total > shown) text(`x${p.total}`, hx + 30 + shown * (bs + 2.6) + 1, py + 8, 7, sans, MUTED);
      py += 14;
    }
    if (!pools.length) text(dv.hitDice || "-", hx + 8, py + 8, f(9), sans);
  } });

  // Death saves, inspiration, exhaustion
  place({ h: 52, draw: (x, y, w) => {
    const dw = 128;
    box(x, y, dw, 52, "Death Saves");
    text("Successes", x + 8, y + 19, f(7.5), sans, MUTED);
    text("Failures", x + 8, y + 35, f(7.5), sans, MUTED);
    for (let i = 0; i < 3; i++) { tick("ds_ok", x + 56 + i * 17, y + 12, 10, form ? i < d.deathSaves.successes : false, true); tick("ds_fail", x + 56 + i * 17, y + 28, 10, form ? i < d.deathSaves.failures : false, true); }
    const iw = 84;
    box(x + dw + 5, y, iw, 52, is2024 ? "Heroic Inspiration" : "Inspiration");
    if (form) tick("insp", x + dw + 5 + iw / 2 - 9, y + 12, 18, d.inspiration, true);
    else page.drawCircle({ x: x + dw + 5 + iw / 2, y: top2y(y + 22), size: 10, borderColor: GOLD, borderWidth: 1.6, color: WHITE });
    const ex = x + dw + iw + 10, ew = w - dw - iw - 10;
    box(ex, y, ew, 52, "Exhaustion level");
    const bs = Math.min(18, (ew - 14 - 5 * 3) / 6);
    for (let i = 0; i < 6; i++) {
      const bx = ex + 7 + i * (bs + 3);
      tick("exh", bx, y + 11, bs, form ? i < d.exhaustion : false);
      center(String(i + 1), bx + bs / 2, y + 11 + bs + 8, 6.5, sans, MUTED);
    }
  } });

  // Conditions
  place({ h: 62, draw: (x, y, w) => {
    box(x, y, w, 62, "Conditions (tick any that apply)");
    const cols = 4, cw = (w - 12) / cols;
    const on = (c: string) => !!form && d.conditions.some((x) => x.toLowerCase() === c.toLowerCase());
    CONDITION_BOXES.forEach((c, i) => {
      const cx = x + 6 + (i % cols) * cw, cy = y + 9 + Math.floor(i / cols) * 11.2;
      tick("cond", cx, cy, 7, on(c));
      text(c, cx + 10, cy + 6.2, f(7), sans);
    });
    const other = d.conditions.filter((c) => !CONDITION_BOXES.some((b) => b.toLowerCase() === c.toLowerCase()));
    const ox = x + 6 + 2 * cw, oy = y + 9 + 3 * 11.2;
    text("Other:", ox, oy + 6.2, f(7), sans, MUTED);
    field("cond_other", ox + 26, oy - 1, cw * 2 - 30, 9, form ? other.join(", ") : "", 7);
  } });

  // Attacks
  const attackRows = Math.max(5, Math.min(8, d.attacks.length));
  const shownAttacks = d.attacks.slice(0, attackRows);
  place({ h: 18 + attackRows * f(21), draw: (x, y, w) => {
    heading("Attacks", x, y + 10, w);
    const c1 = x, c2 = x + w * 0.31, c3 = x + w * 0.41, c4 = x + w * 0.66;
    text("NAME", c1, y + 21, 6, sansB, MUTED); text("HIT", c2, y + 21, 6, sansB, MUTED); text("DAMAGE & TYPE", c3, y + 21, 6, sansB, MUTED);
    text(is2024 ? "RANGE / PROPERTIES / MASTERY" : "RANGE / PROPERTIES", c4, y + 21, 6, sansB, MUTED);
    for (let i = 0; i < attackRows; i++) {
      const ry = y + 24 + i * f(21);
      hline(x, x + w, ry + f(21) - 1, th.line, 0.4);
      const a = shownAttacks[i];
      if (!a) { if (form) field("atk", x, ry + 2, w, f(17), "", 9); continue; }
      const l = attackLine(a, dv);
      text(a.name || "-", c1, ry + 12, fit(a.name || "-", c2 - c1 - 4, f(9.5), serifB), serifB);
      text(l.hit, c2, ry + 12, f(9.5), sansB);
      text(l.dmg, c3, ry + 12, fit(l.dmg, c4 - c3 - 4, f(8.5), sans), sans);
      const extra = [l.range, is2024 && a.mastery ? `Mastery: ${a.mastery}` : ""].filter(Boolean).join(" · ");
      const lines = wrap(extra, sans, f(6.8), x + w - c4, clean).slice(0, 2);
      lines.forEach((s, k) => text(s, c4, ry + 8.5 + k * f(7.8), f(6.8), sans, MUTED));
    }
  } });
  if (d.attacks.length > attackRows) deferred.push({ h: 18 + (d.attacks.length - attackRows) * f(21), draw: (x, y, w) => {
    heading("More attacks", x, y + 10, w);
    d.attacks.slice(attackRows).forEach((a, i) => { const l = attackLine(a, dv); const ry = y + 24 + i * f(21); hline(x, x + w, ry + f(21) - 1, th.line, 0.4); text(a.name || "-", x, ry + 12, f(9.5), serifB); text(l.hit, x + w * 0.31, ry + 12, f(9.5), sansB); text(l.dmg, x + w * 0.41, ry + 12, f(8.5), sans); text([l.range, a.mastery ? `Mastery: ${a.mastery}` : ""].filter(Boolean).join(" · "), x + w * 0.66, ry + 12, f(6.8), sans, MUTED); });
  } });

  // Spellcasting at a glance
  const hasSpells = d.spells.length > 0 || dv.spellSlots.some((n) => n > 0) || dv.pact.count > 0;
  if (hasSpells) {
    const slotRows = dv.spellSlots.filter((n) => n > 0).length + (dv.pact.count ? 1 : 0);
    const blockH = Math.max(66, 22 + slotRows * 12.5 + 6);
    place({ h: blockH, draw: (x, y, w) => {
      box(x, y, w, blockH);
      text("SPELLCASTING", x + 8, y + 11, 6.3, sansB, MUTED);
      const stats: [string, string][] = [["Ability", dv.spellAbility ? ABILITY_NAMES[dv.spellAbility].slice(0, 3).toUpperCase() : "-"], ["Save DC", String(dv.spellSaveDC ?? "-")], ["Attack", dv.spellAttack != null ? fmtMod(dv.spellAttack) : "-"]];
      stats.forEach(([k, v], i) => { const sx = x + 8 + i * 52; center(v, sx + 20, y + 33, f(17), serifB); center(k.toUpperCase(), sx + 20, y + 44, 6, sansB, MUTED); });
      // slots
      const sx = x + 172, sw = w - 180;
      let cx = sx, cy = y + 11;
      const levels = dv.spellSlots.map((n, i) => ({ n, i })).filter((s) => s.n > 0);
      const entries = [...levels.map((s) => ({ label: ordinal(s.i + 1), n: s.n, used: d.spellSlotsUsed[s.i] ?? 0, key: `slot${s.i + 1}` })), ...(dv.pact.count ? [{ label: `Pact L${dv.pact.level}`, n: dv.pact.count, used: d.pactSlotsUsed, key: "pact" }] : [])];
      entries.forEach((e, i) => {
        cx = sx; cy = y + 12 + i * 12.5;
        text(e.label, cx, cy + 7, f(7.2), sansB, MUTED);
        for (let k = 0; k < Math.min(e.n, 6); k++) tick(e.key, cx + 34 + k * 11, cy, 8.5, form ? k < e.used : false);
      });
      if (!entries.length) text("(no slots)", sx, y + 20, 8, serifI, MUTED);
      text("Spells are on the spell page.", x + 8, y + 59, 6.8, serifI, MUTED);
    } });
  }

  // Limited-use features
  const resRows = Math.max(3, Math.min(7, d.resources.length));
  place({ h: 20 + resRows * f(15.5), draw: (x, y, w) => {
    heading("Limited-use features", x, y + 10, w);
    right("ticks come back on a short rest (SR) or long rest (LR)", x + w, y + 10, 6.5, serifI, MUTED);
    for (let i = 0; i < resRows; i++) {
      const ry = y + 17 + i * f(15.5);
      hline(x, x + w, ry + f(15.5) - 1, th.line, 0.4);
      const r = d.resources[i];
      if (!r) { field("res_name", x, ry + 2, w * 0.36, f(12), "", 8.5); for (let k = 0; k < 5; k++) tick("res", x + w * 0.4 + k * 12, ry + 2.5, 9); text("SR  /  LR", x + w - 36, ry + 10, 6.8, sansB, MUTED); continue; }
      text(r.name || "-", x, ry + 10.5, f(9), serifB);
      const shown = Math.min(r.max, 10);
      if (r.max <= 10) for (let k = 0; k < shown; k++) tick(`res_${r.id}`, x + w * 0.4 + k * 12, ry + 2.5, 9, form ? k < r.used : false);
      else { text("used", x + w * 0.4, ry + 10.5, 7, sans, MUTED); field(`res_${r.id}`, x + w * 0.4 + 22, ry + 1.5, 26, f(12), form ? String(r.used) : "", 8.5, { align: "c" }); text(`of ${r.max}`, x + w * 0.4 + 52, ry + 10.5, 7.5, sans); }
      text(r.reset === "short" ? "SR" : r.reset === "long" ? "LR" : "manual", x + w - 30, ry + 10.5, 7, sansB, MUTED);
      if (r.note) text(r.note.slice(0, 40), x + w * 0.4 + (r.max <= 10 ? shown * 12 + 4 : 80), ry + 10.5, 6.6, serifI, MUTED);
    }
  } });
  if (d.resources.length > resRows) deferred.push({ h: 18 + (d.resources.length - resRows) * f(15.5), draw: (x, y, w) => {
    heading("More limited-use features", x, y + 10, w);
    d.resources.slice(resRows).forEach((r, i) => { const ry = y + 17 + i * f(15.5); hline(x, x + w, ry + f(15.5) - 1, th.line, 0.4); text(r.name || "-", x, ry + 10.5, f(9), serifB); for (let k = 0; k < Math.min(r.max, 10); k++) tick(`res_${r.id}`, x + w * 0.4 + k * 12, ry + 2.5, 9, form ? k < r.used : false); text(r.reset === "short" ? "SR" : r.reset === "long" ? "LR" : "manual", x + w - 30, ry + 10.5, 7, sansB, MUTED); });
  } });

  // Combat features & defenses: whatever space is left on the page
  const cfH = BOTTOM - ry1;
  if (cfH >= 56) {
    box(RX, ry1, RW, cfH);
    text("COMBAT FEATURES & DEFENSES", RX + 8, ry1 + 11, 6.3, sansB, MUTED);
    const rows = ["Resistances / immunities", "Senses", "Special actions & reactions", "Other"];
    const ph = (cfH - 16) / rows.length;
    rows.forEach((label, i) => {
      const yy = ry1 + 16 + i * ph;
      text(label, RX + 8, yy + 8, f(7), sansB, MUTED);
      field(`cf${i}`, RX + 8 + Math.max(width(label, f(7), sansB) + 6, 96), yy - 1, RW - 16 - Math.max(width(label, f(7), sansB) + 6, 96), 11, i === 1 ? `Passive Perception ${dv.passivePerception}` : "", 8);
    });
  } else if (cfH > 0 || true) {
    deferred.push({ h: 70, draw: (x, y, w) => {
      box(x, y, w, 70);
      text("COMBAT FEATURES & DEFENSES", x + 8, y + 11, 6.3, sansB, MUTED);
      ["Resistances / immunities", "Senses", "Special actions & reactions", "Other"].forEach((label, i) => { text(label, x + 8, y + 24 + i * 11.5, f(7), sansB, MUTED); field(`cf${i}`, x + 110, y + 15 + i * 11.5, w - 118, 11, "", 8); });
    } });
  }
  void blocks;

  // =====================================================================================================
  // PAGE 2: features, gear, notes
  // =====================================================================================================
  t = newPage("Features, gear & notes");
  const CW = 300, C2X = M + CW + 14, C2W = W - M - C2X;
  let y2 = t;
  // things that did not fit on page 1
  for (const b of deferred) { b.draw(M, y2, W - 2 * M); y2 += b.h + 8; }
  if (profOverflow.length) {
    heading("Proficiencies & languages (continued)", M, y2 + 10, W - 2 * M); y2 += 18;
    for (const l of profOverflow) { text(l, M, y2 + 8, f(9)); y2 += f(11); }
    y2 += 8;
  }
  const colTop = y2;

  // Features & traits (left), flows onto later pages if long
  const featLines = wrap(plain(d.features) || "", serif, f(9), CW, clean);
  heading("Features & traits", M, colTop + 10, CW);
  let fy = colTop + 24;
  const lineH = f(11);
  let fi = 0;
  const maxLeft = Math.floor((BOTTOM - fy) / lineH);
  if (!featLines.length) { text("(Class features, species traits and feats go here.)", M, fy + 8, 8.5, serifI, MUTED); if (form) field("features", M, fy + 14, CW, BOTTOM - fy - 16, "", 9, { multiline: true }); }
  else { for (; fi < Math.min(featLines.length, maxLeft); fi++) { text(featLines[fi], M, fy + 8, f(9)); fy += lineH; } }

  // Equipment (right)
  let ey = colTop;
  heading("Equipment", C2X, ey + 10, C2W);
  ey += 20;
  const coinW = (C2W - 4 * 4) / 5;
  (["cp", "sp", "ep", "gp", "pp"] as const).forEach((k, i) => {
    const cx = C2X + i * (coinW + 4);
    box(cx, ey, coinW, 34, k.toUpperCase());
    field(`coin_${k}`, cx + 3, ey + 4, coinW - 6, 20, form ? String(d.currency[k] ?? 0) : "", 12, { underline: false, align: "c" });
    if (!form && d.currency[k]) center(String(d.currency[k]), cx + coinW / 2, ey + 20, f(12), serifB);
  });
  ey += 42;
  // attunement
  text("ATTUNEMENT (3 SLOTS)", C2X, ey + 6, 6.3, sansB, MUTED);
  ey += 9;
  const attuned = d.inventory.filter((i) => i.attuned && i.name);
  for (let i = 0; i < 3; i++) {
    tick("attune", C2X, ey + 2, 9, form ? i < attuned.length : false);
    field(`attune_name`, C2X + 14, ey, C2W - 14, 12, attuned[i]?.name ?? "", 8.5);
    if (!form && attuned[i]) text(attuned[i].name, C2X + 15, ey + 9, f(8.5));
    ey += 14.5;
  }
  ey += 6;
  const items = d.inventory.filter((i) => i.name);
  const itemLines: string[] = items.map((i) => `${i.qty > 1 ? `${i.qty} × ` : ""}${i.name}${i.equipped ? "  [worn/held]" : ""}${i.attuned ? "  [attuned]" : ""}`);
  text("PACK & POSSESSIONS", C2X, ey + 6, 6.3, sansB, MUTED);
  ey += 10;
  const itemH = f(10.8);
  const room = Math.max(0, Math.floor((BOTTOM - 140 - ey) / itemH));
  const blankRows = items.length ? 0 : room;
  let ii = 0;
  for (; ii < Math.min(itemLines.length, room); ii++) { const l = wrap(itemLines[ii], serif, f(8.8), C2W, clean)[0] ?? ""; text(l, C2X, ey + 8, f(8.8)); hline(C2X, C2X + C2W, ey + itemH - 1, th.soft, 0.4); ey += itemH; }
  for (let b = 0; b < blankRows; b++) { hline(C2X, C2X + C2W, ey + itemH - 1, th.soft, 0.4); ey += itemH; }
  const itemOverflow = itemLines.slice(ii);
  if (itemOverflow.length) { text(`+ ${itemOverflow.length} more items (next page)`, C2X, ey + 8, 7.5, serifI, MUTED); ey += 12; }
  ey += 6;
  // notes (fillable)
  const noteH = BOTTOM - ey;
  const notesAsField = !!form && d.notes.length <= MAX_FIELD_TEXT;
  if (noteH > 30) {
    heading("Notes", C2X, ey + 10, C2W);
    const noteLines = wrap(plain(d.notes), serif, f(8.8), C2W - 4, clean);
    const nlRoom = Math.floor((noteH - 18) / f(10.4));
    if (notesAsField) field("notes", C2X, ey + 16, C2W, noteH - 18, d.notes ? clean(plain(d.notes)) : "", 9, { multiline: true });
    else noteLines.slice(0, nlRoom).forEach((l, i) => text(l, C2X, ey + 26 + i * f(10.4), f(8.8)));
    for (let i = 0; !notesAsField && i < Math.max(0, nlRoom); i++) hline(C2X, C2X + C2W, ey + 28 + i * f(10.4), th.soft, 0.4);
  }
  const notesOverflow = (() => { if (notesAsField) return []; const lines = wrap(plain(d.notes), serif, f(8.8), C2W - 4, clean); const nlRoom = noteH > 30 ? Math.floor((noteH - 18) / f(10.4)) : 0; return lines.slice(nlRoom); })();

  // Anything that ran past the bottom continues on its own page
  const rest: { title: string; lines: string[]; size?: number }[] = [];
  if (fi < featLines.length) rest.push({ title: "Features & traits (continued)", lines: featLines.slice(fi) });
  if (itemOverflow.length) rest.push({ title: "Equipment (continued)", lines: itemOverflow });
  if (notesOverflow.length) rest.push({ title: "Notes (continued)", lines: notesOverflow });
  if (rest.length) {
    t = newPage("Continued");
    let cy = t;
    for (const part of rest) {
      const ls = part.title.startsWith("Features") ? wrap(part.lines.join("\n"), serif, f(9), W - 2 * M, clean) : part.lines;
      if (cy + 40 > BOTTOM) { t = newPage("Continued"); cy = t; }
      heading(part.title, M, cy + 10, W - 2 * M); cy += 22;
      for (const l of ls) { if (cy + lineH > BOTTOM) { t = newPage("Continued"); cy = t; } text(l, M, cy + 8, f(9)); cy += lineH; }
      cy += 12;
    }
  }

  // =====================================================================================================
  // SPELLS
  // =====================================================================================================
  const spells = d.spells.filter((s) => s.name);
  if (hasSpells) {
    t = newPage("Spells");
    box(M, t, W - 2 * M, 58);
    text("SPELLCASTING", M + 8, t + 10, 6.3, sansB, MUTED);
    const hdr: [string, string][] = dv.casters.length > 1 && d.overrides.spellSaveDC == null
      ? []
      : [["Ability", dv.spellAbility ? ABILITY_NAMES[dv.spellAbility] : "-"], ["Save DC", String(dv.spellSaveDC ?? "-")], ["Spell attack", dv.spellAttack != null ? fmtMod(dv.spellAttack) : "-"]];
    const prepared = spells.filter((s) => s.level > 0 && s.prepared).length;
    const maxPrep = canPrepare(d, dv);
    hdr.push(["Prepared", maxPrep ? `${prepared} of ${maxPrep}` : String(prepared)]);
    if (!hdr.length || dv.casters.length > 1) {
      dv.casters.forEach((c, i) => text(`${c.className}: ${ABILITY_NAMES[c.ability]}, save DC ${c.dc}, attack ${fmtMod(c.attack)}`, M + 130, t + 24 + i * 11, f(8.5), sansB));
    }
    const hw = dv.casters.length > 1 && d.overrides.spellSaveDC == null ? 0 : 110;
    hdr.slice(dv.casters.length > 1 && d.overrides.spellSaveDC == null ? 3 : 0).forEach(([k, v], i) => {
      const hx = M + 10 + i * (hw + 14);
      center(v, hx + hw / 2, t + 34, v.length > 9 ? f(13) : f(17), serifB);
      center(k.toUpperCase(), hx + hw / 2, t + 47, 6.3, sansB, MUTED);
    });
    // slots per level in the header, right side
    t += 66;
    let sy = t;
    const levels = dv.spellSlots.map((n, i) => ({ n, i })).filter((s) => s.n > 0);
    const slotFor = (lvl: number) => { const s = levels.find((x) => x.i + 1 === lvl); return s ? { n: s.n, used: d.spellSlotsUsed[s.i] ?? 0 } : null; };
    void sy;
    const sw = W - 2 * M;
    const COL = { name: M + 14, time: M + 160, range: M + 214, dur: M + 270, what: M + 330 };
    let yy = t;
    const columnHeads = () => { text("SPELL", COL.name, yy + 6, 5.8, sansB, MUTED); text("CAST", COL.time, yy + 6, 5.8, sansB, MUTED); text("RANGE", COL.range, yy + 6, 5.8, sansB, MUTED); text("LASTS", COL.dur, yy + 6, 5.8, sansB, MUTED); text("WHAT IT DOES", COL.what, yy + 6, 5.8, sansB, MUTED); yy += 10; };
    columnHeads();
    const ensureRoom = (need: number) => { if (yy + need > BOTTOM) { yy = newPage("Spells (continued)"); columnHeads(); } };
    const levelsPresent = new Set<number>([...spells.map((s) => s.level), ...levels.map((l) => l.i + 1), ...(spells.some((s) => s.level === 0) ? [0] : [])]);
    for (const lvl of [...levelsPresent].sort((a, b) => a - b)) {
      const here = spells.filter((s) => s.level === lvl);
      ensureRoom(40);
      const slot = slotFor(lvl);
      rect(M, yy, sw, 15, { fill: th.soft });
      text(lvl === 0 ? "CANTRIPS" : `${ordinal(lvl).toUpperCase()} LEVEL`, M + 6, yy + 11, f(8.5), serifB, RED);
      if (lvl > 0 && slot) {
        text("slots:", M + 100, yy + 10.5, 7, sans, MUTED);
        for (let k = 0; k < Math.min(slot.n, 9); k++) tick(`sp_slot${lvl}`, M + 124 + k * 12, yy + 3.5, 8.5, form ? k < slot.used : false);
      }
      if (lvl > 0 && dv.pact.count && lvl === dv.pact.level) {
        const px = M + 124 + (slot ? Math.min(slot.n, 9) * 12 : 0) + 16;
        text("pact slots:", px, yy + 10.5, 7, sans, MUTED);
        for (let k = 0; k < dv.pact.count; k++) tick("sp_pact", px + 40 + k * 12, yy + 3.5, 8.5, form ? k < d.pactSlotsUsed : false);
      }
      yy += 18;
      if (!here.length) { text(lvl === 0 ? "(no cantrips listed)" : "(none listed)", M + 14, yy + 7, 7.5, serifI, MUTED); yy += 12; continue; }
      for (const s of here) {
        const si = spellInfo(s.name, s.notes ?? "", d, dv);
        const lines = wrap(si.brief, sans, f(7), W - M - COL.what, clean).slice(0, 3);
        const rh = Math.max(f(13), lines.length * f(8.2) + 5);
        ensureRoom(rh + 2);
        if (lvl > 0) { page.drawCircle({ x: M + 6, y: top2y(yy + 6.5), size: 3, borderColor: INK, borderWidth: 0.7, color: s.prepared ? INK : undefined }); }
        text(s.name + (si.ritual ? " (R)" : "") + (si.concentration ? " (C)" : ""), COL.name, yy + 8.5, f(8.8), serifB);
        text(si.time, COL.time, yy + 8.5, f(6.8), sans); text(si.range, COL.range, yy + 8.5, f(6.8), sans); text(si.duration, COL.dur, yy + 8.5, f(6.8), sans);
        lines.forEach((l, k) => text(l, COL.what, yy + 8 + k * f(8.2), f(7), sans));
        hline(M, W - M, yy + rh, th.soft, 0.4);
        yy += rh + 1.5;
      }
      yy += 5;
    }
    text("● prepared    (C) needs concentration    (R) can be cast as a ritual", M, Math.min(yy + 8, BOTTOM + 8), 6.8, serifI, MUTED);

    // ---- optional spell cards: the full SRD text ----
    if (opts.spellCards && spells.length) {
      newPage("Spell cards");
      let cy = 62, colIdx = 0, rowBottom = 62;
      const cardW = (W - 2 * M - 12) / 2;
      const colY = [62, 62];
      const ordered = [...spells].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
      for (const s of ordered) {
        const si = spellInfo(s.name, s.notes ?? "", d, dv);
        const sr = si.srd;
        const body = sr ? plain(sr.desc) : "This spell is not in the free rules that come with the site. Check your book, or add it to the campaign Compendium.";
        const higher = sr?.higher ? `At higher levels: ${plain(sr.higher)}` : "";
        const meta = sr ? [`${s.level === 0 ? `${sr.school} cantrip` : `${ordinal(s.level)}-level ${String(sr.school).toLowerCase()}`}${sr.ritual ? " (ritual)" : ""}`, `Casting time: ${sr.castingTime}`, `Range: ${sr.range}`, `Components: ${sr.components}`, `Duration: ${sr.duration}`] : [s.level === 0 ? "Cantrip" : `${ordinal(s.level)} level`];
        const size = f(7.6);
        const metaLines = meta.flatMap((m, i) => wrap(m, i === 0 ? serifI : sans, f(7), cardW - 14, clean));
        const bodyLines = wrap(body, serif, size, cardW - 14, clean);
        const hiLines = higher ? wrap(higher, serifI, size, cardW - 14, clean) : [];
        const lh = f(9.2);
        const h = 18 + metaLines.length * f(8.4) + 6 + (bodyLines.length + hiLines.length + (hiLines.length ? 0.5 : 0)) * lh + 8;
        let c = colY[0] <= colY[1] ? 0 : 1;
        if (colY[c] + h > BOTTOM) { c = 1 - c; if (colY[c] + h > BOTTOM) { newPage("Spell cards"); colY[0] = colY[1] = 62; c = 0; } }
        // A spell too long for one card continues on the next card
        const x = M + c * (cardW + 12), y0 = colY[c];
        const maxH = BOTTOM - y0;
        box(x, y0, cardW, Math.min(h, maxH));
        rect(x, y0, cardW, 14, { fill: th.soft, border: th.line, bw: 0.9 });
        text(s.name, x + 7, y0 + 10.5, f(9.5), serifB, RED);
        let cyy = y0 + 24;
        for (const [k, m] of meta.entries()) for (const l of wrap(m, k === 0 ? serifI : sans, f(7), cardW - 14, clean)) { text(l, x + 7, cyy, f(7), k === 0 ? serifI : sans, MUTED); cyy += f(8.4); }
        cyy += 4;
        hline(x + 7, x + cardW - 7, cyy - 6, th.line, 0.5);
        const all = [...bodyLines, ...(hiLines.length ? [""] : []), ...hiLines];
        let li = 0;
        for (; li < all.length && cyy + lh < y0 + maxH - 4; li++) { text(all[li], x + 7, cyy + 4, size, li >= bodyLines.length + 1 && hiLines.length ? serifI : serif); cyy += lh; }
        if (li < all.length) text("...text continues in your book or the Compendium", x + 7, y0 + maxH - 6, 6.5, serifI, MUTED);
        colY[c] = y0 + Math.min(h, maxH) + 8;
      }
      void cy; void colIdx; void rowBottom;
    }
  }

  // =====================================================================================================
  // ROLEPLAY
  // =====================================================================================================
  t = newPage("Roleplay");
  const pic = fullBody ?? portrait;
  const imgW = fullBody ? 190 : portrait ? 130 : 0;
  const rpW = W - 2 * M - (pic ? imgW + 16 : 0);
  if (pic) {
    const ih = Math.min(BOTTOM - t - 6, (pic.height / pic.width) * imgW);
    const iw = Math.min(imgW, (pic.width / pic.height) * ih);
    rect(W - M - iw - 2 - (imgW - iw) / 2, t - 2, iw + 4, ih + 4, { fill: GOLD });
    page.drawImage(pic, { x: W - M - imgW + (imgW - iw) / 2, y: top2y(t + ih), width: iw, height: ih });
  }
  const labelled = (title: string, body: string, h: number, key: string, yTop: number, prompts?: string[]) => {
    heading(title, M, yTop + 10, rpW);
    const lines = wrap(plain(body), serif, f(9.5), rpW, clean);
    const lh2 = f(12);
    const n = Math.floor((h - 24) / lh2);
    if (form && body.length <= MAX_FIELD_TEXT) { field(key, M, yTop + 16, rpW, h - 18, plain(body), 9.5, { multiline: true }); return []; }
    else {
      const empty = !plain(body).trim();
      if (!empty) lines.slice(0, n).forEach((l, i) => text(l, M, yTop + 26 + i * lh2, f(9.5)));
      for (let i = 0; empty && i < n; i++) hline(M, M + rpW, yTop + 28 + i * lh2, th.line, 0.35);
      if (empty && prompts) prompts.forEach((p, i) => text(p, M, yTop + 26 + i * (h - 24) / prompts.length, f(8), sansB, MUTED));
    }
    return plain(body).trim() ? lines.slice(n) : [];
  };
  const pH = 170;
  const pOver = labelled("Personality, ideals, bonds & flaws", d.personality, pH, "personality", t, ["Personality traits", "Ideals", "Bonds", "Flaws"]);
  const bH = BOTTOM - (t + pH + 10);
  const bOver = labelled("Backstory", d.backstory, bH, "backstory", t + pH + 10);
  if (pOver.length || bOver.length) {
    t = newPage("Roleplay (continued)");
    let cy = t;
    for (const [title, ls] of [["Personality, ideals, bonds & flaws (continued)", pOver], ["Backstory (continued)", bOver]] as [string, string[]][]) {
      if (!ls.length) continue;
      heading(title, M, cy + 10, W - 2 * M); cy += 22;
      for (const l of wrap(ls.join("\n"), serif, f(9.5), W - 2 * M, clean)) { if (cy + 14 > BOTTOM) { t = newPage("Roleplay (continued)"); cy = t; } text(l, M, cy + 8, f(9.5)); cy += f(12); }
      cy += 12;
    }
  }

  // =====================================================================================================
  // QUICK REFERENCE
  // =====================================================================================================
  if (opts.quickRef) {
    const cols = [{ x: M, w: (W - 2 * M - 16) / 2 }, { x: M + (W - 2 * M - 16) / 2 + 16, w: (W - 2 * M - 16) / 2 }];
    const rules = is2024 ? CONDITIONS_2024 : CONDITIONS_2014;
    const ex = exhaustionRule(d.rulesVersion);
    const blocks: [string, { name: string; text: string }[]][] = [
      ["Actions in combat", COMBAT_ACTIONS], ["Good to remember", COMBAT_RULES],
      ...(is2024 ? [["Weapon mastery", WEAPON_MASTERY] as [string, { name: string; text: string }[]]] : []),
      ["Conditions", rules.map((c) => ({ name: c.name, text: c.text.join(" ") }))],
      [ex.title, [{ name: "", text: ex.lines.join(" ") }]],
    ];
    // Lay the page out once without drawing to see if it fits on one page; shrink the text a little if not.
    const layout = (scale: number, draw: boolean) => {
      let pages = 1, col = 0, qy = TOP0;
      const next = () => { if (col === 0) { col = 1; qy = TOP0; } else { pages++; if (draw) t = newPage("Quick reference (continued)"); col = 0; qy = TOP0; } };
      const fs = f(7.8) * scale, lh = f(9) * scale, nm = f(8.2) * scale;
      for (const [title, entries] of blocks) {
        const c = () => cols[col];
        if (qy + 90 > BOTTOM) next();
        if (draw) heading(title, c().x, qy + 10, c().w);
        qy += 22;
        for (const e of entries) {
          const lines = wrap(e.text, serif, fs, c().w - 4, clean);
          const h = 10 * scale + lines.length * lh;
          if (qy + h > BOTTOM) { next(); if (draw) heading(`${title} (continued)`, c().x, qy + 10, c().w); qy += 22; }
          if (draw) { text(e.name, c().x, qy + 8 * scale, nm, serifB); lines.forEach((l, i) => text(l, c().x + 2, qy + 8 * scale + lh * (i + 1), fs)); }
          qy += h + 3.5 * scale;
        }
        qy += 6 * scale;
      }
      return pages;
    };
    t = newPage("Quick reference");
    const TOP0 = t;
    let scale = 1;
    for (const sc of [1, 0.95, 0.9, 0.86]) { scale = sc; if (layout(sc, false) === 1) break; }
    layout(scale, true);
    text(SRD_ATTRIBUTION, M, BOTTOM + 6, 6.5, serifI, MUTED);
  }

  footer();
  if (form) form.updateFieldAppearances(sans);
  return pdf.save();
}
