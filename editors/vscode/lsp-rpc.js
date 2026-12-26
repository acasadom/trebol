// A small JSON-RPC client for a language server on a child process's stdio (`Content-Length` framing).
// No dependency on the `vscode` module, so a test can run it against the real `trebol lsp`.

/**
 * @param {import('node:child_process').ChildProcessWithoutNullStreams} child
 * @param {(method: string, params: any) => void} onNotification  called for each notification the server sends
 */
function rpc(child, onNotification) {
  let buf = Buffer.alloc(0);
  let id = 1;
  const pending = new Map();
  child.stdout.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      const m = /Content-Length: *(\d+)/i.exec(buf.subarray(0, end).toString('ascii'));
      if (!m) {
        buf = buf.subarray(end + 4);
        continue;
      }
      const len = Number(m[1]);
      if (buf.length < end + 4 + len) return;
      const body = buf.subarray(end + 4, end + 4 + len).toString('utf8');
      buf = buf.subarray(end + 4 + len);
      let msg;
      try {
        msg = JSON.parse(body);
      } catch {
        continue; // a message that is not JSON is dropped; the ones after it still arrive
      }
      if (msg === null || typeof msg !== 'object') continue;
      if (msg.id !== undefined && msg.method === undefined) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (p) msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
      } else if (msg.method !== undefined && msg.id === undefined) {
        onNotification(msg.method, msg.params);
      }
    }
  });
  // a server that stops answers nothing more
  child.on('exit', () => {
    for (const p of pending.values()) p.reject(new Error('The Trebol language server stopped.'));
    pending.clear();
  });
  const write = msg => {
    const body = JSON.stringify({ jsonrpc: '2.0', ...msg });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };
  return {
    request(method, params) {
      const mine = id++;
      return new Promise((resolve, reject) => {
        pending.set(mine, { resolve, reject });
        write({ id: mine, method, params });
      });
    },
    notify(method, params) {
      write({ method, params });
    },
  };
}

module.exports = { rpc };
