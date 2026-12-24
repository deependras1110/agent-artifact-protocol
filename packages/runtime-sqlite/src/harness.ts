// The conformance harness around a runtime. For tests only: whoever runs it can open any session.
import { createInterface } from "node:readline";
import { AapError } from "./errors.ts";
import type { Options, Runtime } from "./runtime.ts";

export interface Started {
  runtime: Runtime;
  close(): void;
  /** Returns a URL that shows the artifact as this person, for runtimes with a screen. */
  show?(session: string | null, artifact: string): string;
}

export async function serveHarness(start: (options: Pick<Options, "issuers" | "notify">) => Started | Promise<Started>) {
  const send = (line: unknown) => process.stdout.write(JSON.stringify(line) + "\n");
  let started: Started | undefined;

  const controls: Record<string, (params: any) => unknown> = {
    async start({ issuers }) {
      started?.close();
      started = await start({ issuers, notify: (session, message) => send({ session, message }) });
      return {};
    },
    signIn: async ({ token }) => ({ session: await started!.runtime.signIn(token) }),
    open: ({ session, artifact }) => ({ session: started!.runtime.open(session, artifact) }),
    show({ session, artifact }) {
      if (!started!.show) throw new AapError("unsupported", "This runtime has no screen.");
      return { url: started!.show(session, artifact) };
    },
  };

  for await (const line of createInterface({ input: process.stdin })) {
    const { id, harness, params, session, message } = JSON.parse(line);
    if (harness === undefined) {
      const response = started!.runtime.handle(session, message);
      if (response) send({ session, message: response });
      continue;
    }
    try {
      send({ id, result: await controls[harness]!(params) });
    } catch (error) {
      send({ id, error: error instanceof AapError ? error.toRpc() : { message: String(error) } });
    }
  }
  started?.close();
}
