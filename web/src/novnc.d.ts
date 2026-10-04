declare module '@novnc/novnc' {
  export default class RFB {
    constructor(target: HTMLElement, url: string, options?: { credentials?: { password?: string } })
    scaleViewport: boolean
    viewOnly: boolean
    background: string
    focus(): void
    disconnect(): void
    addEventListener(type: string, listener: (e: any) => void): void
  }
}
