// An add-on that keeps the host it is given, so a test can use what the host holds.

function record() {
  globalThis.__trebolAddonSpec ??= { installs: {}, calls: [] };
  return globalThis.__trebolAddonSpec;
}

export function install(host) {
  const r = record();
  r.installs.probe = (r.installs.probe ?? 0) + 1;
  r.host = host;
}

export function installs() { return record().installs.probe ?? 0; }

export function hostVersion() { return record().host.version; }

export function addUp(a, b) { return a + b; }

export const label = 'probe';
