// Paint for an app a browser test builds in a folder of its own: trebol-paint where its `import 'trebol-paint`
// finds it, node_modules/ of the folder, as `npm install trebol-paint` would put it. It is addons/paint, built.

import { mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function withPaint(dir: string): Promise<void> {
  await mkdir(join(dir, 'node_modules'), { recursive: true });
  await symlink(fileURLToPath(new URL('../../addons/paint', import.meta.url)), join(dir, 'node_modules', 'trebol-paint'), 'dir');
}
