// The folder that the person chose for files that an AI cannot send as text, such as 3D models and pictures.
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import type { ArtifactFile } from "@aap/interface";
import { Mistake } from "./files.ts";

const MAX_FILE = 25_000_000;

/** Reads the file that the AI named. It must really be in the folder, and nothing on the way to it may be hidden. */
export function take(folder: string | undefined, from: string, path: string): ArtifactFile {
  if (!folder) throw new Mistake(`"from" cannot be used, because the person has not chosen a folder. They can do that with the setting AAP_FILES, in the settings of this MCP server.`);
  const refuse = (why: string) => new Mistake(`${JSON.stringify(from)} cannot be used: ${why}.`);
  const hidden = (at: string) => at.split(/[\\/]/).some((part) => part.startsWith("."));
  if (isAbsolute(from) || hidden(from)) throw refuse("give its place inside the folder, such as mug.glb or models/mug.glb, without hidden files");

  let root: string, real: string;
  try {
    root = realpathSync(folder);
  } catch {
    throw new Mistake("The folder in the setting AAP_FILES does not exist. Ask the person to check it.");
  }
  // The same answer for a missing file and for a link that leads outside, so that it says nothing about files elsewhere.
  const missing = refuse("there is no such file in the folder that the person chose");
  try {
    real = realpathSync(join(root, from));
  } catch {
    throw missing;
  }
  const inside = relative(root, real);
  if (!inside || isAbsolute(inside) || inside.split(sep)[0] === ".." || hidden(inside)) throw missing;

  let file: number;
  try {
    // Do not follow a link that was put there after the check, or wait for something that is not a file.
    file = openSync(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch {
    throw missing;
  }
  let bytes: Buffer;
  try {
    const stat = fstatSync(file);
    if (!stat.isFile()) throw missing;
    if (stat.size > MAX_FILE) throw refuse(`it is larger than ${MAX_FILE} bytes`);
    bytes = readFileSync(file);
  } finally {
    closeSync(file);
  }
  try {
    return { path, text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) };
  } catch {
    return { path, base64: bytes.toString("base64") };
  }
}
