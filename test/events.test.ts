// The parts of a stream of server-sent events that need no server: the fields and the wait.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSse, endSse, nextDelay, FIRST_DELAY, LAST_DELAY, type SseEvent } from '../src/host/net/events.ts';

const parse = (text: string): { events: SseEvent[]; rest: string } => {
  const events: SseEvent[] = [];
  const rest = parseSse(text, e => events.push(e));
  return { events, rest };
};

test('event, data, id and retry fields; comments are skipped', () => {
  const { events, rest } = parse(': hello\nevent: note\nid: 3\ndata: a\ndata: b\n\nretry: 500\n\nid:\ndata: c\n\ndata: d');
  assert.deepEqual(events, [
    { event: 'note', data: 'a\nb', id: '3', retry: null },
    { event: 'message', data: null, id: null, retry: 500 },
    { event: 'message', data: 'c', id: '', retry: null },
  ]);
  assert.equal(rest, 'data: d');
});

test('a retry that is not digits and an id with NUL are ignored', () => {
  const { events } = parse('retry: 1s\nid: a\0b\ndata: x\r\n\r\n');
  assert.deepEqual(events, [{ event: 'message', data: 'x', id: null, retry: null }]);
});

test('a line may end in CR alone, LF alone or CR LF, mixed in one stream', () => {
  const { events, rest } = parse('data: a\r\rdata: b\ndata: c\r\n\ndata: d\r\n\revent: x\rdata: e\r\rdata: f\r\r');
  assert.deepEqual(events.map(e => [e.event, e.data]), [['message', 'a'], ['message', 'b\nc'], ['message', 'd'], ['x', 'e']]);
  // the last CR may be the first half of a CR LF: that block waits for the next chunk
  assert.equal(rest, 'data: f\r\r');
});

test('a CR that ends a chunk waits for the next, which may bring its LF', () => {
  const seen: SseEvent[] = [];
  let buf = '';
  for (const chunk of ['data: a\r', '\n', 'data: b\r', '\n\r', '\n']) buf = parseSse(buf + chunk, e => seen.push(e));
  assert.deepEqual(seen.map(e => e.data), ['a\nb']);
  assert.equal(buf, '');
});

test('when the stream ends, a block that ends in a CR is complete and goes out; an unfinished one is dropped', () => {
  const ended = (text: string): SseEvent[] => {
    const seen: SseEvent[] = [];
    endSse(parseSse(text, e => seen.push(e)), e => seen.push(e));
    return seen;
  };
  assert.deepEqual(ended('data: ok\r\r').map(e => e.data), ['ok']);
  assert.deepEqual(ended('data: a\r\n\r').map(e => e.data), ['a']);
  assert.deepEqual(ended('id: 7\rretry: 900\r\r').map(e => [e.id, e.retry]), [['7', 900]]);
  assert.deepEqual(ended('data: a\n\ndata: b\r\r').map(e => e.data), ['a', 'b']);
  for (const unfinished of ['data: ok\r', 'data: ok', 'data: ok\n', '']) assert.deepEqual(ended(unfinished), [], JSON.stringify(unfinished));
});

test('the wait doubles from a second up to thirty', () => {
  const waits = [FIRST_DELAY];
  while (waits.length < 8) waits.push(nextDelay(waits.at(-1)!));
  assert.deepEqual(waits, [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  assert.equal(LAST_DELAY, 30000);
});
