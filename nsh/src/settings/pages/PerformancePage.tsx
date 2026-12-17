import { signal, Text, View } from 'nsh';
import { openPath } from 'nsh/desktop';
import process from 'process';
import {
  BackendError,
  type CacheStats,
  cacheStats,
  clearCache,
  clearDocumentCache,
  setCacheLimit,
} from '../../backend';
import { colors } from '../../shell/theme';
import { Button, Muted, palette, PopUp, Row, Section, Toggle } from '../controls';
import { CACHE_LIMITS } from '../general';
import { general, setGeneral } from '../general-actions';
import { preferences, setPreference } from '../preferences';
import { ResourcesSection } from '../sections/ResourcesSection';
import { st } from '../strings';

/** A byte count as Electron's cache page shows it: KB, MB or GB with one decimal. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(0, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function limitLabel(limit: number | null): string {
  if (limit === null) return st('cacheUnlimited');
  return limit >= 1024 ? `${limit / 1024} GB` : `${limit} MB`;
}

/** Electron's Performance › Effects (`AppearanceSettings effects-only`): Liquid Glass and Reduce
 * transparency, which Electron shows here rather than under Appearance. */
function EffectsSection() {
  return (
    <Section title={st('effects')}>
      <Row label={st('liquidGlass')}>
        <Toggle
          testID="setting-liquid-glass"
          label={st('liquidGlass')}
          checked={preferences().interfaceStyle === 'liquid-glass'}
          onChange={(checked) =>
            setPreference('interfaceStyle', checked ? 'liquid-glass' : 'default')
          }
        />
      </Row>
      <Muted>{st('liquidGlassDescription')}</Muted>
      <Row label={st('reduceTransparency')}>
        <Toggle
          testID="setting-reduce-transparency"
          label={st('reduceTransparency')}
          checked={preferences().reduceTransparency}
          onChange={(checked) => setPreference('reduceTransparency', checked)}
        />
      </Row>
    </Section>
  );
}

/** Electron's Performance › Cache: the backend's translation cache, its size limit, Clear cache,
 * Open cache folder and the largest documents' caches, each with its own Clear. */
function CacheSection() {
  const stats = signal<CacheStats | null>(null);
  const busy = signal(false);
  const message = signal<string | null>(null);
  const failure = (error: unknown) =>
    message.set(
      error instanceof BackendError && error.status === 409
        ? st('cacheBusy')
        : error instanceof Error
          ? error.message
          : String(error),
    );
  const run = async (action: () => Promise<unknown>, done?: string) => {
    busy.set(true);
    message.set(null);
    try {
      await action();
      stats.set(await cacheStats());
      if (done) message.set(done);
    } catch (error) {
      failure(error);
    } finally {
      busy.set(false);
    }
  };
  void cacheStats().then(
    (value) => stats.set(value),
    () => message.set(st('cacheUnavailable')),
  );
  const usage = () => {
    const value = stats();
    if (!value) return '';
    return value.limitMB === null
      ? st('cacheUsage', { size: formatBytes(value.bytes) })
      : st('cacheUsageLimit', { size: formatBytes(value.bytes), limit: limitLabel(value.limitMB) });
  };
  const limit = () => stats()?.limitMB ?? general().cacheLimitMB;
  return (
    <Section title={st('cache')}>
      <Row label={st('cacheLimit')}>
        <PopUp
          testID="setting-cache-limit"
          label={st('cacheLimit')}
          width={160}
          value={String(limit())}
          items={CACHE_LIMITS.map((value) => ({ value: String(value), title: limitLabel(value) }))}
          onChange={(value) => {
            const limitMB = value === 'null' ? null : Number(value);
            setGeneral('cacheLimitMB', limitMB);
            void run(() => setCacheLimit(limitMB));
          }}
        />
      </Row>
      <View class="flex-row items-center" style={{ gap: 8 }}>
        <Text testID="cache-usage" class="flex-1" style={{ fontSize: 12, color: colors.secondary }}>
          {usage()}
        </Text>
        <Button
          testID="cache-clear"
          label={st('clearCache')}
          disabled={busy() || !stats()}
          onPress={() => void run(clearCache, st('cacheCleared'))}
        />
        <Button
          testID="cache-open-folder"
          label={st('openCacheFolder')}
          disabled={busy()}
          onPress={() =>
            void openPath(`${process.dataDir}/translations`).catch(() =>
              message.set(st('cacheFolderFailed')),
            )
          }
        />
      </View>
      <View style={{ gap: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: palette().border }}>
        <Text style={{ fontSize: 12, fontWeight: '500', color: colors.secondary }}>
          {st('documentCaches')}
        </Text>
        <If when={stats()?.documents?.length} else={<Muted>{st('noDocumentCaches')}</Muted>}>
          {(stats()?.documents ?? []).map((entry) => (
            <View class="flex-row items-center" style={{ gap: 8, minHeight: 28 }}>
              <View class="flex-1" style={{ gap: 2 }}>
                <Text class="truncate" style={{ fontSize: 13, color: colors.text }}>
                  {entry.name || `${st('cachedDocument')} ${entry.id.slice(0, 8)}`}
                </Text>
                <Text style={{ fontSize: 11, color: colors.secondary }}>
                  {(entry.versions ?? [])
                    .map((version) =>
                      [version.engine, version.language, version.service]
                        .filter(Boolean)
                        .join(' · '),
                    )
                    .join(' / ')}
                </Text>
              </View>
              <Text style={{ fontSize: 12, color: colors.secondary }}>
                {formatBytes(entry.bytes)}
              </Text>
              <Button
                testID={`cache-clear-${entry.id}`}
                label={st('clearDocumentCache')}
                disabled={busy()}
                onPress={() => void run(() => clearDocumentCache(entry.id))}
              />
            </View>
          ))}
        </If>
      </View>
      <If when={message()}>
        {(text) => (
          <Text
            testID="cache-message"
            role="status"
            style={{ fontSize: 12, color: colors.secondary }}
          >
            {text()}
          </Text>
        )}
      </If>
    </Section>
  );
}

/** Settings › Performance, as Electron lays it out: Effects, Resources (Reduce resource usage,
 * Reduce rendering frame rate in background) and Cache. */
export function PerformancePage() {
  return (
    <>
      <EffectsSection />
      <ResourcesSection />
      <CacheSection />
    </>
  );
}
