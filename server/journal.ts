// Character journal: what each character has kept (conversations, notes, letters, handouts, artifacts...).
// Who sees an entry:
//   "party" = everyone in the campaign, "owner" = the character's player and the DM, "dm" = only the DM (a draft to reveal later).
import { all } from "./db.ts";

export const JOURNAL_KINDS = ["note", "conversation", "journal", "letter", "handout", "artifact", "picture", "other"] as const;
export type Visibility = "party" | "owner" | "dm";
export type Viewer = "dm" | "owner" | "party";

/** Which entries a viewer may see: the DM everything, the player their own and the party's, everyone else the party's. */
export const visibleTo = (viewer: Viewer): Visibility[] => (viewer === "dm" ? ["party", "owner", "dm"] : viewer === "owner" ? ["party", "owner"] : ["party"]);

/**
 * A short digest of a character's journal for the AI, holding only what `viewer` may see.
 * The DM's AI gets everything (drafts marked as not yet revealed); AI text a player reads gets only what that player can see.
 * Attached files aren't read, only their titles and written text, to keep AI costs down.
 */
export function journalDigest(characterId: number, viewer: Viewer, max = 1500): string {
  const vis = visibleTo(viewer);
  const rows = all(
    `SELECT kind, title, body, visibility, file_name, created_at FROM character_journal WHERE character_id = ? AND visibility IN (${vis.map(() => "?").join(",")})
     ORDER BY pinned DESC, id DESC LIMIT 30`,
    characterId, ...vis,
  );
  let out = "";
  for (const r of rows) {
    const tag = viewer === "dm" && r.visibility === "dm" ? " [DM's draft, not revealed to the player yet]" : viewer === "dm" && r.visibility === "owner" ? " [private to this player]" : "";
    const body = String(r.body ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    const line = `- (${r.kind}, ${String(r.created_at).slice(0, 10)}) ${r.title || "Untitled"}${tag}${body ? `: ${body}` : ""}${r.file_name ? ` [attached: ${r.file_name}]` : ""}\n`;
    if (out.length + line.length > max) { out += "- (older entries not shown)\n"; break; }
    out += line;
  }
  return out.trim();
}
