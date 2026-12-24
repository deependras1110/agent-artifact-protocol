import { randomBytes } from "node:crypto";

let last = 0;

/** A UUID version 7 (RFC 9562). IDs made by one process sort in the order they were made. */
export function uuidv7(): string {
  // 48 bits of time, then a 12-bit counter within the same millisecond, kept together as one number.
  last = Math.max(last + 1, Date.now() * 4096);
  const time = Math.floor(last / 4096).toString(16).padStart(12, "0");
  const counter = (last % 4096).toString(16).padStart(3, "0");
  const random = randomBytes(8);
  random[0] = (random[0]! & 0x3f) | 0x80;
  const tail = random.toString("hex");
  return `${time.slice(0, 8)}-${time.slice(8)}-7${counter}-${tail.slice(0, 4)}-${tail.slice(4)}`;
}
