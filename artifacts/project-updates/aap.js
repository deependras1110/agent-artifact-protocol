// Sends the standard calls to whichever runtime shows this page.
const waiting = new Map();
const listeners = new Set();
let next = 1;

addEventListener("message", ({ source, data }) => {
  if (source !== window.parent || data?.jsonrpc !== "2.0") return;
  if (data.method === "storage/changed") {
    for (const listener of listeners) listener(data.params.collection);
    return;
  }
  const call = waiting.get(data.id);
  if (!call) return;
  waiting.delete(data.id);
  if (data.error) call.reject(Object.assign(new Error(data.error.message), data.error.data));
  else call.resolve(data.result);
});

export function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    setTimeout(() => {
      if (waiting.delete(id)) reject(Object.assign(new Error("There was no answer. Try again."), { code: "no_answer" }));
    }, 15_000);
    window.parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
  });
}

/** Calls `listener` with a collection's name when something in it changes. */
export async function watch(collections, listener) {
  const { features } = await call("runtime/info");
  if (!features.includes("storage.watch")) {
    setInterval(() => collections.forEach(listener), 5000);
    return;
  }
  listeners.add(listener);
  await Promise.all(collections.map((collection) => call("storage/watch", { collection })));
}
