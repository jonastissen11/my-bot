import { api } from './api'

// Web Push der installierten Handy-App: Anmeldung beim Server und Auffrischen, wenn iOS eine Anmeldung verworfen hat.

const OFF_KEY = 'mybot.pushOff'

export const urlBase64ToBytes = (value: string): Uint8Array<ArrayBuffer> => {
  const raw = atob((value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined'

export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

/** Meldet dieses Gerät für Push an (bestehende Anmeldung wird weiterverwendet) und teilt es dem Server mit. */
export async function subscribePush(): Promise<void> {
  const reg = await navigator.serviceWorker.ready
  const { key } = await api.pushKey()
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(key) }))
  await api.pushSubscribe(sub.toJSON())
  try {
    localStorage.removeItem(OFF_KEY)
  } catch {}
}

export async function unsubscribePush(): Promise<void> {
  try {
    localStorage.setItem(OFF_KEY, '1')
  } catch {}
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription()
  if (sub) {
    await api.pushUnsubscribe(sub.endpoint).catch(() => {})
    await sub.unsubscribe().catch(() => {})
  }
}

/**
 * Beim Öffnen der Handy-App: Sind Hinweise erlaubt (und nicht abgeschaltet), die Anmeldung erneuern. iOS verwirft
 * Anmeldungen ab und zu still, dann kamen bisher keine Hinweise mehr, bis man sie in den Einstellungen neu aktivierte.
 */
export async function refreshPush(): Promise<void> {
  if (!supported() || !isStandalone() || Notification.permission !== 'granted') return
  try {
    if (localStorage.getItem(OFF_KEY) === '1') return
  } catch {}
  await subscribePush().catch(() => {})
}
