import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { check, create, updateSdk } from "./index.ts";

const USAGE = `Use one of these:
  new <folder> [--name "Name for people"]   make an artifact from the starter template
  check <folder>                            say what is wrong with an artifact
  update-sdk <folder>                       put the newest SDK in an artifact`;

try {
  const { values, positionals: [command, folder, ...rest] } = parseArgs({ allowPositionals: true, options: { name: { type: "string" } } });
  if (!folder || rest.length || !["new", "check", "update-sdk"].includes(command!)) throw new Error(USAGE);
  // npm runs this from the top of the repo, and says where the person was.
  const path = resolve(process.env["INIT_CWD"] ?? ".", folder);
  if (command === "new") {
    create(path, values.name);
    console.log(`Made ${path}\nStart with app.js and aap.json. To open it, run the host and choose this folder.`);
  } else if (command === "update-sdk") {
    updateSdk(path);
    console.log("Updated sdk.js");
  } else {
    const problems = check(path);
    for (const problem of problems) console.error(`${problem.path}: ${problem.message}`);
    if (problems.length) process.exitCode = 1;
    else console.log("Ready to install. This does not run the code.");
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 2;
}
