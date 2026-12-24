import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { check, create, updateSdk } from "../src/index.ts";

const temp = mkdtempSync(join(tmpdir(), "aap-create-"));
after(() => rmSync(temp, { recursive: true }));
const read = (...path: string[]) => readFileSync(join(temp, ...path), "utf8");

test("a new artifact is ready to install, with its own ID and name", () => {
  create(join(temp, "Team Snacks!"), 'Snacks & "drinks" $& <b>');
  const description = JSON.parse(read("Team Snacks!", "aap.json"));
  assert.deepEqual([description.id, description.name], ["team-snacks", 'Snacks & "drinks" $& <b>']);
  assert.match(read("Team Snacks!", "index.html"), /<h1>Snacks &#38; "drinks" \$&#38; &#60;b&#62;<\/h1>/);
  assert.deepEqual(check(join(temp, "Team Snacks!")), []);

  create(join(temp, "book-club"));
  assert.equal(JSON.parse(read("book-club", "aap.json")).name, "Book club");
});

test("a folder with files in it is left alone", () => {
  create(join(temp, "mine"));
  writeFileSync(join(temp, "mine", "app.js"), "// my work");
  assert.throws(() => create(join(temp, "mine")), /not empty/);
  updateSdk(join(temp, "mine"));
  assert.equal(read("mine", "app.js"), "// my work");
  assert.throws(() => updateSdk(temp), /no aap.json/);
});

test("check says what is wrong", () => {
  const folder = join(temp, "broken");
  create(folder);
  const good = read("broken", "aap.json");
  writeFileSync(join(folder, "aap.json"), good.replace('"index.html"', '"gone.html"'));
  assert.equal(check(folder).length, 1);
  writeFileSync(join(folder, "aap.json"), good.replace('["viewer"]', '["everyone"]'));
  assert.match(check(folder)[0]!.path, /items/);
  writeFileSync(join(folder, "aap.json"), "{");
  assert.equal(check(folder)[0]!.path, "aap.json");
  rmSync(join(folder, "aap.json"));
  assert.match(check(folder)[0]!.message, /missing/);
});

test("the artifacts in this repo are ready to install", () => {
  for (const path of ["../template", "../../../artifacts/project-updates"]) assert.deepEqual(check(fileURLToPath(new URL(path, import.meta.url))), []);
});
