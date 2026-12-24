// The place where a person opens artifacts: a host on this computer that shows the same data.
import { dataId, Host, type HostOptions } from "@aap/host";

type Options = HostOptions & { port: number; path: string };

export class Screen {
  #options: Options;
  #host: Host | undefined;

  constructor(options: Options) {
    this.#options = options;
  }

  /**
   * Returns the host's address, or undefined if something else has the port.
   * Several AI apps can each run this server. The first one starts the host, and another one takes over if it stops.
   */
  async url(): Promise<string | undefined> {
    if (this.#host) return this.#host.url;
    try {
      this.#host = await Host.start(this.#options);
      return this.#host.url;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    }
    const url = `http://localhost:${this.#options.port}`;
    try {
      const about: any = await (await fetch(`${url}/about`, { signal: AbortSignal.timeout(2000) })).json();
      return about.aapHost === true && about.data === dataId(this.#options.path) ? url : undefined;
    } catch {
      return undefined;
    }
  }

  close() {
    this.#host?.close();
    this.#host = undefined;
  }
}
