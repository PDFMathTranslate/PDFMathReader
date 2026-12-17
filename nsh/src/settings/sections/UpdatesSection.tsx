import { openUrl } from 'nsh';
import { localize } from '../../i18n/localize';
import { checkForUpdates, RELEASES_URL, updateState } from '../../updates/app-updates';
import { Button, Muted, Row, Toggle } from '../controls';
import { preferences, setPreference } from '../preferences';

const zh = {
  status: '更新状态',
  automatic: '自动检查并安装更新',
  automaticHint:
    '启动后 30 秒进行首次检查，之后每 6 小时检查一次。此平台不支持自动安装，请打开发布页面手动更新。',
  check: '检查更新',
  checking: '正在检查…',
  idle: '尚未检查',
  noRelease: '暂无可用版本。',
  upToDate: '已是最新版本。',
  latest: '最新',
  latestVersion: '最新版本 {version}。',
  available: '发现新版本 · {version}',
  retry: '重试',
  networkError: '无法检查更新。',
  rateLimitError: '更新服务请求过于频繁。',
  invalidReleaseError: '最新版本信息不可用。',
  release: '查看发布页面',
};

const en: typeof zh = {
  status: 'Update status',
  automatic: 'Automatically check and install updates',
  automaticHint:
    'Checks lazily 30 seconds after launch, then every 6 hours. Automatic installation is unavailable on this platform; open the release page to update manually.',
  check: 'Check for updates',
  checking: 'Checking…',
  idle: 'Not checked yet',
  noRelease: 'No releases available.',
  upToDate: 'You’re up to date.',
  latest: 'Latest',
  latestVersion: 'Latest version {version}.',
  available: 'Update available · {version}',
  retry: 'Retry',
  networkError: 'Couldn’t check for updates.',
  rateLimitError: 'The update service is rate limited.',
  invalidReleaseError: 'The latest release is unavailable.',
  release: 'View release',
};

/** This module's words in the interface language. */
const table = localize('settings/sections/UpdatesSection', zh, en);

const text = (key: keyof typeof zh, version = '') => table()[key].replace('{version}', version);

/** What the status says, as Electron's `statusText`. */
function statusText(): string {
  const state = updateState();
  switch (state.status) {
    case 'checking':
      return text('checking');
    case 'up-to-date':
      return `${text('upToDate')} ${text('latestVersion', state.latestVersion ?? '')}`;
    case 'available':
      return text('available', state.latestVersion ?? '');
    case 'no-release':
      return text('noRelease');
    case 'error':
      return text(
        state.error === 'rate-limit'
          ? 'rateLimitError'
          : state.error === 'invalid-release'
            ? 'invalidReleaseError'
            : 'networkError',
      );
    default:
      return text('idle');
  }
}

/** The action button's label, as Electron's `actionLabel` for a platform without installation:
 * View release for an available update, Latest when up to date, Retry after an error. */
function actionLabel(): string {
  const state = updateState();
  if (state.status === 'error') return text('retry');
  if (state.status === 'checking') return text('checking');
  if (state.status === 'up-to-date') return text('latest');
  if (state.status === 'available' && state.releaseUrl) return text('release');
  return text('check');
}

function performAction(): void {
  const state = updateState();
  if (state.status === 'available' && state.releaseUrl) {
    void openUrl(state.releaseUrl).catch(() => openUrl(RELEASES_URL).catch(() => undefined));
    return;
  }
  void checkForUpdates();
}

/** Electron's About › Updates (`AppUpdateStatus`): the update status with its action (check, view
 * the release, retry), Automatically check and install updates, and its hint. */
export function UpdateRows() {
  return (
    <>
      <Row label={text('status')}>
        <Button
          testID="app-update-action"
          label={actionLabel()}
          accessibilityLabel={statusText()}
          disabled={updateState().status === 'checking'}
          onPress={performAction}
        />
      </Row>
      <Muted testID="about-update-status">{statusText()}</Muted>
      <Row label={text('automatic')}>
        <Toggle
          testID="app-update-automatic"
          label={text('automatic')}
          checked={preferences().autoCheckUpdates}
          onChange={(checked) => setPreference('autoCheckUpdates', checked)}
        />
      </Row>
      <Muted>{text('automaticHint')}</Muted>
    </>
  );
}
