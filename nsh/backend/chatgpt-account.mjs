// The ChatGPT Subscription account for the NSH app, on Electron's own service
// (`electron/main/services/chatgpt-subscription.mjs`): the same OAuth sign-in with PKCE through
// a loopback callback, the same token refresh, revocation and models, the same encrypted file.
// Electron encrypts that file with `safeStorage`, whose key the macOS Keychain keeps. The
// installed app shares the file: it hands that key to this backend on standard input, and
// `chromiumSafeStorage` encrypts as Electron does. A checkout keeps a key of its own in the
// Keychain (`chatgpt-subscription-storage-key`) for a file of its own, and `keySafeStorage`
// encrypts with it (AES-256-GCM).
// The browser is opened by the app: `signIn` answers with the authorization page's URL.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createChatGPTSubscription } from '../../electron/main/services/chatgpt-subscription.mjs';

/** A `safeStorage` stand-in that encrypts with `key` (32 bytes), or none without one. */
export function keySafeStorage(key) {
  const usable = Buffer.isBuffer(key) && key.length === 32;
  return {
    isEncryptionAvailable: () => usable,
    encryptString(value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
      return Buffer.concat([Buffer.from('PMR1'), iv, cipher.getAuthTag(), body]);
    },
    decryptString(data) {
      const buffer = Buffer.from(data);
      if (buffer.subarray(0, 4).toString() !== 'PMR1') throw Error('Unknown encryption.');
      const decipher = createDecipheriv('aes-256-gcm', key, buffer.subarray(4, 16));
      decipher.setAuthTag(buffer.subarray(16, 32));
      return Buffer.concat([decipher.update(buffer.subarray(32)), decipher.final()]).toString();
    },
  };
}

/** `safeStorage` as Electron has it on macOS (Chromium's `v10`: AES-128-CBC), with its derived
 * 16-byte `key`. */
export function chromiumSafeStorage(key) {
  const iv = Buffer.alloc(16, ' ');
  const prefix = Buffer.from('v10');
  return {
    isEncryptionAvailable: () => Buffer.isBuffer(key) && key.length === 16,
    encryptString(value) {
      const cipher = createCipheriv('aes-128-cbc', key, iv);
      return Buffer.concat([prefix, cipher.update(String(value), 'utf8'), cipher.final()]);
    },
    decryptString(data) {
      const buffer = Buffer.from(data);
      if (!buffer.subarray(0, 3).equals(prefix)) throw Error('Unknown encryption.');
      const decipher = createDecipheriv('aes-128-cbc', key, iv);
      return Buffer.concat([decipher.update(buffer.subarray(3)), decipher.final()]).toString();
    },
  };
}

/** The account service and the actions the settings use. `options` go to
 * `createChatGPTSubscription` (tests pass a stub `fetcher` and `serverFactory`). */
export async function createChatGPTAccount({ path, key, platform = 'darwin', ...options }) {
  let authUrl = null;
  let opened = null;
  let lastError = '';
  const service = await createChatGPTSubscription({
    ...options,
    path,
    platform,
    safeStorage: key?.length === 16 ? chromiumSafeStorage(key) : keySafeStorage(key),
    openExternal: async (url) => {
      authUrl = url;
      opened?.();
      return true;
    },
  });
  const status = () => {
    const current = service.status();
    return { ...current, authUrl: current.pending ? authUrl : null, lastError };
  };
  return {
    service,
    status,
    async signIn(request = {}) {
      authUrl = null;
      lastError = '';
      const ready = new Promise((resolve) => (opened = resolve));
      const finished = service.signIn(request).then(
        () => undefined,
        (error) => {
          lastError = error?.message || 'ChatGPT Subscription account action failed.';
        },
      );
      await Promise.race([ready, finished]);
      opened = null;
      return { ...status(), url: authUrl };
    },
    async cancel() {
      await service.cancel();
      return status();
    },
    async select(clientId) {
      await service.select(clientId);
      return status();
    },
    async signOut(clientId) {
      await service.signOut(clientId);
      return status();
    },
    models: () => service.models(),
    close: () => service.close(),
  };
}
