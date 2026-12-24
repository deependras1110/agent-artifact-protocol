// The conformance harness for this runtime without a screen.
import { serveHarness } from "./harness.ts";
import { Runtime } from "./runtime.ts";

const watch = !process.argv.includes("--no-watch");
await serveHarness((options) => {
  const runtime = new Runtime({ ...options, watch });
  return { runtime, close: () => runtime.close() };
});
