/** Wird von der Desktop-App (preload.cjs) bereitgestellt; im normalen Browser nicht vorhanden. */
interface Window {
  mybotDesktop?: {
    isDesktop: true
    platform: string
    /** Erst ab Desktop-App 0.1.1 vorhanden. */
    setTitleBarColor?: (color: string) => void
    onOpenChat: (callback: (chatId: string) => void) => () => void
  }
  /** Wird von der nativen iPhone-App (ios/) vor dem Laden angelegt, siehe iosApp.ts. */
  mybotIos?: {
    version: string
    /** Apple Push geht nur, wenn die App mit bezahltem Apple-Entwicklerkonto gebaut wurde. */
    pushAvailable?: boolean
    /** Geräte-Kennzeichen für Apple Push, sobald Hinweise erlaubt sind. */
    push?: { token: string; environment: 'production' | 'sandbox' }
  }
  webkit?: { messageHandlers?: { mybot?: { postMessage: (message: unknown) => void } } }
}
