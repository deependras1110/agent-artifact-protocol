// The conformance harness for this runtime. For tests only: whoever runs it can open any session.
import { createInterface } from "node:readline";
import { AapError } from "./errors.ts";
import { Runtime } from "./runtime.ts";

const send = (line: unknown) => process.stdout.write(JSON.stringify(line) + "\n");
const watch = !process.argv.includes("--no-watch");
let runtime: Runtime | undefined;

const controls: Record<string, (params: any) => unknown> = {
  start({ issuers }) {
    runtime?.close();
    runtime = new Runtime({ issuers, watch, notify: (session, message) => send({ session, message }) });
    return {};
  },
  signIn: async ({ token }) => ({ session: await runtime!.signIn(token) }),
  open: ({ session, artifact }) => ({ session: runtime!.open(session, artifact) }),
};

for await (const line of createInterface({ input: process.stdin })) {
  const { id, harness, params, session, message } = JSON.parse(line);
  if (harness === undefined) {
    const response = runtime!.handle(session, message);
    if (response) send({ session, message: response });
    continue;
  }
  try {
    send({ id, result: await controls[harness]!(params) });
  } catch (error) {
    send({ id, error: error instanceof AapError ? error.toRpc() : { message: String(error) } });
  }
}
