// A small spreadsheet. Each cell is a record of its own, so people who work in different cells never get in each other's way.
import { connect } from "./sdk.js";
import { calculator, columnName } from "./formulas.js";

const COLUMNS = 10;
const ROWS = 30;

const artifact = connect();
const cells = artifact.collection("cells");
const $ = (id) => document.getElementById(id);

const { role } = await artifact.me().catch(({ message }) => {
  say(message);
  return { role: "viewer" };
});
// This only decides what to show. The runtime checks every call again.
const canWrite = role !== "viewer";
if (!canWrite) $("about").textContent = "You can read this sheet, but not change it.";

/** The newest record of each cell, by its name. */
const records = new Map();
const inputs = new Map();
const textOf = (cell) => records.get(cell)?.data.text ?? "";

/** The cell that the person is in, the record as it was when they started, and whether they typed. */
let editing;

// ---- Reading ----

let newest;
/**
 * Reads everything the first time, and later only what changed since then. That works because no record of this collection is ever deleted here.
 * Two changes can have the same time, so the last ones are read again.
 */
async function load() {
  const { records: changed } = await cells.list({ orderBy: { field: "$updatedAt" }, ...(newest ? { range: { gte: newest } } : {}), max: 10_000 });
  for (const record of changed) keep(record);
  newest = changed.at(-1)?.updatedAt ?? newest;
  draw();
}

function keep(record) {
  const old = records.get(record.data.cell);
  if (!old || old.id !== record.id || old.version < record.version) records.set(record.data.cell, record);
}

// ---- Showing ----

function draw() {
  const show = calculator(textOf);
  for (const [cell, input] of inputs) {
    const { text, kind } = show(cell);
    if (editing?.cell === cell) continue;
    if (input.value !== text) input.value = text;
    input.classList.toggle("number", kind === "number");
    input.classList.toggle("error", kind === "error");
  }
}

function say(text, buttons = {}) {
  $("notice").replaceChildren(text, ...Object.entries(buttons).map(([label, run]) => {
    const button = Object.assign(document.createElement("button"), { type: "button", textContent: label });
    button.onclick = () => {
      say("");
      run();
    };
    return button;
  }));
}

function makeGrid() {
  const head = $("grid").createTHead().insertRow();
  const add = (row, text) => row.append(Object.assign(document.createElement("th"), { textContent: text }));
  add(head, "");
  for (let column = 0; column < COLUMNS; column++) add(head, columnName(column));
  const body = $("grid").createTBody();
  for (let row = 1; row <= ROWS; row++) {
    const line = body.insertRow();
    add(line, row);
    for (let column = 0; column < COLUMNS; column++) {
      const cell = columnName(column) + row;
      const input = Object.assign(document.createElement("input"), { readOnly: !canWrite, autocomplete: "off", spellcheck: false, maxLength: 1000, ariaLabel: cell });
      input.dataset.cell = cell;
      inputs.set(cell, input);
      line.insertCell().append(input);
    }
  }
}

// ---- Saving ----

/**
 * Saves one cell. `seen` is the record that the person was looking at, or undefined for an empty cell.
 * If someone else was first, their value stays until this person chooses.
 */
async function save(cell, text, seen) {
  const input = inputs.get(cell);
  input.classList.add("saving");
  try {
    keep(seen ? await cells.update(seen, { text }) : await cells.create({ cell, text }));
  } catch (error) {
    // Two people can start in the same empty cell. The runtime then refuses the second record.
    const theirs = error.code === "conflict" ? error.latest : error.code === "duplicate" ? (await cells.list({ where: { cell }, max: 1 })).records[0] : undefined;
    if (!theirs) return say(`${cell} was not saved. ${error.message}`, { "Try again": () => save(cell, text, seen) });
    keep(theirs);
    if (theirs.data.text === text) return;
    const name = (await artifact.names([theirs.updatedBy])).get(theirs.updatedBy) ?? "Someone";
    say(`${name} changed ${cell} to “${theirs.data.text}” while you typed “${text}”.`, { "Keep theirs": () => {}, "Use mine": () => save(cell, text, theirs) });
  } finally {
    input.classList.remove("saving");
    draw();
  }
}

/** The most changes that one call can save together. */
const TOGETHER = 100;

/** Saves a pasted block. Up to 100 cells are saved together or not at all. A larger block goes in several parts. */
async function paste(from, block) {
  const lines = block.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((line) => line.split("\t"));
  const first = from.charCodeAt(0) - 65;
  const top = Number(from.slice(1));
  const work = lines.flatMap((line, y) => line.map((text, x) => [columnName(first + x) + (top + y), text])).filter(([cell, text]) => inputs.has(cell) && text !== textOf(cell));
  say(`Pasting ${work.length} cells…`);
  for (let done = 0; done < work.length; done += TOGETHER) {
    const part = work.slice(done, done + TOGETHER);
    try {
      const saved = await artifact.batch(part.map(([cell, text]) => {
        const seen = records.get(cell);
        return seen ? { action: "update", collection: "cells", id: seen.id, version: seen.version, changes: { text } } : { action: "create", collection: "cells", data: { cell, text } };
      }));
      for (const record of saved) if (record) keep(record);
    } catch (error) {
      const taken = error.code === "conflict" || error.code === "duplicate";
      const reason = taken ? `Someone else just changed ${part[error.index][0]}. Paste again to replace it.` : error.message;
      say(`${done ? `Only the first ${done} of ${work.length} cells were` : "Nothing was"} pasted. ${reason}`);
      return draw();
    }
  }
  say(`Pasted ${work.length} cells.`);
  draw();
}

// ---- Typing ----

makeGrid();
const cellOf = (event) => event.target.dataset?.cell;

$("grid").addEventListener("focusin", (event) => {
  const cell = cellOf(event);
  if (!cell || !canWrite) return;
  editing = { cell, seen: records.get(cell) };
  event.target.value = textOf(cell);
});
$("grid").addEventListener("focusout", (event) => {
  if (!editing) return;
  const { cell, seen } = editing;
  editing = undefined;
  const text = event.target.value;
  if (text !== (seen?.data.text ?? "")) void save(cell, text, seen);
  else draw();
});
$("grid").addEventListener("keydown", (event) => {
  const cell = cellOf(event);
  if (!cell) return;
  if (event.key === "Escape" && editing) {
    event.target.value = editing.seen?.data.text ?? "";
    return event.target.select();
  }
  const step = { Enter: 1, ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) inputs.get(cell[0] + (Number(cell.slice(1)) + step))?.focus();
});
$("grid").addEventListener("paste", (event) => {
  const block = event.clipboardData.getData("text/plain");
  const cell = cellOf(event);
  if (!cell || !canWrite || !/[\t\n]/.test(block)) return;
  event.preventDefault();
  editing = undefined;
  event.target.blur();
  void paste(cell, block);
});

artifact.live(["cells"], load, (error) => say(error.message));
