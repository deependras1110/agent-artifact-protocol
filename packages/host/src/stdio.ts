// The conformance harness for this host. For tests only.
import { serveHarness } from "@aap/runtime-sqlite";
import { Host } from "./server.ts";

await serveHarness(async (testing) => {
  const host = await Host.start({ testing });
  return { runtime: host.runtime, close: () => host.close(), show: (session, artifact) => host.ticket(session, artifact) };
});
