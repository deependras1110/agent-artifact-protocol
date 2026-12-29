// Shows an artifact in a sandboxed frame, and carries its messages to the runtime.
import { CallError, find, owner, post, readFolder, show } from "./shared.js";

const { token, artifact, entry } = document.body.dataset as { token: string; artifact: string; entry: string };
const frame = document.querySelector("iframe")!;

// ---- Messages between the artifact and the runtime ----

// The frame has no origin of its own, so "*" is the only possible target. The page's Content-Security-Policy keeps anything else out of the frame.
const answer = (message: unknown) => frame.contentWindow?.postMessage(message, "*");
const failed = (message: any) => {
  if (message?.id !== undefined) answer({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: "The runtime could not be reached.", data: { code: "internal" } } });
};

addEventListener("message", async ({ source, data }) => {
  if (source !== frame.contentWindow) return;
  try {
    const response = await fetch(`/message/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) ?? "null" });
    if (response.status === 200) answer(await response.json());
    else if (response.status !== 204) {
      failed(data);
      if (response.status === 403) find("status")!.textContent = "Your session has ended. Reload the page.";
    }
  } catch {
    failed(data);
  }
});
new EventSource(`/events/${token}`).addEventListener("message", ({ data }) => answer(JSON.parse(data)));

frame.src = `/run/${token}/${entry.split("/").map(encodeURIComponent).join("/")}`;

// Only Chrome and its relatives can close every way out, from version 152.
const chromium = (navigator as any).userAgentData?.brands.find((b: { brand: string }) => b.brand === "Chromium");
if (!(Number(chromium?.version) >= 152)) find("status")!.textContent = "This browser cannot fully stop an artifact from sending data elsewhere. Open only artifacts that you trust.";

// ---- A change that waits for the owner ----

const waiting = find("waiting");
async function checkWaiting() {
  try {
    const response = await fetch(`/waiting/${artifact}`);
    if (response.ok) waiting!.hidden = !(await response.json()).waiting;
  } catch {
    // The host is not running. The next check may succeed.
  }
}
if (waiting) {
  void checkWaiting();
  // The owner often comes back to this page from the AI app that sent the change.
  addEventListener("focus", checkWaiting);
  document.addEventListener("visibilitychange", () => void (document.hidden || checkWaiting()));
}

// ---- The host's own buttons ----

function download(name: string, value: unknown) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

function ask(question: string, details: string[] = []): Promise<boolean> {
  const dialog = find<HTMLDialogElement>("ask")!;
  dialog.querySelector("p")!.textContent = question;
  dialog.querySelector("ul")!.replaceChildren(...details.map((text) => Object.assign(document.createElement("li"), { textContent: text })));
  dialog.returnValue = "no";
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), { once: true }));
}

find("export-mine")?.addEventListener("click", () => show(async () => download("my-records.json", await owner("export/mine", { artifact }))));
find("export-all")?.addEventListener("click", () => show(async () => download("artifact.json", await owner("export/all", { artifact }))));

async function showSharing() {
  const sharing = await owner("sharing/get", { artifact });
  const { users } = await post(`/message/${token}`, "identity/users", { ids: sharing.members.map((m) => m.user).slice(0, 100) });
  const names = new Map(users.map((u) => [u.id, u.name]));
  find("members")!.replaceChildren(...sharing.members.map(({ user, role }) => {
    const remove = Object.assign(document.createElement("button"), { textContent: "Remove" });
    remove.addEventListener("click", () => show(async () => {
      await owner("sharing/revoke", { artifact, user });
      await showSharing();
    }));
    const item = document.createElement("li");
    item.append(`${names.get(user) ?? user}, ${role} `, remove);
    return item;
  }));
  find<HTMLInputElement>("public")!.checked = sharing.public;
  const write = find<HTMLInputElement>("public-write")!;
  const possible = await strangersCould();
  write.checked = sharing.publicWrite;
  write.disabled = !sharing.publicWrite && (!sharing.public || !possible.length);
  find("public-write-about")!.textContent = !possible.length ? "This artifact lets people that you did not invite only read." : sharing.public ? "" : "For this, make the artifact public first.";
}

/** What the artifact's description lets viewers do besides reading, in words. */
async function strangersCould(): Promise<string[]> {
  const { description } = await owner("artifacts/get", { artifact });
  return Object.entries(description.collections ?? {}).flatMap(([name, { access }]) => {
    const everyone = (action: "create" | "update" | "delete") => access[action].includes("viewer");
    const own = (action: "update" | "delete") => !everyone(action) && everyone("create") && access[action].includes("author");
    return [
      everyone("create") && `Add to ${name}`,
      everyone("update") ? `Change anything in ${name}` : own("update") && `Change what they added to ${name}`,
      everyone("delete") ? `Delete anything in ${name}` : own("delete") && `Delete what they added to ${name}`,
    ].filter((text) => text !== false);
  });
}

find("manage")?.addEventListener("click", ({ currentTarget }) => show(async () => {
  const panel = find("panel")!;
  panel.hidden = !panel.hidden;
  (currentTarget as HTMLElement | null)?.setAttribute("aria-expanded", String(!panel.hidden));
  if (!panel.hidden) await showSharing();
}));

find<HTMLFormElement>("grant")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const values = new FormData(form);
  void show(async () => {
    await owner("sharing/grant", { artifact, user: String(values.get("user")).trim(), role: values.get("role") as "viewer" | "contributor" });
    form.reset();
    await showSharing();
  });
});

const isPublic = find<HTMLInputElement>("public");
isPublic?.addEventListener("change", () => show(async () => {
  try {
    if (!isPublic.checked || (await ask("Let anyone with the link read this, without signing in? They can only read."))) await owner("sharing/setPublic", { artifact, public: isPublic.checked });
  } finally {
    await showSharing();
  }
}));

const publicWrite = find<HTMLInputElement>("public-write");
publicWrite?.addEventListener("change", () => show(async () => {
  try {
    if (!publicWrite.checked || (await ask("Everyone with the link who signs in could do this, also people you don't know:", await strangersCould()))) {
      await owner("sharing/setPublic", { artifact, public: true, publicWrite: publicWrite.checked });
    }
  } finally {
    await showSharing();
  }
}));

const folder = find<HTMLInputElement>("folder");
folder?.addEventListener("change", () => show(async () => {
  const next = await readFolder(folder);
  const { revision: baseRevision } = await owner("artifacts/get", { artifact });
  try {
    await owner("artifacts/update", { artifact, baseRevision, ...next });
  } catch (error) {
    if (!(error instanceof CallError) || error.data.code !== "approval_required") throw error;
    const approve = error.data.changes as { collection: string; action: "read" | "create" | "update" | "delete"; groups: any[] }[];
    if (!(await ask("The new version lets more people do things. Allow this?", approve.map((c) => `${c.groups.join(", ")} can ${c.action} ${c.collection}`)))) return "Not updated.";
    await owner("artifacts/update", { artifact, baseRevision, ...next, approve });
  }
  location.reload();
}));

find("delete")?.addEventListener("click", () => show(async () => {
  const { revision: baseRevision } = await owner("artifacts/get", { artifact });
  if (!(await ask("Delete this artifact and everything in it, for good? This includes what other people wrote. Export it first if you may need it."))) return;
  await owner("artifacts/delete", { artifact, baseRevision });
  location.href = "/";
}));
