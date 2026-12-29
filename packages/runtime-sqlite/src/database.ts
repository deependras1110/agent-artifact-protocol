// Everything that touches SQLite. To use another library, replace this file.
import { DatabaseSync } from "node:sqlite";
import type { ArtifactFile, Description, StoredRecord } from "@aap/interface";

export interface Person {
  id: string;
  name: string;
  issuer: string | null;
  subject: string | null;
}

export interface Artifact {
  id: string;
  owner: string;
  revision: number;
  public: boolean;
  /** Whether signed-in people without a role of their own may do what the description allows viewers to do. */
  publicWrite: boolean;
  description: Description;
}

/** A new version that waits for the owner. It is always based on the current revision, because an update removes it. */
export interface Proposal {
  id: string;
  description: Description;
  files: ArtifactFile[];
}

export type Member = { user: string; role: "viewer" | "contributor" };

export interface Query {
  artifact: string;
  collection: string;
  /** Only records by this author, if the person may read nothing else. */
  onlyAuthor?: string;
  where: { field: string; value: string | number | boolean }[];
  orderBy: string;
  descending: boolean;
  range: { op: ">" | ">=" | "<" | "<="; value: string | number }[];
  /** Start after this record. `value` is null if the record lacks the field. */
  after?: { value: string | number | null; id: string };
  limit: number;
}

const COLUMNS: Record<string, string> = { $author: "author", $createdAt: "createdAt", $updatedAt: "updatedAt" };

/** Field names come from a checked description, so they hold only letters, digits and underscores. This makes sure. */
function expression(field: string): string {
  if (COLUMNS[field]) return COLUMNS[field];
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(field)) throw new Error(`Unsafe field name ${field}`);
  return `json_extract(data, '$.${field}')`;
}

export class Database {
  #db: DatabaseSync;

  constructor(path: string) {
    this.#db = new DatabaseSync(path, { timeout: 5000 });
    this.#db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS people (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, issuer TEXT, subject TEXT, UNIQUE (issuer, subject)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES people, revision INTEGER NOT NULL, public INTEGER NOT NULL,
        description TEXT NOT NULL, files TEXT NOT NULL, publicWrite INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE TABLE IF NOT EXISTS members (
        artifact TEXT NOT NULL REFERENCES artifacts, person TEXT NOT NULL REFERENCES people, role TEXT, PRIMARY KEY (artifact, person)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS proposals (
        artifact TEXT PRIMARY KEY REFERENCES artifacts, id TEXT NOT NULL, description TEXT NOT NULL, files TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS records (
        artifact TEXT NOT NULL REFERENCES artifacts, collection TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL,
        author TEXT NOT NULL REFERENCES people, createdAt TEXT NOT NULL, updatedBy TEXT NOT NULL REFERENCES people, updatedAt TEXT NOT NULL,
        data TEXT NOT NULL, uniqueKey TEXT, retryKey TEXT,
        PRIMARY KEY (artifact, collection, id),
        UNIQUE (artifact, collection, uniqueKey),
        UNIQUE (artifact, collection, author, retryKey)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS batches (
        artifact TEXT NOT NULL REFERENCES artifacts, person TEXT NOT NULL REFERENCES people, retryKey TEXT NOT NULL, savedAt INTEGER NOT NULL,
        records TEXT NOT NULL, PRIMARY KEY (artifact, person, retryKey)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS byTime ON records (artifact, collection, createdAt, id);
    `);
    // A database made before this column existed. Its public artifacts become read-only for strangers.
    this.transaction(() => {
      if (!this.#all("PRAGMA table_info(artifacts)").some(({ name }) => name === "publicWrite")) this.#db.exec("ALTER TABLE artifacts ADD COLUMN publicWrite INTEGER NOT NULL DEFAULT 0");
    });
  }

  close() {
    this.#db.close();
  }

  /** Runs `work` as one step. If it throws, nothing is saved. */
  transaction<T>(work: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  #get(sql: string, ...values: any[]): any {
    return this.#db.prepare(sql).get(...values);
  }
  #all(sql: string, ...values: any[]): any[] {
    return this.#db.prepare(sql).all(...values);
  }
  #run(sql: string, ...values: any[]) {
    return this.#db.prepare(sql).run(...values);
  }

  // ---- People ----

  person(id: string): Person | undefined {
    return this.#get("SELECT * FROM people WHERE id = ?", id);
  }
  personBySignIn(issuer: string, subject: string): Person | undefined {
    return this.#get("SELECT * FROM people WHERE issuer = ? AND subject = ?", issuer, subject);
  }
  localPerson(): Person | undefined {
    return this.#get("SELECT * FROM people WHERE issuer IS NULL");
  }
  savePerson(p: Person) {
    this.#run("INSERT INTO people VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name", p.id, p.name, p.issuer, p.subject);
  }

  // ---- Artifacts and sharing ----

  artifact(id: string): Artifact | undefined {
    const row = this.#get("SELECT id, owner, revision, public, publicWrite, description FROM artifacts WHERE id = ?", id);
    return row && { ...row, public: row.public === 1, publicWrite: row.publicWrite === 1, description: JSON.parse(row.description) };
  }
  artifactsOf(person: string): Artifact[] {
    const ids = this.#all("SELECT id FROM artifacts WHERE owner = ? UNION SELECT artifact FROM members WHERE person = ? AND role IS NOT NULL", person, person);
    return ids.map(({ id }) => this.artifact(id)!);
  }
  files(id: string): ArtifactFile[] {
    return JSON.parse(this.#get("SELECT files FROM artifacts WHERE id = ?", id).files);
  }
  addArtifact(id: string, owner: string, description: Description, files: ArtifactFile[]) {
    this.#run("INSERT INTO artifacts VALUES (?, ?, 1, 0, ?, ?, 0)", id, owner, JSON.stringify(description), JSON.stringify(files));
  }
  updateArtifact(id: string, revision: number, description: Description, files: ArtifactFile[]) {
    this.#run("UPDATE artifacts SET revision = ?, description = ?, files = ? WHERE id = ?", revision, JSON.stringify(description), JSON.stringify(files), id);
    this.removeProposal(id);
  }
  proposal(artifact: string): Proposal | undefined {
    const row = this.#get("SELECT id, description, files FROM proposals WHERE artifact = ?", artifact);
    return row && { id: row.id, description: JSON.parse(row.description), files: JSON.parse(row.files) };
  }
  saveProposal(artifact: string, { id, description, files }: Proposal) {
    this.#run("INSERT OR REPLACE INTO proposals VALUES (?, ?, ?, ?)", artifact, id, JSON.stringify(description), JSON.stringify(files));
  }
  removeProposal(artifact: string) {
    this.#run("DELETE FROM proposals WHERE artifact = ?", artifact);
  }
  deleteArtifact(id: string) {
    this.#run("DELETE FROM records WHERE artifact = ?", id);
    this.#run("DELETE FROM batches WHERE artifact = ?", id);
    this.#run("DELETE FROM members WHERE artifact = ?", id);
    this.removeProposal(id);
    this.#run("DELETE FROM artifacts WHERE id = ?", id);
  }
  setPublic(id: string, value: boolean, write: boolean) {
    this.#run("UPDATE artifacts SET public = ?, publicWrite = ? WHERE id = ?", value ? 1 : 0, write ? 1 : 0, id);
  }

  role(artifact: string, person: string): Member["role"] | undefined {
    return this.#get("SELECT role FROM members WHERE artifact = ? AND person = ?", artifact, person)?.role ?? undefined;
  }
  members(artifact: string): Member[] {
    return this.#all("SELECT person AS user, role FROM members WHERE artifact = ? AND role IS NOT NULL ORDER BY person", artifact).map((m) => ({ ...m }));
  }
  /** A role of null keeps a note that the person once had access. */
  setRole(artifact: string, person: string, role: Member["role"] | null) {
    this.#run("INSERT INTO members VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role", artifact, person, role);
  }
  removeRole(artifact: string, person: string) {
    this.#run("UPDATE members SET role = NULL WHERE artifact = ? AND person = ?", artifact, person);
  }
  /** Whether the person owns the artifact, has or had a role in it, or wrote in it. */
  isConnected(artifact: string, person: string): boolean {
    return !!this.#get(
      `SELECT 1 FROM artifacts WHERE id = :a AND owner = :p UNION SELECT 1 FROM members WHERE artifact = :a AND person = :p
       UNION SELECT 1 FROM records WHERE artifact = :a AND (author = :p OR updatedBy = :p) LIMIT 1`,
      { a: artifact, p: person },
    );
  }

  // ---- Records ----

  #record(row: any): StoredRecord | undefined {
    if (!row) return undefined;
    const { id, version, author, createdAt, updatedBy, updatedAt, data } = row;
    return { id, version, author, createdAt, updatedBy, updatedAt, data: JSON.parse(data) };
  }

  record(artifact: string, collection: string, id: string): StoredRecord | undefined {
    return this.#record(this.#get("SELECT * FROM records WHERE artifact = ? AND collection = ? AND id = ?", artifact, collection, id));
  }
  recordByRetryKey(artifact: string, collection: string, author: string, retryKey: string): StoredRecord | undefined {
    return this.#record(this.#get("SELECT * FROM records WHERE artifact = ? AND collection = ? AND author = ? AND retryKey = ?", artifact, collection, author, retryKey));
  }
  /** Returns false if another record has the same unique key. */
  addRecord(artifact: string, collection: string, r: StoredRecord, uniqueKey: string | null, retryKey: string | null): boolean {
    return this.#unlessTaken(() =>
      this.#run("INSERT INTO records VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", artifact, collection, r.id, r.version, r.author, r.createdAt, r.updatedBy, r.updatedAt, JSON.stringify(r.data), uniqueKey, retryKey),
    );
  }
  /** Saves a new version of a record. Returns false if another record has the same unique key. */
  updateRecord(artifact: string, collection: string, r: StoredRecord, uniqueKey: string | null): boolean {
    return this.#unlessTaken(() => {
      const { changes } = this.#run(
        "UPDATE records SET version = ?, updatedBy = ?, updatedAt = ?, data = ?, uniqueKey = ? WHERE artifact = ? AND collection = ? AND id = ? AND version = ?",
        r.version, r.updatedBy, r.updatedAt, JSON.stringify(r.data), uniqueKey, artifact, collection, r.id, r.version - 1,
      );
      if (changes !== 1) throw new Error("The record changed during the update");
    });
  }
  deleteRecord(artifact: string, collection: string, id: string) {
    this.#run("DELETE FROM records WHERE artifact = ? AND collection = ? AND id = ?", artifact, collection, id);
  }

  /** The records that an earlier batch with this key saved, in order. `null` stands for one that it deleted. */
  batch(artifact: string, person: string, retryKey: string): ({ collection: string; id: string } | null)[] | undefined {
    const row = this.#get("SELECT records FROM batches WHERE artifact = ? AND person = ? AND retryKey = ?", artifact, person, retryKey);
    return row && JSON.parse(row.records);
  }
  /** Remembers a batch, and forgets those from before `oldest`. */
  addBatch(artifact: string, person: string, retryKey: string, records: ({ collection: string; id: string } | null)[], now: number, oldest: number) {
    this.#run("DELETE FROM batches WHERE savedAt < ?", oldest);
    this.#run("INSERT INTO batches VALUES (?, ?, ?, ?, ?)", artifact, person, retryKey, now, JSON.stringify(records));
  }

  #unlessTaken(work: () => void): boolean {
    try {
      work();
      return true;
    } catch (error) {
      if ((error as { errcode?: number }).errcode === 2067) return false; // SQLITE_CONSTRAINT_UNIQUE
      throw error;
    }
  }

  /** Every record of an artifact, or only those by one author, oldest first. */
  allRecords(artifact: string, author?: string): { collection: string; record: StoredRecord }[] {
    const rows = this.#all(
      `SELECT * FROM records WHERE artifact = ? ${author === undefined ? "" : "AND author = ?"} ORDER BY collection, createdAt, id`,
      ...(author === undefined ? [artifact] : [artifact, author]),
    );
    return rows.map((row) => ({ collection: row.collection, record: this.#record(row)! }));
  }

  /** Sets the unique keys again after the rule changed. */
  replaceUniqueKeys(artifact: string, keys: { collection: string; id: string; key: string | null }[]) {
    this.#run("UPDATE records SET uniqueKey = NULL WHERE artifact = ?", artifact);
    for (const { collection, id, key } of keys) this.#run("UPDATE records SET uniqueKey = ? WHERE artifact = ? AND collection = ? AND id = ?", key, artifact, collection, id);
  }

  /** SQLite compares text by its UTF-8 bytes, which is the same as code point order. */
  list(q: Query): StoredRecord[] {
    const sql = ["artifact = ? AND collection = ?"];
    const values: any[] = [q.artifact, q.collection];
    const add = (condition: string, ...more: unknown[]) => {
      sql.push(condition);
      values.push(...more.map((v) => (typeof v === "boolean" ? Number(v) : v)));
    };
    if (q.onlyAuthor !== undefined) add("author = ?", q.onlyAuthor);
    for (const { field, value } of q.where) add(`${expression(field)} = ?`, value);
    const key = expression(q.orderBy);
    for (const { op, value } of q.range) add(`${key} ${op} ?`, value);
    if (q.after) {
      const { value, id } = q.after;
      if (value === null) add(`${key} IS NULL AND id > ?`, id);
      else add(`(${key} ${q.descending ? "<" : ">"} ? OR (${key} = ? AND id > ?) OR ${key} IS NULL)`, value, value, id);
    }
    const order = `${key} IS NULL, ${key} ${q.descending ? "DESC" : "ASC"}, id ASC`;
    return this.#all(`SELECT * FROM records WHERE ${sql.join(" AND ")} ORDER BY ${order} LIMIT ?`, ...values, q.limit).map((row) => this.#record(row)!);
  }
}

