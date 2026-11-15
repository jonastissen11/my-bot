interface DeviceConfig {
  id: string
  enabled: boolean
  folders: string[]
}

/** Wird von der Desktop-App (preload.cjs) bereitgestellt; im normalen Browser nicht vorhanden. */
interface Window {
  mybotDesktop?: {
    isDesktop: true
    platform: string
    /** Erst ab Desktop-App 0.1.1 vorhanden. */
    setTitleBarColor?: (color: string) => void
    onOpenChat: (callback: (chatId: string) => void) => () => void
    /** Ab Desktop-App 0.2.0: Zahl am Symbol, Chat-Fenster, Schnelleingabe */
    setBadge?: (count: number) => void
    popOutChat?: (chatId: string, title: string) => void
    setOnTop?: (onTop: boolean) => void
    /** Ab Desktop-App mit „Dieser Rechner“: Bots dürfen freigegebene Ordner benutzen */
    device?: {
      get: () => Promise<DeviceConfig>
      setEnabled: (enabled: boolean) => Promise<DeviceConfig>
      addFolder: () => Promise<DeviceConfig>
      removeFolder: (folder: string) => Promise<DeviceConfig>
    }
    quick?: {
      takeFiles: () => Promise<{ name: string; mime: string; data: Uint8Array }[]>
      onFiles: (callback: (files: { name: string; mime: string; data: Uint8Array }[]) => void) => () => void
      close: () => void
      resize: (height: number) => void
      openChat: (chatId: string) => void
    }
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
