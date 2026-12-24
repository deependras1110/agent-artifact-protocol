// Signing in, and the host's own defenses. The provider is real software, but runs locally.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser } from "playwright-core";
import { Host } from "../src/server.ts";
import { launch, signIn, startProvider } from "./kit.ts";

let browser: Browser, provider: Awaited<ReturnType<typeof startProvider>>, host: Host;
before(async () => {
  [browser, provider] = await Promise.all([launch(), startProvider()]);
  // Discovery needs a provider that already answers.
  provider.allow("http://localhost:1");
  host = await Host.start({ provider: { issuer: provider.issuer, clientId: provider.client.client_id, clientSecret: provider.client.client_secret } });
  provider.allow(host.url);
});
after(async () => {
  await browser?.close();
  host?.close();
  provider?.close();
});

const newPage = async () => (await browser.newContext()).newPage();

test("the request to the provider has state, nonce and PKCE", async () => {
  const response = await fetch(`${host.url}/sign-in`, { redirect: "manual" });
  const query = new URL(response.headers.get("location")!).searchParams;
  assert.equal(query.get("code_challenge_method"), "S256");
  for (const name of ["state", "nonce", "code_challenge"]) assert.ok(query.get(name)!.length >= 32, name);
  assert.match(response.headers.get("set-cookie")!, /HttpOnly; SameSite=Lax/);
});

test("someone can sign in and out, and is the same person next time", async () => {
  const page = await newPage();
  await signIn(page, host.url, "ann");
  const id = await page.locator("#me").textContent();
  const [cookie] = (await page.context().cookies()).filter((c) => c.name === "aap_login");
  assert.ok(cookie!.httpOnly);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("link", { name: "Sign in" }).waitFor();
  // The old cookie must be worthless, not only gone from the browser.
  const old = await fetch(host.url, { headers: { cookie: `aap_login=${cookie!.value}` } });
  assert.match(await old.text(), /Sign in to see/);
  const other = await newPage();
  await signIn(other, host.url, "ann");
  assert.equal(await other.locator("#me").textContent(), id);
});

test("a return from the provider works once, in the browser that started it, with the right state", async () => {
  const page = await newPage();
  let callback = "";
  page.on("request", (request) => {
    if (request.url().startsWith(`${host.url}/callback`)) callback = request.url();
  });
  await signIn(page, host.url, "ben");
  assert.ok(callback);
  assert.equal((await page.goto(callback))!.status(), 400, "used twice");
  assert.equal((await fetch(callback)).status, 400, "used in another browser");

  const begun = await fetch(`${host.url}/sign-in`, { redirect: "manual" });
  const cookie = begun.headers.get("set-cookie")!.split(";")[0]!;
  const forged = await fetch(`${host.url}/callback?code=x&state=wrong&iss=${encodeURIComponent(provider.issuer)}`, { headers: { cookie }, redirect: "manual" });
  assert.equal(forged.status, 400);
  assert.equal(forged.headers.get("set-cookie"), null);
});

test("after signing in, people only return to an artifact on this host", async () => {
  for (const next of ["https://evil.example", "//evil.example", "/a/../sign-out", "/\\evil.example"]) {
    const page = await newPage();
    await page.goto(`${host.url}/sign-in?next=${encodeURIComponent(next)}`);
    await page.locator("[name=login]").fill("ann");
    await page.locator("[name=password]").fill("any");
    await page.getByRole("button", { name: "Sign-in" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL(`${host.url}/`);
    await page.context().close();
  }
});

test("other sites cannot act for someone who is signed in", async () => {
  const page = await newPage();
  await signIn(page, host.url, "ann");
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const send = (headers: Record<string, string>) =>
    fetch(`${host.url}/owner`, { method: "POST", headers: { cookie, ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "artifacts/get", params: { artifact: "x" } }) });
  assert.equal((await send({ origin: host.url })).status, 200);
  for (const headers of [{}, { origin: "null" }, { origin: "https://evil.example" }] as Record<string, string>[]) assert.equal((await send(headers)).status, 403);
  // Another site that points its own name at this computer.
  const { request } = await import("node:http");
  const status = await new Promise((resolve) => request(host.url, { headers: { host: "evil.example", cookie } }, (r) => resolve(r.statusCode)).end());
  assert.equal(status, 421);
});
