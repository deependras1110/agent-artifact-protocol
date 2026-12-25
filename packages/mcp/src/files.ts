// An artifact as the AI sees it: a set of files, with the description as aap.json.
import type { ArtifactFile, Description } from "@aap/interface";

export const DESCRIPTION = "aap.json";

/** The limit in the description's schema. */
const MAX_MAKERS = 20;

/** Something that the AI can fix. */
export class Mistake extends Error {}

export interface Changes {
  write: { path: string; text: string }[];
  edit: { path: string; old_text: string; new_text: string }[];
  remove: string[];
}

export const describe = (description: Description) => `${JSON.stringify(description, null, 2)}\n`;

export function split(files: ArtifactFile[]): { description: Description; files: ArtifactFile[] } {
  const found = files.filter((file) => file.path === DESCRIPTION);
  const [file] = found;
  if (!file || !("text" in file) || found.length > 1) throw new Mistake(`Send exactly one ${DESCRIPTION} file.`);
  let description;
  try {
    description = JSON.parse(file.text);
  } catch (error) {
    throw new Mistake(`${DESCRIPTION} is not valid JSON: ${(error as Error).message}`);
  }
  // The runtime checks everything else.
  if (typeof description !== "object" || description === null || Array.isArray(description)) throw new Mistake(`${DESCRIPTION} must hold a JSON object.`);
  return { description, files: files.filter((file) => file.path !== DESCRIPTION) };
}

/** Adds the AI to the artifact's makers, unless it is there already. */
export function credit(description: Description, name: string): Description {
  const { madeBy = [] } = description;
  // The runtime reports a list that is not valid. A full list must not block a change.
  if (!Array.isArray(madeBy) || madeBy.length >= MAX_MAKERS || madeBy.some((maker) => maker?.name?.toLowerCase?.() === name.toLowerCase())) return description;
  return { ...description, madeBy: [...madeBy, { type: "agent", name }] };
}

/** Applies all changes, or none if one of them does not fit. */
export function change(files: ArtifactFile[], { write, edit, remove }: Changes): ArtifactFile[] {
  const result = new Map(files.map((file) => [file.path, file]));
  for (const path of remove) if (!result.delete(path)) throw new Mistake(`${path} cannot be removed, because it is not in the artifact.`);
  const written = new Set<string>();
  for (const file of write) {
    if (written.has(file.path)) throw new Mistake(`"write" has ${file.path} twice.`);
    written.add(file.path);
    result.set(file.path, { path: file.path, text: file.text });
  }
  for (const { path, old_text, new_text } of edit) {
    if (written.has(path)) throw new Mistake(`${path} is in both "write" and "edit". Use one of them.`);
    const file = result.get(path);
    if (!file) throw new Mistake(`${path} cannot be edited, because it is not in the artifact.`);
    if (!("text" in file)) throw new Mistake(`${path} is not a text file.`);
    const parts = file.text.split(old_text);
    if (parts.length !== 2) throw new Mistake(`The old text for ${path} is there ${parts.length - 1} times. It must be there exactly once: ${JSON.stringify(old_text.slice(0, 200))}`);
    result.set(path, { path, text: parts.join(new_text) });
  }
  return [...result.values()];
}
