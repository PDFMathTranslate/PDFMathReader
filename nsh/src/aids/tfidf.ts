import { Pdf, type PdfInfo } from 'pdf-native';
import { backendState, postJson } from '../backend';
import { joinLogicalRuns, type PositionedRun, splitLogicalRanges, wordSegments } from './text';

/** TF-IDF weighting of original pages (Electron's `tfidf-weighting.mjs`). Scoring follows
 * fasttfidf: lowercase tokens of 2–127 characters, raw term counts, idf = ln(N / df) + 1 and a
 * max_df cutoff; N and df count the open document as one of the corpus. */

/** Random pages read from each opened document for the shared document-frequency cache. */
export const TFIDF_SAMPLE_PAGES = 12;
/** Other cached documents needed before IDF separates common from rare terms. */
export const TFIDF_MIN_DOCUMENTS = 3;
/** Terms in more than this share of documents stay regular. */
export const TFIDF_MAX_DF = 0.5;
/** Share of a document's distinct terms that is emphasized. */
export const TFIDF_EMPHASIZED_SHARE = 0.3;
/** Stroke strengths from the highest-scoring band down; 1 is bionic bold. */
export const TFIDF_LEVELS = [1, 0.7, 0.4] as const;
const MAX_TERM_LENGTH = 127;
const LETTER = /\p{L}/u;

/** The corpus term for one word, or '' when it is not counted. */
export function tfidfTerm(word: string): string {
  const term = word.normalize('NFKC').toLowerCase();
  const length = [...term].length;
  return length >= 2 && length <= MAX_TERM_LENGTH && LETTER.test(term) ? term : '';
}

/** The counted terms of `text` with their UTF-16 offsets. */
export function tfidfTokens(text: string): { term: string; start: number; end: number }[] {
  const tokens: { term: string; start: number; end: number }[] = [];
  for (const { segment, index, isWordLike } of wordSegments(text)) {
    const term = isWordLike ? tfidfTerm(segment) : '';
    if (term) tokens.push({ term, start: index, end: index + segment.length });
  }
  return tokens;
}

/** The distinct terms of several texts. */
export function tfidfTermSet(texts: string[]): string[] {
  const terms = new Set<string>();
  for (const text of texts) for (const { term } of tfidfTokens(text)) terms.add(term);
  return [...terms];
}

/** Up to `size` distinct one-based page numbers drawn at random, ascending. */
export function samplePageNumbers(count: number, size = TFIDF_SAMPLE_PAGES, random = Math.random) {
  const pages = Array.from({ length: Math.max(0, count) }, (_, i) => i + 1);
  const take = Math.min(size, pages.length);
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(random() * (pages.length - i));
    [pages[i], pages[j]] = [pages[j], pages[i]];
  }
  return pages.slice(0, take).sort((a, b) => a - b);
}

/** The emphasized terms of a document and their strengths, ranked once against the other
 * cached documents; empty until there are at least `TFIDF_MIN_DOCUMENTS` of them. */
export function tfidfStrengths(
  counts: Map<string, number>,
  corpus: { documents: number; frequency: (term: string) => number | undefined },
): Map<string, number> {
  if (!counts.size || !(corpus.documents >= TFIDF_MIN_DOCUMENTS)) return new Map();
  const documents = corpus.documents + 1;
  const scored: { term: string; score: number }[] = [];
  for (const [term, tf] of counts) {
    const df = Math.max(0, Number(corpus.frequency(term)) || 0) + 1;
    if (df / documents > TFIDF_MAX_DF) continue;
    scored.push({ term, score: tf * (Math.log(documents / df) + 1) });
  }
  scored.sort((a, b) => b.score - a.score || (a.term < b.term ? -1 : 1));
  const emphasized = Math.min(scored.length, Math.ceil(counts.size * TFIDF_EMPHASIZED_SHARE));
  const strengths = new Map<string, number>();
  for (let i = 0; i < emphasized; i++)
    strengths.set(scored[i].term, TFIDF_LEVELS[Math.floor((i * TFIDF_LEVELS.length) / emphasized)]);
  return strengths;
}

/** Emphasized terms in each of a page's runs, with their strengths. */
export function tfidfRunRanges(runs: PositionedRun[], strengths: Map<string, number>) {
  const { logical, parts } = joinLogicalRuns(runs);
  const ranges = tfidfTokens(logical)
    .filter(({ term }) => strengths.has(term))
    .map(({ term, start, end }) => ({ start, end, strength: strengths.get(term)! }));
  return splitLogicalRanges(ranges, parts);
}

/** A page's plain text with line-end hyphens rejoined, as Electron reads pages for the cache. */
async function pageWords(docId: string, index: number): Promise<string> {
  const { text } = await Pdf.pageText(docId, index);
  return text.replace(/(\p{L})-\n(?=\p{Ll})/gu, '$1').replace(/\s+/g, ' ');
}

const RECORD_DELAY_MS = 1500;
const recorded = new Set<string>();

/** Adds a newly opened document's terms (a few random pages) to the backend's
 * document-frequency cache, once per session, whether or not the weighting is on, so the
 * corpus grows with use (`/api/term-corpus/documents`). */
export function recordDocument(doc: PdfInfo): void {
  if (recorded.has(doc.id)) return;
  recorded.add(doc.id);
  setTimeout(async () => {
    try {
      if (backendState().status !== 'ready') return void recorded.delete(doc.id);
      const known = await postJson<{ known?: boolean }>(
        '/api/term-corpus/documents',
        { id: doc.id },
        30_000,
      );
      if (known.known) return;
      const texts: string[] = [];
      for (const number of samplePageNumbers(doc.pages.length))
        texts.push(await pageWords(doc.id, number - 1));
      const terms = tfidfTermSet(texts);
      if (terms.length) await postJson('/api/term-corpus/documents', { id: doc.id, terms }, 60_000);
    } catch {
      recorded.delete(doc.id);
    }
  }, RECORD_DELAY_MS);
}

const rankings = new Map<string, Promise<Map<string, number>>>();

async function rankDocument(doc: PdfInfo): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (let index = 0; index < doc.pages.length; index++)
    for (const { term } of tfidfTokens(await pageWords(doc.id, index)))
      counts.set(term, (counts.get(term) || 0) + 1);
  const terms = [...counts.keys()];
  const known = new Map<string, number>();
  let documents = 0;
  for (let offset = 0; offset < terms.length; offset += 20000) {
    const batch = terms.slice(offset, offset + 20000);
    const result = await postJson<{ documents: number; frequencies: number[] }>(
      '/api/term-corpus/frequencies',
      { exclude: doc.id, terms: batch },
      60_000,
    );
    documents = result.documents;
    batch.forEach((term, i) => known.set(term, result.frequencies[i]));
  }
  return tfidfStrengths(counts, { documents, frequency: (term) => known.get(term) });
}

/** The document's emphasized terms, ranked once per session; a failed ranking is retried at
 * the next call. */
export function documentRanking(doc: PdfInfo): Promise<Map<string, number>> {
  let ranking = rankings.get(doc.id);
  if (!ranking) {
    ranking = rankDocument(doc).catch((error: unknown) => {
      rankings.delete(doc.id);
      throw error;
    });
    rankings.set(doc.id, ranking);
  }
  return ranking;
}
