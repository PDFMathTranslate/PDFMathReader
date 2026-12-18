import { Storage, untracked } from 'nsh';
import { recentIdOf, sharedRecent } from '../library';
import { electronRecents } from '../storage/recents-native';
import {
  type CustomService,
  type Engine,
  ENGINES,
  type Preferences,
  selectedServiceId,
  type Service,
  SUPPORTED_SERVICES,
} from '../settings/preferences';

/** Where the kernel and service each recent document was last read with are kept, as Electron's
 * recents keep `translation`. */
export const DOCUMENT_TRANSLATIONS_KEY = 'document-translations';
/** As many as the library keeps recent documents. */
const KEPT = 50;
const SERVICE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** The kernel and service a document is read with; `service` is a built-in service's id or a
 * custom service's. */
export interface DocumentTranslation {
  engine: Engine;
  service: string;
}

/** The most recently noted last. */
const remembered = new Map<string, DocumentTranslation>();

/** Saved kernels and services, unreadable ones dropped. */
export function parseDocumentTranslations(text: string | null): Map<string, DocumentTranslation> {
  const parsed = new Map<string, DocumentTranslation>();
  try {
    const value = JSON.parse(text ?? '') as Record<string, Partial<DocumentTranslation> | null>;
    for (const [id, entry] of Object.entries(value ?? {})) {
      const { engine, service } = entry ?? {};
      if (!ENGINES.includes(engine as Engine)) continue;
      if (typeof service !== 'string' || !SERVICE_ID.test(service)) continue;
      parsed.set(id, { engine: engine as Engine, service });
    }
  } catch {}
  return parsed;
}

export async function loadDocumentTranslations(): Promise<void> {
  const text = await Storage.getItem(DOCUMENT_TRANSLATIONS_KEY).catch(() => null);
  for (const [id, entry] of parseDocumentTranslations(text)) remembered.set(id, entry);
}

export function rememberedTranslation(id: string): DocumentTranslation | null {
  return (sharedRecent(id)?.translation as DocumentTranslation) ?? remembered.get(id) ?? null;
}

/** Electron's `rememberDocumentTranslation`: the kernel and service of `prefs` follow document
 * `id`, which reopens with them. */
export function rememberDocumentTranslation(id: string, prefs: Preferences): void {
  const service = selectedServiceId(prefs);
  const before = untracked(() => rememberedTranslation(id));
  if (before?.engine === prefs.engine && before.service === service) return;
  remembered.delete(id);
  remembered.set(id, { engine: prefs.engine, service });
  while (remembered.size > KEPT) remembered.delete(remembered.keys().next().value as string);
  const recentId = recentIdOf(id);
  if (recentId)
    void electronRecents
      .setTranslation(recentId, { engine: prefs.engine, service })
      .catch(() => undefined);
  void Storage.setItem(
    DOCUMENT_TRANSLATIONS_KEY,
    JSON.stringify(Object.fromEntries(remembered)),
  ).catch(() => undefined);
}

/** Electron's `selectableService`: what a remembered service is in the preferences now, or
 * `null` once it can no longer be chosen (a custom service that was deleted). */
export function selectableService(
  service: string,
  customServices: readonly CustomService[],
  selectable: (service: Service) => boolean,
): { service: Service; customService: string } | null {
  if (customServices.some((entry) => entry.id === service))
    return { service: 'openai', customService: service };
  if (SUPPORTED_SERVICES.includes(service as Service) && selectable(service as Service))
    return { service: service as Service, customService: '' };
  return null;
}
