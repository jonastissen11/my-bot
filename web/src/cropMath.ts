// Rechnung für den Bildausschnitt (PhotoCrop): ohne React, damit sie sich testen lässt.

export const VIEW = 280 // Größe des Rahmens in Pixeln
export const OUT = 512 // Größe des fertigen Bilds

export interface Pos {
  zoom: number
  /** Verschiebung der Bildmitte gegenüber der Rahmenmitte, in Rahmen-Pixeln */
  x: number
  y: number
}

/** Hält das Bild so, dass der Rahmen immer ganz mit Bild gefüllt ist. */
export function clampPos(p: Pos, w: number, h: number): Pos {
  const base = VIEW / Math.min(w, h)
  const zoom = Math.min(Math.max(p.zoom, 1), 5)
  const maxX = Math.max(0, (w * base * zoom - VIEW) / 2)
  const maxY = Math.max(0, (h * base * zoom - VIEW) / 2)
  return { zoom, x: Math.min(maxX, Math.max(-maxX, p.x)), y: Math.min(maxY, Math.max(-maxY, p.y)) }
}

/** Welcher Teil des Originals im Rahmen liegt (Quelle in Original-Pixeln). */
export function cropRect(p: Pos, w: number, h: number): { sx: number; sy: number; side: number } {
  const scale = (VIEW / Math.min(w, h)) * p.zoom // Rahmen-Pixel je Original-Pixel
  const side = VIEW / scale
  return { sx: w / 2 - p.x / scale - side / 2, sy: h / 2 - p.y / scale - side / 2, side }
}
