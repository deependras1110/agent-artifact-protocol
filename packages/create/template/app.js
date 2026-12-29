// All of the artifact's own code. sdk.js talks to the runtime. aap.json says what is stored and who may do what.
import { connect, newKey } from "./sdk.js";

const artifact = connect();
const items = artifact.collection("items");
const $ = (id) => document.getElementById(id);

const { user, role, readOnly } = await artifact.me().catch(({ message }) => {
  $("notice").textContent = message;
  return { user: null, role: "viewer" };
});
// This only decides what to show. The runtime checks every call again, using the access rules in aap.json.
const canWrite = role !== "viewer";
const canDelete = (item) => !readOnly && (role === "owner" || item.author === user?.id);

const live = artifact.live(["items"], load, showError);

function showError(error) {
  const known = {
    conflict: "Someone else just changed this. Here is the latest version.",
    not_found: "This no longer exists.",
    forbidden: "You are not allowed to do that.",
  };
  $("notice").textContent = known[error.code] ?? error.message;
}

/** Runs a change, says what went wrong if anything, and shows the latest records. */
async function change(work) {
  $("notice").textContent = "";
  await work().catch(showError);
  await live.refresh().catch(showError);
}

// ---- Showing ----

/** One row for each record. Rows are kept, so that nobody loses their place when the list changes. */
const rows = new Map();

async function load() {
  const { records, more } = await items.list({ max: 500 });
  const names = await artifact.names(records.map((item) => item.author));
  const ids = new Set(records.map((item) => item.id));
  for (const [id, row] of rows) {
    if (ids.has(id)) continue;
    row.li.remove();
    rows.delete(id);
  }
  for (const item of records) {
    if (!rows.has(item.id)) {
      const row = makeRow();
      rows.set(item.id, row);
      $("items").append(row.li);
    }
    rows.get(item.id).show(item, names.get(item.author) ?? "Someone");
  }
  $("empty").hidden = records.length > 0;
  $("add").hidden = !canWrite;
  if (more) $("notice").textContent = "Only the first 500 items are shown.";
}

function makeRow() {
  let item;
  const li = document.createElement("li");
  const label = document.createElement("label");
  const box = Object.assign(document.createElement("input"), { type: "checkbox", disabled: !canWrite });
  const title = document.createElement("span");
  const by = document.createElement("small");
  const remove = Object.assign(document.createElement("button"), { type: "button", textContent: "Delete" });
  label.append(box, title);
  li.append(label, by, remove);

  box.onchange = () => change(() => items.update(item, { done: box.checked }));
  remove.onclick = () => change(() => items.delete(item));

  return {
    li,
    show(latest, author) {
      item = latest;
      box.checked = item.data.done;
      // Always textContent and never innerHTML, because other people wrote this text.
      title.textContent = item.data.title;
      title.className = item.data.done ? "done" : "";
      by.textContent = author;
      remove.hidden = !canDelete(item);
      remove.ariaLabel = `Delete ${item.data.title}`;
    },
  };
}

// ---- Adding ----

// The same key until the item is saved, so that trying again never adds it twice.
let key = newKey();
$("title").oninput = () => (key = newKey());
$("add").onsubmit = (event) => {
  event.preventDefault();
  void change(async () => {
    await items.create({ title: $("title").value, done: false }, { retryKey: key });
    key = newKey();
    $("add").reset();
  });
};
