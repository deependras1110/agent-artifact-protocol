// An AI makes an artifact and changes it, while the owner uses it in Chrome. Only the owner can approve looser access.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Host } from "@aap/host";
import { Runtime } from "@aap/runtime-sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { Browser, Page } from "playwright-core";
import { launch, signIn, startProvider } from "../../../host/test/kit.ts";
import { createServer } from "../../src/server.ts";

const template = new URL("../../../create/template/", import.meta.url);
const starter = readdirSync(template).filter((name) => name !== "sdk.js").map((path) => ({ path, text: readFileSync(new URL(path, template), "utf8") }));
const temp = mkdtempSync(join(tmpdir(), "aap-approve-"));
let browser: Browser, host: Host, runtime: Runtime, client: Client, page: Page;

before(async () => {
  browser = await launch();
  const path = join(temp, "aap.db");
  host = await Host.start({ path, localAccount: "Ann" });
  // The AI has its own connection to the same data, as in real use.
  runtime = new Runtime({ path, localAccount: "Ann" });
  const [near, far] = InMemoryTransport.createLinkedPair();
  await createServer({ runtime, session: runtime.signInLocally(), url: async () => host.url }).connect(far);
  client = new Client({ name: "test", version: "1" });
  await client.connect(near);
  page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(8000);
});
after(async () => {
  await browser?.close();
  await client?.close();
  host?.close();
  runtime?.close();
  rmSync(temp, { recursive: true });
});

const use = async (name: string, args: Record<string, unknown>) => {
  const maker = name === "get_artifact" ? {} : { made_by: "Claude" };
  const result: any = await client.callTool({ name, arguments: { ...maker, ...args } });
  return result.content.map((c: any) => c.text).join("\n") as string;
};
const linkIn = (text: string) => text.match(/http\S+/)![0];
/** Lets everyone who can open the artifact add items. */
const looser = { path: "aap.json", old_text: '"create": [\n          "contributor"', new_text: '"create": [\n          "viewer"' };

test("the owner opens what the AI made, and approves looser access in the browser", async () => {
  const made = await use("create_artifact", { files: starter });
  const artifact = made.match(/Artifact ID: ([\w-]+)/)![1]!;
  await page.goto(linkIn(made));
  await page.getByText("You will not be asked for a password").waitFor();
  await page.getByRole("link", { name: "Sign in" }).click();
  const app = page.frameLocator("iframe");
  await app.getByLabel("New item").fill("Apples");
  await app.getByRole("button", { name: "Add" }).click();
  await app.locator("li", { hasText: "Apples" }).waitFor();
  assert.ok(!(await use("get_artifact", { artifact })).includes("Apples"), "the AI does not see what people stored");

  const notice = page.getByText("waiting for your approval");
  assert.ok(!(await notice.isVisible()));
  const retitle = (to: string) => ({ path: "index.html", old_text: "<h1>Shared list</h1>", new_text: `<h1>${to}</h1>` });
  const waiting = await use("update_artifact", { artifact, base_revision: 1, edit: [looser, retitle("First try")] });
  assert.match(waiting, /Not updated yet[^]*items: viewer can create/);
  assert.match(await use("get_artifact", { artifact }), /^Revision 1\./);

  // The page that is already open tells the owner when they come back to it.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await notice.waitFor();
  if (process.env["AAP_NOTICE_SCREENSHOT"]) await page.screenshot({ path: process.env["AAP_NOTICE_SCREENSHOT"] });
  await page.reload();
  await page.getByRole("link", { name: "See what it changes" }).click();
  assert.equal(page.url(), linkIn(waiting));

  // The owner reads it, but the AI sends another version before they answer.
  await page.goto(linkIn(waiting));
  await page.getByText("Everyone who can open it can add records in items").waitFor();
  if (process.env["AAP_SCREENSHOT"]) await page.screenshot({ path: process.env["AAP_SCREENSHOT"] });
  await use("update_artifact", { artifact, base_revision: 1, edit: [looser, retitle("Open list")] });
  await page.getByRole("button", { name: "Approve and update" }).click();
  await page.getByText("no longer waiting").waitFor();
  assert.match(await use("get_artifact", { artifact }), /^Revision 1\./);

  await page.goto(linkIn(waiting));
  await page.getByRole("button", { name: "Don't change it" }).click();
  await app.getByRole("heading", { name: "Shared list" }).waitFor();
  await page.waitForLoadState("networkidle");
  assert.ok(!(await notice.isVisible()));
  assert.equal((await page.goto(linkIn(waiting)))!.status(), 404);

  await use("update_artifact", { artifact, base_revision: 1, edit: [looser, retitle("Open list")] });
  await page.goto(linkIn(waiting));
  await page.getByRole("button", { name: "Approve and update" }).click();
  await app.getByRole("heading", { name: "Open list" }).waitFor();
  await app.locator("li", { hasText: "Apples" }).waitFor();
  assert.match(await use("get_artifact", { artifact }), /^Revision 2\./);
});

test("nobody but the owner can see or approve a change", async () => {
  const made = await use("create_artifact", { files: starter });
  const artifact = made.match(/Artifact ID: ([\w-]+)/)![1]!;
  await use("update_artifact", { artifact, base_revision: 1, edit: [looser] });
  const ann = runtime.signInLocally();
  const { id } = runtime.proposed(ann, artifact)!;

  // Ben signs in at a second host that shows the same data, and Ann lets him contribute.
  const provider = await startProvider();
  provider.allow("http://localhost:1");
  const shared = await Host.start({ path: join(temp, "aap.db"), provider: { issuer: provider.issuer, clientId: provider.client.client_id, clientSecret: provider.client.client_secret } });
  provider.allow(shared.url);
  try {
    const context = await browser.newContext();
    const ben = await context.newPage();
    await signIn(ben, shared.url, "ben");
    const user = (await ben.locator("#me").textContent())!;
    runtime.handle(ann, { jsonrpc: "2.0", id: 1, method: "sharing/grant", params: { artifact, user, role: "contributor" } });
    assert.equal((await ben.goto(`${shared.url}/a/${artifact}`))!.status(), 200);
    assert.equal(await ben.locator("#waiting").count(), 0);
    assert.equal((await ben.goto(`${shared.url}/approve/${artifact}`))!.status(), 404);

    const cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
    for (const headers of [{ cookie }, {}] as Record<string, string>[]) assert.deepEqual(await (await fetch(`${shared.url}/waiting/${artifact}`, { headers })).json(), { waiting: false });
    const approve = async (headers: Record<string, string>) =>
      (await fetch(`${shared.url}/approve/${artifact}`, { method: "POST", redirect: "manual", headers, body: new URLSearchParams({ id, answer: "yes" }) })).status;
    assert.equal(await approve({ cookie, origin: shared.url }), 409, "Ben");
    assert.equal(await approve({ origin: shared.url }), 403, "not signed in");
    assert.equal(await approve({ cookie, origin: "null" }), 403, "from artifact code");
    assert.equal(runtime.proposed(ann, artifact)?.id, id, "still waiting");
  } finally {
    shared.close();
    provider.close();
  }
});
