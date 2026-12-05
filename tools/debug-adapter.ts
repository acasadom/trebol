// The Debug Adapter Protocol on stdio. The session's logic is in `debug-session.ts`.

import { DebugSession, type Request } from './debug-session.ts';
import { readMessages, writeMessage } from './stdio-messages.ts';

/** Serves one debug session over a pair of streams until the client disconnects. */
export async function serveDebugAdapter(input: NodeJS.ReadableStream, output: NodeJS.WritableStream): Promise<void> {
  const session = new DebugSession(msg => writeMessage(output, msg));
  let queue: Promise<void> = Promise.resolve();
  let disconnected: () => void = () => {};
  const ended = new Promise<void>(r => (disconnected = r));
  const read = readMessages(input, (req: Request) => {
    // one request at a time, in order
    queue = queue.then(() => session.handle(req)).then(() => {
      if (req.command === 'disconnect') disconnected();
    });
  });
  await Promise.race([read, ended]);
  await queue;
}
