import { computed, effect, signal, Storage, untracked } from 'nsh';
import { preferences } from '../settings/preferences';

/** Electron's `app-updates.mjs`: the release feed of the GitHub repository, checked 30 seconds
 * after launch and every 6 hours while Automatically check for updates is on, or at the user's
 * request. This build cannot install a release (Electron's installer replaces the Electron app),
 * so an available update opens its release page. */
export const RELEASES_URL = 'https://github.com/PDFMathTranslate/PDFMathReader/releases';
export const RELEASE_API =
  'https://api.github.com/repos/PDFMathTranslate/PDFMathReader/releases/latest';
export const UPDATE_INTERVAL = 6 * 60 * 60 * 1000;
export const UPDATE_STARTUP_DELAY = 30000;
const REQUEST_TIMEOUT = 15000;
const STORAGE_KEY = 'app-updates';

export type UpdateStatus =
  'idle' | 'checking' | 'up-to-date' | 'available' | 'no-release' | 'error';

/** What the update check knows, as Electron's `updates:changed` state. */
export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  latestVersion: string | null;
  checkedAt: number | null;
  error: 'network' | 'rate-limit' | 'invalid-release' | null;
  releaseUrl: string | null;
}

interface Release {
  tag_name?: unknown;
  html_url?: unknown;
  draft?: unknown;
  prerelease?: unknown;
}

function versionParts(value: unknown) {
  const match =
    /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-zA-Z.-]+))?(?:\+[\da-zA-Z.-]+)?$/.exec(
      typeof value === 'string' ? value : '',
    );
  return match ? { numbers: match.slice(1, 4).map(Number), pre: match[4]?.split('.') ?? [] } : null;
}

/** Electron's `compareVersions`: semantic versions, a pre-release before its release; `null`
 * when either is not one. */
export function compareVersions(a: unknown, b: unknown): number | null {
  const left = versionParts(a);
  const right = versionParts(b);
  if (!left || !right) return null;
  for (let index = 0; index < 3; index++)
    if (left.numbers[index] !== right.numbers[index])
      return Math.sign(left.numbers[index] - right.numbers[index]);
  if (!left.pre.length || !right.pre.length) return left.pre.length ? -1 : right.pre.length ? 1 : 0;
  for (let index = 0; index < Math.max(left.pre.length, right.pre.length); index++) {
    const x = left.pre[index];
    const y = right.pre[index];
    if (x === y) continue;
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xNumber = /^\d+$/.test(x);
    const yNumber = /^\d+$/.test(y);
    if (xNumber && yNumber) return Math.sign(Number(x) - Number(y));
    if (xNumber !== yNumber) return xNumber ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** Electron's `releaseLink`: a release page of the repository, else `null`. */
export function releaseLink(url: unknown): string | null {
  try {
    const parsed = new URL(String(url));
    return parsed.origin === 'https://github.com' &&
      !parsed.username &&
      !parsed.password &&
      parsed.pathname.startsWith('/PDFMathTranslate/PDFMathReader/releases/tag/')
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

/** Electron's `releaseState`: whether `release` is newer than `current`; drafts, pre-releases
 * and releases without a proper page are refused. */
export function releaseState(
  release: Release | null,
  current: string,
): Pick<UpdateState, 'status' | 'latestVersion' | 'releaseUrl'> {
  const version = release?.tag_name;
  const comparison = compareVersions(version, current);
  const releaseUrl = releaseLink(release?.html_url);
  if (
    !release ||
    comparison === null ||
    release.draft ||
    release.prerelease ||
    versionParts(version)!.pre.length ||
    !releaseUrl
  )
    throw Error('invalid-release');
  return {
    status: comparison > 0 ? 'available' : 'up-to-date',
    latestVersion: String(version).replace(/^v/, ''),
    releaseUrl,
  };
}

/** Automatically check for updates, alone, so other preferences leave the schedule be. */
const automatic = computed(() => preferences().autoCheckUpdates);

let currentVersion = '0.0.0';
const state = signal<UpdateState>({
  status: 'idle',
  currentVersion,
  latestVersion: null,
  checkedAt: null,
  error: null,
  releaseUrl: null,
});

/** The update check's state. Reactive. */
export const updateState = () => state();

let etag: string | null = null;
let cached: Release | null = null;
let pending: Promise<UpdateState> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let started = false;

function publish(patch: Partial<UpdateState>): void {
  state.update((value) => ({ ...value, ...patch }));
}

async function persist(): Promise<void> {
  try {
    await Storage.setItem(
      STORAGE_KEY,
      JSON.stringify({ checkedAt: untracked(state).checkedAt, etag, release: cached }),
    );
  } catch {
    /* Checking for updates must not get in the way of reading. */
  }
}

/** Electron's `check`: asks the release feed (with the last answer's ETag, so an unchanged
 * release costs nothing), and records what it says. One check runs at a time. */
export function checkForUpdates(): Promise<UpdateState> {
  if (pending) return pending;
  pending = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    publish({ status: 'checking', error: null });
    try {
      const response = await fetch(RELEASE_API, {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(etag ? { 'If-None-Match': etag } : {}),
        },
        signal: controller.signal,
      });
      let info: Pick<UpdateState, 'status' | 'latestVersion' | 'releaseUrl'>;
      if (response.status === 404) {
        cached = null;
        etag = null;
        info = { status: 'no-release', latestVersion: null, releaseUrl: null };
      } else if (response.status === 304) {
        if (!cached) throw Error('invalid-release');
        info = releaseState(cached, currentVersion);
      } else if (!response.ok) {
        throw Error(response.status === 429 || response.status === 403 ? 'rate-limit' : 'network');
      } else {
        const release = (await response.json()) as Release;
        info = releaseState(release, currentVersion);
        cached = release;
        etag = response.headers.get('etag');
      }
      publish({ ...info, checkedAt: Date.now(), error: null });
      await persist();
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      publish({
        status: 'error',
        error: message === 'rate-limit' || message === 'invalid-release' ? message : 'network',
      });
    } finally {
      clearTimeout(timeout);
    }
    return untracked(state);
  })().finally(() => {
    pending = null;
  });
  return pending;
}

/** Electron's `schedule`: the next automatic check `delay` ms from now, then every 6 hours,
 * while checks are automatic. */
function schedule(delay: number): void {
  clearTimeout(timer);
  timer = undefined;
  if (!started || !untracked(preferences).autoCheckUpdates) return;
  timer = setTimeout(async () => {
    await checkForUpdates();
    schedule(UPDATE_INTERVAL);
  }, delay);
}

/** Starts the update checks, once, for the app at `version`: the last answer is read back (as
 * Electron's `app-updates.json`), the first check comes 30 seconds later, and turning
 * Automatically check for updates on or off reschedules them. */
export async function startUpdates(version: string): Promise<void> {
  if (started) return;
  started = true;
  currentVersion = version;
  publish({ currentVersion: version });
  try {
    const saved = JSON.parse((await Storage.getItem(STORAGE_KEY)) ?? 'null') as {
      checkedAt?: unknown;
      etag?: unknown;
      release?: Release | null;
    } | null;
    if (saved && typeof saved.checkedAt === 'number' && saved.checkedAt <= Date.now()) {
      cached = saved.release ?? null;
      etag = typeof saved.etag === 'string' ? saved.etag : null;
      const info = cached
        ? releaseState(cached, version)
        : { status: 'no-release' as const, latestVersion: null, releaseUrl: null };
      publish({ ...info, checkedAt: saved.checkedAt });
    }
  } catch {
    /* An unreadable saved answer is checked again. */
  }
  effect(() => {
    automatic();
    untracked(() => schedule(UPDATE_STARTUP_DELAY));
  });
}
