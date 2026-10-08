declare module '@novnc/novnc' {
  export default class RFB {
    constructor(target: HTMLElement, url: string, options?: { credentials?: { password?: string } })
    scaleViewport: boolean
    viewOnly: boolean
    background: string
    focus(): void
    /** Tastendruck (X11-Keysym, Taste wie bei KeyboardEvent.code); ohne `down` gedrückt und losgelassen. */
    sendKey(keysym: number, code: string | null, down?: boolean): void
    disconnect(): void
    addEventListener(type: string, listener: (e: any) => void): void
  }
}
