// An add-on that needs a later host than version 1.

export function install(host) {
  if (host.version < 2) throw new Error(`needs host version 2, got ${host.version}`);
}
