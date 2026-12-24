// What an AI needs to know to make an artifact. Built from the repo's own files, so that it cannot fall behind them.
import { readdirSync, readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const TEMPLATE = "../../create/template/";

/** The newest SDK, as one file for an artifact. */
export const sdk = read(`${TEMPLATE}sdk.js`);

/** The part of the SDK's README that is about writing an artifact. */
function sdkHelp(): string {
  const text = read("../../sdk/README.md");
  const [start, end] = [text.indexOf("## Use\n"), text.indexOf("## Changing the SDK\n")];
  if (start < 0 || end < start) throw new Error("The SDK's README has other headings than expected");
  return text.slice(start, end).trim().replaceAll("](../../spec/aap.md", "](https://github.com/deependras1110/agent-artifact-protocol/blob/main/spec/aap.md").replace("## Use", "## sdk.js");
}

export const guide = [
  read("../guide.md").trim(),
  `The JSON Schema for \`aap.json\`:\n\n\`\`\`json\n${JSON.stringify(JSON.parse(read("../../../spec/schema/description.schema.json")))}\n\`\`\``,
  sdkHelp(),
  "## The starter",
  ...readdirSync(new URL(TEMPLATE, import.meta.url)).filter((name) => name !== "sdk.js").map((name) => `\`${name}\`:\n\n\`\`\`${name.split(".").at(-1)}\n${read(TEMPLATE + name).trimEnd()}\n\`\`\``),
].join("\n\n");
