// A 3D model with shared notes. The model is a file of the artifact. The notes are records.
import { connect, newKey } from "./sdk.js";
import { distance, painter, readModel } from "./model.js";

const artifact = connect();
const notes = artifact.collection("notes");
const $ = (id) => document.getElementById(id);
const say = (text) => ($("notice").textContent = text);

const { user, role, readOnly } = await artifact.me().catch(({ message }) => {
  say(message);
  return { user: null, role: "viewer" };
});
// This only decides what to show. The runtime checks every call again.
const canWrite = role !== "viewer";
if (canWrite) $("about").textContent += " Click a place on it to add a note.";

// ---- The camera ----

const canvas = document.querySelector("canvas");
const camera = { turn: 0.6, tilt: 0.35, away: 4.6 };
let draw = () => {};
let model;
let shown = [];
/** The place that a new note is for. */
let place;

/** The camera's place and directions. It always looks at the middle of the model. */
function eye() {
  const { turn, tilt, away } = camera;
  const back = [Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)];
  const right = [Math.cos(turn), 0, -Math.sin(turn)];
  const up = [-Math.sin(turn) * Math.sin(tilt), Math.cos(tilt), -Math.cos(turn) * Math.sin(tilt)];
  return { back, right, up, from: back.map((x) => x * away) };
}
const ZOOM = 2.2;
const wide = () => canvas.clientWidth / canvas.clientHeight || 1;

function matrix({ right, up, back }) {
  const [near, far] = [0.1, 50];
  // The shorter side of the canvas decides how large the model is.
  const [x, y] = wide() > 1 ? [ZOOM / wide(), ZOOM] : [ZOOM, ZOOM * wide()];
  const depth = (near + far) / (near - far);
  return [0, 1, 2].flatMap((k) => [right[k] * x, up[k] * y, back[k] * depth, -back[k]]).concat([0, 0, -camera.away * depth + (2 * near * far) / (near - far), camera.away]);
}
/** Where a place on the model is on the canvas, from 0 to 1. */
function onScreen(m, [x, y, z]) {
  const [a, b, , w] = [0, 1, 2, 3].map((k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]);
  return [(a / w + 1) / 2, (1 - b / w) / 2];
}

/** Draws once, when something changed. */
let waiting = false;
function redraw() {
  if (waiting) return;
  waiting = true;
  requestAnimationFrame(() => {
    waiting = false;
    const scale = Math.min(devicePixelRatio, 2);
    canvas.width = canvas.clientWidth * scale;
    canvas.height = canvas.clientHeight * scale;
    const view = eye();
    const m = matrix(view);
    draw(m, view.back.map((x, k) => x * 0.8 + view.up[k] * 0.5 - view.right[k] * 0.33));
    const places = shown.map(({ data }) => [data.x, data.y, data.z]);
    $("pins").replaceChildren(...(place ? [...places, place] : places).map((at, i) => {
      const pin = Object.assign(document.createElement("span"), { textContent: i < places.length ? i + 1 : "+", className: i < places.length ? "" : "new" });
      const [x, y] = onScreen(m, at);
      pin.style.left = `${x * 100}%`;
      pin.style.top = `${y * 100}%`;
      // A pin is behind something if the model is met well before it.
      if (model && distance(model, view.from, at.map((v, k) => v - view.from[k])) < 0.985) pin.classList.add("behind");
      return pin;
    }));
  });
}
new ResizeObserver(redraw).observe(canvas);

function move(turn, tilt, zoom = 1) {
  camera.turn += turn;
  camera.tilt = Math.min(1.5, Math.max(-1.5, camera.tilt + tilt));
  camera.away = Math.min(12, Math.max(2, camera.away * zoom));
  redraw();
}

let drag;
canvas.onpointerdown = (event) => {
  canvas.setPointerCapture(event.pointerId);
  drag = { x: event.clientX, y: event.clientY, far: 0 };
};
canvas.onpointermove = ({ clientX, clientY }) => {
  if (!drag) return;
  const [dx, dy] = [clientX - drag.x, clientY - drag.y];
  drag = { x: clientX, y: clientY, far: drag.far + Math.hypot(dx, dy) };
  move(-dx * 0.008, dy * 0.008);
};
canvas.onpointerup = (event) => {
  if (drag && drag.far < 4) choose(event);
  drag = undefined;
};
canvas.onpointercancel = () => (drag = undefined);
canvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  move(0, 0, Math.exp(event.deltaY * 0.001));
}, { passive: false });
canvas.onkeydown = ({ key }) => {
  const step = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, 0.15], ArrowDown: [0, -0.15], "+": [0, 0, 0.9], "=": [0, 0, 0.9], "-": [0, 0, 1.1] }[key];
  if (step) move(...step);
};

// ---- Notes ----

/** Finds the place on the model under the pointer, and asks for a note. */
function choose({ clientX, clientY }) {
  if (!canWrite || !model) return;
  const box = canvas.getBoundingClientRect();
  const { from, right, up, back } = eye();
  const m = matrix({ right, up, back });
  const [x, y] = [((clientX - box.x) / box.width) * 2 - 1, 1 - ((clientY - box.y) / box.height) * 2];
  const [sx, sy] = [Math.hypot(m[0], m[4], m[8]), Math.hypot(m[1], m[5], m[9])];
  const along = back.map((b, k) => (right[k] * x) / sx + (up[k] * y) / sy - b);
  const far = distance(model, from, along);
  if (far === Infinity) return;
  place = from.map((f, k) => Number((f + along[k] * far).toFixed(4)));
  $("add").hidden = false;
  $("text").focus();
  redraw();
}
function stop() {
  place = undefined;
  $("add").hidden = true;
  $("add").reset();
  redraw();
}
$("cancel").onclick = stop;

// The same key until the note is saved, so that trying again never adds it twice.
let key = newKey();
$("text").oninput = () => (key = newKey());
$("add").onsubmit = async (event) => {
  event.preventDefault();
  const [x, y, z] = place;
  try {
    await notes.create({ text: $("text").value, x, y, z }, { retryKey: key });
    key = newKey();
    say("");
    stop();
  } catch ({ message }) {
    say(message);
  }
  await live.refresh().catch(({ message }) => say(message));
};

async function load() {
  const { records } = await notes.list({ max: 500 });
  const names = await artifact.names(records.map(({ author }) => author));
  shown = records;
  $("notes").replaceChildren(...records.map((note) => {
    const item = document.createElement("li");
    item.append(note.data.text, Object.assign(document.createElement("small"), { textContent: names.get(note.author) ?? "Someone" }));
    if (!readOnly && (role === "owner" || note.author === user?.id)) {
      const remove = Object.assign(document.createElement("button"), { type: "button", textContent: "Delete", ariaLabel: `Delete ${note.data.text}` });
      remove.onclick = async () => {
        await notes.delete(note).catch(({ message }) => say(message));
        await live.refresh().catch(({ message }) => say(message));
      };
      item.append(remove);
    }
    return item;
  }));
  redraw();
}
const live = artifact.live(["notes"], load, ({ message }) => say(message));

// ---- The model ----

try {
  const response = await fetch("mug.glb");
  if (!response.ok) throw new Error("The model could not be loaded.");
  model = await readModel(await response.arrayBuffer());
  draw = painter(canvas, model);
  redraw();
} catch ({ message }) {
  say(message);
}
