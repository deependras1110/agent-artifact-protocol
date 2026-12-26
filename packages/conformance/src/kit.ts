// Shared helpers for writing tests.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { Access, ArtifactFile, BatchChange, Collection, Description, ErrorCode, ErrorData, MethodName, Methods, ObjectType } from "@aap/interface";
import { CallError, type Harness, unique } from "./harness.ts";

export interface Test {
  name: string;
  covers: string[];
  /** Run only if the runtime offers this feature, or only if it does not. */
  onlyWith?: string;
  onlyWithout?: string;
  /** Run only if the runtime shows artifacts, and a browser was given. */
  needsBrowser?: boolean;
  run: (h: Harness) => Promise<void>;
}

export const tests: Test[] = [];
export function test(name: string, covers: string[], run: Test["run"], options: Pick<Test, "onlyWith" | "onlyWithout" | "needsBrowser"> = {}) {
  tests.push({ name, covers, run, ...options });
}

const spec = new URL("../../../spec/", import.meta.url);
export const readSpec = (path: string) => JSON.parse(readFileSync(new URL(path, spec), "utf8"));
export const listSpec = (dir: string) => readdirSync(new URL(dir, spec)).filter((f) => f.endsWith(".json"));

const ajv = new Ajv2020({ allErrors: true, strictRequired: false });
for (const file of listSpec("schema/")) ajv.addSchema(readSpec(`schema/${file}`));
export function matches(schema: "description" | "record" | "export", value: unknown) {
  const validate = ajv.getSchema(`urn:aap:0.1:${schema}`)!;
  assert.ok(validate(value), `does not match the ${schema} schema: ${ajv.errorsText(validate.errors)}`);
}

export async function fails(promise: Promise<unknown>, code: ErrorCode | ErrorCode[]): Promise<ErrorData> {
  let result;
  try {
    result = await promise;
  } catch (error) {
    if (!(error instanceof CallError)) throw error;
    assert.ok([code].flat().includes(error.data.code), `expected ${code}, got ${error.message}`);
    return error.data;
  }
  assert.fail(`expected ${code}, but it succeeded: ${JSON.stringify(result)?.slice(0, 200)}`);
}

export const FILES: ArtifactFile[] = [{ path: "index.html", text: "<!doctype html><title>Test</title>" }];

export const object = (properties: ObjectType["properties"], required?: string[]): ObjectType =>
  ({ type: "object", properties, ...(required ? { required } : {}) });

export const OPEN: Access = { read: ["viewer"], create: ["contributor"], update: ["contributor"], delete: ["contributor"] };
export const OWN: Access = { read: ["viewer"], create: ["contributor"], update: ["author"], delete: ["author"] };
export const HIDDEN: Access = { read: ["author"], create: ["contributor"], update: ["author"], delete: ["author"] };

export const notes = (access: Access = OPEN, more: Partial<Collection> = {}): Record<string, Collection> => ({
  notes: { schema: object({ text: { type: "string" }, n: { type: "number" }, i: { type: "integer" }, done: { type: "boolean" } }), access, ...more },
});

export const describe = (collections?: Record<string, Collection>, more: Partial<Description> = {}): Description => ({
  aap: "0.1", id: "test-artifact", name: "Test artifact", version: "1", entry: "index.html",
  ...(collections ? { collections } : {}), ...more,
});

/** One signed-in person. */
export class Person {
  readonly h: Harness;
  readonly session: string;
  readonly name: string;
  readonly subject: string;
  id = "";
  constructor(h: Harness, session: string, name: string, subject: string) {
    this.h = h;
    this.session = session;
    this.name = name;
    this.subject = subject;
  }
  call<M extends MethodName>(method: M, params: Methods[M]["params"]) {
    return this.h.call(this.session, method, params);
  }
  async open(artifact: string) {
    return new Opened(this.h, await this.h.open(this.session, artifact));
  }
}

/** An artifact as one person has it open. */
export class Opened {
  readonly h: Harness;
  readonly session: string;
  constructor(h: Harness, session: string) {
    this.h = h;
    this.session = session;
  }
  call<M extends MethodName>(method: M, params: Methods[M]["params"]) {
    return this.h.call(this.session, method, params);
  }
  async create(data: any, collection = "notes", retryKey?: string) {
    return (await this.call("storage/create", { collection, data, ...(retryKey ? { retryKey } : {}) })).record;
  }
  async get(id: string, collection = "notes") {
    return (await this.call("storage/get", { collection, id })).record;
  }
  async update(record: { id: string; version: number }, changes: any, collection = "notes") {
    return (await this.call("storage/update", { collection, id: record.id, version: record.version, changes })).record;
  }
  delete(record: { id: string; version: number }, collection = "notes") {
    return this.call("storage/delete", { collection, id: record.id, version: record.version });
  }
  async batch(changes: BatchChange[], retryKey?: string) {
    return (await this.call("storage/batch", { changes, ...(retryKey ? { retryKey } : {}) })).records;
  }
  async list(params: Omit<Methods["storage/list"]["params"], "collection"> = {}, collection = "notes") {
    return (await this.call("storage/list", { collection, ...params })).records;
  }
  async listAll(params: Omit<Methods["storage/list"]["params"], "collection"> = {}, collection = "notes") {
    const records = [];
    let cursor: string | undefined;
    do {
      const page = await this.call("storage/list", { collection, ...params, ...(cursor ? { cursor } : {}) });
      records.push(...page.records);
      cursor = page.nextCursor;
    } while (cursor);
    return records;
  }
}

/** Signs in someone new and finds their user ID, by installing an artifact that is not used again. */
export async function person(h: Harness, name = "Ann"): Promise<Person> {
  const subject = unique("sub");
  const p = new Person(h, await h.signIn(await h.token({ sub: subject, name, email: `${unique("mail")}@example.com` })), name, subject);
  const { artifact } = await p.call("artifacts/install", { description: describe(), files: FILES });
  p.id = (await (await p.open(artifact)).call("identity/me", {})).user!.id;
  return p;
}

export interface Setup {
  artifact: string;
  owner: Person;
  contributor: Person;
  viewer: Person;
  stranger: Person;
  asOwner: Opened;
  asContributor: Opened;
  asViewer: Opened;
}

/** An installed artifact with an owner, a contributor, a viewer and a stranger. */
export async function setup(h: Harness, collections: Record<string, Collection> = notes(), more: Partial<Description> = {}): Promise<Setup> {
  const [owner, contributor, viewer, stranger] = await Promise.all([person(h, "Olive"), person(h, "Cole"), person(h, "Vera"), person(h, "Sid")]);
  const { artifact } = await owner.call("artifacts/install", { description: describe(collections, more), files: FILES });
  await owner.call("sharing/grant", { artifact, user: contributor.id, role: "contributor" });
  await owner.call("sharing/grant", { artifact, user: viewer.id, role: "viewer" });
  return {
    artifact, owner, contributor, viewer, stranger,
    asOwner: await owner.open(artifact), asContributor: await contributor.open(artifact), asViewer: await viewer.open(artifact),
  };
}
