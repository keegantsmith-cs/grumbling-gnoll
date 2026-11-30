// Builds srd/srd-rules.json: classes, subclasses, species, backgrounds and feats from the free SRD,
// for the ⓘ buttons on character sheets. SRD 5.1 (2014 rules) and SRD 5.2 (2024 rules), both CC-BY-4.0.
// Usage: node scripts/build-srd-rules.mjs <path to 5e-database/src>   (the folder holding 2014/ and 2024/)
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2];
const load = (v, f) => JSON.parse(fs.readFileSync(path.join(root, v, "en", `5e-SRD-${f}.json`), "utf8"));
const text = (a) => (Array.isArray(a) ? a.join("\n\n") : a ?? "").trim();
const sign = (n) => (n >= 0 ? `+${n}` : `${n}`);
const out = [];
const add = (rules, kind, name, extra) => out.push({ rules, kind, name, ...extra });
const featureList = (fs_) => fs_.sort((a, b) => a.level - b.level || 0).map((f) => `**${f.name}** (level ${f.level}). ${f.desc}`).join("\n\n");

// ---------------- 2014 (SRD 5.1) ----------------
{
  const v = "2014";
  const features = load(v, "Features");
  const traits = new Map(load(v, "Traits").map((t) => [t.index, t]));
  const traitText = (refs) => (refs ?? []).map((r) => traits.get(r.index)).filter(Boolean).map((t) => `**${t.name}.** ${text(t.desc)}`).join("\n\n");
  for (const c of load(v, "Classes")) {
    const own = features.filter((f) => f.class?.index === c.index && !f.subclass && !f.parent && !f.feature_specific?.subfeature_options).map((f) => ({ name: f.name, level: f.level, desc: text(f.desc) }));
    // a feature repeated at several levels (e.g. Ability Score Improvement) is listed once with all its levels
    const merged = [];
    for (const f of own) { const m = merged.find((x) => x.name === f.name); if (m) m.levels.push(f.level); else merged.push({ ...f, levels: [f.level] }); }
    const body = [
      `**Hit die:** d${c.hit_die}`,
      c.saving_throws?.length ? `**Saving throws:** ${c.saving_throws.map((s) => s.name).join(", ")}` : "",
      c.proficiencies?.length ? `**Proficiencies:** ${c.proficiencies.map((p) => p.name).join(", ")}` : "",
      c.proficiency_choices?.[0]?.desc ? `**Skills:** ${c.proficiency_choices[0].desc}` : "",
      "### Class features",
      merged.sort((a, b) => a.level - b.level).map((f) => `**${f.name}** (level ${f.levels.join(", ")}). ${f.desc}`).join("\n\n"),
    ].filter(Boolean).join("\n\n");
    add(v, "class", c.name, { text: body });
  }
  for (const s of load(v, "Subclasses")) {
    const fs_ = features.filter((f) => f.subclass?.index === s.index && !f.parent).map((f) => ({ name: f.name, level: f.level, desc: text(f.desc) }));
    add(v, "subclass", s.name, { parent: s.class.name, summary: s.subclass_flavor, text: [text(s.desc), "### Features", featureList(fs_)].join("\n\n") });
  }
  for (const r of load(v, "Races")) {
    const body = [
      `**Speed:** ${r.speed} ft.` + (r.ability_bonuses?.length ? ` · **Ability scores:** ${r.ability_bonuses.map((b) => `${b.ability_score.name} ${sign(b.bonus)}`).join(", ")}` : ""),
      r.size_description, r.age, r.alignment, r.language_desc, traitText(r.traits),
    ].filter(Boolean).join("\n\n");
    add(v, "species", r.name, { text: body });
  }
  for (const s of load(v, "Subraces")) {
    const body = [text(s.desc), s.ability_bonuses?.length ? `**Ability scores:** ${s.ability_bonuses.map((b) => `${b.ability_score.name} ${sign(b.bonus)}`).join(", ")}` : "", traitText(s.racial_traits)].filter(Boolean).join("\n\n");
    add(v, "species", s.name, { parent: s.race.name, text: body });
  }
  for (const b of load(v, "Backgrounds")) {
    const body = [
      b.starting_proficiencies?.length ? `**Proficiencies:** ${b.starting_proficiencies.map((p) => p.name.replace(/^Skill: /, "")).join(", ")}` : "",
      b.feature ? `**Feature: ${b.feature.name}.** ${text(b.feature.desc)}` : "",
    ].filter(Boolean).join("\n\n");
    add(v, "background", b.name, { text: body });
  }
  for (const f of load(v, "Feats")) {
    const pre = (f.prerequisites ?? []).map((p) => p.ability_score ? `${p.ability_score.name} ${p.minimum_score}+` : "").filter(Boolean).join(", ");
    add(v, "feat", f.name, { text: [pre ? `*Prerequisite: ${pre}*` : "", text(f.desc)].filter(Boolean).join("\n\n") });
  }
}

// ---------------- 2024 (SRD 5.2) ----------------
{
  const v = "2024";
  const features = load(v, "Features");
  const traits = new Map(load(v, "Traits").map((t) => [t.index, t]));
  const traitText = (refs) => (refs ?? []).map((r) => traits.get(r.index)).filter(Boolean).map((t) => `**${t.name}.** ${text(t.description ?? t.desc)}`).join("\n\n");
  const levelOf = (f) => Number(String(f.level?.index ?? f.level ?? "").split("-").pop()) || 0;
  for (const c of load(v, "Classes")) {
    const own = features.filter((f) => f.class?.index === c.index && !f.subclass && !f.parent).map((f) => ({ name: f.name, level: levelOf(f), desc: text(f.description ?? f.desc) }));
    const merged = [];
    for (const f of own) { const m = merged.find((x) => x.name === f.name); if (m) m.levels.push(f.level); else merged.push({ ...f, levels: [f.level] }); }
    const body = [
      c.primary_ability?.desc ? `**Primary ability:** ${c.primary_ability.desc}` : "",
      `**Hit die:** d${c.hit_die}`,
      c.saving_throws?.length ? `**Saving throws:** ${c.saving_throws.map((s) => s.name).join(", ")}` : "",
      c.proficiency_choices?.[0]?.desc ? `**Skills:** ${c.proficiency_choices[0].desc}` : "",
      "### Class features",
      merged.sort((a, b) => a.level - b.level).map((f) => `**${f.name}** (level ${f.levels.join(", ")}). ${f.desc}`).join("\n\n"),
    ].filter(Boolean).join("\n\n");
    add(v, "class", c.name, { text: body });
  }
  for (const s of load(v, "Subclasses")) {
    const fs_ = (s.features ?? []).map((f) => ({ name: f.name, level: f.level, desc: text(f.description) }));
    add(v, "subclass", s.name, { parent: s.class.name, summary: s.summary, text: [text(s.description), "### Features", featureList(fs_)].join("\n\n") });
  }
  for (const r of load(v, "Species")) {
    const body = [`**Creature type:** ${r.type ?? "Humanoid"} · **Size:** ${r.size ?? "Medium"} · **Speed:** ${r.speed} ft.`, traitText(r.traits)].filter(Boolean).join("\n\n");
    add(v, "species", r.name, { text: body });
  }
  for (const s of load(v, "Subspecies")) {
    add(v, "species", s.name, { parent: s.species?.name, text: traitText(s.traits) || text(s.description) });
  }
  for (const b of load(v, "Backgrounds")) {
    const body = [
      b.ability_scores?.length ? `**Ability scores:** ${b.ability_scores.map((a) => a.name).join(", ")}` : "",
      b.feat ? `**Feat:** ${b.feat.name}${b.feat.note ? ` (${b.feat.note})` : ""}` : "",
      b.proficiencies?.length ? `**Proficiencies:** ${b.proficiencies.map((p) => p.name.replace(/^Skill: /, "")).join(", ")}` : "",
    ].filter(Boolean).join("\n\n");
    add(v, "background", b.name, { text: body });
  }
  for (const f of load(v, "Feats")) {
    add(v, "feat", f.name, { summary: f.type ? `${f.type[0].toUpperCase()}${f.type.slice(1)} feat` : undefined, text: text(f.description ?? f.desc) });
  }
}

const license = "This data includes material from the System Reference Document 5.1 (\"SRD 5.1\") and the System Reference Document 5.2 (\"SRD 5.2\") by Wizards of the Coast LLC, available at https://dnd.wizards.com/resources/systems-reference-document. Both are licensed under the Creative Commons Attribution 4.0 International License (https://creativecommons.org/licenses/by/4.0/legalcode). Data compiled by the 5e-bits 5e-database project (MIT License).";
fs.writeFileSync(path.resolve("srd/srd-rules.json"), JSON.stringify({ license, entries: out }));
const count = (k) => out.filter((e) => e.kind === k).length;
console.log(`srd/srd-rules.json: ${out.length} entries (${["class", "subclass", "species", "background", "feat"].map((k) => `${count(k)} ${k}`).join(", ")}), ${Math.round(fs.statSync("srd/srd-rules.json").size / 1024)} KB`);
