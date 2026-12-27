// The second of two add-ons with a stroke hook: it gives a pen for olive and navy.

function record() {
  globalThis.__trebolAddonSpec ??= { installs: {}, calls: [] };
  return globalThis.__trebolAddonSpec;
}

export function install(host) {
  const olive = host.draw.color('olive'), navy = host.draw.color('navy');
  host.draw.extend({
    name: 'hooks-b',
    stroke(pen) {
      if (pen === olive || pen === navy) record().calls.push('b');
      return pen === olive || pen === navy ? 'var(--from-b)' : undefined;
    },
  });
}
