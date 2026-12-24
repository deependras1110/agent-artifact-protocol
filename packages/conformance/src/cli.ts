// Usage: node cli.ts [--only ID,ID] [--browser /path/to/chrome] -- <command that starts the harness>
import { run } from "./index.ts";

const split = process.argv.indexOf("--");
const command = split === -1 ? [] : process.argv.slice(split + 1);
if (!command.length) {
  console.error("Usage: node cli.ts [--only STO-14,PER-1] [--browser /path/to/chrome] -- <command that starts your runtime's harness>");
  process.exit(2);
}
const option = (name: string) => {
  const at = process.argv.indexOf(name);
  return at !== -1 && at < split ? process.argv[at + 1] : undefined;
};
const ids = option("--only")?.split(",");
const browser = option("--browser");

const report = await run(command, { log: console.log, ...(ids ? { only: ids } : {}), ...(browser ? { browser } : {}) });
console.log(`\n${report.passed} passed, ${report.failed.length} failed, ${report.skipped.length} skipped`);
if (report.passed === 0 || report.failed.length) process.exit(1);
