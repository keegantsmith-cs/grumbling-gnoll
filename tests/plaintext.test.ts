import { test } from "node:test";
import assert from "node:assert/strict";
import { stripMarkdown } from "../shared/plaintext.ts";

test("previews lose the ** and other Markdown marks but keep the words", () => {
  assert.equal(stripMarkdown("We met **Brother Aldric** at the _old_ mill."), "We met Brother Aldric at the old mill.");
  assert.equal(stripMarkdown("## The Crypt\n- a *rusty* key\n- [the map](http://x.y/z)"), "The Crypt a rusty key the map");
  assert.equal(stripMarkdown("> \"Run!\" said `Bram`"), "\"Run!\" said Bram");
  assert.equal(stripMarkdown("2 * 3 = 6, snake_case_word stays"), "2 * 3 = 6, snake_case_word stays");
  assert.equal(stripMarkdown(null), "");
  assert.ok(!stripMarkdown("**bold** and __bold__ and ~~gone~~").includes("*"));
});
