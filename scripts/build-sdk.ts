// Turns the SDK into one JavaScript file, and puts a copy in each artifact that uses it. With --check, only says whether the copies are up to date.
import { readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";

const root = new URL("../", import.meta.url);
const COPIES = ["packages/create/template/sdk.js", "artifacts/project-updates/sdk.js", "artifacts/shared-sheet/sdk.js", "artifacts/model-notes/sdk.js"];

const { version } = JSON.parse(readFileSync(new URL("packages/sdk/package.json", root), "utf8"));
const { outputText } = ts.transpileModule(readFileSync(new URL("packages/sdk/src/index.ts", root), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true },
});
const built = `// Agent Artifact Protocol SDK ${version}. Apache-2.0.\n// Made from packages/sdk/src/index.ts by "npm run build:sdk". Do not edit it here.\n${outputText}`;

const read = (path: string) => {
  try {
    return readFileSync(new URL(path, root), "utf8");
  } catch {
    return undefined;
  }
};
const old = COPIES.filter((path) => read(path) !== built);
if (process.argv.includes("--check")) {
  if (old.length) {
    console.error(`Run "npm run build:sdk". Out of date: ${old.join(", ")}`);
    process.exit(1);
  }
  console.log(`${COPIES.length} copies of the SDK are up to date`);
} else {
  for (const path of old) writeFileSync(new URL(path, root), built);
  console.log(old.length ? `Updated ${old.join(", ")}` : "Nothing to update");
}
