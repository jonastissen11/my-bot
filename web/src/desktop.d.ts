/** Wird von der Desktop-App (preload.cjs) bereitgestellt; im normalen Browser nicht vorhanden. */
interface Window {
  mybotDesktop?: {
    isDesktop: true
    platform: string
    onOpenChat: (callback: (chatId: string) => void) => () => void
  }
}
