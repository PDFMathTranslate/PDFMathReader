import { openUrl, Text, View } from 'nsh';
import { shellInfo } from 'nsh/updater';
import { colors } from '../../shell/theme';
import { engineAvailability } from '../../translation/engines';
import { Button, Muted, Row, Section } from '../controls';
import { UpdateRows } from '../sections/UpdatesSection';
import { st } from '../strings';

/** The app's version, as nsh.json declares it (Electron reads `app.getVersion()`). */
export const APP_VERSION = '0.1.0';
const GITHUB = 'https://github.com/PDFMathTranslate/PDFMathReader';
const RELEASES = `${GITHUB}/releases`;

/** Electron's `shared/dependency-projects.mjs`, with the projects this build runs on. */
const DEPENDENCIES: [string, string][] = [
  ['PDFMathTranslate (Legacy)', 'https://github.com/PDFMathTranslate/PDFMathTranslate'],
  ['PDFMathTranslate Next', 'https://github.com/PDFMathTranslate-next/PDFMathTranslate-next'],
  ['zotero-pdf2zh', 'https://github.com/guaguastandup/zotero-pdf2zh.git'],
  ['BabelDOC', 'https://github.com/funstory-ai/BabelDOC'],
  ['PDF Inspector', 'https://github.com/firecrawl/pdf-inspector'],
  ['NSH', 'https://nsh.dev'],
  ['Express', 'https://github.com/expressjs/express'],
];

function Link(props: { testID: string; label: string; url: string; detail?: string }) {
  return (
    <View
      role="link"
      testID={props.testID}
      accessibilityLabel={props.label}
      onPress={() => void openUrl(props.url).catch(() => undefined)}
      class="flex-row items-center justify-between"
      style={{ minHeight: 26, gap: 12 }}
    >
      <Text style={{ fontSize: 13, color: colors.accent }}>{props.label}</Text>
      <If when={props.detail}>
        {(detail) => (
          <Text class="truncate" style={{ fontSize: 11, color: colors.secondary }}>
            {detail()}
          </Text>
        )}
      </If>
    </View>
  );
}

function runtimeVersion(): string {
  try {
    return shellInfo().nshVersion || '—';
  } catch {
    return '—';
  }
}

/** Settings › About as Electron shows it: Versions (the app, the runtime and the kernels, from
 * `AboutVersionInfo`), Updates (`AppUpdateStatus`: the release feed's status, Automatically
 * check for updates, and the releases page), About with the GitHub link, author and acknowledgements, and Dependencies. */
export function AboutPage() {
  const kernels = () =>
    Object.values(engineAvailability().engines).filter((engine) => engine?.available);
  return (
    <>
      <Section title={st('versions')}>
        <Row label={st('appVersion')}>
          <Text testID="about-app-version" style={{ fontSize: 13, color: colors.secondary }}>
            {APP_VERSION}
          </Text>
        </Row>
        <Row label={st('runtimeVersion')}>
          <Text style={{ fontSize: 13, color: colors.secondary }}>{runtimeVersion()}</Text>
        </Row>
        {kernels().map((engine) => (
          <Row label={engine!.label}>
            <Text style={{ fontSize: 13, color: colors.secondary }}>{engine!.version ?? '—'}</Text>
          </Row>
        ))}
        <If when={engineAvailability().uv?.version}>
          {(version) => (
            <Row label="uv">
              <Text style={{ fontSize: 13, color: colors.secondary }}>{version()}</Text>
            </Row>
          )}
        </If>
      </Section>
      <Section title={st('updates')}>
        <UpdateRows />
        <View class="flex-row justify-end">
          <Button
            testID="about-releases"
            label={st('releases')}
            onPress={() => void openUrl(RELEASES).catch(() => undefined)}
          />
        </View>
      </Section>
      <Section title={st('about')}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text }}>PDFMathReader</Text>
        <Link testID="about-github" label={st('github')} url={GITHUB} detail={st('githubLabel')} />
        <Muted>Rongxin</Muted>
        <Muted testID="about-acknowledgements">{st('acknowledgements')}</Muted>
      </Section>
      <Section title={st('dependencies')}>
        {DEPENDENCIES.map(([name, url]) => (
          <Link testID={`dependency-${name}`} label={name} url={url} detail={url} />
        ))}
      </Section>
    </>
  );
}
