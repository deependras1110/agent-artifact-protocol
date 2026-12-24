// Usage: node cli.ts [--only ID,ID] -- <command that starts the harness>
import { run } from "./index.ts";

const split = process.argv.indexOf("--");
const command = split === -1 ? [] : process.argv.slice(split + 1);
if (!command.length) {
  console.error("Usage: node cli.ts [--only STO-14,PER-1] -- <command that starts your runtime's harness>");
  process.exit(2);
}
const only = process.argv.indexOf("--only");
const ids = only !== -1 && only < split ? process.argv[only + 1]!.split(",") : undefined;

const report = await run(command, { log: console.log, ...(ids ? { only: ids } : {}) });
console.log(`\n${report.passed} passed, ${report.failed.length} failed, ${report.skipped.length} skipped`);
if (report.passed === 0 || report.failed.length) process.exit(1);
