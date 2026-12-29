import type { ArtifactMethods, BatchChange, ErrorCode, ErrorData, Problem, Role, StoredRecord, User } from "@aap/interface";

/** What went wrong with a call. `code` is one of the codes in the spec, or one of the two that this file adds. */
export class ArtifactError extends Error {
  /** `no_answer`: the runtime did not answer in time. `no_runtime`: the page was opened without a runtime around it. */
  readonly code: ErrorCode | "no_answer" | "no_runtime";
  /** `conflict`: the record as it is now. */
  readonly latest?: StoredRecord;
  /** `duplicate`: the fields that must be unique together. */
  readonly fields?: string[];
  /** `batch`: the position of the first change that failed, counted from 0. */
  readonly index?: number;
  /** `invalid_record`: what is wrong with the data. */
  readonly problems?: Problem[];

  constructor(message: string, data: Partial<Omit<ErrorData, "code">> & { code: ArtifactError["code"] }) {
    super(message);
    this.name = "ArtifactError";
    this.code = data.code;
    if (data.latest) this.latest = data.latest as StoredRecord;
    if (data.fields) this.fields = data.fields;
    if (data.problems) this.problems = data.problems;
    if (data.index !== undefined) this.index = data.index;
  }
}

/** Carries messages to and from a runtime. */
export interface Transport {
  send(message: object): void;
  /** Called once, with the function that takes every message from the runtime. */
  receive(listener: (message: any) => void): void;
}

export interface Options {
  /** How to reach the runtime. The default is the window around this page. */
  transport?: Transport;
  /** How long to wait for an answer, in milliseconds. */
  timeout?: number;
  /** How often to read again if the runtime cannot tell about changes, in milliseconds. */
  pollEvery?: number;
}

/** A stored record. `T` is the type of its data. */
export type Saved<T> = Omit<StoredRecord, "data"> & { data: T };

/** Fields to change. `null` removes a field, and fields that are left out stay as they are. */
export type Changes<T> = { [K in keyof T]?: (T[K] extends readonly unknown[] ? T[K] : T[K] extends object ? Changes<T[K]> : T[K]) | null };

export interface Query {
  /** Fields that must have exactly these values. `$author` works too. */
  where?: Record<string, string | number | boolean>;
  /** The default is oldest first. `$createdAt` and `$updatedAt` work too. */
  orderBy?: { field: string; direction?: "asc" | "desc" };
  /** Limits on the `orderBy` field. */
  range?: Partial<Record<"gt" | "gte" | "lt" | "lte", string | number>>;
}

export interface Collection<T> {
  readonly name: string;
  get(id: string): Promise<Saved<T>>;
  /** Reads up to `max` records, 1000 if left out. `more` says whether there are others. */
  list(query?: Query & { max?: number }): Promise<{ records: Saved<T>[]; more: boolean }>;
  /**
   * Saves a new record. If the runtime does not answer, this tries again without saving twice.
   * To let a person try again later without saving twice, pass the same `retryKey` each time. See `newKey`.
   */
  create(data: T, options?: { retryKey?: string }): Promise<Saved<T>>;
  /** Changes a record, unless it changed since `record` was read. Then it fails with `conflict`, and `error.latest` is the record as it is now. */
  update(record: Pick<StoredRecord, "id" | "version">, changes: Changes<T>): Promise<Saved<T>>;
  /** Deletes a record, unless it changed since `record` was read. */
  delete(record: Pick<StoredRecord, "id" | "version">): Promise<void>;
}

export interface Live {
  /** Runs `load` again, for example after saving something. */
  refresh(): Promise<void>;
  stop(): void;
}

export interface Artifact {
  /** Who is using the artifact. `user` is null for someone who is not signed in. */
  me(): Promise<{ user: User | null; role: Role; readOnly: boolean }>;
  /** The names of people, by ID, such as the `author` of a record. IDs that the runtime does not know are left out. */
  names(ids: Iterable<string>): Promise<Map<string, string>>;
  /** A collection that aap.json lists. */
  collection<T extends object = Record<string, any>>(name: string): Collection<T>;
  /**
   * Saves 1 to 100 changes together, or none of them. Returns a record for each change, or null for a deleted one.
   * If one fails, `error.index` says which. If the runtime does not answer, this tries again without saving twice.
   */
  batch(changes: BatchChange[], options?: { retryKey?: string }): Promise<(StoredRecord | null)[]>;
  /**
   * Keeps the page up to date: runs `load` now, and again whenever something in the collections changes.
   * `load` never runs twice at the same time. `onError` gets every error that no `refresh()` call gets.
   */
  live(collections: string[], load: () => unknown, onError: (error: unknown) => void): Live;
  /** Sends any call in the spec. The functions above cover what most artifacts need. */
  call<M extends keyof ArtifactMethods>(method: M, params: ArtifactMethods[M]["params"]): Promise<ArtifactMethods[M]["result"]>;
}

const PAGE = 100;
const TRIES = 3;

/** A new random key for `create`. Keep it until the save succeeds. */
export const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** The window around this page, as the spec describes in section 10. */
function parentWindow(): Transport {
  const alone = window.parent === window;
  return {
    send(message) {
      if (alone) throw new ArtifactError("This page only works inside a runtime.", { code: "no_runtime" });
      window.parent.postMessage(message, "*");
    },
    receive(listener) {
      if (!alone) addEventListener("message", ({ source, data }) => source === window.parent && listener(data));
    },
  };
}

/** Connects to the runtime. Call it once. */
export function connect({ transport = parentWindow(), timeout = 15_000, pollEvery = 5000 }: Options = {}): Artifact {
  const waiting = new Map<unknown, { resolve(result: any): void; reject(error: Error): void }>();
  const listeners = new Set<(collection: string) => void>();
  const known = new Map<string, string>();
  const prefix = newKey();
  let next = 0;

  transport.receive((message) => {
    if (message?.jsonrpc !== "2.0") return;
    if (message.method === "storage/changed") {
      for (const listener of listeners) listener(message.params.collection);
      return;
    }
    const call = waiting.get(message.id);
    if (!call) return;
    if (message.error) call.reject(new ArtifactError(message.error.message, message.error.data));
    else call.resolve(message.result);
  });

  const call: Artifact["call"] = (method, params) => {
    const id = `${prefix}-${++next}`;
    let timer: ReturnType<typeof setTimeout>;
    return new Promise<any>((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      timer = setTimeout(() => reject(new ArtifactError("There was no answer. Try again.", { code: "no_answer" })), timeout);
      transport.send({ jsonrpc: "2.0", id, method, params });
    }).finally(() => {
      clearTimeout(timer);
      waiting.delete(id);
    });
  };

  /** Only for calls that are safe to repeat. */
  const persist = async <R>(work: () => Promise<R>): Promise<R> => {
    for (let tries = 1; ; tries++) {
      try {
        return await work();
      } catch (error) {
        const unsure = error instanceof ArtifactError && (error.code === "no_answer" || error.code === "internal");
        if (!unsure || tries === TRIES) throw error;
        await new Promise((resolve) => setTimeout(resolve, 200 * tries));
      }
    }
  };

  return {
    call,
    me: () => call("identity/me", {}),

    async names(ids) {
      const wanted = [...new Set(ids)];
      const unknown = wanted.filter((id) => !known.has(id));
      for (let i = 0; i < unknown.length; i += PAGE) {
        const { users } = await call("identity/users", { ids: unknown.slice(i, i + PAGE) });
        for (const user of users) known.set(user.id, user.name);
      }
      return new Map(wanted.flatMap((id) => (known.has(id) ? [[id, known.get(id)!] as const] : [])));
    },

    collection: <T extends object>(name: string): Collection<T> => ({
      name,
      get: async (id) => (await call("storage/get", { collection: name, id })).record as Saved<T>,
      async list({ max = 1000, ...query } = {}) {
        const records: StoredRecord[] = [];
        // The same limit for every page, because a cursor only works with the parameters that it came from.
        const params = { ...query, collection: name, limit: Math.min(PAGE, max) };
        let cursor: string | undefined;
        do {
          const page = await call("storage/list", cursor ? { ...params, cursor } : params);
          records.push(...page.records);
          cursor = page.nextCursor;
        } while (cursor && records.length < max);
        return { records: records.slice(0, max) as Saved<T>[], more: cursor !== undefined || records.length > max };
      },
      async create(data, { retryKey = newKey() } = {}) {
        return (await persist(() => call("storage/create", { collection: name, data: data as any, retryKey }))).record as Saved<T>;
      },
      async update({ id, version }, changes) {
        return (await call("storage/update", { collection: name, id, version, changes: changes as any })).record as Saved<T>;
      },
      async delete({ id, version }) {
        await call("storage/delete", { collection: name, id, version });
      },
    }),

    async batch(changes, { retryKey = newKey() } = {}) {
      return (await persist(() => call("storage/batch", { changes, retryKey }))).records;
    },

    live(collections, load, onError) {
      let running: Promise<void> | undefined;
      let again = false;
      let stopped = false;
      let timer: ReturnType<typeof setInterval> | undefined;

      const run = async () => {
        let failure: { error: unknown } | undefined;
        do {
          again = false;
          failure = undefined;
          try {
            await load();
          } catch (error) {
            failure = { error };
          }
        } while (again && !stopped);
        if (failure) throw failure.error;
      };
      const refresh = () => {
        if (stopped) return Promise.resolve();
        // Something may have changed after the current run read it, so run once more.
        if (running) again = true;
        else running = run().finally(() => (running = undefined));
        return running;
      };
      const inBackground = () => void refresh().catch(onError);
      const listener = (collection: string) => {
        if (collections.includes(collection)) inBackground();
      };

      void (async () => {
        // Listen before the first read, so that no change is missed in between.
        listeners.add(listener);
        let watching = false;
        try {
          if ((await call("runtime/info", {})).features.includes("storage.watch")) {
            await Promise.all(collections.map((collection) => call("storage/watch", { collection })));
            watching = true;
          }
        } catch (error) {
          onError(error);
        }
        if (stopped) return;
        if (!watching) timer = setInterval(inBackground, pollEvery);
        inBackground();
      })();

      return {
        refresh,
        stop() {
          stopped = true;
          listeners.delete(listener);
          clearInterval(timer);
        },
      };
    },
  };
}
