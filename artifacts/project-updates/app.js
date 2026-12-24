import { call, watch } from "./aap.js";

const PAGE = 20;
const STATUS = { "on-track": "On track", "at-risk": "At risk", "off-track": "Off track" };
const $ = (selector) => document.querySelector(selector);

let me;
let role;
let shown = PAGE;
/** What is being edited, by record ID: { version, text, status, changed }. Kept apart from the page, so that a refresh loses nothing. */
const edits = new Map();
/** Comments being written, by update ID. */
const drafts = new Map();
const names = new Map();

/** Makes an element. Text is always set as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== undefined && child !== false));
  return node;
}

const notice = (text) => ($("#notice").textContent = text);

async function attempt(work) {
  notice("");
  try {
    await work();
  } catch (error) {
    const known = {
      forbidden: "You are not allowed to do that.",
      not_signed_in: "Sign in to do that.",
      not_found: "This no longer exists.",
    };
    notice(known[error.code] ?? error.message);
  }
}

// ---- Reading ----

async function listAll(params, most) {
  const records = [];
  let cursor;
  do {
    const page = await call("storage/list", { limit: Math.min(100, most - records.length), ...params, ...(cursor ? { cursor } : {}) });
    records.push(...page.records);
    cursor = page.nextCursor;
  } while (cursor && records.length < most);
  return { records, more: cursor !== undefined };
}

async function learnNames(records) {
  const unknown = [...new Set(records.flatMap((r) => [r.author, r.updatedBy]))].filter((id) => !names.has(id));
  for (let i = 0; i < unknown.length; i += 100) {
    const { users } = await call("identity/users", { ids: unknown.slice(i, i + 100) });
    for (const user of users) names.set(user.id, user.name);
  }
}

let loading;
let again = false;
/** Reads everything on the page again. Calls that arrive while it runs share one more run. */
function refresh() {
  if (loading) {
    again = true;
    return loading;
  }
  loading = (async () => {
    do {
      again = false;
      const { records, more } = await listAll({ collection: "updates", orderBy: { field: "$createdAt", direction: "desc" }, limit: PAGE }, shown);
      const comments = await Promise.all(records.map((update) => listAll({ collection: "comments", where: { updateId: update.id } }, 500)));
      await learnNames([...records, ...comments.flatMap((c) => c.records)]);
      draw(records.map((update, i) => ({ update, comments: comments[i].records })), more);
    } while (again);
  })().finally(() => (loading = undefined));
  return loading;
}

// ---- Showing ----

const canWrite = () => role === "contributor" || role === "owner";

function byline(record) {
  const time = new Date(record.createdAt);
  return [
    names.get(record.author) ?? "Someone", " · ",
    el("time", { dateTime: record.createdAt, textContent: time.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) }),
    record.version > 1 ? " · edited" : "",
  ];
}

function buttons(collection, record) {
  const mine = me?.id === record.author;
  return el("div", { className: "row" },
    mine && el("button", { type: "button", textContent: "Edit", onclick: () => {
      edits.set(record.id, { version: record.version, text: record.data.text, status: record.data.status });
      void attempt(refresh);
    } }),
    (mine || role === "owner") && el("button", { type: "button", textContent: "Delete", onclick: () => attempt(() => remove(collection, record)) }),
  );
}

function statusSelect(value) {
  const select = el("select", { name: "status" }, ...Object.entries(STATUS).map(([id, label]) => el("option", { value: id, textContent: label })));
  select.value = value ?? "on-track";
  return select;
}

function editor(collection, record) {
  const edit = edits.get(record.id);
  const text = el("textarea", { name: "text", rows: 3, maxLength: 5000, required: true, value: edit.text, ariaLabel: "Text", oninput: () => (edit.text = text.value) });
  const status = collection === "updates" ? statusSelect(edit.status) : undefined;
  if (status) status.onchange = () => (edit.status = status.value);
  const form = el("form", {},
    edit.changed && el("p", { className: "meta" }, "This was changed while you were editing. It now says: ", el("q", { className: "text", textContent: record.data.text }), " Saving replaces it."),
    text,
    el("div", { className: "row" }, status && el("label", {}, "Status ", status), el("button", { textContent: "Save" }),
      el("button", { type: "button", textContent: "Cancel", onclick: () => {
        edits.delete(record.id);
        void attempt(refresh);
      } })),
  );
  form.onsubmit = (event) => {
    event.preventDefault();
    void attempt(() => save(collection, record.id));
  };
  return form;
}

const body = (collection, record) =>
  edits.has(record.id) ? editor(collection, record) : el("div", {}, el("p", { className: "text", textContent: record.data.text }), me ? buttons(collection, record) : "");

function draw(items, more) {
  // Keep the cursor where it was, because this replaces every element.
  const active = document.activeElement;
  const place = active?.closest?.("[data-id]")?.dataset.id;
  const range = active?.value !== undefined && active.name === "text" ? [active.selectionStart, active.selectionEnd] : undefined;

  $("#updates").replaceChildren(...(items.length ? items.map(({ update, comments }) => {
    const { status } = update.data;
    const list = el("ul", {}, ...comments.map((comment) => {
      const item = el("li", {}, el("div", { className: "meta" }, ...byline(comment)), body("comments", comment));
      item.dataset.id = comment.id;
      return item;
    }));
    const article = el("article", {},
      el("div", { className: "meta" }, status && el("span", { className: `status ${status}`, textContent: STATUS[status] }), status && " · ", ...byline(update)),
      body("updates", update), list, canWrite() && commentForm(update.id));
    article.dataset.id = update.id;
    return article;
  }) : [el("p", { textContent: "No updates yet." })]));
  $("#more").hidden = !more;

  if (place && range) {
    const field = document.querySelector(`[data-id="${CSS.escape(place)}"] [name="text"]`);
    field?.focus();
    field?.setSelectionRange(...range);
  }
}

function commentForm(updateId) {
  const input = el("input", { name: "text", maxLength: 5000, required: true, placeholder: "Write a comment", ariaLabel: "Comment", value: drafts.get(updateId)?.text ?? "", autocomplete: "off" });
  input.oninput = () => drafts.set(updateId, { ...drafts.get(updateId), text: input.value });
  const form = el("form", { className: "row" }, input, el("button", { textContent: "Comment" }));
  form.onsubmit = (event) => {
    event.preventDefault();
    void attempt(async () => {
      const draft = drafts.get(updateId);
      // The same key again after a failure, so that a comment is never saved twice.
      draft.key ??= newKey();
      await call("storage/create", { collection: "comments", data: { updateId, text: draft.text }, retryKey: draft.key });
      drafts.delete(updateId);
      await refresh();
    });
  };
  return form;
}

// ---- Changing ----

const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

async function save(collection, id) {
  const edit = edits.get(id);
  const changes = collection === "updates" ? { text: edit.text, status: edit.status ?? "on-track" } : { text: edit.text };
  try {
    await call("storage/update", { collection, id, version: edit.version, changes });
    edits.delete(id);
  } catch (error) {
    if (error.code !== "conflict") throw error;
    // Someone else, or this person in another tab, saved first. Show both, and let the person decide.
    edit.version = error.latest.version;
    edit.changed = true;
    notice("Not saved, because this changed while you were editing.");
  }
  await refresh();
}

async function remove(collection, record) {
  try {
    await call("storage/delete", { collection, id: record.id, version: record.version });
  } catch (error) {
    if (error.code !== "conflict") throw error;
    notice("Not deleted, because this just changed. Look at it again first.");
  }
  await refresh();
}

let postKey;
$("#post").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  void attempt(async () => {
    postKey ??= newKey();
    await call("storage/create", { collection: "updates", data: { text: form.elements.text.value, status: form.elements.status.value }, retryKey: postKey });
    postKey = undefined;
    form.reset();
    await refresh();
  });
});
$("#more").addEventListener("click", () => {
  shown += PAGE;
  void attempt(refresh);
});

void attempt(async () => {
  ({ user: me, role } = await call("identity/me"));
  $("#post").hidden = !canWrite();
  if (!canWrite()) notice(me ? "You can read this page. Ask the owner if you want to post." : "Sign in to take part.");
  await refresh();
  await watch(["updates", "comments"], () => void refresh().catch((error) => notice(error.message)));
});
