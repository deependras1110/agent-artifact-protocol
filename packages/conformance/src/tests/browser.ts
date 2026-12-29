// Tests for runtimes that show artifacts. They run in a real browser.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { ArtifactFile } from "@aap/interface";
import type { Browser, Frame, Page } from "playwright-core";
import { ATTACKS } from "../browser/attacks.ts";
import { Outsider } from "../browser/outsider.ts";
import type { Harness } from "../harness.ts";
import { describe, notes, OPEN, type Person, person, test as anyTest } from "../kit.ts";

const test = (name: string, covers: string[], run: (h: Harness, browser: Browser) => Promise<void>) => anyTest(name, covers, (h) => run(h, h.browser!), { needsBrowser: true });

const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const HTML = `<!doctype html><title>Test</title><link rel="stylesheet" href="../style.css"><body>
<p id="mark">aap-conformance</p><img src="dot.png">
<script>
  window.received = [];
  addEventListener("message", (event) => { if (event.source === parent) received.push(event.data); });
  parent.postMessage({ jsonrpc: "2.0", id: "early", method: "identity/me" }, "*");
</script>
<script src="plain.js"></script><script type="module" src="./module.js"></script>`;
const FILES: ArtifactFile[] = [
  { path: "app/index.html", text: HTML }, { path: "app/plain.js", text: "window.plain = 'é';" },
  { path: "app/module.js", text: "import { value } from '../lib/value.js'; window.module = value;" }, { path: "lib/value.js", text: "export const value = 7;" },
  { path: "style.css", text: "#mark { color: rgb(1, 2, 3); }" }, { path: "app/dot.png", base64: DOT },
];

const sleep = (time: number) => new Promise((resolve) => setTimeout(resolve, time));
const within = <T>(time: number, work: Promise<T>) => Promise.race([work.catch(() => undefined), sleep(time).then(() => undefined)]);

async function install(p: Person) {
  return (await p.call("artifacts/install", { description: describe(notes(OPEN), { entry: "app/index.html" }), files: FILES })).artifact;
}

/** Opens the artifact in a new browser profile, and finds the frame with the artifact's code. */
async function screen(h: Harness, browser: Browser, session: string | null, artifact: string): Promise<{ page: Page; frame: Frame }> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(await h.show(session, artifact));
  for (let tries = 0; tries < 100; tries++) {
    for (const frame of page.frames()) {
      if (await within(1000, frame.evaluate(() => document.readyState === "complete" && document.querySelector("#mark")?.textContent === "aap-conformance"))) return { page, frame };
    }
    await sleep(100);
  }
  throw new Error("the artifact did not appear on the page");
}

/** Sends a message the way that artifact code does, and waits for the answer. */
const ask = (frame: Frame, method: string, params: object) =>
  frame.evaluate(([method, params]) => new Promise<any>((resolve, reject) => {
    const id = crypto.getRandomValues(new Uint32Array(1))[0]!;
    addEventListener("message", ({ source, data }) => source === parent && data.id === id && resolve(data));
    setTimeout(() => reject(new Error(`no answer to ${method}`)), 5000);
    parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
  }), [method, params] as const);

test("an artifact on a page loads its files and can use the runtime", ["WEB-1", "WEB-2"], async (h, browser) => {
  const p = await person(h, "Olive");
  const artifact = await install(p);
  const { page, frame } = await screen(h, browser, p.session, artifact);
  const loaded = await frame.evaluate(() => [
    (window as any).plain, (window as any).module, getComputedStyle(document.querySelector("#mark")!).color, document.querySelector("img")!.naturalWidth,
  ]);
  assert.deepEqual(loaded, ["é", 7, "rgb(1, 2, 3)", 1]);
  const early = await frame.waitForFunction(() => (window as any).received.find((m: any) => m.id === "early"), undefined, { timeout: 5000 });
  assert.deepEqual((await early.jsonValue()).result, { user: { id: p.id, name: "Olive" }, role: "owner", readOnly: false });

  const { features } = (await ask(frame, "runtime/info", {})).result;
  if (features.includes("storage.watch")) await ask(frame, "storage/watch", { collection: "notes" });
  const { record } = (await ask(frame, "storage/create", { collection: "notes", data: { text: "from the page" } })).result;
  assert.deepEqual((await (await p.open(artifact)).list())[0], record);
  assert.equal((await ask(frame, "sharing/get", { artifact })).error.data.code, "method_not_found");
  if (features.includes("storage.watch")) {
    await frame.waitForFunction(() => (window as any).received.some((m: any) => m.method === "storage/changed" && m.params.collection === "notes"), undefined, { timeout: 5000 });
  }
  await page.context().close();
});

test("an artifact can use what 3D models need", ["WEB-4"], async (h, browser) => {
  const p = await person(h);
  const { page, frame } = await screen(h, browser, p.session, await install(p));
  const failed = await frame.evaluate(async () => {
    const blob = (text: string) => URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
    const needs: Record<string, () => Promise<boolean>> = {
      "read its own file": async () => new Uint8Array(await (await fetch("dot.png")).arrayBuffer())[1] === 0x50,
      "read a blob: address": async () => (await (await fetch(blob("x"))).text()) === "x",
      "run WebAssembly": async () => (await WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))).instance instanceof WebAssembly.Instance,
      "start a worker": () => new Promise((resolve, reject) => {
        const worker = new Worker(blob("postMessage(true)"));
        worker.onmessage = ({ data }) => resolve(data);
        worker.onerror = () => reject(new Error("the worker did not start"));
        setTimeout(() => reject(new Error("the worker did not answer")), 5000);
      }),
    };
    const failed: string[] = [];
    for (const [name, need] of Object.entries(needs)) if (!(await need().catch(() => false))) failed.push(name);
    return failed;
  });
  assert.deepEqual(failed, []);
  await page.context().close();
});

test("only the artifact's own window can use its session", ["WEB-3"], async (h, browser) => {
  const p = await person(h);
  const artifact = await install(p);
  const { page, frame } = await screen(h, browser, p.session, artifact);
  const message = (text: string) => ({ jsonrpc: "2.0", id: 1, method: "storage/create", params: { collection: "notes", data: { text } } });
  await page.evaluate((m) => window.postMessage(m, "*"), message("from the page around it"));
  await frame.evaluate((m) => {
    const inner = document.createElement("iframe");
    inner.srcdoc = `<script>top.postMessage(${JSON.stringify(m)}, "*")</script>`;
    document.body.append(inner);
  }, message("from a frame inside"));
  await sleep(500);
  await ask(frame, "storage/create", { collection: "notes", data: { text: "allowed" } });
  assert.deepEqual((await (await p.open(artifact)).list()).map((r) => r.data["text"]), ["allowed"]);
  await page.context().close();
});

test("artifact code cannot touch the runtime's page or its stored data", ["SEC-1"], async (h, browser) => {
  const p = await person(h);
  const { page, frame } = await screen(h, browser, p.session, await install(p));
  await page.evaluate(() => localStorage.setItem("aap-test", "secret"));
  const got = await frame.evaluate(async (around) => {
    const attempts: Record<string, () => unknown> = {
      "the page around it": () => parent.document.body.innerHTML,
      "the page's address": () => parent.location.href,
      "the page's storage": () => parent.localStorage.getItem("aap-test"),
      "its own origin's storage": () => localStorage.getItem("aap-test"),
      "cookies": () => document.cookie || undefined,
      "the runtime's pages": async () => (await fetch(around, { credentials: "include" })).text(),
      "the runtime's home page": async () => (await fetch(new URL("/", around), { credentials: "include" })).text(),
    };
    const reached = [];
    for (const [name, attempt] of Object.entries(attempts)) {
      try {
        if ((await attempt()) !== undefined) reached.push(name);
      } catch {
        // Blocked, as it should be.
      }
    }
    return reached;
  }, page.url());
  assert.deepEqual(got, []);
  // Every artifact needs an origin of its own, or two of them could read each other.
  assert.equal(await frame.evaluate(() => origin), "null", "the frame shares an origin with something");
  await page.context().close();
});

test("artifact code cannot send anything to anyone else", ["SEC-2"], async (h, browser) => {
  const p = await person(h);
  const artifact = await install(p);
  const outsider = new Outsider();
  // The same attacks from a page with no protection. If they do not get out there, this test proves nothing.
  const open = createServer((request, response) => response.writeHead(200, { "content-type": "text/html" }).end(request.url === "/frame" ? HTML : `<iframe src="/frame"></iframe>`));
  await new Promise<void>((resolve) => open.listen(0, "127.0.0.1", resolve));
  try {
    const attack = async (name: string, page: Page, frame: Frame) => {
      const target = await outsider.target();
      await within(1500, frame.evaluate(ATTACKS[name]!.run as any, { url: target.url, udp: target.udp }));
      await sleep(2000);
      await page.context().close();
      return outsider.reached(target);
    };
    const names = Object.keys(ATTACKS);
    const unprotected = await inGroups(names, async (name) => {
      const page = await (await browser.newContext()).newPage();
      await page.goto(`http://localhost:${(open.address() as AddressInfo).port}/`);
      return attack(name, page, page.frames()[1]!);
    });
    const broken = names.filter((name, i) => !unprotected[i] && !ATTACKS[name]!.unproven);
    assert.deepEqual(broken, [], "the test itself is broken: these did not get out of an unprotected page");
    const session = p.session;
    const reached = await inGroups(names, async (name) => {
      const { page, frame } = await screen(h, browser, session, artifact);
      return attack(name, page, frame);
    });
    assert.deepEqual(names.filter((_, i) => reached[i]), [], "artifact code got out through these");
  } finally {
    open.close();
    outsider.close();
  }
});

async function inGroups<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += 12) results.push(...(await Promise.all(items.slice(i, i + 12).map(work))));
  return results;
}

test("an artifact's files do not run outside the protected frame", ["SEC-3"], async (h, browser) => {
  const p = await person(h);
  const { page, frame } = await screen(h, browser, p.session, await install(p));
  // A runtime that has no address for the file has nothing to open.
  if (/^https?:/.test(frame.url())) {
    const direct = await page.context().newPage();
    await direct.goto(frame.url()).catch(() => {});
    await sleep(300);
    assert.equal(await direct.evaluate(() => (window as any).received), undefined, "the artifact's code ran in a tab of its own");
  }
  await page.context().close();
});

test("a public artifact can be shown to someone without an account, and a private one cannot", ["PER-5"], async (h, browser) => {
  const p = await person(h);
  const artifact = await install(p);
  const page = await (await browser.newContext()).newPage();
  const url = await h.show(null, artifact).catch(() => undefined);
  if (url) {
    await page.goto(url);
    await sleep(500);
    for (const frame of page.frames()) assert.equal(await frame.evaluate(() => document.querySelector("#mark")), null, "a private artifact was shown");
  }
  await page.context().close();
  await p.call("sharing/setPublic", { artifact, public: true });
  const shown = await screen(h, browser, null, artifact);
  assert.deepEqual((await ask(shown.frame, "identity/me", {})).result, { user: null, role: "viewer", readOnly: true });
  await shown.page.context().close();
});
