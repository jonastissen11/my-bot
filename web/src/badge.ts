// Zahl am App-Symbol: ungelesene Chats. Am Handy (Web-App) über die Badging-API, in der Windows-/Mac-App über Electron.

export function setAppBadge(count: number): void {
  window.mybotDesktop?.setBadge?.(count)
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
  if (!nav.setAppBadge) return
  ;(count > 0 ? nav.setAppBadge(count) : (nav.clearAppBadge?.() ?? Promise.resolve())).catch(() => {})
}
