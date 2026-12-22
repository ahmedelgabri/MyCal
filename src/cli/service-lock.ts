import path from 'node:path'

interface Guard {
  check: (directory: string, next: boolean, probe: boolean) => string
}

/** The CLI only probes. The app keeps the lock until the OS closes its descriptors. */
export function serviceLock(bin: string, probe: boolean, directory = ''): string {
  const native = { exports: {} }
  process.dlopen(native, path.join(bin, 'channel.node'))
  return (native.exports as Guard).check(directory, false, probe)
}
