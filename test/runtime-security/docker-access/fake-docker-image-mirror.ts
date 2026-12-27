import type { Duplex } from "node:stream";

/**
 * Stand-in for the Docker image mirror's scripts inside a fake Docker builder: answers the plugin's
 * exec commands as the scripts do and lets a test ask for an image as BuildKit would.
 */

export interface FakeDockerImageMirror {
  /** The names of the image copies in the Docker builder. */
  readonly copies: Set<string>;
  /** The archives received for copies, in order. */
  readonly archives: string[];
  /** The Docker registry hosts BuildKit's configuration has since the last start. */
  readonly configuredHosts: Set<string>;
  /** How many mirror channels were opened. */
  readonly channelsOpened: number;
  /** How many mirror channels are open now. */
  readonly openChannels: number;
  /** Makes the mirror never answer when the plugin opens a channel. */
  silent: boolean;
  /** Makes the mirror end every channel as soon as the plugin opens it. */
  refusesChannels: boolean;
  /** Makes storing a copy fail with this error output; `null` stores it. */
  storeError: string | null;
  /** Sends one request for the image name and resolves with the plugin's answer. */
  ask(name: string): Promise<string>;
  /** Sends text over the open channel as it is. */
  sendRaw(text: string): void;
  /** Stops reading answers from open channels until `resumeReadingAnswers()`. */
  stopReadingAnswers(): void;
  /** Resumes reading answers sent while reading was stopped. */
  resumeReadingAnswers(): void;
  /** Drops every open channel. */
  dropChannels(): void;
  /** Whether this exec command runs one of the mirror's scripts. */
  handles(command: readonly string[]): boolean;
  run(command: readonly string[], socket: Duplex): void;
  /** The container stopped or restarted: channels end and BuildKit reads the host list again. */
  containerStopped(): void;
}

const SCRIPTS = ["channel", "store", "remove-copies", "list-hosts"];

export function createFakeDockerImageMirror(): FakeDockerImageMirror {
  const channels = new Set<Duplex>();
  const listedHosts = new Set<string>();
  const answers = new Map<string, (answer: string) => void>();
  let requests = 0;
  let channelsOpened = 0;
  let readingAnswers = true;

  function openChannel(socket: Duplex): void {
    channelsOpened += 1;
    channels.add(socket);
    socket.once("close", () => channels.delete(socket));
    socket.on("end", () => socket.end());
    let unread = "";
    socket.on("data", (chunk: Buffer) => {
      unread += chunk.toString("utf8");
      let newline = unread.indexOf("\n");
      while (newline !== -1) {
        const line = unread.slice(0, newline);
        unread = unread.slice(newline + 1);
        const [request = "", ...answer] = line.split(" ");
        const resolve = answers.get(request);
        if (resolve !== undefined) {
          answers.delete(request);
          resolve(answer.join(" "));
        }
        newline = unread.indexOf("\n");
      }
    });
    if (!readingAnswers) socket.pause();
    if (mirror.refusesChannels) socket.end();
    else if (!mirror.silent) print(socket, "open\n");
  }

  function store(copy: string, socket: Duplex): void {
    if (mirror.copies.has(copy)) return end(socket, "stored\n");
    print(socket, "send\n");
    let archive = "";
    socket.on("data", (chunk: Buffer) => (archive += chunk.toString("utf8")));
    socket.on("end", () => {
      if (mirror.storeError !== null) {
        print(socket, mirror.storeError, 2);
        socket.end();
        return;
      }
      mirror.archives.push(archive);
      mirror.copies.add(copy);
      end(socket, "stored\n");
    });
  }

  function sendRaw(text: string): void {
    for (const socket of channels) print(socket, text);
  }

  const mirror: FakeDockerImageMirror = {
    copies: new Set(),
    archives: [],
    configuredHosts: new Set(),
    get channelsOpened() {
      return channelsOpened;
    },
    get openChannels() {
      return channels.size;
    },
    silent: false,
    refusesChannels: false,
    storeError: null,
    ask(name) {
      requests += 1;
      const request = String(requests);
      const answer = new Promise<string>((resolve) => answers.set(request, resolve));
      sendRaw(`${request} ${name}\n`);
      return answer;
    },
    sendRaw,
    stopReadingAnswers() {
      readingAnswers = false;
      for (const socket of channels) socket.pause();
    },
    resumeReadingAnswers() {
      readingAnswers = true;
      for (const socket of channels) socket.resume();
    },
    dropChannels() {
      for (const socket of channels) socket.destroy();
    },
    handles: ([shell, , , script = ""]) => shell === "sh" && SCRIPTS.includes(script),
    run([, , , script, ...args], socket) {
      if (script === "channel") return openChannel(socket);
      if (script === "store") return store(args[0] ?? "", socket);
      if (script === "remove-copies") {
        for (const copy of mirror.copies) if (!args.includes(copy)) mirror.copies.delete(copy);
        return end(socket, "removed\n");
      }
      for (const host of args) listedHosts.add(host);
      const configured = args.every((host) => mirror.configuredHosts.has(host));
      end(socket, configured ? "configured\n" : "restart\n");
    },
    containerStopped() {
      mirror.dropChannels();
      for (const host of listedHosts) mirror.configuredHosts.add(host);
    },
  };
  return mirror;
}

function print(socket: Duplex, text: string, streamType = 1): void {
  const payload = Buffer.from(text, "utf8");
  const header = Buffer.alloc(8);
  header[0] = streamType;
  header.writeUInt32BE(payload.length, 4);
  socket.write(Buffer.concat([header, payload]));
}

function end(socket: Duplex, text: string): void {
  print(socket, text);
  socket.end();
}
