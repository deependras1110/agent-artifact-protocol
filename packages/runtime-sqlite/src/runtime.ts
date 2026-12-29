// The reference runtime: sessions, permission checks and every method in the spec.
import { createHash, randomUUID } from "node:crypto";
import {
  AAP_VERSION, type ArtifactFile, type ArtifactMethods, type BatchChange, type ChangedNotification, type Collection, type Export, type JsonObject, type ListParams, type LoosenedAccess,
  type OwnerMethods, type Problem, type Response, type Role, type StoredRecord,
} from "@aap/interface";
import { allows, loosened, own, sameChanges } from "./access.ts";
import { checkData, checkSize, isObject, MAX_BATCH_BYTES, mergePatch, problemsWith, uniqueKey } from "./data.ts";
import { type Artifact, Database, type Query } from "./database.ts";
import { checkDescription } from "./description.ts";
import { AapError } from "./errors.ts";
import { anything, boolean, check, integer, list, object, oneOf, shape, text } from "./params.ts";
import { type Issuer, SignIn } from "./sign-in.ts";
import { uuidv7 } from "./uuid.ts";

export interface Options {
  /** Where to keep the data. The default is in memory only. */
  path?: string;
  /** Sign-in providers to trust. */
  issuers?: Issuer[];
  /** For one person on their own computer: the name of a single account that needs no sign-in provider. */
  localAccount?: string;
  /** Whether to offer the optional `storage.watch` feature. The default is true. */
  watch?: boolean;
  /** Receives notifications for a session. */
  notify?: (session: string, message: ChangedNotification) => void;
}

interface Session {
  id: string;
  person: string | null;
  /** Set on the artifact surface only. */
  artifact?: string;
  watching: Set<string>;
}

/** What one call on the artifact surface may use. Read again for every call. */
interface Visit {
  session: Session;
  person: string | null;
  artifact: Artifact;
  role: Role;
  /** The person cannot change anything, whatever the description allows. */
  readOnly: boolean;
}

type Handlers<M> = { [K in keyof M]: M[K] extends { params: infer P; result: infer R } ? { check: (params: unknown) => void; run: (context: any, params: P) => R } : never };

const NOT_FOUND = "It does not exist, or you do not have access to it.";
const notFound = () => new AapError("not_found", NOT_FOUND);
const id = text(200);
/** How long a batch can be sent again without saving it twice. */
const REMEMBER_BATCH = 48 * 3_600_000;

export class Runtime {
  #db: Database;
  #signIn: SignIn;
  #options: Options;
  #sessions = new Map<string, Session>();
  #features: string[];
  /** Changes made by the call that is running, to announce once they are saved. */
  #changed: { artifact: string; collection: string; author: string }[] = [];

  constructor(options: Options = {}) {
    if (options.localAccount && options.issuers?.length) throw new Error("A local account is for one person, so it cannot be used together with sign-in providers");
    this.#options = options;
    this.#db = new Database(options.path ?? ":memory:");
    this.#signIn = new SignIn(options.issuers ?? []);
    this.#features = options.watch === false ? [] : ["storage.watch"];
  }

  close() {
    this.#db.close();
  }

  // ---- Sessions ----

  /**
   * Signs in with an OpenID Connect ID token, and opens a session on the owner surface.
   * Some providers leave `name` out of the ID token. The caller can then pass the `name` claim from the UserInfo endpoint.
   */
  async signIn(token: string, userInfoName?: string): Promise<string> {
    const { issuer, subject, name } = await this.#signIn.check(token, userInfoName);
    return this.#db.transaction(() => {
      const person = this.#db.personBySignIn(issuer, subject)?.id ?? `user_${randomUUID()}`;
      this.#db.savePerson({ id: person, name, issuer, subject });
      return this.#addSession({ person });
    });
  }

  /** Opens a session on the owner surface for the local account. */
  signInLocally(): string {
    const name = this.#options.localAccount;
    if (!name) throw new Error("This runtime has no local account");
    // One step, so that two processes that start together do not make two people.
    return this.#db.transaction(() => {
      const person = this.#db.localPerson()?.id ?? `user_${randomUUID()}`;
      this.#db.savePerson({ id: person, name, issuer: null, subject: null });
      return this.#addSession({ person });
    });
  }

  /** Opens an artifact: a session on the artifact surface for the same person, or for nobody if `session` is null. */
  open(session: string | null, artifact: string): string {
    const from = session === null ? undefined : this.#sessions.get(session);
    if (session !== null && (!from || from.artifact !== undefined)) throw new AapError("not_signed_in", "This is not an owner session.");
    const person = from?.person ?? null;
    this.#access(person, artifact);
    return this.#addSession({ person, artifact });
  }

  /** For showing an artifact: its name and first file, and the person's role. Checks access, like every call. */
  opened(session: string): { name: string; entry: string; role: Role } {
    const { artifact, role } = this.#visit(this.#artifactSession(session));
    return { name: artifact.description.name, entry: artifact.description.entry, role };
  }

  /** One file of an artifact that is open. Checks access, like every call. */
  file(session: string, path: string): ArtifactFile | undefined {
    const { artifact } = this.#visit(this.#artifactSession(session));
    return this.#db.files(artifact.id).find((file) => file.path === path);
  }

  /** The artifacts that a person owns or has a role in. Not part of the spec. */
  installed(session: string): { artifact: string; name: string; role: Role }[] {
    const person = this.personOf(session);
    return this.#db.artifactsOf(person).map((artifact) => ({ artifact: artifact.id, name: artifact.description.name, role: this.#roleOf(person, artifact)! }));
  }

  /** The person's user ID, so that they can give it to someone who wants to share with them. */
  personOf(session: string): string {
    const person = this.#sessions.get(session)?.person;
    if (!person) throw new AapError("not_signed_in", "The session has ended.");
    return person;
  }

  // ---- Changes that wait for the owner. Not part of the spec ----

  /**
   * Keeps an update that was refused with `approval_required`, so that the owner can read what gets looser and decide.
   * Only the newest one is kept. A tool that code or an AI controls can call this, because it changes nothing by itself.
   */
  propose(session: string, { artifact: artifactId, baseRevision, description, files }: OwnerMethods["artifacts/update"]["params"]) {
    const person = this.personOf(session);
    this.#db.transaction(() => {
      const artifact = this.#owned(person, artifactId);
      this.#sameRevision(artifact, baseRevision);
      this.#db.saveProposal(artifact.id, { id: randomUUID(), description, files });
    });
  }

  /** The update that waits for the owner, and what it makes looser. */
  proposed(session: string, artifactId: string): { id: string; name: string; changes: LoosenedAccess[] } | undefined {
    const artifact = this.#owned(this.personOf(session), artifactId);
    const proposal = this.#db.proposal(artifact.id);
    return proposal && { id: proposal.id, name: artifact.description.name, changes: loosened(artifact.description, proposal.description) };
  }

  /** The owner's answer to the update with this ID. Returns false if it no longer waits. Never offer this to an AI. */
  decide(session: string, artifactId: string, proposalId: string, approved: boolean): boolean {
    const artifact = this.#owned(this.personOf(session), artifactId);
    const proposal = this.#db.proposal(artifact.id);
    if (proposal?.id !== proposalId) return false;
    if (!approved) {
      this.#db.removeProposal(artifact.id);
      return true;
    }
    const { description, files } = proposal;
    // The usual update checks everything again, such as records that were added in the meantime.
    const params = { artifact: artifact.id, baseRevision: artifact.revision, description, files, approve: loosened(artifact.description, description) };
    const answer = this.handle(session, { jsonrpc: "2.0", id: 1, method: "artifacts/update", params })!;
    if ("error" in answer) throw new AapError(answer.error.data.code, answer.error.message, answer.error.data);
    return true;
  }

  #artifactSession(id: string): Session {
    const session = this.#sessions.get(id);
    if (session?.artifact === undefined) throw new AapError("not_signed_in", "The session has ended.");
    return session;
  }

  endSession(session: string) {
    this.#sessions.delete(session);
  }

  #addSession(session: Pick<Session, "person" | "artifact">): string {
    const id = randomUUID();
    this.#sessions.set(id, { ...session, id, watching: new Set() });
    return id;
  }

  // ---- Messages ----

  /** Answers one JSON-RPC message. Returns nothing for a notification. */
  handle(sessionId: string, message: unknown): Response | undefined {
    const given = isObject(message) ? message["id"] : undefined;
    const rpcId = typeof given === "string" || typeof given === "number" ? given : null;
    try {
      if (!isObject(message) || message["jsonrpc"] !== "2.0" || typeof message["method"] !== "string") throw new AapError("invalid_request", "This is not a JSON-RPC 2.0 request.");
      if (given === undefined) return undefined;
      if (rpcId === null) throw new AapError("invalid_request", "The id must be text or a number.");
      const session = this.#sessions.get(sessionId);
      if (!session) throw new AapError("not_signed_in", "The session has ended.");

      const handlers: Record<string, any> = session.artifact === undefined ? this.#owner : this.#artifact;
      const handler = own(handlers, message["method"]);
      if (!handler) throw new AapError("method_not_found", `There is no method ${JSON.stringify(message["method"])} on this surface.`);

      this.#changed = [];
      const result = this.#db.transaction(() => {
        const context = session.artifact === undefined ? session.person : this.#visit(session);
        const params = message["params"] ?? {};
        handler.check(params);
        return handler.run(context, params);
      });
      this.#announce();
      return { jsonrpc: "2.0", id: rpcId, result };
    } catch (error) {
      if (!(error instanceof AapError)) console.error(error);
      const known = error instanceof AapError ? error : new AapError("internal", "The runtime failed.");
      return { jsonrpc: "2.0", id: rpcId, error: known.toRpc() };
    }
  }

  // ---- Access ----

  #roleOf(person: string | null, artifact: Artifact): Role | undefined {
    if (person !== null) {
      if (artifact.owner === person) return "owner";
      const role = this.#db.role(artifact.id, person);
      if (role) return role;
    }
    return artifact.public ? "viewer" : undefined;
  }

  /** The artifact and the person's role in it. Without access, it looks as if the artifact does not exist. */
  #access(person: string | null, artifactId: string): { artifact: Artifact; role: Role } {
    const artifact = this.#db.artifact(artifactId);
    const role = artifact && this.#roleOf(person, artifact);
    if (!role) throw notFound();
    return { artifact, role };
  }

  #owned(person: string, artifactId: string): Artifact {
    const { artifact, role } = this.#access(person, artifactId);
    if (role !== "owner") throw new AapError("forbidden", "Only the owner can do this.");
    return artifact;
  }

  #visit(session: Session): Visit {
    const { person } = session;
    const { artifact, role } = this.#access(person, session.artifact!);
    const invited = role === "owner" || (person !== null && this.#db.role(artifact.id, person) !== undefined);
    return { session, person, artifact, role, readOnly: person === null || (!invited && !artifact.publicWrite) };
  }

  #collection({ artifact }: { artifact: Artifact }, name: string): Collection {
    const collection = own(artifact.description.collections, name);
    if (!collection) throw notFound();
    return collection;
  }

  /** The record, if this person may read it and do `action` to it. */
  #recordFor(visit: Visit, name: string, recordId: string, action?: "update" | "delete"): StoredRecord {
    const { access } = this.#collection(visit, name);
    const record = this.#db.record(visit.artifact.id, name, recordId);
    const isAuthor = record !== undefined && record.author === visit.person;
    if (!record || !allows(access.read, visit.role, isAuthor)) throw notFound();
    if (action) {
      this.#signedIn(visit);
      if (visit.readOnly || !allows(access[action], visit.role, isAuthor)) throw new AapError("forbidden", `You may not ${action} this record.`);
    }
    return record;
  }

  #signedIn({ person }: Visit): string {
    if (person === null) throw new AapError("not_signed_in", "Sign in to do this.");
    return person;
  }

  // ---- Artifact surface ----

  #artifact: Handlers<ArtifactMethods> = {
    "runtime/info": {
      check: (p) => check(p, {}),
      run: () => ({ aap: AAP_VERSION, features: this.#features }),
    },

    "identity/me": {
      check: (p) => check(p, {}),
      run: ({ person, role, readOnly }: Visit) => ({ user: person === null ? null : { id: person, name: this.#db.person(person)!.name }, role, readOnly }),
    },

    "identity/users": {
      check: (p) => check(p, { ids: list(id, 100) }),
      run: ({ artifact }: Visit, { ids }) => ({
        users: [...new Set(ids)].filter((user) => this.#db.isConnected(artifact.id, user)).map((user) => ({ id: user, name: this.#db.person(user)!.name })),
      }),
    },

    "storage/get": {
      check: (p) => check(p, { collection: id, id }),
      run: (visit: Visit, { collection, id }) => ({ record: this.#recordFor(visit, collection, id) }),
    },

    "storage/list": {
      check: (p) =>
        check(p, { collection: id }, {
          where: object, orderBy: shape({ field: id }, { direction: oneOf("asc", "desc") }),
          range: shape({}, { gt: anything, gte: anything, lt: anything, lte: anything }), limit: integer, cursor: text(500_000),
        }),
      run: (visit: Visit, params) => this.#list(visit, params),
    },

    "storage/create": {
      check: (p) => check(p, { collection: id, data: object }, { retryKey: text(128) }),
      run: (visit: Visit, { collection: name, data, retryKey }) => {
        const collection = this.#collection(visit, name);
        const person = this.#signedIn(visit);
        if (visit.readOnly || !allows(collection.access.create, visit.role, false)) throw new AapError("forbidden", "You may not create records in this collection.");
        if (retryKey !== undefined) {
          const record = this.#db.recordByRetryKey(visit.artifact.id, name, person, retryKey);
          if (record) return { record };
        }
        checkSize(data);
        checkData(data, collection);
        const now = new Date().toISOString();
        const record: StoredRecord = { id: uuidv7(), version: 1, author: person, createdAt: now, updatedBy: person, updatedAt: now, data };
        const saved = this.#db.addRecord(visit.artifact.id, name, record, uniqueKey(collection, person, data), retryKey ?? null);
        if (!saved) throw this.#duplicate(collection);
        this.#changed.push({ artifact: visit.artifact.id, collection: name, author: person });
        return { record };
      },
    },

    "storage/update": {
      check: (p) => check(p, { collection: id, id, version: integer, changes: object }),
      run: (visit: Visit, { collection: name, id, version, changes }) => {
        const old = this.#recordFor(visit, name, id, "update");
        this.#sameVersion(old, version);
        checkSize(changes);
        const collection = this.#collection(visit, name);
        const data = mergePatch(old.data, changes) as JsonObject;
        checkSize(data);
        checkData(data, collection);
        const now = new Date().toISOString();
        const record: StoredRecord = { ...old, version: old.version + 1, updatedBy: this.#signedIn(visit), updatedAt: now > old.updatedAt ? now : old.updatedAt, data };
        if (!this.#db.updateRecord(visit.artifact.id, name, record, uniqueKey(collection, old.author, data))) throw this.#duplicate(collection);
        this.#changed.push({ artifact: visit.artifact.id, collection: name, author: old.author });
        return { record };
      },
    },

    "storage/delete": {
      check: (p) => check(p, { collection: id, id, version: integer }),
      run: (visit: Visit, { collection, id, version }) => {
        const record = this.#recordFor(visit, collection, id, "delete");
        this.#delete(visit.artifact.id, collection, record, version);
        return {};
      },
    },

    "storage/batch": {
      check: (p) => check(p, { changes: BATCH }, { retryKey: text(128) }),
      run: (visit: Visit, { changes, retryKey }) => {
        const person = this.#signedIn(visit);
        const before = retryKey === undefined ? undefined : this.#db.batch(visit.artifact.id, person, retryKey);
        if (before) return { records: before.map((saved) => saved && this.#readable(visit, saved.collection, saved.id)) };

        const named = changes.flatMap((change) => (change.action === "create" ? [] : [JSON.stringify([change.collection, change.id])]));
        if (new Set(named).size !== named.length) throw new AapError("invalid_params", "A batch can change each record only once.");
        if (Buffer.byteLength(JSON.stringify(changes)) > MAX_BATCH_BYTES) throw new AapError("limit_exceeded", `The changes of a batch can hold up to ${MAX_BATCH_BYTES} bytes together.`);

        // The whole call is one transaction, so an error at any change undoes the ones before it.
        const records = changes.map((change, index) => {
          try {
            return this.#change(visit, change);
          } catch (error) {
            if (!(error instanceof AapError)) throw error;
            const { code, ...more } = error.data;
            throw new AapError(code, error.message, { ...more, index });
          }
        });
        if (retryKey !== undefined) {
          const saved = records.map((record, i) => record && { collection: changes[i]!.collection, id: record.id });
          this.#db.addBatch(visit.artifact.id, person, retryKey, saved, Date.now(), Date.now() - REMEMBER_BATCH);
        }
        return { records };
      },
    },

    "storage/watch": {
      check: (p) => check(p, { collection: id }),
      run: (visit: Visit, { collection }) => {
        if (!this.#features.includes("storage.watch")) throw new AapError("unsupported", "This runtime does not offer storage.watch.");
        this.#collection(visit, collection);
        visit.session.watching.add(collection);
        return {};
      },
    },
  };

  /** One change of a batch, done by the call that it stands for. */
  #change(visit: Visit, { action, ...params }: BatchChange): StoredRecord | null {
    const { record } = this.#artifact[`storage/${action}`].run(visit, params as any) as { record?: StoredRecord };
    return record ?? null;
  }

  /** The record as it is now, or null if it is gone or this person may not read it any more. */
  #readable(visit: Visit, collection: string, id: string): StoredRecord | null {
    try {
      return this.#recordFor(visit, collection, id);
    } catch (error) {
      if (error instanceof AapError) return null;
      throw error;
    }
  }

  #duplicate(collection: Collection) {
    return new AapError("duplicate", `Another record has the same ${collection.unique!.join(" and ")}.`, { fields: collection.unique! });
  }

  #sameVersion(record: StoredRecord, version: number) {
    if (record.version !== version) throw new AapError("conflict", "The record has changed since you read it.", { latest: record });
  }

  #delete(artifact: string, collection: string, record: StoredRecord, version: number) {
    this.#sameVersion(record, version);
    this.#db.deleteRecord(artifact, collection, record.id);
    this.#changed.push({ artifact, collection, author: record.author });
  }

  #list(visit: Visit, params: ListParams): { records: StoredRecord[]; nextCursor?: string } {
    const { access, schema } = this.#collection(visit, params.collection);
    const wrong = (message: string) => new AapError("invalid_params", message);
    const typeOf = (field: string) => (field === "$author" || field === "$createdAt" || field === "$updatedAt" ? "string" : own(schema.properties, field)?.type);
    const fits = (type: string | undefined, value: unknown) =>
      type === "string" ? typeof value === "string" && value.isWellFormed() : type === "boolean" ? typeof value === "boolean" : typeof value === "number";

    const where = Object.entries(params.where ?? {}).map(([field, value]) => {
      const type = typeOf(field);
      if (!type || type === "array" || type === "object" || field === "$createdAt" || field === "$updatedAt") throw wrong(`"where" cannot use the field ${JSON.stringify(field)}.`);
      if (!fits(type, value)) throw wrong(`"where" needs a ${type} for ${JSON.stringify(field)}.`);
      return { field, value };
    });

    const orderBy = params.orderBy?.field ?? "$createdAt";
    const type = typeOf(orderBy);
    if ((type !== "string" && type !== "integer" && type !== "number") || orderBy === "$author") throw wrong(`"orderBy" cannot use the field ${JSON.stringify(orderBy)}.`);
    const operators = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;
    const range = Object.entries(params.range ?? {}).map(([name, value]) => {
      if (!fits(type, value)) throw wrong(`"range" needs a ${type}, like the field ${JSON.stringify(orderBy)}.`);
      return { op: operators[name as keyof typeof operators], value };
    });

    const limit = params.limit ?? 50;
    if (limit < 1 || limit > 100) throw wrong(`"limit" must be from 1 to 100.`);

    // Without a role that can read everything, the query itself is limited to the person's own records.
    let onlyAuthor: string | undefined;
    if (!allows(access.read, visit.role, false)) {
      if (visit.person === null || !access.read.includes("author")) return { records: [] };
      onlyAuthor = visit.person;
    }

    const direction = params.orderBy?.direction ?? "asc";
    const purpose = createHash("sha256").update(JSON.stringify([params.collection, where.map((w) => [w.field, w.value]).sort(), orderBy, direction, range, limit])).digest("base64url");
    const query: Query = { artifact: visit.artifact.id, collection: params.collection, where, orderBy, descending: direction === "desc", range, limit: limit + 1 };
    if (onlyAuthor !== undefined) query.onlyAuthor = onlyAuthor;
    if (params.cursor !== undefined) query.after = readCursor(params.cursor, purpose);

    const records = this.#db.list(query);
    if (records.length <= limit) return { records };
    records.pop();
    const last = records.at(-1)!;
    const value = orderBy === "$createdAt" ? last.createdAt : orderBy === "$updatedAt" ? last.updatedAt : (last.data[orderBy] ?? null);
    return { records, nextCursor: Buffer.from(JSON.stringify([purpose, value, last.id])).toString("base64url") };
  }

  /** Tells the sessions that watch a collection, if they may read the record that changed. */
  #announce() {
    const told = new Set<string>();
    for (const change of this.#changed) {
      const artifact = this.#db.artifact(change.artifact);
      const collection = own(artifact?.description.collections, change.collection);
      if (!artifact || !collection) continue;
      for (const session of this.#sessions.values()) {
        if (session.artifact !== artifact.id || !session.watching.has(change.collection)) continue;
        const role = this.#roleOf(session.person, artifact);
        if (!role || !allows(collection.access.read, role, session.person === change.author)) continue;
        // Many changes in one call need only one message.
        if (told.has(`${session.id} ${change.collection}`)) continue;
        told.add(`${session.id} ${change.collection}`);
        this.#options.notify?.(session.id, { jsonrpc: "2.0", method: "storage/changed", params: { collection: change.collection } });
      }
    }
  }

  // ---- Owner surface ----

  #owner: Handlers<OwnerMethods> = {
    "artifacts/install": {
      check: (p) => check(p, { description: object, files: FILES }),
      run: (person: string, { description, files }) => {
        const checked = checkDescription(description, files, this.#features);
        const artifact = randomUUID();
        this.#db.addArtifact(artifact, person, checked, files);
        return { artifact, revision: 1 };
      },
    },

    "artifacts/get": {
      check: (p) => check(p, { artifact: id }),
      run: (person: string, params) => {
        const { artifact, role } = this.#access(person, params.artifact);
        return { artifact: artifact.id, revision: artifact.revision, role, description: artifact.description };
      },
    },

    "artifacts/update": {
      check: (p) => check(p, { artifact: id, baseRevision: integer, description: object, files: FILES }, { approve: APPROVE }),
      run: (person: string, { artifact: artifactId, baseRevision, description, files, approve }) => {
        const artifact = this.#owned(person, artifactId);
        this.#sameRevision(artifact, baseRevision);
        const next = checkDescription(description, files, this.#features);
        if (next.id !== artifact.description.id) {
          throw new AapError("incompatible", "An update cannot change the artifact's id.", { problems: [{ path: "/id", message: `must stay ${JSON.stringify(artifact.description.id)}` }] });
        }
        const keys = this.#fit(artifact.id, next.collections ?? {});
        const changes = loosened(artifact.description, next);
        if (changes.length && !sameChanges(changes, (approve ?? []) as LoosenedAccess[])) {
          throw new AapError("approval_required", "The new version lets more people do things. The owner must approve these changes.", { changes });
        }
        this.#db.updateArtifact(artifact.id, artifact.revision + 1, next, files);
        this.#db.replaceUniqueKeys(artifact.id, keys);
        return { revision: artifact.revision + 1 };
      },
    },

    "artifacts/delete": {
      check: (p) => check(p, { artifact: id, baseRevision: integer }),
      run: (person: string, { artifact: artifactId, baseRevision }) => {
        const artifact = this.#owned(person, artifactId);
        this.#sameRevision(artifact, baseRevision);
        this.#db.deleteArtifact(artifact.id);
        return {};
      },
    },

    "sharing/get": {
      check: (p) => check(p, { artifact: id }),
      run: (person: string, params) => {
        const artifact = this.#owned(person, params.artifact);
        return { owner: artifact.owner, public: artifact.public, publicWrite: artifact.publicWrite, members: this.#db.members(artifact.id) };
      },
    },

    "sharing/grant": {
      check: (p) => check(p, { artifact: id, user: id, role: oneOf("viewer", "contributor") }),
      run: (person: string, { artifact: artifactId, user, role }) => {
        const artifact = this.#owned(person, artifactId);
        this.#notOwner(artifact, user);
        if (!this.#db.person(user)) throw new AapError("not_found", "There is no such user.");
        this.#db.setRole(artifact.id, user, role);
        return {};
      },
    },

    "sharing/revoke": {
      check: (p) => check(p, { artifact: id, user: id }),
      run: (person: string, { artifact: artifactId, user }) => {
        const artifact = this.#owned(person, artifactId);
        this.#notOwner(artifact, user);
        this.#db.removeRole(artifact.id, user);
        return {};
      },
    },

    "sharing/setPublic": {
      check: (p) => check(p, { artifact: id, public: boolean }, { publicWrite: boolean }),
      run: (person: string, params) => {
        const artifact = this.#owned(person, params.artifact);
        const write = params.publicWrite ?? false;
        if (write && !params.public) throw new AapError("invalid_params", "Only a public artifact can let everyone who signs in take part.");
        this.#db.setPublic(artifact.id, params.public, write);
        return {};
      },
    },

    "records/delete": {
      check: (p) => check(p, { artifact: id, collection: id, id, version: integer }),
      run: (person: string, { artifact: artifactId, collection, id, version }) => {
        const artifact = this.#owned(person, artifactId);
        const record = this.#db.record(artifact.id, collection, id);
        if (!record) throw notFound();
        this.#delete(artifact.id, collection, record, version);
        return {};
      },
    },

    "export/mine": {
      check: (p) => check(p, { artifact: id }),
      run: (person: string, params) => {
        const artifact = this.#db.artifact(params.artifact);
        const rows = artifact ? this.#db.allRecords(artifact.id, person) : [];
        if (!artifact || (!rows.length && !this.#roleOf(person, artifact))) throw notFound();
        return this.#export("mine", artifact, rows);
      },
    },

    "export/all": {
      check: (p) => check(p, { artifact: id }),
      run: (person: string, params) => {
        const artifact = this.#owned(person, params.artifact);
        const rows = this.#db.allRecords(artifact.id);
        const members = this.#db.members(artifact.id);
        const named = new Set([artifact.owner, ...members.map((m) => m.user), ...rows.flatMap((r) => [r.record.author, r.record.updatedBy])]);
        const people = [...named].sort().map((user) => {
          const { id, name, issuer, subject } = this.#db.person(user)!;
          return issuer === null ? { id, name } : { id, name, issuer, subject: subject! };
        });
        return {
          ...this.#export("all", artifact, rows),
          revision: artifact.revision, description: artifact.description, files: this.#db.files(artifact.id),
          sharing: { owner: artifact.owner, public: artifact.public, publicWrite: artifact.publicWrite, members }, people,
        };
      },
    },
  };

  #sameRevision(artifact: Artifact, revision: number) {
    if (artifact.revision !== revision) {
      throw new AapError("conflict", "The artifact has changed since you read it.", { latest: { revision: artifact.revision, description: artifact.description } });
    }
  }

  #notOwner(artifact: Artifact, user: string) {
    if (artifact.owner === user) throw new AapError("invalid_params", "The owner's role cannot be changed.");
  }

  /** Checks every stored record against new collections. Returns the records' unique keys under the new rules. */
  #fit(artifact: string, collections: Record<string, Collection>) {
    const problems: Problem[] = [];
    const keys: { collection: string; id: string; key: string | null }[] = [];
    const taken = new Set<string>();
    const removed = new Set<string>();
    for (const { collection: name, record } of this.#db.allRecords(artifact)) {
      const collection = own(collections, name);
      if (!collection) {
        if (!removed.has(name)) problems.push({ path: `/collections/${name}`, message: "still holds records, so it cannot be removed" });
        removed.add(name);
        continue;
      }
      for (const { path, message } of problemsWith(record.data, collection)) problems.push({ path: `/collections/${name}`, message: `record ${record.id}${path}: ${message}` });
      const key = uniqueKey(collection, record.author, record.data);
      if (key !== null) {
        if (taken.has(`${name} ${key}`)) problems.push({ path: `/collections/${name}/unique`, message: `record ${record.id} has the same values as another record` });
        taken.add(`${name} ${key}`);
      }
      keys.push({ collection: name, id: record.id, key });
    }
    if (problems.length) throw new AapError("incompatible", "The new version does not fit the stored records.", { problems: problems.slice(0, 20) });
    return keys;
  }

  #export(scope: "mine" | "all", artifact: Artifact, rows: { collection: string; record: StoredRecord }[]): Export {
    const { id, name, version } = artifact.description;
    const records = Object.fromEntries([...Map.groupBy(rows, (r) => r.collection)].map(([collection, found]) => [collection, found.map((r) => r.record)]));
    return { aapExport: AAP_VERSION, scope, exportedAt: new Date().toISOString(), artifact: { artifact: artifact.id, id, name, version }, records };
  }
}

const FILES = list((v) => {
  const problem = shape({ path: text(1000) }, { text: text(Infinity), base64: text(Infinity) })(v);
  return problem ?? (("text" in (v as object)) === ("base64" in (v as object)) ? `needs either "text" or "base64"` : undefined);
}, 10_000);
const CHANGES: Record<string, (value: unknown) => string | undefined> = {
  create: shape({ action: anything, collection: id, data: object }),
  update: shape({ action: anything, collection: id, id, version: integer, changes: object }),
  delete: shape({ action: anything, collection: id, id, version: integer }),
};
const EACH_CHANGE = list((v) => {
  const kind = isObject(v) && typeof v["action"] === "string" ? own(CHANGES, v["action"]) : undefined;
  return kind ? kind(v) : `needs an "action", which is create, update or delete`;
}, 100);
const BATCH = (v: unknown) => EACH_CHANGE(v) ?? ((v as unknown[]).length ? undefined : "must have at least one change");
const APPROVE = list(shape({ collection: id, action: oneOf("read", "create", "update", "delete"), groups: list(oneOf("viewer", "contributor", "owner", "author"), 4) }), 1000);

function readCursor(cursor: string, purpose: string): { value: string | number | null; id: string } {
  try {
    const [madeFor, value, id] = JSON.parse(Buffer.from(cursor, "base64url").toString());
    if (madeFor === purpose && typeof id === "string" && (value === null || typeof value === "string" || typeof value === "number")) return { value, id };
  } catch {
    // Not a cursor from this runtime.
  }
  throw new AapError("invalid_params", "The cursor does not belong to this list.");
}
