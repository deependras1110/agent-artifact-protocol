// Talks to a runtime's harness, and plays the part of the sign-in provider.
import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { type CryptoKey, exportJWK, generateKeyPair, SignJWT } from "jose";
import type { ErrorCode, ErrorData, MethodName, Methods } from "@aap/interface";
import { ERROR_CODES } from "@aap/interface";
import type { Browser } from "playwright-core";

export class CallError extends Error {
  readonly data: ErrorData;
  constructor(context: string, data: ErrorData) {
    super(`${context} failed with ${data.code}: ${JSON.stringify(data)}`);
    this.data = data;
  }
}

export const AUDIENCE = "aap-conformance";
export const ISSUERS = ["https://one.example", "https://two.example"] as const;

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void };

export class Harness {
  /** For runtimes with a screen. */
  browser?: Browser;
  #child: ChildProcess;
  #pending = new Map<string, Pending>();
  #next = 1;
  #keys = new Map<string, CryptoKey>();
  /** Values that must never reach artifact code: tokens, emails and provider IDs. */
  #secrets: string[] = [];
  #artifactSessions = new Set<string>();
  notifications: { session: string; message: any; raw: string }[] = [];

  constructor(command: string[]) {
    this.#child = spawn(command[0]!, command.slice(1), { stdio: ["pipe", "pipe", "inherit"] });
    const stop = (why: string) => {
      for (const p of this.#pending.values()) p.reject(new Error(why));
      this.#pending.clear();
    };
    this.#child.on("error", (e) => stop(`Could not start the harness: ${e.message}`));
    this.#child.on("exit", (code) => stop(`The harness stopped with exit code ${code}`));
    createInterface({ input: this.#child.stdout! }).on("line", (line) => this.#receive(line));
  }

  close() {
    this.#child.stdin!.end();
    this.#child.kill();
  }

  #receive(line: string) {
    const answer = JSON.parse(line);
    if (answer.session === undefined) {
      this.#settle(`h${answer.id}`, answer);
      return;
    }
    const { session, message } = answer;
    if (this.#artifactSessions.has(session)) {
      const secret = this.#secrets.find((s) => line.includes(s));
      if (secret) message.leaked = secret;
    }
    if (message.id === undefined) this.notifications.push({ session, message, raw: line });
    else this.#settle(`${session}:${JSON.stringify(message.id)}`, message);
  }

  #settle(key: string, answer: any) {
    this.#pending.get(key)?.resolve(answer);
    this.#pending.delete(key);
  }

  #send(key: string, line: unknown): Promise<any> {
    return new Promise((resolve, reject) => {
      this.#pending.set(key, { resolve, reject });
      this.#child.stdin!.write(JSON.stringify(line) + "\n");
    });
  }

  async #control(harness: string, params: unknown) {
    const id = this.#next++;
    const answer = await this.#send(`h${id}`, { id, harness, params });
    if (answer.error) throw new CallError(harness, answer.error.data ?? { code: "internal" });
    return answer.result;
  }

  async start() {
    const issuers = [];
    for (const issuer of ISSUERS) {
      const { publicKey, privateKey } = await generateKeyPair("RS256");
      this.#keys.set(issuer, privateKey);
      const key = { ...(await exportJWK(publicKey)), kid: "key-1", alg: "RS256", use: "sig" };
      issuers.push({ issuer, audience: AUDIENCE, jwks: { keys: [key] } });
    }
    await this.#control("start", { issuers });
  }

  /** Makes a signed ID token. Options replace the normal claims to make bad ones. */
  async token(claims: Record<string, unknown>, options: { issuer?: string; signedBy?: string; audience?: string; expires?: number } = {}) {
    const issuer = options.issuer ?? ISSUERS[0];
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "key-1" })
      .setIssuer(issuer)
      .setAudience(options.audience ?? AUDIENCE)
      .setIssuedAt(Math.min(now, (options.expires ?? now + 600) - 600))
      .setExpirationTime(options.expires ?? now + 600)
      .sign(this.#keys.get(options.signedBy ?? issuer)!);
    this.#secrets.push(token);
    for (const claim of ["sub", "email"]) if (typeof claims[claim] === "string") this.#secrets.push(claims[claim] as string);
    return token;
  }

  async signIn(token: string): Promise<string> {
    return (await this.#control("signIn", { token })).session;
  }

  async open(session: string | null, artifact: string): Promise<string> {
    const opened = (await this.#control("open", { session, artifact })).session;
    this.#artifactSessions.add(opened);
    return opened;
  }

  /** Returns a URL that shows the artifact as this person. Only runtimes with a screen have this. */
  async show(session: string | null, artifact: string): Promise<string> {
    return (await this.#control("show", { session, artifact })).url;
  }

  /** Sends any message and returns the raw JSON-RPC response. */
  raw(session: string, message: { id: string | number; [key: string]: unknown }): Promise<any> {
    return this.#send(`${session}:${JSON.stringify(message.id)}`, { session, message });
  }

  async call<M extends MethodName>(session: string, method: M, params: Methods[M]["params"]): Promise<Methods[M]["result"]> {
    const id = this.#next++;
    const response = await this.raw(session, { jsonrpc: "2.0", id, method, params });
    if (response.leaked) throw new Error(`${method} revealed a secret to artifact code: ${response.leaked}`);
    if (response.jsonrpc !== "2.0") throw new Error(`${method}: the response has no "jsonrpc": "2.0"`);
    if (response.error) {
      const code = response.error.data?.code as ErrorCode;
      if (ERROR_CODES[code] !== response.error.code) {
        throw new Error(`${method}: error code ${response.error.code} does not match data.code ${code}`);
      }
      throw new CallError(method, response.error.data);
    }
    return response.result;
  }
}

export const unique = (prefix: string) => `${prefix}-${randomUUID()}`;
