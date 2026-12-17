import { computed } from 'nsh';
import { BackendError, postJson } from '../backend';
import { preferences, setPreference, type RemoteKernelPreferences } from '../settings/preferences';

/** What `/api/math-page` takes as `remoteKernel` (`server/kernels/remote-kernel.mjs`). */
export interface RemoteKernelOption {
  url: string;
  service: string;
}

/** The remote Precise kernel requests carry while it is switched on with a URL, as Electron's
 * `math-translation.mjs`: the server uses it only after its health check passes and falls back
 * to the local kernel otherwise. */
export const remoteKernelOption = computed<RemoteKernelOption | undefined>(() => {
  const { enabled, url, service } = preferences().remoteKernel;
  const trimmed = url.trim();
  return enabled && trimmed ? { url: trimmed, service: service.trim() } : undefined;
});

/** A part of the job key of a Precise page: the server keeps remotely translated pages under
 * their own key, so a page is fetched again when the remote kernel changes. */
export function remoteKernelKey(engine: string): string {
  const remote = engine === 'pdf_math_precise' ? remoteKernelOption() : undefined;
  return remote ? `|remote:${remote.url}@${remote.service}` : '';
}

/** The remote kernel for a request of `engine`: only the Precise kernel has one. */
export function remoteKernelFor(engine: string): RemoteKernelOption | undefined {
  return engine === 'pdf_math_precise' ? remoteKernelOption() : undefined;
}

/** Changes one of the remote kernel's settings and saves the preferences. */
export function setRemoteKernel<K extends keyof RemoteKernelPreferences>(
  key: K,
  value: RemoteKernelPreferences[K],
): void {
  setPreference('remoteKernel', { ...preferences().remoteKernel, [key]: value });
}

/** The answer of a connection check: `invalid` for a URL the server refuses, else whether the
 * server's health check passed, with its version or the reason it did not. */
export type RemoteKernelHealth =
  | { status: 'invalid' }
  | { status: 'connected'; version?: string }
  | { status: 'unavailable'; reason?: string };

/** Checks the server at `url` through the backend (`/api/remote-kernel/health`), as Electron's
 * Check connection button. */
export async function checkRemoteKernel(url: string): Promise<RemoteKernelHealth> {
  try {
    const body = await postJson<{ ok?: boolean; version?: string; reason?: string }>(
      '/api/remote-kernel/health',
      { url: url.trim() },
      30_000,
    );
    return body.ok
      ? { status: 'connected', version: body.version || undefined }
      : { status: 'unavailable', reason: body.reason || undefined };
  } catch (error) {
    if (error instanceof BackendError && error.status === 400) return { status: 'invalid' };
    return { status: 'unavailable' };
  }
}
