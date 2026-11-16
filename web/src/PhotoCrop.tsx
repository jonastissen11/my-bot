import { useEffect, useRef, useState } from 'react'
import { clampPos, cropRect, OUT, type Pos, VIEW } from './cropMath'
import { Modal } from './Modals'

// Bildausschnitt wählen, wie bei Profilbildern üblich: Bild im runden Rahmen verschieben (ziehen) und zoomen
// (Regler, Mausrad oder zwei Finger), erst „Übernehmen“ speichert. Ergebnis: quadratisches PNG.

export function PhotoCrop(props: { file: File; onCancel: () => void; onDone: (image: Blob) => Promise<void> | void }) {
  const [img, setImg] = useState<ImageBitmap | null>(null)
  const [url, setUrl] = useState('')
  const [pos, setPos] = useState<Pos>({ zoom: 1, x: 0, y: 0 })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const drag = useRef<{ x: number; y: number; start: Pos } | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; zoom: number } | null>(null)

  useEffect(() => {
    let alive = true
    const u = URL.createObjectURL(props.file)
    setUrl(u)
    createImageBitmap(props.file)
      .then((b) => alive && setImg(b))
      .catch(() => alive && setError('Das ist kein Bild, das ich öffnen kann'))
    return () => {
      alive = false
      URL.revokeObjectURL(u)
    }
  }, [props.file])

  const set = (p: Pos) => img && setPos(clampPos(p, img.width, img.height))

  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: pos.zoom }
      drag.current = null
    } else drag.current = { x: e.clientX, y: e.clientY, start: pos }
  }
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()]
      set({ ...pos, zoom: (pinch.current.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.current.dist })
    } else if (drag.current) {
      const d = drag.current
      set({ ...d.start, x: d.start.x + e.clientX - d.x, y: d.start.y + e.clientY - d.y })
    }
  }
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
    drag.current = null
  }

  const save = async () => {
    if (!img) return
    setBusy(true)
    setError('')
    try {
      const { sx, sy, side } = cropRect(pos, img.width, img.height)
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = OUT
      canvas.getContext('2d')!.drawImage(img, sx, sy, side, side, 0, 0, OUT, OUT)
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
      if (!blob) throw new Error('Das Bild konnte nicht verarbeitet werden')
      await props.onDone(blob)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  const base = img ? VIEW / Math.min(img.width, img.height) : 1
  return (
    <Modal title="Bildausschnitt wählen" onClose={props.onCancel}>
      <p className="muted">Zum Verschieben ziehen, zum Vergrößern den Regler, das Mausrad oder zwei Finger nehmen.</p>
      <div
        className="crop-view"
        style={{ width: VIEW, height: VIEW }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onWheel={(e) => set({ ...pos, zoom: pos.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08) })}
      >
        {img && url && (
          <img
            src={url}
            alt=""
            draggable={false}
            style={{
              width: img.width * base * pos.zoom,
              height: img.height * base * pos.zoom,
              transform: `translate(calc(-50% + ${pos.x}px), calc(-50% + ${pos.y}px))`,
            }}
          />
        )}
        <span className="crop-ring" aria-hidden />
      </div>
      <input
        className="crop-zoom"
        type="range"
        min={1}
        max={5}
        step={0.01}
        value={pos.zoom}
        aria-label="Zoom"
        onChange={(e) => set({ ...pos, zoom: Number(e.target.value) })}
      />
      {error && <div className="banner">{error}</div>}
      <div className="actions">
        <span className="grow" />
        <button className="secondary" onClick={props.onCancel}>Abbrechen</button>
        <button disabled={!img || busy} onClick={save}>{busy ? 'Speichere …' : 'Übernehmen'}</button>
      </div>
    </Modal>
  )
}
