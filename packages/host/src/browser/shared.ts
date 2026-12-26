import type { ArtifactFile, Description, MethodName, Methods, OwnerMethods } from "@aap/interface";

export class CallError extends Error {
  readonly data: any;
  constructor(error: { message: string; data: any }) {
    super([error.message, ...(error.data.problems ?? []).map((p: any) => `${p.path}: ${p.message}`)].join(" "));
    this.data = error.data;
  }
}

export async function post<M extends MethodName>(url: string, method: M, params: Methods[M]["params"]): Promise<Methods[M]["result"]> {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  if (response.status === 413) throw new Error("This is too large for this host.");
  if (!response.ok) throw new Error("Your session has ended. Reload the page.");
  const answer = await response.json();
  if (answer.error) throw new CallError(answer.error);
  return answer.result;
}

export const owner = <M extends keyof OwnerMethods>(method: M, params: OwnerMethods[M]["params"]) => post("/owner", method, params);

export const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

/** Runs `work` and shows what went wrong, if anything. */
export async function show(work: () => Promise<string | void>) {
  const status = find("status")!;
  status.textContent = "";
  try {
    status.textContent = (await work()) ?? "";
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error);
  }
}

/** Reads a chosen folder as an artifact. */
export async function readFolder(input: HTMLInputElement): Promise<{ description: Description; files: ArtifactFile[] }> {
  let description: Description | undefined;
  const files: ArtifactFile[] = [];
  for (const file of input.files ?? []) {
    const path = file.webkitRelativePath.split("/").slice(1).join("/");
    if (path.split("/").some((part) => part.startsWith("."))) continue;
    const bytes = new Uint8Array(await file.arrayBuffer());
    let text: string | undefined;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      // Not text.
    }
    if (path === "aap.json") description = JSON.parse(text ?? "");
    else if (text !== undefined) files.push({ path, text });
    else files.push({ path, base64: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")) });
  }
  input.value = "";
  if (!description) throw new Error("This folder has no aap.json file.");
  return { description, files };
}
