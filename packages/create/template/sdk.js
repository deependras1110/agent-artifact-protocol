// Agent Artifact Protocol SDK 0.1.0. Apache-2.0.
// Made from packages/sdk/src/index.ts by "npm run build:sdk". Do not edit it here.
/** What went wrong with a call. `code` is one of the codes in the spec, or one of the two that this file adds. */
export class ArtifactError extends Error {
    /** `no_answer`: the runtime did not answer in time. `no_runtime`: the page was opened without a runtime around it. */
    code;
    /** `conflict`: the record as it is now. */
    latest;
    /** `duplicate`: the fields that must be unique together. */
    fields;
    /** `batch`: the position of the first change that failed, counted from 0. */
    index;
    /** `invalid_record`: what is wrong with the data. */
    problems;
    constructor(message, data) {
        super(message);
        this.name = "ArtifactError";
        this.code = data.code;
        if (data.latest)
            this.latest = data.latest;
        if (data.fields)
            this.fields = data.fields;
        if (data.problems)
            this.problems = data.problems;
        if (data.index !== undefined)
            this.index = data.index;
    }
}
const PAGE = 100;
const TRIES = 3;
/** A new random key for `create`. Keep it until the save succeeds. */
export const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
/** The window around this page, as the spec describes in section 10. */
function parentWindow() {
    const alone = window.parent === window;
    return {
        send(message) {
            if (alone)
                throw new ArtifactError("This page only works inside a runtime.", { code: "no_runtime" });
            window.parent.postMessage(message, "*");
        },
        receive(listener) {
            if (!alone)
                addEventListener("message", ({ source, data }) => source === window.parent && listener(data));
        },
    };
}
/** Connects to the runtime. Call it once. */
export function connect({ transport = parentWindow(), timeout = 15_000, pollEvery = 5000 } = {}) {
    const waiting = new Map();
    const listeners = new Set();
    const known = new Map();
    const prefix = newKey();
    let next = 0;
    transport.receive((message) => {
        if (message?.jsonrpc !== "2.0")
            return;
        if (message.method === "storage/changed") {
            for (const listener of listeners)
                listener(message.params.collection);
            return;
        }
        const call = waiting.get(message.id);
        if (!call)
            return;
        if (message.error)
            call.reject(new ArtifactError(message.error.message, message.error.data));
        else
            call.resolve(message.result);
    });
    const call = (method, params) => {
        const id = `${prefix}-${++next}`;
        let timer;
        return new Promise((resolve, reject) => {
            waiting.set(id, { resolve, reject });
            timer = setTimeout(() => reject(new ArtifactError("There was no answer. Try again.", { code: "no_answer" })), timeout);
            transport.send({ jsonrpc: "2.0", id, method, params });
        }).finally(() => {
            clearTimeout(timer);
            waiting.delete(id);
        });
    };
    /** Only for calls that are safe to repeat. */
    const persist = async (work) => {
        for (let tries = 1;; tries++) {
            try {
                return await work();
            }
            catch (error) {
                const unsure = error instanceof ArtifactError && (error.code === "no_answer" || error.code === "internal");
                if (!unsure || tries === TRIES)
                    throw error;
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
                for (const user of users)
                    known.set(user.id, user.name);
            }
            return new Map(wanted.flatMap((id) => (known.has(id) ? [[id, known.get(id)]] : [])));
        },
        collection: (name) => ({
            name,
            get: async (id) => (await call("storage/get", { collection: name, id })).record,
            async list({ max = 1000, ...query } = {}) {
                const records = [];
                // The same limit for every page, because a cursor only works with the parameters that it came from.
                const params = { ...query, collection: name, limit: Math.min(PAGE, max) };
                let cursor;
                do {
                    const page = await call("storage/list", cursor ? { ...params, cursor } : params);
                    records.push(...page.records);
                    cursor = page.nextCursor;
                } while (cursor && records.length < max);
                return { records: records.slice(0, max), more: cursor !== undefined || records.length > max };
            },
            async create(data, { retryKey = newKey() } = {}) {
                return (await persist(() => call("storage/create", { collection: name, data: data, retryKey }))).record;
            },
            async update({ id, version }, changes) {
                return (await call("storage/update", { collection: name, id, version, changes: changes })).record;
            },
            async delete({ id, version }) {
                await call("storage/delete", { collection: name, id, version });
            },
        }),
        async batch(changes, { retryKey = newKey() } = {}) {
            return (await persist(() => call("storage/batch", { changes, retryKey }))).records;
        },
        live(collections, load, onError) {
            let running;
            let again = false;
            let stopped = false;
            let timer;
            const run = async () => {
                let failure;
                do {
                    again = false;
                    failure = undefined;
                    try {
                        await load();
                    }
                    catch (error) {
                        failure = { error };
                    }
                } while (again && !stopped);
                if (failure)
                    throw failure.error;
            };
            const refresh = () => {
                if (stopped)
                    return Promise.resolve();
                // Something may have changed after the current run read it, so run once more.
                if (running)
                    again = true;
                else
                    running = run().finally(() => (running = undefined));
                return running;
            };
            const inBackground = () => void refresh().catch(onError);
            const listener = (collection) => {
                if (collections.includes(collection))
                    inBackground();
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
                }
                catch (error) {
                    onError(error);
                }
                if (stopped)
                    return;
                if (!watching)
                    timer = setInterval(inBackground, pollEvery);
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
