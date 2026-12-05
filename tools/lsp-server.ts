// The Language Server Protocol on stdio (`trebol lsp`). The answers are in `lsp-session.ts`.

import { LspSession } from './lsp-session.ts';
import { readMessages, writeMessage } from './stdio-messages.ts';

/** Serves one editor over a pair of streams until it says `exit` or closes them. Returns the exit code. */
export async function serveLanguageServer(input: NodeJS.ReadableStream, output: NodeJS.WritableStream): Promise<number> {
  const session = new LspSession(msg => writeMessage(output, msg));
  let queue: Promise<void> = Promise.resolve();
  let exited: (code: number) => void = () => {};
  const ended = new Promise<number>(r => (exited = r));
  const read = readMessages(input, msg => {
    // one message at a time, in order
    queue = queue.then(async () => {
      if (await session.handle(msg)) exited(session.shutDown ? 0 : 1);
    });
  });
  const code = await Promise.race([read.then(() => 1), ended]);
  await queue;
  return code;
}
