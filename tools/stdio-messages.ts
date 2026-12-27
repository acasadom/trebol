// The framing of the Debug Adapter Protocol and of the Language Server Protocol, which is the same:
// `Content-Length: n` headers, a blank line, then n bytes of JSON.

/** Writes one message to the stream. */
export function writeMessage(output: NodeJS.WritableStream, msg: unknown): void {
  const body = Buffer.from(JSON.stringify(msg), 'utf8');
  output.write(`Content-Length: ${body.length}\r\n\r\n`);
  output.write(body);
}

/** Calls `onMessage` with each message that arrives on the stream; the promise ends with the stream. */
export function readMessages(input: NodeJS.ReadableStream, onMessage: (msg: any) => void): Promise<void> {
  let buf = Buffer.alloc(0);
  return new Promise<void>(done => {
    input.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const end = buf.indexOf('\r\n\r\n');
        if (end < 0) return;
        const m = /Content-Length: *(\d+)/i.exec(buf.subarray(0, end).toString('ascii'));
        if (m === null) {
          buf = buf.subarray(end + 4);
          continue;
        }
        const len = Number(m[1]);
        if (buf.length < end + 4 + len) return;
        const body = buf.subarray(end + 4, end + 4 + len).toString('utf8');
        buf = buf.subarray(end + 4 + len);
        let msg: unknown;
        try {
          msg = JSON.parse(body);
        } catch {
          continue; // a message that is not JSON is dropped; the ones after it still arrive
        }
        if (msg !== null && typeof msg === 'object') onMessage(msg);
      }
    });
    input.on('end', done);
    input.on('close', done);
  });
}
