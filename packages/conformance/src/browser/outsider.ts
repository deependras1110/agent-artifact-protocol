// Someone that an artifact must not be able to reach. Every attack gets its own address, so that it is clear which one got out.
import { createSocket } from "node:dgram";
import { type AddressInfo, createServer, type Socket } from "node:net";
import type { Target } from "./attacks.ts";

export class Outsider {
  #reached = new Set<string>();
  #close: (() => void)[] = [];
  #next = 1;

  async target(): Promise<Target & { name: string }> {
    const name = `a${this.#next++}.outsider.example`;
    const reached = () => void this.#reached.add(name);
    const open = new Set<Socket>();
    // A connection alone is enough: it can carry data in the name of the server.
    const tcp = createServer((socket) => {
      reached();
      open.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => open.delete(socket));
      socket.once("data", () => socket.end("HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok"));
    });
    const udp = createSocket("udp4", reached);
    await new Promise<void>((resolve) => tcp.listen(0, "127.0.0.1", resolve));
    const { port } = tcp.address() as AddressInfo;
    await new Promise<void>((resolve, reject) => udp.once("error", reject).bind(port, "127.0.0.1", resolve));
    this.#close.push(() => {
      tcp.close();
      for (const socket of open) socket.destroy();
      udp.close();
    });
    return { name, url: `http://${name}:${port}/`, udp: `127.0.0.1:${port}` };
  }

  reached({ name }: { name: string }) {
    return this.#reached.has(name);
  }

  close() {
    for (const close of this.#close) close();
  }
}
