import { useEffect, useLayoutEffect, useRef, useState } from 'react'

export interface MenuItem {
  label: string
  icon?: React.ReactNode
  danger?: boolean
  divider?: boolean
  onClick?: () => void
  submenu?: MenuItem[]
}

/** Schwebendes Menü an einer Bildschirmposition (Rechtsklick oder Button). Schließt bei Klick daneben oder Escape. */
export function ContextMenu(props: { x: number; y: number; items: MenuItem[]; onClose: () => void; header?: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x: props.x, y: props.y })
  const [open, setOpen] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({
      x: Math.max(8, Math.min(props.x, window.innerWidth - r.width - 8)),
      y: Math.max(8, Math.min(props.y, window.innerHeight - r.height - 8)),
    })
  }, [props.x, props.y])

  useEffect(() => {
    const close = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) props.onClose()
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose()
    // Verzögert registrieren, sonst schließt das Event, das das Menü geöffnet hat, es sofort wieder.
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', close)
      document.addEventListener('contextmenu', close)
    }, 0)
    document.addEventListener('keydown', esc)
    window.addEventListener('blur', props.onClose)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mousedown', close)
      document.removeEventListener('contextmenu', close)
      document.removeEventListener('keydown', esc)
      window.removeEventListener('blur', props.onClose)
    }
  }, [props.onClose])

  return (
    <div ref={ref} className="menu" style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      {props.header}
      {props.items.map((item, i) => (
        <div key={i}>
          {item.divider && <div className="menu-divider" />}
          <div className="menu-item-wrap" onMouseEnter={() => setOpen(item.submenu ? i : null)}>
            <button
              className={`menu-item ${item.danger ? 'danger' : ''}`}
              onClick={() => {
                if (item.submenu) return setOpen(i)
                props.onClose()
                item.onClick?.()
              }}
            >
              <span className="menu-icon">{item.icon}</span>
              <span className="grow">{item.label}</span>
              {item.submenu && <span className="muted">›</span>}
            </button>
            {item.submenu && open === i && (
              <div className="menu submenu">
                {item.submenu.map((sub, j) => (
                  <button
                    key={j}
                    className="menu-item"
                    onClick={() => {
                      props.onClose()
                      sub.onClick?.()
                    }}
                  >
                    <span className="menu-icon">{sub.icon}</span>
                    <span className="grow">{sub.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}
