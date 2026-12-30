// How much of each frame the layout may take. Every frame costs the browser time outside the layout too (drawing
// the canvas to the screen, the frame itself); on a slow machine that cost alone can be tens of milliseconds, and a
// layout held to a few milliseconds a frame would then spend most of its time waiting for frames. So, while nobody
// moves the graph, the ticks get about two thirds of each frame: on a fast machine that changes nothing, on a slow
// one the graph comes to rest in not much more than the time its work takes, in fewer and longer frames. While the
// person drags, pans, zooms or uses the keys, the ticks keep to 12 ms a frame so the graph answers smoothly. However
// long the frames, the layout never runs faster than it does at 60 frames a second, so it never looks hurried.

/** What the frames so far say. Times are performance.now() milliseconds; 0 is none yet. */
export interface Pace {
  /** When the last frame started and ended. */
  start: number;
  end: number;
  /** The time between frames that is not the layout's, smoothed. */
  gap: number;
  /** The time from one frame's start to the next, smoothed. */
  span: number;
  /** When the person last touched the graph. */
  touched: number;
}

/** Ticks a frame while the person moves the graph, and on a fast machine. */
export const STEADY_TICKS = 10;
/** Milliseconds of ticks a frame while the person moves the graph, and on a fast machine. */
export const STEADY_MS = 12;
/** Ticks a second at most: STEADY_TICKS each frame at 60 frames a second. */
const TICKS_PER_MS = STEADY_TICKS * 60 / 1000;
/** The longest a frame's ticks may take, so the graph still moves several times a second. */
const MOST_MS = 100;
/** A wait between frames longer than this is a pause (the graph was hidden or off the page), not their cost. */
const PAUSE_MS = 1000;
/** How long after a touch the graph still counts as moved by the person. */
const TOUCH_MS = 300;

export function newPace(): Pace {
  return { start: 0, end: 0, gap: 0, span: 0, touched: 0 };
}

/** The person touched the graph at now. */
export function touch(p: Pace, now: number): void {
  p.touched = now;
}

/** A layout starts again: what earlier frames said about the time between them no longer holds. */
export function restartPace(p: Pace): void {
  p.start = 0; p.end = 0; p.gap = 0; p.span = 0;
}

const smooth = (was: number, now: number): number => (was === 0 ? now : was * 0.7 + now * 0.3);

/** A frame starts at now: how long its ticks may take, and how many there may be at most. */
export function frameBudget(p: Pace, now: number): { ms: number; ticks: number } {
  if (p.end > 0 && now >= p.end && now - p.end < PAUSE_MS) p.gap = smooth(p.gap, now - p.end);
  if (p.start > 0 && now >= p.start && now - p.start < PAUSE_MS) p.span = smooth(p.span, now - p.start);
  p.start = now;
  if (p.gap === 0 || now - p.touched < TOUCH_MS) return { ms: STEADY_MS, ticks: STEADY_TICKS };
  return {
    ms: Math.min(MOST_MS, Math.max(STEADY_MS, 2 * p.gap)),
    ticks: Math.max(STEADY_TICKS, Math.floor(p.span * TICKS_PER_MS)),
  };
}

/** The frame that started last ended at now. */
export function frameEnd(p: Pace, now: number): void {
  p.end = now;
}
