// Makes the 3D model that artifacts/model-notes shows: a striped mug, as one binary glTF file with its picture inside.
import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const TURN = Math.PI * 2;
const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [];

/** Adds a surface from a grid of points. `at` gives a point for u and v from 0 to 1, and the slope between points gives the normals. */
function surface(across: number, along: number, at: (u: number, v: number) => number[], picture: (u: number, v: number) => number[]) {
  const start = position.length / 3;
  const step = 1e-4;
  for (let j = 0; j <= along; j++) {
    for (let i = 0; i <= across; i++) {
      const u = i / across, v = j / along;
      const [a, b, c, d] = [at(u - step, v), at(u + step, v), at(u, Math.max(0, v - step)), at(u, Math.min(1, v + step))] as [number[], number[], number[], number[]];
      const s = a.map((x, k) => b[k]! - x), t = c.map((x, k) => d[k]! - x);
      const n = [s[1]! * t[2]! - s[2]! * t[1]!, s[2]! * t[0]! - s[0]! * t[2]!, s[0]! * t[1]! - s[1]! * t[0]!];
      const length = Math.hypot(...n) || 1;
      position.push(...at(u, v));
      normal.push(...n.map((x) => x / length));
      uv.push(...picture(u, v));
      if (i < across && j < along) {
        const p = start + j * (across + 1) + i, q = p + across + 1;
        index.push(p, p + 1, q, p + 1, q + 1, q);
      }
    }
  }
}
/** A surface of revolution. `line` lists radius and height. Each part is flat, so the edges stay sharp. */
function lathe(line: [number, number][], picture: (u: number, v: number, part: number) => number[]) {
  for (let part = 0; part + 1 < line.length; part++) {
    const [[r0, y0], [r1, y1]] = [line[part]!, line[part + 1]!];
    surface(48, 6, (u, v) => {
      const r = r0 + (r1 - r0) * v;
      return [Math.sin(u * TURN) * r, y0 + (y1 - y0) * v, Math.cos(u * TURN) * r];
    }, (u, v) => picture(u, v, part));
  }
}
const PLAIN = [0.5, 0.97];
// From the middle of the base, up the outside, over the rim, and down the inside.
lathe([[0.001, -1], [0.8, -1], [0.9, -0.9], [0.9, 1], [0.8, 1], [0.8, -0.85], [0.001, -0.85]], (u, v, part) => (part === 2 ? [u, 0.05 + v * 0.8] : PLAIN));
// The handle: a tube around half a circle.
surface(16, 32, (u, v) => {
  const [turn, around] = [(v - 0.5) * Math.PI, u * TURN];
  const r = 0.5 + 0.11 * Math.cos(around);
  return [0.8 + Math.cos(turn) * r, Math.sin(turn) * r, -0.11 * Math.sin(around)];
}, () => PLAIN);

// The picture: stripes, and a plain band for the parts without them.
const SIZE = 128;
const rows = Buffer.alloc(SIZE * (SIZE * 3 + 1));
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const stripe = y > 25 && y < 90 && (x + y) % 32 < 16;
    rows.set(stripe ? [214, 92, 60] : [242, 234, 220], y * (SIZE * 3 + 1) + 1 + x * 3);
  }
}
const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
const header = Buffer.from([0, 0, 0, SIZE, 0, 0, 0, SIZE, 8, 2, 0, 0, 0]);
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);

// The binary glTF file: a JSON part, then all numbers and the picture.
const pad = (data: Buffer, fill = 0) => Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4, fill)]);
const parts = [Buffer.from(new Float32Array(position).buffer), Buffer.from(new Float32Array(normal).buffer), Buffer.from(new Float32Array(uv).buffer), Buffer.from(new Uint16Array(index).buffer), png].map((p) => ({ size: p.length, data: pad(p) }));
let byteOffset = 0;
const bufferViews = parts.map(({ size, data }) => {
  const view = { buffer: 0, byteOffset, byteLength: size };
  byteOffset += data.length;
  return view;
});
const axis = (k: number) => position.filter((_, i) => i % 3 === k);
const count = position.length / 3;
const json = pad(Buffer.from(JSON.stringify({
  asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: "Mug" }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
  materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } }],
  textures: [{ source: 0 }], images: [{ bufferView: 4, mimeType: "image/png" }],
  accessors: [
    { bufferView: 0, componentType: 5126, count, type: "VEC3", min: [0, 1, 2].map((k) => Math.min(...axis(k))), max: [0, 1, 2].map((k) => Math.max(...axis(k))) },
    { bufferView: 1, componentType: 5126, count, type: "VEC3" }, { bufferView: 2, componentType: 5126, count, type: "VEC2" },
    { bufferView: 3, componentType: 5123, count: index.length, type: "SCALAR" },
  ],
  bufferViews, buffers: [{ byteLength: byteOffset }],
})), 0x20);
const word = (...values: number[]) => Buffer.from(new Uint32Array(values).buffer);
const file = Buffer.concat([
  word(0x46546c67, 2, 12 + 8 + json.length + 8 + byteOffset), word(json.length, 0x4e4f534a), json, word(byteOffset, 0x004e4942), ...parts.map((p) => p.data),
]);
writeFileSync(new URL("../artifacts/model-notes/mug.glb", import.meta.url), file);
console.log(`${file.length} bytes, ${index.length / 3} triangles`);
