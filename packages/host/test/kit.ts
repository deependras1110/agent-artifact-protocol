// A browser, and a sign-in provider that is only for tests.
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import Provider from "oidc-provider";
import { type Browser, chromium, type Page } from "playwright-core";

const found = [process.env["AAP_BROWSER"], "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && existsSync(p));
export const launch = (): Promise<Browser> => {
  if (!found) throw new Error("Set AAP_BROWSER to the path of Chrome");
  return chromium.launch({ executablePath: found, args: ["--no-proxy-server"] });
};

/** An OpenID Connect provider that accepts any user name, and makes "ann" into "Ann Example". */
export async function startProvider() {
  let handler: (request: any, response: any) => void = () => {};
  const server = createServer((request, response) => handler(request, response));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const issuer = `http://localhost:${(server.address() as AddressInfo).port}`;
  const client = { client_id: "aap-host", client_secret: "test-only", redirect_uris: [] as string[] };
  return {
    issuer, client,
    /** The host's address is only known once it runs, so the client is added later. */
    allow(host: string) {
      const provider = new Provider(issuer, {
        clients: [{ ...client, redirect_uris: [`${host}/callback`] }],
        claims: { openid: ["sub"], profile: ["name"] },
        findAccount: (_: unknown, id: string) => ({ accountId: id, claims: () => ({ sub: id, name: `${id[0]!.toUpperCase()}${id.slice(1)} Example` }) }),
      });
      handler = provider.callback();
    },
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

/** Goes through the provider's own login and consent pages. */
export async function signIn(page: Page, host: string, name: string) {
  await page.goto(`${host}/`);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.locator("[name=login]").fill(name);
  await page.locator("[name=password]").fill("any");
  await page.getByRole("button", { name: "Sign-in" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(`${host}/`);
}
