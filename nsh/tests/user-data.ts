/** In-memory UserData replacement for headless app tests. */
export function userDataMock(initial: Record<string, string | Uint8Array> = {}) {
  const files = new Map<string, string | Uint8Array>(Object.entries(initial));
  return {
    files,
    read: async (name: string) => {
      const value = files.get(name);
      return value === undefined
        ? null
        : typeof value === 'string'
          ? value
          : new TextDecoder().decode(value);
    },
    readBytes: async (name: string) => {
      const value = files.get(name);
      return value === undefined
        ? null
        : typeof value === 'string'
          ? new TextEncoder().encode(value)
          : value;
    },
    write: async (name: string, value: string) => {
      files.set(name, value);
    },
    writeBytes: async (name: string, value: Uint8Array) => {
      files.set(name, value);
    },
    remove: async (name: string) => {
      files.delete(name);
    },
    list: async (dir: string) =>
      [...files.keys()].filter((name) => name.startsWith(dir ? `${dir}/` : '')).sort(),
    modified: async (name: string) => (files.has(name) ? 1 : null),
    electronRunning: () => false,
  };
}

/** `open`'s `modules` with an Electron data directory of its own, in memory: the tests of one file
 * otherwise share one on disk, and settings an earlier test saved win over a later one's. */
export function ownUserData(initial: Record<string, string | Uint8Array> = {}) {
  const { files: _files, ...calls } = userDataMock(initial);
  return {
    'pdf-native': Object.fromEntries(
      Object.entries(calls).map(([name, call]) => [`UserData.${name}`, call]),
    ),
  };
}
