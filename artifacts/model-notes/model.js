// Reads a binary glTF file with one mesh, and draws it with WebGL 2.

/** Reads the file into triangles and a picture. It understands only what this artifact's own model uses. */
export async function readModel(buffer) {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error("This is not a binary glTF file.");
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
  const start = 20 + jsonLength + 8;
  const numbers = (id, size, Type) => {
    const { bufferView, count } = json.accessors[id];
    return new Type(buffer, start + json.bufferViews[bufferView].byteOffset, count * size);
  };
  const { attributes, indices } = json.meshes[0].primitives[0];
  const { bufferView, mimeType } = json.images[0];
  const { byteOffset, byteLength } = json.bufferViews[bufferView];
  return {
    position: numbers(attributes.POSITION, 3, Float32Array), normal: numbers(attributes.NORMAL, 3, Float32Array),
    uv: numbers(attributes.TEXCOORD_0, 2, Float32Array), index: numbers(indices, 1, Uint16Array),
    picture: await createImageBitmap(new Blob([new Uint8Array(buffer, start + byteOffset, byteLength)], { type: mimeType })),
  };
}

const VERTEX = `#version 300 es
uniform mat4 matrix; in vec3 position, normal; in vec2 uv; out vec3 n; out vec2 t;
void main() { n = normal; t = uv; gl_Position = matrix * vec4(position, 1); }`;
const FRAGMENT = `#version 300 es
precision highp float; uniform sampler2D picture; uniform vec3 light; in vec3 n; in vec2 t; out vec4 color;
void main() { color = vec4(texture(picture, t).rgb * (0.45 + 0.6 * max(dot(normalize(n), light), 0.0)), 1); }`;

/** Returns a function that draws the model. `matrix` turns model places into screen places, and `light` is where light comes from. */
export function painter(canvas, model) {
  const gl = canvas.getContext("webgl2");
  if (!gl) throw new Error("This browser cannot show 3D here.");
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("The model could not be drawn.");
  gl.useProgram(program);
  for (const [name, size] of [["position", 3], ["normal", 3], ["uv", 2]]) {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, model[name], gl.STATIC_DRAW);
    const place = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, size, gl.FLOAT, false, 0, 0);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, model.index, gl.STATIC_DRAW);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, model.picture);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.enable(gl.DEPTH_TEST);

  return (matrix, light) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(gl.getUniformLocation(program, "matrix"), false, matrix);
    gl.uniform3fv(gl.getUniformLocation(program, "light"), light);
    gl.drawElements(gl.TRIANGLES, model.index.length, gl.UNSIGNED_SHORT, 0);
  };
}

const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** How far a line goes from `from` before it meets the model, in lengths of `along`. Infinity if it never does. */
export function distance({ position, index }, from, along) {
  let nearest = Infinity;
  const corner = (i) => position.subarray(index[i] * 3, index[i] * 3 + 3);
  for (let i = 0; i < index.length; i += 3) {
    const a = corner(i);
    const ab = minus(corner(i + 1), a), ac = minus(corner(i + 2), a);
    const p = cross(along, ac);
    const size = dot(ab, p);
    if (Math.abs(size) < 1e-12) continue;
    const s = minus(from, a);
    const u = dot(s, p) / size;
    const q = cross(s, ab);
    const v = dot(along, q) / size;
    const t = dot(ac, q) / size;
    if (u >= 0 && v >= 0 && u + v <= 1 && t > 1e-6 && t < nearest) nearest = t;
  }
  return nearest;
}
