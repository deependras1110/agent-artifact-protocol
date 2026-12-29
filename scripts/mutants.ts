// Tests the tests. Each entry breaks one rule in a copy of the reference runtime, and that rule's tests must fail.
import { availableParallelism } from "node:os";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { run, tests } from "@aap/conformance";

type Mutant = [rule: string, what: string, file: string, from: string, to: string];

const mutants: Mutant[] = [
  ["DESC-1", "accepts any description", "description.ts", "if (!validate(value))", "if (false)"],
  ["DESC-2", "does not list problems", "description.ts", "{ problems: toProblems(validate.errors) }", "{}"],
  ["DESC-3", "accepts a missing entry file", "description.ts", "if (!paths.has(value.entry))", "if (false)"],
  ["DESC-4", "accepts undefined required fields", "description.ts", "if (!own(type.properties, name))", "if (false)"],
  ["DESC-5", "accepts optional unique fields", "description.ts", "else if (!schema.required?.includes(field))", "else if (false)"],
  ["DESC-6", "accepts update without read", "description.ts", "if (!covers(access.read, group))", "if (false)"],
  ["DESC-7", "accepts unique rules that reveal hidden records", "description.ts", "if (blind.length)", "if (false)"],
  ["DESC-8", "ignores missing features", "description.ts", "if (missing.length)", "if (false)"],
  ["DESC-9", "accepts unsafe paths", "description.ts", "if (!PATH.test(path) || path.length > 200)", "if (false)"],
  ["DESC-9", "accepts repeated paths", "description.ts", "if (paths.has(path))", "if (false)"],
  ["DESC-10", "changes the description", "runtime.ts", "role, description: artifact.description }", "role, description: { ...artifact.description, restricted: undefined } }"],
  ["DESC-14", "refuses 25,000,000 bytes", "runtime.ts", "const artifact = randomUUID();", "if (JSON.stringify(files).length > 25_000_000) throw new AapError(\"limit_exceeded\", \"Too large.\");\n        const artifact = randomUUID();"],
  ["SES-1", "ignores unknown parameters", "params.ts", "if (!Object.hasOwn(required, name) && !Object.hasOwn(optional, name))", "if (false)"],
  ["SES-2", "offers owner methods to artifact code", "runtime.ts", "session.artifact === undefined ? this.#owner : this.#artifact;", "session.artifact === undefined ? this.#owner : { ...this.#owner, ...this.#artifact };"],
  ["SES-3", "remembers the role from when the artifact was opened", "runtime.ts", "const { artifact, role } = this.#access(person, session.artifact!);", "const { artifact, role } = ((session as any).access ??= this.#access(person, session.artifact!));"],
  ["SES-4", "does not check the limit", "runtime.ts", "if (limit < 1 || limit > 100)", "if (false)"],
  ["SES-5", "uses the wrong error number", "errors.ts", "code: ERROR_CODES[this.data.code]", "code: -32000"],
  ["SES-6", "reveals that a private artifact exists", "runtime.ts", "if (!role) throw notFound();", "if (!role) throw artifact ? new AapError(\"forbidden\", \"No.\") : notFound();"],
  ["SES-7", "claims a feature that it lacks", "runtime.ts", "features: this.#features })", "features: [...this.#features, \"storage.files\"] })"],
  ["IDN-1", "does not check the audience", "sign-in.ts", "audience: trusted.audience,", ""],
  ["IDN-1", "does not check the signature", "sign-in.ts", "await jwtVerify(token, trusted.keys, {", "await (async (..._: any[]) => ({ payload: decodeJwt(token) }))(token, trusted.keys, {"],
  ["IDN-2", "ignores the issuer", "database.ts", "WHERE issuer = ? AND subject = ?\", issuer, subject", "WHERE subject = ?\", subject"],
  ["IDN-3", "gives artifact code the provider's ID", "runtime.ts", "{ id: person, name: this.#db.person(person)!.name }", "{ ...this.#db.person(person)! }"],
  ["IDN-4", "falls back to the email address", "sign-in.ts", "usable ? name : \"Unnamed person\"", "usable ? name : String(payload[\"email\"] ?? \"Unnamed\")"],
  ["IDN-5", "reports every person as a viewer", "runtime.ts", "name: this.#db.person(person)!.name }, role, readOnly }),", "name: this.#db.person(person)!.name }, role: \"viewer\", readOnly }),"],
  ["IDN-6", "looks up anyone", "runtime.ts", ".filter((user) => this.#db.isConnected(artifact.id, user))", ".filter((user) => this.#db.person(user))"],
  ["STO-1", "lets data hold any field", "data.ts", "else wrong(\"is not a field in the schema\", `${path}/${name}`);", ""],
  ["STO-2", "uses record IDs again", "runtime.ts", "id: uuidv7(), version: 1", "id: `r${this.#db.allRecords(visit.artifact.id).length}`, version: 1"],
  ["STO-3", "starts versions at 5", "runtime.ts", "id: uuidv7(), version: 1", "id: uuidv7(), version: 5"],
  ["STO-4", "makes the last editor the author", "runtime.ts", "version: old.version + 1, updatedBy", "version: old.version + 1, author: this.#signedIn(visit), updatedBy"],
  ["STO-5", "does not check data on update", "runtime.ts", "checkSize(data);\n        checkData(data, collection);\n        const now = new Date().toISOString();\n        const record: StoredRecord = { ...old", "const now = new Date().toISOString();\n        const record: StoredRecord = { ...old"],
  ["STO-6", "accepts U+0000", "data.ts", "if (value.includes(\"\\0\"))", "if (false)"],
  ["STO-6", "accepts broken Unicode", "data.ts", "if (!value.isWellFormed())", "if (false)"],
  ["STO-7", "accepts huge integers", "data.ts", "!Number.isSafeInteger(value)", "!Number.isInteger(value)"],
  ["STO-8", "refuses 100,000 bytes", "data.ts", "> MAX_BYTES)", ">= MAX_BYTES)"],
  ["STO-9", "stops at 5,000 records", "runtime.ts", "this.#changed.push({ artifact: visit.artifact.id, collection: name, author: person });", "if (((globalThis as any).made = ((globalThis as any).made ?? 0) + 1) > 5000) throw new AapError(\"limit_exceeded\", \"Full.\");"],
  ["STO-10", "fails on unknown collections", "runtime.ts", "if (!collection) throw notFound();\n    return collection;", "if (!collection) throw new AapError(\"forbidden\", \"No.\");\n    return collection;"],
  ["STO-11", "reveals hidden records", "runtime.ts", "if (!record || !allows(access.read, visit.role, isAuthor)) throw notFound();", "if (!record) throw notFound();\n    if (!allows(access.read, visit.role, isAuthor)) throw new AapError(\"forbidden\", \"No.\");"],
  ["STO-12", "lists everyone's records", "database.ts", "if (q.onlyAuthor !== undefined)", "if (false)"],
  ["STO-13", "ignores filters", "database.ts", "for (const { field, value } of q.where)", "for (const { field, value } of q.where.slice(1))"],
  ["STO-13", "treats lte as lt", "runtime.ts", "lte: \"<=\"", "lte: \"<\""],
  ["STO-14", "ignores case when sorting", "database.ts", "return `json_extract(data, '$.${field}')`;", "return `json_extract(data, '$.${field}') COLLATE NOCASE`;"],
  ["STO-15", "puts missing values first", "database.ts", "const order = `${key} IS NULL, ", "const order = `${key} IS NOT NULL, "],
  ["STO-16", "breaks ties the wrong way", "database.ts", ", id ASC`", ", id DESC`"],
  ["STO-17", "skips ties between pages", "database.ts", "OR (${key} = ? AND id > ?) OR", "OR (${key} = ? AND id > ? AND 0) OR"],
  ["STO-17", "accepts a cursor from another list", "runtime.ts", "if (madeFor === purpose && ", "if ("],
  ["STO-18", "ignores retry keys", "runtime.ts", "if (retryKey !== undefined) {\n          const record", "if (false) {\n          const record"],
  ["STO-19", "ignores unique rules on update", "runtime.ts", "record, uniqueKey(collection, old.author, data))", "record, uniqueKey(collection, old.author, old.data))"],
  ["STO-19", "ignores unique rules", "data.ts", "if (!collection.unique)", "if (true)"],
  ["STO-20", "replaces the whole record", "runtime.ts", "mergePatch(old.data, changes)", "mergePatch({}, changes)"],
  ["STO-21", "accepts old versions", "runtime.ts", "if (record.version !== version)", "if (false)"],
  ["STO-22", "deletes without checking the version", "runtime.ts", "this.#sameVersion(record, version);\n    this.#db.deleteRecord", "this.#db.deleteRecord"],
  ["STO-23", "checks the version before permission", "runtime.ts", "if (action) {\n      this.#signedIn(visit);", "if (action) {\n      if (record.version === 1 && record.data[\"text\"] === \"mine\" && !isAuthor) throw new AapError(\"conflict\", \"\", { latest: record });\n      this.#signedIn(visit);"],
  ["STO-28", "saves the changes before a failed one", "runtime.ts", "throw new AapError(code, error.message, { ...more, index });", "if (index) return null;\n            throw new AapError(code, error.message, { ...more, index });"],
  ["STO-29", "applies the changes backwards", "runtime.ts", "const records = changes.map((change, index) => {", "const records = changes.toReversed().map((change, index) => {"],
  ["STO-30", "does not say which change failed", "runtime.ts", "{ ...more, index }", "more"],
  ["STO-31", "accepts one record twice", "runtime.ts", "if (new Set(named).size !== named.length)", "if (false)"],
  ["STO-32", "refuses 1,000,000 bytes", "runtime.ts", "> MAX_BATCH_BYTES)", ">= MAX_BATCH_BYTES)"],
  ["STO-33", "forgets batches", "runtime.ts", "if (before) return", "if (false) return"],
  ["STO-33", "returns records that the person may not read", "runtime.ts", "if (error instanceof AapError) return null;", "if (error instanceof AapError) return this.#db.record(visit.artifact.id, collection, id) ?? null;"],
  ["STO-24", "accepts watch without the feature", "runtime.ts", "if (!this.#features.includes(\"storage.watch\"))", "if (false)"],
  ["STO-25", "says nothing about deletes", "runtime.ts", "this.#changed.push({ artifact, collection, author: record.author });", ""],
  ["STO-26", "puts the author in notifications", "runtime.ts", "params: { collection: change.collection } });", "params: { collection: change.collection, author: change.author } as any });"],
  ["STO-27", "tells people about hidden records", "runtime.ts", "if (!role || !allows(collection.access.read, role, session.person === change.author)) continue;", "if (!role) continue;"],
  ["PER-1", "forgets that the owner is a contributor", "access.ts", "RANK[g] <= RANK[group]", "RANK[g] === RANK[group]"],
  ["PER-1", "treats every author as allowed", "access.ts", "(isAuthor && groups.includes(\"author\"))", "isAuthor"],
  ["PER-2", "installs artifacts as public", "database.ts", "VALUES (?, ?, 1, 0, ?, ?, 0)", "VALUES (?, ?, 1, 1, ?, ?, 0)"],
  ["PER-3", "lets contributors use the owner's powers", "runtime.ts", "if (role !== \"owner\")", "if (role === \"viewer\")"],
  ["PER-4", "goes public on update", "database.ts", "UPDATE artifacts SET revision = ?,", "UPDATE artifacts SET public = 1, revision = ?,"],
  ["PER-5", "closes public artifacts to people without an account", "runtime.ts", "return artifact.public ? \"viewer\" : undefined;", "return artifact.public && person !== null ? \"viewer\" : undefined;"],
  ["PER-6", "gives strangers no role in public artifacts", "runtime.ts", "return artifact.public ? \"viewer\" : undefined;", "return artifact.public && person === null ? \"viewer\" : undefined;"],
  ["PER-9", "lets strangers create records without the owner's choice", "runtime.ts", "if (visit.readOnly || !allows(collection.access.create", "if (!allows(collection.access.create"],
  ["PER-9", "lets strangers change their old records without the owner's choice", "runtime.ts", "if (visit.readOnly || !allows(access[action]", "if (!allows(access[action]"],
  ["PER-9", "stops people with a role from writing", "runtime.ts", "(!invited && !artifact.publicWrite)", "(role === \"viewer\" && !artifact.publicWrite)"],
  ["PER-9", "never lets strangers write", "runtime.ts", "(!invited && !artifact.publicWrite)", "!invited"],
  ["PER-10", "keeps publicWrite when it is left out", "runtime.ts", "params.publicWrite ?? false", "params.publicWrite ?? (artifact.publicWrite && params.public)"],
  ["PER-10", "lets strangers write as soon as an artifact is public", "runtime.ts", "params.publicWrite ?? false", "params.publicWrite ?? params.public"],
  ["IDN-8", "does not say that a person can only read", "runtime.ts", "}, role, readOnly }),", "}, role, readOnly: false }),"],
  ["PER-7", "accepts a new role for the owner", "runtime.ts", "if (artifact.owner === user)", "if (false)"],
  ["PER-8", "deletes on the owner surface without checking the version", "runtime.ts", "this.#delete(artifact.id, collection, record, version);\n        return {};\n      },\n    },\n\n    \"export/mine\"", "this.#delete(artifact.id, collection, record, record.version);\n        return {};\n      },\n    },\n\n    \"export/mine\""],
  ["CHG-1", "accepts code based on an old revision", "runtime.ts", "if (artifact.revision !== revision)", "if (false)"],
  ["CHG-2", "does not check stored records", "runtime.ts", "if (problems.length) throw new AapError(\"incompatible\"", "if (false) throw new AapError(\"incompatible\""],
  ["CHG-3", "keeps part of a refused update", "runtime.ts", "const keys = this.#fit(artifact.id, next.collections ?? {});", "this.#later = () => this.#db.updateArtifact(artifact.id, artifact.revision, next, files);\n        const keys = this.#fit(artifact.id, next.collections ?? {});\n        this.#later = undefined;"],
  ["CHG-4", "raises record versions on a code update", "database.ts", "UPDATE records SET uniqueKey = NULL WHERE", "UPDATE records SET version = version + 1, uniqueKey = NULL WHERE"],
  ["CHG-5", "accepts a new id", "runtime.ts", "if (next.id !== artifact.description.id)", "if (false)"],
  ["CHG-6", "accepts looser access", "runtime.ts", "if (changes.length && ", "if (false && "],
  ["CHG-6", "accepts any approval", "runtime.ts", "!sameChanges(changes, (approve ?? []) as LoosenedAccess[])", "!approve"],
  ["CHG-7", "keeps the records of a deleted artifact exportable", "runtime.ts", "this.#db.deleteArtifact(artifact.id);", "this.#db.setPublic(artifact.id, false, false);"],
  ["CHG-8", "deletes everyone's roles everywhere", "database.ts", "DELETE FROM members WHERE artifact = ?\", id", "DELETE FROM members WHERE artifact = ? OR true\", id"],
  ["EXP-1", "refuses exports after access is lost", "runtime.ts", "(!rows.length && !this.#roleOf(person, artifact))", "!this.#roleOf(person, artifact)"],
  ["EXP-2", "exports everyone's records to anyone", "runtime.ts", "this.#db.allRecords(artifact.id, person)", "this.#db.allRecords(artifact.id)"],
  ["EXP-3", "leaves author-only records out of the full export", "runtime.ts", "const rows = this.#db.allRecords(artifact.id);", "const rows = this.#db.allRecords(artifact.id, artifact.owner);"],
  ["EXP-4", "changes records in exports", "runtime.ts", "found.map((r) => r.record)", "found.map((r) => ({ ...r.record, updatedAt: r.record.createdAt, version: 1 }))"],
  ["EXP-5", "leaves former members out of the people list", "runtime.ts", "...rows.flatMap((r) => [r.record.author, r.record.updatedBy])", ""],
];

const packages = new URL("../packages/", import.meta.url);
const ALSO: Record<string, [string, string, string?][]> = {
  "ignores unknown parameters": [["const problem = (required[name] ?? optional[name])!(value);", "const problem = (required[name] ?? optional[name])?.(value);"]],
  "ignores retry keys": [["uniqueKey(collection, person, data), retryKey ?? null)", "uniqueKey(collection, person, data), null)"]],
  // This break needs a write after the rollback, because a transaction protects everything inside it.
  "keeps part of a refused update": [["  #features: string[];", "  #features: string[];\n  #later: (() => void) | undefined;"], ["const known = error instanceof AapError", "this.#later?.();\n      this.#later = undefined;\n      const known = error instanceof AapError"]],
};

// Breaks in the host. Their files are in packages/host, and their tests need a browser.
const hostMutants: Mutant[] = [
  ["WEB-1", "answers with text", "browser/artifact.ts", "frame.contentWindow?.postMessage(message, \"*\")", "frame.contentWindow?.postMessage(JSON.stringify(message), \"*\")"],
  ["WEB-1", "does not pass on notifications", "server.ts", "this.#runOf.get(session)?.events?.write", "false && this.#runOf.get(session)?.events?.write"],
  ["WEB-2", "blocks inline scripts", "server.ts", "`script-src ${own} 'unsafe-inline' 'wasm-unsafe-eval'`", "`script-src ${own} 'wasm-unsafe-eval'`"],
  ["WEB-2", "blocks the artifact's own files", "server.ts", "`script-src ${own} 'unsafe-inline' 'wasm-unsafe-eval'`", "`script-src 'unsafe-inline' 'wasm-unsafe-eval'`"],
  ["WEB-3", "listens to any window", "browser/artifact.ts", "if (source !== frame.contentWindow) return;", ""],
  ["WEB-4", "blocks blob: addresses", "server.ts", "`connect-src ${own} blob:`", "`connect-src ${own}`"],
  ["WEB-4", "blocks workers", "server.ts", "\"worker-src blob:\"", "\"worker-src 'none'\""],
  ["WEB-4", "blocks WebAssembly", "server.ts", " 'wasm-unsafe-eval'", ""],
  ["SEC-1", "gives artifacts the host's origin", "server.ts", "\"sandbox allow-scripts allow-forms\"", "\"sandbox allow-scripts allow-forms allow-same-origin\""],
  ["SEC-2", "allows any request", "server.ts", "`connect-src ${own} blob:`", "\"connect-src *\""],
  ["SEC-2", "leaves out the connection allowlist", "server.ts", "response.setHeader(\"connection-allowlist\", `(\"${own}*\")`);", ""],
  ["SEC-2", "allows new windows", "server.ts", "\"sandbox allow-scripts allow-forms\"", "\"sandbox allow-scripts allow-forms allow-popups\""],
  ["SEC-3", "serves files outside the frame", "server.ts", " || purpose === undefined || purpose === \"document\"", ""],
];
// The frame has two locks on its origin and its windows, and a second one on requests. Take away both, or the break has no effect.
Object.assign(ALSO, {
  "gives artifacts the host's origin": [["sandbox=\"allow-scripts allow-forms\"", "sandbox=\"allow-scripts allow-forms allow-same-origin\"", "pages.ts"]],
  "allows new windows": [["sandbox=\"allow-scripts allow-forms\"", "sandbox=\"allow-scripts allow-forms allow-popups\"", "pages.ts"], ["response.setHeader(\"connection-allowlist\", `(\"${own}*\")`);", ""]],
  "allows any request": [["response.setHeader(\"connection-allowlist\", `(\"${own}*\")`);", ""]],
});

const browserAt = process.argv.indexOf("--browser");
const browser = browserAt === -1 ? undefined : process.argv[browserAt + 1];
const all = [...mutants.map((mutant) => ({ mutant, home: "runtime-sqlite/" })), ...(browser ? hostMutants.map((mutant) => ({ mutant, home: "host/" })) : [])];

async function check({ mutant: [rule, what, file, from, to], home }: (typeof all)[number], index: number): Promise<string | undefined> {
  const folder = new URL(`.mutant-${index}/`, packages);
  try {
    cpSync(new URL(home, packages), folder, { recursive: true });
    for (const [a, b, other] of [[from, to], ...(ALSO[what] ?? [])] as [string, string, string?][]) {
      const path = new URL(`src/${other ?? file}`, folder);
      const source = readFileSync(path, "utf8");
      if (source.split(a).length !== 2) return `${rule} "${what}": the text to change appears ${source.split(a).length - 1} times in ${other ?? file}`;
      writeFileSync(path, source.replace(a, () => b));
    }
    const command = [process.execPath, "--disable-warning=ExperimentalWarning", new URL("src/stdio.ts", folder).pathname, ...(rule === "STO-24" ? ["--no-watch"] : [])];
    const report = await run(command, { only: [rule], stopAtFirst: true, ...(home === "host/" ? { browser: browser! } : {}) });
    if (!report.failed.length) return `${rule} "${what}": NOT caught (${report.passed} tests passed)`;
    console.log(`caught  ${rule}  ${what}\n        by "${report.failed[0]!.name}": ${report.failed[0]!.error.split("\n")[0]!.slice(0, 140)}`);
  } catch (error) {
    return `${rule} "${what}": the broken runtime did not start: ${error}`;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const problems: string[] = [];
const queue = [...all.entries()];
await Promise.all(Array.from({ length: Math.max(2, availableParallelism()) }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const problem = await check(next[1], next[0]);
    if (problem) problems.push(problem);
  }
}));

const broken = new Set(all.map(({ mutant }) => mutant[0]));
const never = [...new Set(tests.filter((t) => browser || !t.needsBrowser).flatMap((t) => t.covers))].filter((rule) => !broken.has(rule));
console.log(`\n${all.length - problems.length} of ${all.length} deliberate breaks were caught.${browser ? "" : " The breaks in the host need --browser."}`);
if (never.length) console.log(`Rules without a deliberate break: ${never.join(", ")}`);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
