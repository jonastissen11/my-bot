/** Wird von der Desktop-App (preload.cjs) bereitgestellt; im normalen Browser nicht vorhanden. */
interface Window {
  mybotDesktop?: {
    isDesktop: true
    platform: string
    /** Erst ab Desktop-App 0.1.1 vorhanden. */
    setTitleBarColor?: (color: string) => void
    onOpenChat: (callback: (chatId: string) => void) => () => void
  }
}
