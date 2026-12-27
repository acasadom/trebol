// Paint installed as an add-on of this host, as `import` would install it.

import { host } from './addons.ts';
import { install } from './paint-install.ts';

install(host);
