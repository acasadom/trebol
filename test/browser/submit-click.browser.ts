// A click on a form's submit lands while the focus is still in a field, in Chromium and in WebKit: the field's
// blur checks the form again, and that must not put new text nodes under the button between the press and the
// release (WebKit then fires no click). A face whose text did not change keeps its text nodes.

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, webkit, type Browser, type BrowserType, type Page } from 'playwright';
import { buildApp } from '../../tools/bundle.ts';
import { startDev, type Dev } from '../../tools/dev.ts';

const APP = `Trebol [title: "Submit click"]

view [
    form [
        field package "Package" required
        field note "Note"
        submit "Install" [got/text: values/package]
    ]
    global got: text "none"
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
  const page = await browser.newPage();
  await page.goto(`http://localhost:${dev.port}/`);
  await page.getByRole('button', { name: 'Install' }).waitFor({ timeout: 5000 });
  return page;
}

for (const [name, kind] of [['Chromium', chromium], ['WebKit', webkit]] as const) {
  test(`${name}: a mouse click on submit right after typing in a field runs the action`, async () => {
    const page = await open(kind);
    await page.getByLabel('Package').click();
    await page.keyboard.type('cowsay');
    await page.getByRole('button', { name: 'Install' }).click();
    await page.getByText('cowsay', { exact: true }).waitFor({ timeout: 3000 });
  });

  test(`${name}: leaving a field keeps the text nodes of faces whose text did not change`, async () => {
    const page = await open(kind);
    await page.getByLabel('Package').click();
    await page.keyboard.type('x');
    const kept = await page.evaluate(() => new Promise<string[]>(done => {
      const watched = Array.from(document.querySelectorAll('button, label, .tb-text'));
      const changed = new Set<Element>();
      const seen = new MutationObserver(records => {
        for (const r of records) {
          const at = r.target instanceof Element ? r.target : r.target.parentElement;
          const face = watched.find(w => w === at || w.contains(at));
          if (face && r.type === 'childList') changed.add(face);
        }
      });
      for (const w of watched) seen.observe(w, { childList: true, subtree: true });
      (document.activeElement as HTMLElement).blur();
      setTimeout(() => { seen.disconnect(); done(Array.from(changed, e => `${e.tagName} ${e.textContent!.trim()}`)); }, 300);
    }));
    assert.deepEqual(kept, [], 'no text was rewritten');
  });
}
