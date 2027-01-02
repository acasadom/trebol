// An add-on whose install takes a while: import waits for it.

function record() {
  globalThis.__trebolAddonSpec ??= { installs: {}, calls: [] };
  return globalThis.__trebolAddonSpec;
}

export async function install(host) {
  await new Promise(resolve => setTimeout(resolve, 30));
  host.draw.extend({
    name: 'slow',
    commands: {
      'slow-dot': {
        form: 'slow-dot',
        read(at) {
          at.into.push(host.draw.svgEl('circle', { cx: 1, cy: 1, r: 1, ...at.paint(true, [[0, 0], [2, 2]]) }));
          return at.i;
        },
      },
    },
  });
  record().slowReady = true;
}

export function ready() { return record().slowReady === true; }
