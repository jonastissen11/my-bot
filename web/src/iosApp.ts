import { api } from './api'

// Brücke zur nativen iPhone-App (Ordner ios/). Die App zeigt diese Oberfläche in einem eingebauten Browser und legt vor dem
// Laden window.mybotIos an. Nachrichten an die App gehen über window.webkit.messageHandlers.mybot, Antworten der App kommen als
// Ereignis „mybot-ios“ zurück. Im normalen Browser und in der Desktop-App gibt es nichts davon.

export type IosAppEvent =
  | { type: 'push-token'; token: string; environment: 'production' | 'sandbox' }
  | { type: 'push-denied' }
  | { type: 'push-error'; message: string }
  | { type: 'open-chat'; chatId: string }

export type IosAppMessage = { type: 'push-enable' } | { type: 'change-server' }

export const inIosApp = typeof window !== 'undefined' && !!window.mybotIos

export function postToApp(message: IosAppMessage): void {
  window.webkit?.messageHandlers?.mybot?.postMessage(message)
}

export function onAppEvent(callback: (event: IosAppEvent) => void): () => void {
  const listener = (e: Event) => callback((e as CustomEvent<IosAppEvent>).detail)
  window.addEventListener('mybot-ios', listener)
  return () => window.removeEventListener('mybot-ios', listener)
}

/** Meldet das Geräte-Kennzeichen der App beim Server an (bei jedem Start, Apple kann es ändern). */
export function registerPushToken(): void {
  const push = window.mybotIos?.push
  if (push) void api.apnsRegister(push.token, push.environment).catch(() => {})
}

/** Fragt die App nach der Erlaubnis für Hinweise und wartet auf ihre Antwort. */
export function requestPush(): Promise<IosAppEvent> {
  return new Promise((resolve) => {
    const off = onAppEvent((e) => {
      if (e.type === 'push-token' || e.type === 'push-denied' || e.type === 'push-error') {
        off()
        resolve(e)
      }
    })
    postToApp({ type: 'push-enable' })
  })
}
