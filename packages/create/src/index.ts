// Makes, checks and updates artifact folders.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { ArtifactFile, Problem } from "@aap/interface";
import { Runtime } from "@aap/runtime-sqlite";

const template = fileURLToPath(new URL("../template/", import.meta.url));
const SDK = "sdk.js";

/** Makes a new artifact from the starter template. */
export function create(folder: string, name?: string) {
  if (existsSync(folder) && readdirSync(folder).length) throw new Error(`${folder} is not empty.`);
  const id = basename(resolve(folder)).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 64).replace(/^-|-$/g, "");
  if (!id) throw new Error("The folder's name needs a letter from a to z, or a digit.");
  const title = name?.trim() || id[0]!.toUpperCase() + id.slice(1).replaceAll("-", " ");
  mkdirSync(folder, { recursive: true });
  cpSync(template, folder, { recursive: true });

  const edit = (file: string, change: (text: string) => string) => writeFileSync(join(folder, file), change(readFileSync(join(folder, file), "utf8")));
  edit("aap.json", (text) => text.replace('"starter"', () => JSON.stringify(id)).replace('"Shared list"', () => JSON.stringify(title)));
  const html = title.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  edit("index.html", (text) => text.replaceAll("Shared list", () => html));
}

/** Installs the artifact in an empty runtime that is thrown away, and returns what is wrong with it. */
export function check(folder: string): Problem[] {
  let description: unknown;
  const files: ArtifactFile[] = [];
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    const path = relative(folder, join(entry.parentPath, entry.name)).split(sep).join("/");
    if (!entry.isFile() || path.split("/").some((part) => part.startsWith("."))) continue;
    const bytes = readFileSync(join(folder, path));
    if (path === "aap.json") {
      try {
        description = JSON.parse(bytes.toString("utf8"));
      } catch (error) {
        return [{ path, message: (error as Error).message }];
      }
    } else files.push({ path, base64: bytes.toString("base64") });
  }
  if (description === undefined) return [{ path: "aap.json", message: "This file is missing." }];

  const runtime = new Runtime({ localAccount: "Check" });
  try {
    const answer = runtime.handle(runtime.signInLocally(), { jsonrpc: "2.0", id: 1, method: "artifacts/install", params: { description, files } })!;
    if (!("error" in answer)) return [];
    return answer.error.data.problems ?? [{ path: "aap.json", message: answer.error.message }];
  } finally {
    runtime.close();
  }
}

/** Replaces the SDK in an artifact with the newest one. */
export function updateSdk(folder: string) {
  if (!existsSync(join(folder, "aap.json"))) throw new Error(`${folder} has no aap.json file.`);
  cpSync(join(template, SDK), join(folder, SDK));
}
