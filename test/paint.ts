// Paint (addons/paint) installed into this host, as `import 'trebol-paint` installs it in an app: the draw tests
// that paint import this file.

import { host } from '../src/host/addons.ts';
import { install } from '../addons/paint/src/paint.ts';

install(host);
