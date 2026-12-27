// Whether a request comes from a page of this server. A browser says which page sent a request in its
// Origin header; a page of another site may still send one here (a form, a WebSocket), and the answer
// would act on its behalf. A request with no Origin comes from a program, not a page, and is taken.

import type { IncomingMessage } from 'node:http';

export function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/** The most a request body may hold; an example record is a few hundred bytes. */
export const MAX_BODY = 64 * 1024;
