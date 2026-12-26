// Starts the MCP server on standard input and output, for one person on their own computer. See README.md.
import { mkdirSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Runtime } from "@aap/runtime-sqlite";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { Screen } from "./screen.ts";
import { createServer } from "./server.ts";

const env = process.env;
// An AI app starts this in a folder of its own choice, so the data has a fixed place.
const path = resolve(env["AAP_DB"] || join(homedir(), ".aap", "aap.db"));
const port = Number(env["AAP_PORT"] || 4600);
// Unset means that the AI cannot take any file.
const folder = env["AAP_FILES"] ? resolve(env["AAP_FILES"]) : undefined;
const localAccount = env["AAP_LOCAL_NAME"] || userInfo().username;

mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
const runtime = new Runtime({ path, localAccount });
const session = runtime.signInLocally();
const screen = new Screen({ path, port, localAccount });
// Standard output belongs to MCP, so messages for people go to standard error.
if (!(await screen.url())) console.error(`Port ${port} is used by another program, so artifacts cannot be opened. Set AAP_PORT to another number.`);

serveStdio(() => createServer({ runtime, session, url: () => screen.url(), folder }), { onerror: (error) => console.error(error) });

process.stdin.once("close", () => {
  screen.close();
  runtime.close();
  process.exit();
});
