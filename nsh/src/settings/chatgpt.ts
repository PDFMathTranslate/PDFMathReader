import { effect, signal, untracked } from 'nsh';
import { backendState, type ChatGPTStatus, chatGPTStatus } from '../backend';
import { preferences, type Service, SUPPORTED_SERVICES } from './preferences';

/** The ChatGPT Subscription account in use, `null` while signed out or before the backend said. */
export const chatGPTAccount = signal<{ clientId: string } | null>(null);

/** Takes in a sign-in state the backend reported. */
export function noteChatGPTStatus(status: ChatGPTStatus): void {
  const clientId = status.signedIn === true ? (status.activeClientId ?? '') : null;
  if (clientId === (untracked(chatGPTAccount)?.clientId ?? null)) return;
  chatGPTAccount.set(clientId === null ? null : { clientId });
}

effect(() => {
  if (backendState().status !== 'ready') return;
  chatGPTStatus().then(noteChatGPTStatus, () => undefined);
});

/** Whether `service` can be chosen now: ChatGPT Subscription needs an account signed in and a
 * model, as Electron's `canUseSelectedService`. */
export function serviceSelectable(service: Service): boolean {
  if (service === 'chatgpt-subscription')
    return chatGPTAccount() !== null && preferences().chatGPTModel !== '';
  return SUPPORTED_SERVICES.includes(service);
}
