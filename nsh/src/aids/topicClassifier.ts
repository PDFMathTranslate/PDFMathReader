import { signal, untracked } from 'nsh';
import { postJson } from '../backend';
import { preferences } from '../settings/preferences';
import { readingAids } from './preferences';

/** Electron's `createTopicSentenceClassifier` (Settings › Check topic sentences with Jev): while
 * `topicSentenceDetection` is on and topic-sentence emphasis or outline topic sentences show,
 * each paragraph's first sentence goes to `/api/topic-sentence` with the Typesafe token, four
 * at a time; a sentence the classifier says is not the paragraph's main idea loses its emphasis.
 * Until it answers, and when it fails, the sentence keeps it. */

interface Entry {
  paragraph: string;
  firstSentence: string;
  generation: number;
  yes: boolean;
  done: boolean;
}

const LANES = 4;
const TIMEOUT_MS = 6000;
const entries = new Map<string, Entry>();
const queue: Entry[] = [];
let active = 0;
let generation = 0;
let snapshot = '';

/** Bumped when a judgment arrives or the settings change; readers of `isTopicSentence` follow it. */
export const topicSentenceRevision = signal(0);

function context(): { enabled: boolean; token: string } {
  const prefs = preferences();
  const aids = readingAids();
  return {
    enabled:
      prefs.topicSentenceDetection &&
      (aids.emphasizeTopicSentences || aids.outlineTopicSentencesEnabled),
    token: prefs.jevApiToken,
  };
}

function refresh(): { enabled: boolean; token: string } {
  const current = untracked(context);
  const key = JSON.stringify(current);
  if (key !== snapshot) {
    snapshot = key;
    generation++;
    entries.clear();
    queue.length = 0;
  }
  return current;
}

async function run(entry: Entry, token: string): Promise<void> {
  try {
    const result = await postJson<{ status?: string; isTopicSentence?: boolean }>(
      '/api/topic-sentence',
      { paragraph: entry.paragraph, firstSentence: entry.firstSentence, token },
      TIMEOUT_MS,
    );
    if (entry.generation === generation)
      entry.yes =
        result?.status === 'classified' && typeof result.isTopicSentence === 'boolean'
          ? result.isTopicSentence
          : true;
  } catch {
    // Missing credentials and transport errors keep the emphasis.
  } finally {
    entry.done = true;
    if (entry.generation === generation) topicSentenceRevision.update((value) => value + 1);
  }
}

function drain(token: string): void {
  while (active < LANES && queue.length) {
    const entry = queue.shift()!;
    if (entry.generation !== generation) continue;
    active++;
    void run(entry, token).finally(() => {
      active--;
      drain(untracked(context).token);
    });
  }
}

/** Whether `firstSentence` (the start of `paragraph`) is the paragraph's topic sentence: `true`
 * while detection is off, the judgment is pending or failed. Reactive: a caller in a computed
 * runs again when the judgment arrives or the settings change. */
export function isTopicSentence(paragraph: string, firstSentence: string): boolean {
  topicSentenceRevision();
  const { enabled } = context();
  const current = refresh();
  if (
    !enabled ||
    !firstSentence.trim() ||
    !paragraph.startsWith(firstSentence) ||
    Array.from(paragraph).length > 12000
  )
    return true;
  const key = JSON.stringify([paragraph, firstSentence]);
  const cached = entries.get(key);
  if (cached) {
    entries.delete(key);
    entries.set(key, cached);
    return cached.yes;
  }
  if (queue.length >= 128) return true;
  if (entries.size >= 512)
    for (const [old, entry] of entries) {
      if (entry.done) entries.delete(old);
      if (entries.size < 512) break;
    }
  const entry: Entry = { paragraph, firstSentence, generation, yes: true, done: false };
  entries.set(key, entry);
  queue.push(entry);
  queueMicrotask(() => drain(current.token));
  return true;
}
