// Checks that every MUST in the spec has an ID, and either a conformance test or a stated reason.
import { readFileSync } from "node:fs";
import { tests } from "@aap/conformance";

const text = readFileSync(new URL("../spec/aap.md", import.meta.url), "utf8");
const errors: string[] = [];
const rules = new Map<string, boolean>(); // ID -> testable

for (const [index, line] of text.split("\n").entries()) {
  if (index < 12) continue; // the paragraph that defines the word MUST
  const id = /^- \*\*([A-Z]+-\d+)\*\* /.exec(line)?.[1];
  if (!id) {
    if (/\bMUST\b/.test(line) && !line.startsWith("Every MUST has an ID")) errors.push(`line ${index + 1}: MUST without an ID`);
    continue;
  }
  if (rules.has(id)) errors.push(`${id} appears twice`);
  if (!/\bMUST\b/.test(line)) errors.push(`${id} has an ID but no MUST`);
  rules.set(id, !/_\(Not testable( yet)?: .{10,}\)_/.test(line));
}

const covered = new Set(tests.flatMap((t) => t.covers));
for (const id of covered) {
  if (!rules.has(id)) errors.push(`a test covers ${id}, which is not in the spec`);
  else if (!rules.get(id)) errors.push(`${id} is marked not testable but has a test`);
}
for (const [id, testable] of rules) if (testable && !covered.has(id)) errors.push(`${id} has no test`);

const untestable = [...rules].filter(([, testable]) => !testable).map(([id]) => id);
console.log(`${rules.size} rules: ${rules.size - untestable.length} testable, ${untestable.length} not testable (${untestable.join(", ")})`);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("Every testable rule has a test.");
