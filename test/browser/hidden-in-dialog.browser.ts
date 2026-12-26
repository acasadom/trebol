// A face hidden while its dialog is closed is already hidden when the dialog opens: it never shows and then
// fades, in Chromium and in WebKit. Hiding a face while its dialog is open still folds it away.

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, webkit, type Browser, type BrowserType, type Page } from 'playwright';
import { buildApp } from '../../tools/bundle.ts';
import { startDev, type Dev } from '../../tools/dev.ts';

const APP = `Trebol [title: "Hidden in a dialog"]

view [
    button "Run" [msg/hidden: true  open d]
    button "Show" [msg/hidden: false  open d]
    button "Open" [open d]
    global d: dialog "Job" [
        global msg: text "Done."
        button "Hide now" [msg/hidden: true]
        button "Finish" [close d]
    ]
]
`;

let dir = '';
let dev: Dev;
const browsers: Browser[] = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-browser-'));
  const src = join(dir, 'src');
  await mkdir(src, { recursive: true });
  await writeFile(join(src, 'app.trb'), APP);
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
});

after(async () => {
  for (const b of browsers) await b.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function open(kind: BrowserType): Promise<Page> {
  const browser = await kind.launch();
  browsers.push(browser);
  const page = await browser.newPage({ reducedMotion: 'no-preference' });
  await page.goto(`http://localhost:${dev.port}/`);
  await page.getByRole('button', { name: 'Run' }).waitFor({ timeout: 5000 });
  return page;
}

type Seen = { open: boolean; opacity: number; shown: boolean; hiddenClass: boolean };

/** Clicks "Hide now", closes the dialog while the text still folds, then clicks `button` and samples as framesAfter. */
async function foldCutShort(page: Page, button: string): Promise<Seen[]> {
  await framesAfter(page, 'Show');
  await page.evaluate(() => new Promise<void>(done => {
    const click = (name: string): void => Array.from(document.querySelectorAll('button')).find(x => x.textContent!.trim() === name)!.click();
    click('Hide now');
    setTimeout(() => { click('Finish'); setTimeout(done, 30); }, 40);
  }));
  return framesAfter(page, button);
}

/** Clicks `button`, then samples "Done." every frame for 400 ms: whether its dialog is open, its opacity, whether it is on show. */
async function framesAfter(page: Page, button: string): Promise<Seen[]> {
  return page.evaluate(name => new Promise<Seen[]>(done => {
    const out: Seen[] = [];
    const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent!.trim() === name)!;
    const start = performance.now();
    const look = (): void => {
      const e = Array.from(document.querySelectorAll<HTMLElement>('[data-tb]')).find(x => x.textContent!.trim() === 'Done.')!;
      out.push({
        open: e.closest('dialog')?.open === true,
        opacity: Number(getComputedStyle(e).opacity),
        shown: e.checkVisibility(),
        hiddenClass: e.classList.contains('tb-hidden'),
      });
      if (performance.now() - start < 400) requestAnimationFrame(look);
      else done(out);
    };
    b.click();
    requestAnimationFrame(look);
  }), button);
}

for (const [name, kind] of [['Chromium', chromium], ['WebKit', webkit]] as const) {
  test(`${name}: a face hidden while its dialog is closed does not show when the dialog opens`, async () => {
    const page = await open(kind);
    const first = await framesAfter(page, 'Show');
    assert.ok(first.some(f => f.open && f.shown), 'the text shows in the open dialog');
    await page.getByRole('button', { name: 'Finish' }).click();
    await page.waitForTimeout(400);
    const again = (await framesAfter(page, 'Run')).filter(f => f.open);
    assert.ok(again.length > 0, 'the dialog opened');
    assert.deepEqual(again.filter(f => f.shown || !f.hiddenClass), [], 'hidden from the first frame, not fading out');
  });

  test(`${name}: hiding a face while its dialog is open still folds it away`, async () => {
    const page = await open(kind);
    await framesAfter(page, 'Show');
    const frames = await framesAfter(page, 'Hide now');
    assert.ok(frames.some(f => f.shown && f.opacity > 0 && f.opacity < 1), 'seen fading');
    assert.equal(frames.at(-1)!.hiddenClass, true, 'hidden once folded');
  });

  test(`${name}: a face shown again while its dialog closed mid-fold is fully shown when the dialog opens`, async () => {
    const page = await open(kind);
    const frames = (await foldCutShort(page, 'Show')).filter(f => f.open);
    assert.ok(frames.length > 0, 'the dialog opened');
    assert.deepEqual(frames.filter(f => !f.shown || f.opacity < 1), [], 'shown whole from the first frame, not fading in');
  });

  test(`${name}: a dialog opened again after closing mid-fold shows its face hidden`, async () => {
    const page = await open(kind);
    const frames = (await foldCutShort(page, 'Open')).filter(f => f.open);
    assert.ok(frames.length > 0, 'the dialog opened');
    assert.deepEqual(frames.filter(f => f.shown || !f.hiddenClass), [], 'hidden from the first frame, not still fading out');
  });

  test(`${name}: a face left hidden while its dialog closed mid-fold is hidden when the dialog opens`, async () => {
    const page = await open(kind);
    const frames = (await foldCutShort(page, 'Run')).filter(f => f.open);
    assert.ok(frames.length > 0, 'the dialog opened');
    assert.deepEqual(frames.filter(f => f.shown || !f.hiddenClass), [], 'hidden from the first frame, not still fading out');
  });
}
