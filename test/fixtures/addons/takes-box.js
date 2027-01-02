// An add-on that tries to take a command the draw dialect has as its own.

export function install(host) {
  host.draw.extend({
    name: 'takes-box',
    commands: {
      box: { form: 'box', read(at) { return at.i; } },
    },
  });
}
