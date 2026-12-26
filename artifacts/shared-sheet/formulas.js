// Works out what a cell shows. Nothing here touches the page or the runtime, and no text is ever run as code.

export const columnName = (index) => String.fromCharCode(65 + index);

const FUNCTIONS = {
  SUM: (list) => list.reduce((a, b) => a + b, 0),
  AVERAGE: (list) => (list.length ? FUNCTIONS.SUM(list) / list.length : fail("#DIV/0!")),
  MIN: (list) => list.reduce((a, b) => Math.min(a, b), list[0] ?? 0),
  MAX: (list) => list.reduce((a, b) => Math.max(a, b), list[0] ?? 0),
  COUNT: (list) => list.length,
};
const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|([A-Za-z]\d{1,3})(?![A-Za-z0-9(])|([A-Za-z]+)(?=\s*\()|([-+*/(),:]))/y;

class FormulaError extends Error {}
const fail = (code) => {
  throw new FormulaError(code);
};
const asNumber = (text) => (text.trim() !== "" && Number.isFinite(Number(text)) ? Number(text) : undefined);

/** Returns a function that gives a cell's value: a number, or text. `textOf` gives what a person typed in a cell. */
export function calculator(textOf) {
  const done = new Map();
  const running = new Set();

  function valueOf(cell) {
    if (done.has(cell)) return done.get(cell);
    // A cell that needs its own value can never be worked out.
    if (running.has(cell)) fail("#CYCLE!");
    running.add(cell);
    const text = textOf(cell) ?? "";
    let value;
    try {
      value = text.startsWith("=") ? calculate(text.slice(1)) : (asNumber(text) ?? text);
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      value = error;
    }
    running.delete(cell);
    done.set(cell, value);
    return value;
  }

  const used = (cell) => {
    const value = valueOf(cell);
    if (value instanceof FormulaError) throw value;
    return value;
  };

  function calculate(source) {
    const tokens = [];
    TOKEN.lastIndex = 0;
    while (source.slice(TOKEN.lastIndex).trim()) {
      const match = TOKEN.exec(source);
      if (!match) fail("#ERROR!");
      const [, number, cell, name, sign] = match;
      tokens.push(number ? { number: Number(number) } : cell ? { cell: cell.toUpperCase() } : name ? { name: name.toUpperCase() } : { sign });
    }
    let at = 0;
    const next = (sign) => tokens[at]?.sign === sign && ++at > 0;
    const need = (sign) => next(sign) || fail("#ERROR!");

    const sum = () => {
      let value = product();
      for (;;) {
        if (next("+")) value += product();
        else if (next("-")) value -= product();
        else return value;
      }
    };
    const product = () => {
      let value = single();
      for (;;) {
        if (next("*")) value *= single();
        else if (next("/")) value /= single() || fail("#DIV/0!");
        else return value;
      }
    };
    const single = () => {
      if (next("-")) return -single();
      if (next("(")) {
        const value = sum();
        need(")");
        return value;
      }
      const token = tokens[at++] ?? fail("#ERROR!");
      if (token.number !== undefined) return token.number;
      if (token.cell) {
        const value = used(token.cell);
        return value === "" ? 0 : typeof value === "number" ? value : fail("#VALUE!");
      }
      const run = token.name && Object.hasOwn(FUNCTIONS, token.name) ? FUNCTIONS[token.name] : fail("#NAME?");
      need("(");
      const list = [];
      do list.push(...argument());
      while (next(","));
      need(")");
      return run(list);
    };
    /** A range such as B2:B5, where text and empty cells are left out, or a single value. */
    const argument = () => {
      const [from, colon, to] = tokens.slice(at, at + 3);
      if (!(from?.cell && colon?.sign === ":" && to?.cell)) return [sum()];
      at += 3;
      const columns = [from, to].map((t) => t.cell.charCodeAt(0) - 65).sort((a, b) => a - b);
      const rows = [from, to].map((t) => Number(t.cell.slice(1))).sort((a, b) => a - b);
      const list = [];
      for (let row = rows[0]; row <= rows[1]; row++) {
        for (let column = columns[0]; column <= columns[1]; column++) {
          const value = used(columnName(column) + row);
          if (typeof value === "number") list.push(value);
        }
      }
      return list;
    };

    const value = sum();
    return at === tokens.length ? value : fail("#ERROR!");
  }

  return (cell) => {
    const value = valueOf(cell);
    return value instanceof FormulaError ? { text: value.message, kind: "error" }
      : typeof value === "number" ? { text: String(Number(value.toPrecision(12))), kind: "number" } : { text: value, kind: "" };
  };
}
