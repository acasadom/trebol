// The first of two add-ons with a stroke hook: it gives a pen only for olive.

function record() {
  globalThis.__trebolAddonSpec ??= { installs: {}, calls: [] };
  return globalThis.__trebolAddonSpec;
}

export function install(host) {
  const olive = host.draw.color('olive');
  host.draw.extend({
    name: 'hooks-a',
    stroke(pen) {
      if (pen === olive || pen === host.draw.color('navy')) record().calls.push('a');
      return pen === olive ? 'var(--from-a)' : undefined;
    },
  });
}
