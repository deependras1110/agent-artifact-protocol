// Shows artifacts in a browser: sign-in, the host's own pages, and a sandbox for artifact code.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import type { AddressInfo } from "node:net";
import { AapError, type Options, Runtime } from "@aap/runtime-sqlite";
import { approvePage, artifactPage, homePage, messagePage } from "./pages.ts";
import { type Attempt, Flow, type Provider } from "./sign-in.ts";

export interface HostOptions {
  /** The address that people use, such as https://artifacts.example.org. The default is http://localhost and the port. */
  url?: string;
  port?: number;
  /** Where to keep the data. The default is in memory only. */
  path?: string;
  /** The sign-in provider. */
  provider?: Provider;
  /** For one person on their own computer: a single account without a provider. */
  localAccount?: string;
  /** For the conformance harness only. */
  testing?: Pick<Options, "issuers" | "notify">;
}

/** One browser that signed in. */
interface Login {
  session: string;
  expires: number;
}

/** One artifact on one screen. */
interface Run {
  session: string;
  login: string | null;
  events?: ServerResponse;
  timer?: NodeJS.Timeout;
}

const HOUR = 3_600_000;
const LOGIN_TIME = 12 * HOUR;
const ATTEMPT_TIME = HOUR / 6;
const RUN_WAIT = 60_000;
// A batch can hold 1,000,000 bytes of changes, and the message around it needs some room.
const MAX_MESSAGE = 1_010_000;
// 25,000,000 bytes of files, and room for how JSON writes them: a control character takes six bytes.
const MAX_OWNER_MESSAGE = 160_000_000;

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", json: "application/json",
  txt: "text/plain; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif",
  woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", mp3: "audio/mpeg", mp4: "video/mp4", webm: "video/webm", wasm: "application/wasm",
};

const random = () => randomBytes(32).toString("base64url");

/** Stands for a database file, so that a tool can tell whether the host on some port shows the same data. */
export const dataId = (path: string) => createHash("sha256").update(realpathSync(path)).digest("base64url");

const browserFile = (name: string) => readFileSync(new URL(`./browser/${name}`, import.meta.url), "utf8");
const STATIC: Record<string, { type: string; body: string }> = { "host.css": { type: TYPES["css"]!, body: browserFile("host.css") } };
for (const name of ["shared", "home", "artifact"]) STATIC[`${name}.js`] = { type: TYPES["js"]!, body: stripTypeScriptTypes(browserFile(`${name}.ts`)) };

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class Host {
  readonly url: string;
  readonly runtime: Runtime;
  #flow: Flow | undefined;
  #local: boolean;
  #data: string | null;
  #server: Server;
  #logins = new Map<string, Login>();
  #attempts = new Map<string, Attempt & { expires: number }>();
  #runs = new Map<string, Run>();
  #runOf = new Map<string, Run>();
  #tickets = new Map<string, { session: string | null; artifact: string }>();

  private constructor(server: Server, url: string, runtime: Runtime, flow: Flow | undefined, { localAccount, path }: HostOptions) {
    this.#server = server;
    this.url = url;
    this.runtime = runtime;
    this.#flow = flow;
    this.#local = localAccount !== undefined;
    this.#data = path ? dataId(path) : null;
  }

  static async start(options: HostOptions): Promise<Host> {
    // Take the port first, because the provider needs the address.
    let host: Host | undefined;
    const server = createServer((request, response) => (host ? void host.#answer(request, response) : response.writeHead(503).end()));
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(options.port ?? 0, "127.0.0.1", resolve));
    try {
      const url = options.url ? new URL(options.url).origin : `http://localhost:${(server.address() as AddressInfo).port}`;
      const flow = options.provider && (await Flow.discover(options.provider, `${url}/callback`));
      const runtime: Runtime = new Runtime({
        ...(options.path ? { path: options.path } : {}),
        ...(options.localAccount ? { localAccount: options.localAccount } : {}),
        issuers: options.testing?.issuers ?? (flow ? [flow.issuer] : []),
        notify: (session, message) => {
          options.testing?.notify?.(session, message);
          if (host) host.#notify(session, message);
        },
      });
      host = new Host(server, url, runtime, flow, options);
      return host;
    } catch (error) {
      server.close();
      throw error;
    }
  }

  #notify(session: string, message: unknown) {
    this.#runOf.get(session)?.events?.write(`data: ${JSON.stringify(message)}\n\n`);
  }

  close() {
    for (const run of this.#runs.values()) clearTimeout(run.timer);
    this.#server.close();
    this.#server.closeAllConnections();
    this.runtime.close();
  }

  /** For the conformance harness: a link that signs a browser in and shows an artifact. It works once. */
  ticket(session: string | null, artifact: string): string {
    const ticket = random();
    this.#tickets.set(ticket, { session, artifact });
    return `${this.url}/ticket/${ticket}`;
  }

  // ---- Requests ----

  async #answer(request: IncomingMessage, response: ServerResponse) {
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("referrer-policy", "no-referrer");
    response.setHeader("cache-control", "no-store");
    try {
      // Another site could point its own name at this computer.
      if (request.headers.host !== new URL(this.url).host) throw new HttpError(421, "Wrong address.");
      const url = new URL(request.url ?? "/", this.url);
      const [, first = "", second = "", ...rest] = url.pathname.split("/");
      const route = `${request.method} /${first}`;
      // A sandboxed artifact has the origin "null", and other sites have their own.
      if (request.method === "POST" && request.headers.origin !== this.url) throw new HttpError(403, "This request came from another place.");
      switch (route) {
        case "GET /": return this.#home(request, response);
        case "GET /static": return this.#static(second, response);
        case "GET /sign-in": return await this.#signIn(url, response);
        case "GET /callback": return await this.#callback(request, url, response);
        case "POST /sign-out": return this.#signOut(request, response);
        case "GET /a": return this.#open(request, second, response);
        case "GET /waiting": return this.#waiting(request, second, response);
        case "GET /approve": return this.#proposal(request, second, response);
        case "POST /approve": return await this.#decide(request, second, response);
        case "GET /about": return void response.writeHead(200, { "content-type": TYPES["json"] }).end(JSON.stringify({ aapHost: true, data: this.#data }));
        case "GET /run": return this.#file(request, second, rest, response);
        case "GET /events": return this.#events(request, second, response);
        case "POST /message": {
          const run = this.#run(request, second);
          return this.#rpc(run.session, await body(request, MAX_MESSAGE), response);
        }
        case "POST /owner": {
          const login = this.#login(request);
          if (!login) throw new HttpError(403, "Sign in first.");
          return this.#rpc(login.session, await body(request, MAX_OWNER_MESSAGE), response);
        }
        case "GET /ticket": return this.#useTicket(second, response);
        default: throw new HttpError(404, "There is nothing here.");
      }
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(error);
      if (response.headersSent) response.end();
      else this.#page(response, status, messagePage(status === 404 ? "Not found" : "That did not work", error instanceof HttpError ? error.message : "Something went wrong."));
    }
  }

  /** Sends one of the host's own pages. `frames` is the only place that a frame on it may show. */
  #page(response: ServerResponse, status: number, html: string, frames = "'none'") {
    response.setHeader("content-security-policy", [
      "default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'self'", `frame-src ${frames}`, "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'",
    ].join("; "));
    response.setHeader("cross-origin-opener-policy", "same-origin");
    // With "no-referrer", a browser would hide where the sign-out form came from.
    response.setHeader("referrer-policy", "same-origin");
    response.writeHead(status, { "content-type": TYPES["html"] }).end(html);
  }

  #static(name: string, response: ServerResponse) {
    const file = Object.hasOwn(STATIC, name) ? STATIC[name] : undefined;
    if (!file) throw new HttpError(404, "There is nothing here.");
    response.writeHead(200, { "content-type": file.type }).end(file.body);
  }

  #redirect(response: ServerResponse, to: string) {
    response.writeHead(303, { location: to }).end();
  }

  #rpc(session: string, text: string, response: ServerResponse) {
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      throw new HttpError(400, "The message is not JSON.");
    }
    const answer = this.runtime.handle(session, message);
    if (!answer) return void response.writeHead(204).end();
    response.writeHead(200, { "content-type": TYPES["json"] }).end(JSON.stringify(answer));
  }

  // ---- Signing in ----

  #cookieName(name: string) {
    return this.url.startsWith("https:") ? `__Host-${name}` : name;
  }

  #cookie(request: IncomingMessage, name: string): string | undefined {
    const start = `${this.#cookieName(name)}=`;
    return request.headers.cookie?.split("; ").find((c) => c.startsWith(start))?.slice(start.length);
  }

  #setCookie(response: ServerResponse, name: string, value: string, time: number) {
    response.appendHeader("set-cookie", `${this.#cookieName(name)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${time / 1000}${this.url.startsWith("https:") ? "; Secure" : ""}`);
  }

  #loginId(request: IncomingMessage): string | null {
    const id = this.#cookie(request, "aap_login");
    const login = id && this.#logins.get(id);
    if (!login) return null;
    if (login.expires > Date.now()) return id;
    this.#endLogin(id);
    return null;
  }

  #login(request: IncomingMessage): Login | undefined {
    return this.#logins.get(this.#loginId(request) ?? "");
  }

  #startLogin(response: ServerResponse, session: string) {
    const id = random();
    this.#logins.set(id, { session, expires: Date.now() + LOGIN_TIME });
    this.#setCookie(response, "aap_login", id, LOGIN_TIME);
  }

  #endLogin(id: string) {
    this.runtime.endSession(this.#logins.get(id)!.session);
    this.#logins.delete(id);
    for (const [token, run] of this.#runs) if (run.login === id) this.#endRun(token);
  }

  async #signIn(url: URL, response: ServerResponse) {
    const wanted = url.searchParams.get("next") ?? "/";
    const next = /^\/(a|approve)\/[A-Za-z0-9-]+$/.test(wanted) ? wanted : "/";
    if (this.#local) {
      this.#startLogin(response, this.runtime.signInLocally());
      return this.#redirect(response, next);
    }
    if (!this.#flow) throw new HttpError(404, "No sign-in provider is set up.");
    for (const [id, attempt] of this.#attempts) if (attempt.expires < Date.now()) this.#attempts.delete(id);
    const { url: provider, attempt } = await this.#flow.begin(next);
    const id = random();
    this.#attempts.set(id, { ...attempt, expires: Date.now() + ATTEMPT_TIME });
    this.#setCookie(response, "aap_attempt", id, ATTEMPT_TIME);
    this.#redirect(response, provider.href);
  }

  async #callback(request: IncomingMessage, url: URL, response: ServerResponse) {
    const id = this.#cookie(request, "aap_attempt") ?? "";
    const attempt = this.#attempts.get(id);
    this.#attempts.delete(id);
    if (!this.#flow || !attempt || attempt.expires < Date.now()) throw new HttpError(400, "This sign-in has expired or was started in another browser. Please try again.");
    let session: string;
    try {
      const { token, name } = await this.#flow.finish(url, attempt);
      session = await this.runtime.signIn(token, name);
    } catch (error) {
      console.error(`Sign-in failed: ${error}`);
      throw new HttpError(400, "The sign-in did not succeed. Please try again.");
    }
    const old = this.#loginId(request);
    if (old) this.#endLogin(old);
    this.#setCookie(response, "aap_attempt", "", 0);
    this.#startLogin(response, session);
    this.#redirect(response, attempt.next);
  }

  #signOut(request: IncomingMessage, response: ServerResponse) {
    const id = this.#loginId(request);
    if (id) this.#endLogin(id);
    this.#setCookie(response, "aap_login", "", 0);
    this.#redirect(response, "/");
  }

  #useTicket(id: string, response: ServerResponse) {
    const ticket = this.#tickets.get(id);
    if (!ticket) throw new HttpError(404, "There is nothing here.");
    this.#tickets.delete(id);
    if (ticket.session) this.#startLogin(response, ticket.session);
    this.#redirect(response, `/a/${ticket.artifact}`);
  }

  /** A message for someone who is not signed in. */
  #signInPage(title: string, text: string, signIn: string) {
    return messagePage(title, text, { href: signIn, local: this.#local });
  }

  // ---- Showing artifacts ----

  #home(request: IncomingMessage, response: ServerResponse) {
    const login = this.#login(request);
    if (!login) return this.#page(response, 200, this.#signInPage("Artifacts", "Sign in to see your artifacts.", "/sign-in"));
    this.#page(response, 200, homePage(this.runtime.personOf(login.session), this.runtime.installed(login.session), this.#local));
  }

  #open(request: IncomingMessage, artifact: string, response: ServerResponse) {
    const loginId = this.#loginId(request);
    const login = loginId ? this.#logins.get(loginId)! : undefined;
    let session: string;
    try {
      session = this.runtime.open(login?.session ?? null, artifact);
    } catch (error) {
      if (!(error instanceof AapError)) throw error;
      const text = "This artifact does not exist, or you do not have access to it.";
      return this.#page(response, 404, login ? messagePage("Not found", text) : this.#signInPage("Not found", text, `/sign-in?next=/a/${artifact}`));
    }
    const token = random();
    const run: Run = { session, login: loginId };
    this.#runs.set(token, run);
    this.#runOf.set(session, run);
    this.#endRunLater(token, run);
    const { name, entry, role } = this.runtime.opened(session);
    this.#page(response, 200, artifactPage({ name, entry, role, artifact, token, signedIn: login !== undefined, local: this.#local }), `${this.url}/run/${token}/`);
  }

  // ---- Changes that wait for the owner ----

  /** Runs `work` for a signed-in owner. To anyone else, it looks as if there is nothing here. */
  #asOwner<T>(login: Login | undefined, work: (session: string) => T): T | undefined {
    if (!login) return undefined;
    try {
      return work(login.session);
    } catch (error) {
      if (error instanceof AapError && (error.data.code === "not_found" || error.data.code === "forbidden")) return undefined;
      throw error;
    }
  }

  /** Tells the owner's page whether a change waits, so that it can show a notice. */
  #waiting(request: IncomingMessage, artifact: string, response: ServerResponse) {
    const waiting = this.#asOwner(this.#login(request), (session) => this.runtime.proposed(session, artifact)) !== undefined;
    response.writeHead(200, { "content-type": TYPES["json"] }).end(JSON.stringify({ waiting }));
  }

  #proposal(request: IncomingMessage, artifact: string, response: ServerResponse) {
    const login = this.#login(request);
    const proposal = this.#asOwner(login, (session) => this.runtime.proposed(session, artifact));
    if (proposal) return this.#page(response, 200, approvePage({ artifact, ...proposal }));
    const next = /^[A-Za-z0-9-]+$/.test(artifact) ? `/sign-in?next=/approve/${artifact}` : "/sign-in";
    this.#page(response, 404, login
      ? messagePage("Nothing to approve", "No change is waiting for you here. It may have been approved or replaced already.")
      : this.#signInPage("Nothing to approve", "Sign in to see whether a change is waiting for you.", next));
  }

  async #decide(request: IncomingMessage, artifact: string, response: ServerResponse) {
    const login = this.#login(request);
    if (!login) throw new HttpError(403, "Sign in first.");
    const form = new URLSearchParams(await body(request, 1000));
    const answer = form.get("answer");
    if (answer !== "yes" && answer !== "no") throw new HttpError(400, "Choose one of the two buttons.");
    let done;
    try {
      done = this.#asOwner(login, (session) => this.runtime.decide(session, artifact, form.get("id") ?? "", answer === "yes"));
    } catch (error) {
      if (!(error instanceof AapError)) throw error;
      throw new HttpError(409, [error.message, ...(error.data.problems ?? []).map((p) => `${p.path}: ${p.message}`)].join(" "));
    }
    if (!done) throw new HttpError(409, "This change is no longer waiting. Nothing was changed. Open the link again to see the newest one.");
    this.#redirect(response, `/a/${artifact}`);
  }

  /** The token is a secret of the page that shows the artifact. The login must match too. */
  #run(request: IncomingMessage, token: string): Run {
    const run = this.#runs.get(token);
    if (!run || run.login !== this.#loginId(request)) throw new HttpError(403, "This page has expired. Reload it.");
    return run;
  }

  #endRunLater(token: string, run: Run) {
    clearTimeout(run.timer);
    run.timer = setTimeout(() => this.#endRun(token), RUN_WAIT);
    run.timer.unref();
  }

  #endRun(token: string) {
    const run = this.#runs.get(token);
    if (!run) return;
    clearTimeout(run.timer);
    this.#runs.delete(token);
    this.#runOf.delete(run.session);
    run.events?.end();
    this.runtime.endSession(run.session);
  }

  #events(request: IncomingMessage, token: string, response: ServerResponse) {
    const run = this.#run(request, token);
    clearTimeout(run.timer);
    run.events?.end();
    run.events = response;
    response.writeHead(200, { "content-type": "text/event-stream" }).write(": open\n\n");
    response.on("close", () => {
      if (run.events !== response) return;
      delete run.events;
      if (this.#runs.has(token)) this.#endRunLater(token, run);
    });
  }

  /**
   * One file of an artifact, for the frame that shows it. The frame has no origin and sends no cookies, so the token in the address is what gives access.
   * The policy here stops requests from the artifact's code. The policy on the page around it stops the frame from going to another address.
   */
  #file(request: IncomingMessage, token: string, parts: string[], response: ServerResponse) {
    const run = this.#runs.get(token);
    const purpose = request.headers["sec-fetch-dest"];
    // Outside the frame, only half of the protection applies.
    if (!run || purpose === undefined || purpose === "document") throw new HttpError(404, "There is nothing here.");
    let file;
    try {
      file = this.runtime.file(run.session, parts.map(decodeURIComponent).join("/"));
    } catch (error) {
      if (!(error instanceof AapError || error instanceof URIError)) throw error;
    }
    if (!file) throw new HttpError(404, "There is nothing here.");
    const own = `${this.url}/run/${token}/`;
    response.setHeader("content-security-policy", [
      "sandbox allow-scripts allow-forms", "default-src 'none'", `script-src ${own} 'unsafe-inline' 'wasm-unsafe-eval'`, `style-src ${own} 'unsafe-inline'`, `img-src ${own} data: blob:`,
      `font-src ${own} data:`, `media-src ${own} data: blob:`, `connect-src ${own} blob:`, "worker-src blob:", "form-action 'none'", "base-uri 'none'",
      `frame-ancestors ${this.url}`,
    ].join("; "));
    // Content-Security-Policy does not stop WebRTC, name lookups, or the connection that a browser opens before it refuses to leave the page. This does.
    response.setHeader("connection-allowlist", `("${own}*")`);
    response.setHeader("x-dns-prefetch-control", "off");
    // Module scripts and fonts need this, because the frame has no origin.
    response.setHeader("access-control-allow-origin", "*");
    const type = TYPES[file.path.split(".").at(-1)!.toLowerCase()] ?? "application/octet-stream";
    response.writeHead(200, { "content-type": type }).end("text" in file ? file.text : Buffer.from(file.base64, "base64"));
  }
}

async function body(request: IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "The message is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
