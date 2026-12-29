// The owner makes an artifact public, and decides whether strangers can take part.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Browser } from "playwright-core";
import { Host } from "../src/server.ts";
import { launch, signIn, startProvider } from "./kit.ts";

const temp = mkdtempSync(join(tmpdir(), "aap-public-"));
let browser: Browser, provider: Awaited<ReturnType<typeof startProvider>>, host: Host;
before(async () => {
  [browser, provider] = await Promise.all([launch(), startProvider()]);
  provider.allow("http://localhost:1");
  host = await Host.start({ provider: { issuer: provider.issuer, clientId: provider.client.client_id, clientSecret: provider.client.client_secret } });
  provider.allow(host.url);
});
after(async () => {
  await browser?.close();
  host?.close();
  provider?.close();
  rmSync(temp, { recursive: true });
});

async function open(name: string) {
  const context = await browser.newContext();
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  await signIn(page, host.url, name);
  return { page, app: page.frameLocator("iframe") };
}

// Shows whether the person can only read, and what happens when they vote anyway.
const PAGE = `<!doctype html><p id="me"></p><button>Vote</button><p id="answer"></p><script>
  const send = (id, method, params) => parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
  addEventListener("message", ({ data }) => {
    if (data.id === 1) document.getElementById("me").textContent = data.result.readOnly ? "read only" : "can vote";
    if (data.id === 2) document.getElementById("answer").textContent = data.error?.data.code ?? "saved";
  });
  document.querySelector("button").onclick = () => send(2, "storage/create", { collection: "votes", data: {} });
  send(1, "identity/me", {});
</script>`;

function poll(name: string, create: string[]): string {
  const folder = join(temp, name);
  mkdirSync(folder);
  writeFileSync(join(folder, "index.html"), PAGE);
  writeFileSync(join(folder, "aap.json"), JSON.stringify({
    aap: "0.1", id: name, name, version: "1", entry: "index.html",
    collections: { votes: { schema: { type: "object", properties: {} }, access: { read: ["viewer"], create, update: [], delete: ["author"] } } },
  }));
  return folder;
}

test("strangers can only read until the owner lets them take part", async () => {
  const [ann, stranger] = await Promise.all([open("ann"), open("ben")]);
  await ann.page.locator("#folder").setInputFiles(poll("lunch-poll", ["viewer"]));
  await ann.page.waitForURL(/\/a\//);
  await ann.page.getByRole("button", { name: "Share and manage" }).click();
  const isPublic = ann.page.getByLabel("Public: anyone with the link");
  const takePart = ann.page.getByLabel("Everyone who signs in can also take part");
  await ann.page.getByText("make the artifact public first").waitFor();
  assert.ok(await takePart.isDisabled());

  const answer = (button: "Continue" | "Cancel") => Promise.all([
    ann.page.waitForResponse((r) => r.request().postData()?.includes("sharing/get") ?? false),
    ann.page.getByRole("button", { name: button }).click(),
  ]);
  await isPublic.click();
  await answer("Continue");
  await stranger.page.goto(ann.page.url());
  await stranger.app.getByText("read only").waitFor();
  await stranger.app.getByRole("button").click();
  await stranger.app.getByText("forbidden").waitFor();

  // The owner sees what strangers could do, and can still say no.
  await ann.page.locator("#public-write:enabled").click();
  assert.deepEqual(await ann.page.locator("dialog li").allTextContents(), ["Add to votes", "Delete what they added to votes"]);
  if (process.env["AAP_SCREENSHOT"]) await ann.page.screenshot({ path: process.env["AAP_SCREENSHOT"] });
  await answer("Cancel");
  await ann.page.locator("#public-write:not(:checked)").waitFor();
  await stranger.page.reload();
  await stranger.app.getByText("read only").waitFor();

  await takePart.click();
  await answer("Continue");
  await stranger.page.reload();
  await stranger.app.getByText("can vote").waitFor();
  await stranger.app.getByRole("button").click();
  await stranger.app.getByText("saved").waitFor();

  // Private again: both boxes are off.
  await isPublic.click();
  await ann.page.locator("#public-write:not(:checked):disabled").waitFor();
  assert.equal(await isPublic.isChecked(), false);
});

test("the owner cannot let strangers take part in an artifact that viewers can only read", async () => {
  const ann = await open("ann");
  await ann.page.locator("#folder").setInputFiles(poll("team-poll", ["contributor"]));
  await ann.page.waitForURL(/\/a\//);
  await ann.page.getByRole("button", { name: "Share and manage" }).click();
  await ann.page.getByText("only read.").waitFor();
  await ann.page.getByLabel("Public: anyone with the link").click();
  await ann.page.getByRole("button", { name: "Continue" }).click();
  await ann.page.locator("#public:checked").waitFor();
  assert.ok(await ann.page.locator("#public-write").isDisabled());
});
