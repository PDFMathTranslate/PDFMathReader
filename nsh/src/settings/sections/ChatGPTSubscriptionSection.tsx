import { cleanup, openUrl, signal, Text, View } from 'nsh';
import {
  type ChatGPTAccount,
  type ChatGPTStatus,
  chatGPTCancel,
  chatGPTSelect,
  chatGPTSignIn,
  chatGPTSignOut,
  chatGPTStatus,
  errorMessage,
} from '../../backend';
import { localize } from '../../i18n/localize';
import { colors } from '../../shell/theme';
import { noteChatGPTStatus } from '../chatgpt';
import { Button, Muted, PopUp, Row } from '../controls';

const words = {
  en: {
    title: 'ChatGPT Subscription',
    signedIn: 'Signed in',
    signedOut: 'Not signed in',
    signedOutHint: 'Sign in to use ChatGPT Subscription as a translation service.',
    signedInHint: 'Choose ChatGPT Subscription in Translation Services.',
    signingIn:
      'Finish signing in in your default browser to use ChatGPT Subscription as a translation service.',
    continueWithChatGPT: 'Continue with ChatGPT',
    cancel: 'Cancel',
    account: 'Account',
    accountUnavailable: 'Account details are unavailable.',
    reauthorize: 'Reauthorize selected account',
    addAccount: 'Add account',
    signOut: 'Sign out',
    retry: 'Retry',
    usage: 'View ChatGPT usage',
    unavailable: 'ChatGPT Subscription is unavailable in this desktop app.',
    actionError: 'ChatGPT Subscription account action failed.',
  },
  zh: {
    title: 'ChatGPT 订阅',
    signedIn: '已登录',
    signedOut: '未登录',
    signedOutHint: '登录后，可选择 ChatGPT 订阅作为翻译服务。',
    signedInHint: '可在翻译服务中选择 ChatGPT 订阅。',
    signingIn: '请在默认浏览器中完成登录，随后可选择 ChatGPT 订阅作为翻译服务。',
    continueWithChatGPT: '继续使用 ChatGPT',
    cancel: '取消',
    account: '账户',
    accountUnavailable: '账户详情不可用。',
    reauthorize: '重新授权所选账户',
    addAccount: '添加账户',
    signOut: '退出登录',
    retry: '重试',
    usage: '查看 ChatGPT 用量',
    unavailable: '此桌面应用无法使用 ChatGPT 订阅。',
    actionError: 'ChatGPT 订阅账户操作失败。',
  },
};

const label = localize('settings/sections/ChatGPTSubscriptionSection', words.zh, words.en);

/** Electron's `USAGE_URL`. */
const USAGE_URL = 'https://chatgpt.com/settings/usage';

/** Electron's `accountLabel`: the e-mail and the client id's last eight characters. */
export function accountLabel(account: ChatGPTAccount): string {
  const id = account.clientId;
  const suffix = id.length > 8 ? `…${id.slice(-8)}` : id;
  return account.email ? `${account.email} · ${suffix}` : suffix || label().accountUnavailable;
}

/** How often the sign-in state is asked for while the browser is out. */
const POLL_MS = 1000;

/** Settings › Experimental › Providers › ChatGPT Subscription (Electron's
 * `ChatGPTSubscriptionSettings account-only`): sign in through the default browser, choose among
 * the accounts signed in, reauthorize, add an account, sign out. The backend keeps the account,
 * encrypted with a key the Keychain holds. */
export function ChatGPTSubscriptionSection() {
  const state = signal<ChatGPTStatus | null>(null);
  const loadError = signal('');
  const actionError = signal('');
  const busy = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  cleanup(() => {
    disposed = true;
    clearTimeout(timer);
  });

  const refresh = async () => {
    clearTimeout(timer);
    try {
      const next = await chatGPTStatus();
      if (disposed) return;
      state.set(next);
      noteChatGPTStatus(next);
      loadError.set('');
      if (next.pending) timer = setTimeout(() => void refresh(), POLL_MS);
      else if (next.lastError) actionError.set(next.lastError);
    } catch (error) {
      if (!disposed) loadError.set(errorMessage(error));
    }
  };
  void refresh();

  const act = async (action: () => Promise<ChatGPTStatus>) => {
    busy.set(true);
    actionError.set('');
    try {
      const next = await action();
      state.set(next);
      noteChatGPTStatus(next);
      if (next.lastError) actionError.set(next.lastError);
      return next;
    } catch (error) {
      actionError.set(errorMessage(error) || label().actionError);
      return null;
    } finally {
      busy.set(false);
    }
  };

  const signIn = async (clientId?: string) => {
    const next = await act(() => chatGPTSignIn(clientId));
    if (next?.url) await openUrl(next.url).catch(() => actionError.set(label().actionError));
    void refresh();
  };

  const signedIn = () => state()?.signedIn === true;
  const pending = () => state()?.pending === true;
  const accounts = () => state()?.accounts ?? [];
  const selected = () => state()?.activeClientId ?? accounts()[0]?.clientId ?? '';

  return (
    <View testID="chatgpt-subscription" style={{ gap: 8 }}>
      <Row label={label().title}>
        <Text
          testID="chatgpt-subscription-status"
          style={{ fontSize: 12, color: signedIn() ? colors.accent : colors.secondary }}
        >
          {signedIn() ? label().signedIn : label().signedOut}
        </Text>
      </Row>
      <View class="flex-row items-center" style={{ gap: 8 }}>
        <View class="flex-1">
          <Muted testID="chatgpt-subscription-guidance">
            {pending()
              ? label().signingIn
              : signedIn()
                ? label().signedInHint
                : label().signedOutHint}
          </Muted>
        </View>
        <If when={pending()}>
          <Button
            testID="chatgpt-subscription-cancel"
            label={label().cancel}
            onPress={() => void act(chatGPTCancel)}
          />
        </If>
      </View>
      <If when={loadError()}>
        <View class="flex-row items-center" style={{ gap: 8 }}>
          <Muted testID="chatgpt-subscription-error">{loadError()}</Muted>
          <Button
            testID="chatgpt-subscription-retry"
            label={label().retry}
            onPress={() => void refresh()}
          />
        </View>
      </If>
      <If when={signedIn() || accounts().length > 0}>
        <Row label={label().account}>
          <PopUp
            testID="chatgpt-subscription-account"
            label={label().account}
            value={selected()}
            width={260}
            items={accounts().map((account) => ({
              value: account.clientId,
              title: accountLabel(account),
            }))}
            onChange={(clientId) => void act(() => chatGPTSelect(clientId))}
          />
        </Row>
        <View class="flex-row flex-wrap" style={{ gap: 8 }}>
          <Button
            testID="chatgpt-subscription-reauthorize"
            label={label().reauthorize}
            disabled={busy() || pending() || !selected()}
            onPress={() => void signIn(selected())}
          />
          <Button
            testID="chatgpt-subscription-add"
            label={label().addAccount}
            disabled={busy() || pending()}
            onPress={() => void signIn('')}
          />
          <Button
            testID="chatgpt-subscription-sign-out"
            label={label().signOut}
            disabled={busy() || pending() || !signedIn() || !selected()}
            onPress={() => void act(() => chatGPTSignOut(selected()))}
          />
          <Button
            testID="chatgpt-subscription-usage"
            label={label().usage}
            onPress={() => void openUrl(USAGE_URL).catch(() => undefined)}
          />
        </View>
      </If>
      <If when={!signedIn() && !pending()}>
        <Button
          testID="chatgpt-subscription-sign-in"
          label={label().continueWithChatGPT}
          disabled={busy() || !!loadError()}
          onPress={() => void signIn(selected() || undefined)}
        />
      </If>
      <If when={actionError()}>
        <Muted testID="chatgpt-subscription-action-error">{actionError()}</Muted>
      </If>
    </View>
  );
}
