// A role colours the letters of a text, heading or title (src/host/theme/layout.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAYOUT } from '../src/host/theme/layout.ts';

test('every role but muted colours a text, heading or title in its readable shade', () => {
  for (const role of ['primary', 'accent', 'success', 'warning', 'danger']) {
    const rule = new RegExp(`:is\\(\\.tb-text, \\.tb-heading, \\.tb-title\\)\\.tb-${role} \\{ color: var\\(--tb-${role}-ink\\); \\}`);
    assert.match(LAYOUT, rule);
  }
  // muted greys any face, a text too
  assert.match(LAYOUT, /\.tb-muted \{ color: var\(--tb-muted\); \}/);
});

test('bold makes the letters of a text heavier', () => {
  assert.match(LAYOUT, /\.tb-text\.tb-bold \{ font-weight: 550; \}/);
});

test('a dialog takes the width small, medium, large or fill, never wider than the window', async () => {
  const { DIALOGS } = await import('../src/host/theme/dialogs.ts');
  const { RESPONSIVE } = await import('../src/host/theme/responsive.ts');
  for (const w of ['small', 'medium', 'large']) {
    assert.match(DIALOGS, new RegExp(`\\.tb-dialog\\.tb-${w} \\{ width: min\\(\\d+px, calc\\(100vw - 32px\\)\\); \\}`));
  }
  assert.match(DIALOGS, /\.tb-dialog\.tb-fill \{ width: calc\(100vw - 32px\); \}/);
  // on a phone it still takes the whole screen
  assert.match(RESPONSIVE, /\.tb-dialog\.tb-large, \.tb-dialog\.tb-fill \{ width: 100vw; \}/);
});
