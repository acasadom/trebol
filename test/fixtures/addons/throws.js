// An add-on that registers a command and then fails.

export function install(host) {
  host.draw.extend({
    name: 'throws',
    commands: {
      'half-done': {
        form: 'half-done',
        read(at) {
          at.into.push(host.draw.svgEl('circle', { cx: 3, cy: 3, r: 3, ...at.paint(true, [[0, 0], [6, 6]]) }));
          return at.i;
        },
      },
    },
  });
  throw new Error('no luck');
}

export function other() { return 1; }
