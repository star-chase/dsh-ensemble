/**
 * Shared client primitives: CompactCtx, Avatar, lightweight Markdown renderer, and SVG drag/curve helpers.
 */
import { createContext, useRef, useState } from 'react'
import { h } from '../h.js'
import { T } from '../i18n.js'
import { avUrl } from '../model.js'

export const CompactCtx = createContext(false)

export function Avatar({
  person,
  busy,
  size,
  onClick,
}: {
  person: any
  busy?: boolean
  size?: 'sm' | 'lg'
  onClick?: () => void
}) {
  const id = person && person.avatar
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const [hover, setHover] = useState(false)
  const [fails, setFails] = useState(0)
  const cls = `sw-av${size ? ` ${size}` : ''}${onClick ? ' click' : ''}`
  if (!id) {
    return (
      <span
        className={cls}
        onClick={onClick}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: size === 'lg' ? 22 : 14,
          color: 'var(--mu)',
        }}
      >
        {person && person.key === 'user' ? T('you') : '◎'}
      </span>
    )
  }
  const base = avUrl(id)
  const play = !reduce && fails < 2 && (busy || hover)
  return (
    <img
      className={cls}
      alt=""
      src={play ? base + (fails === 0 ? '.webp' : '.gif') : base}
      onError={() => setFails((n) => n + 1)}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    />
  )
}

export function inlineMd(s: string, k: string | number) {
  const out: any[] = []
  s.split(/(`[^`]+`|\*\*[^*]+\*\*)/).forEach((part, i) => {
    if (!part) return
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      out.push(<code key={`${k}-${i}`}>{part.slice(1, -1)}</code>)
    } else if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      out.push(<strong key={`${k}-${i}`}>{part.slice(2, -2)}</strong>)
    } else {
      out.push(part)
    }
  })
  return out
}

export function Md({ text, clampAt }: { text: string; clampAt?: number }) {
  const [open, setOpen] = useState(false)
  const lines = String(text || '').split('\n')
  const blocks: Array<{ ul?: string[]; p?: string }> = []
  let list: string[] | null = null
  lines.forEach((ln) => {
    if (/^\s*[-*] /.test(ln)) {
      if (!list) {
        list = []
        blocks.push({ ul: list })
      }
      list.push(ln.replace(/^\s*[-*] /, ''))
      return
    }
    list = null
    if (ln.trim() === '') return
    blocks.push({ p: ln })
  })
  const long = String(text || '').length > (clampAt || 280) || lines.length > 6
  const body = blocks.map((b, i) =>
    b.ul ? (
      <ul key={i}>
        {b.ul.map((x, j) => (
          <li key={j}>{inlineMd(x, `${i}-${j}`)}</li>
        ))}
      </ul>
    ) : (
      <p key={i}>{inlineMd(b.p || '', i)}</p>
    ),
  )
  return (
    <div>
      <div className={`sw-md${long && !open ? ' clamp' : ''}`}>{body}</div>
      {long && (
        <button type="button" className="sw-more" onClick={() => setOpen(!open)}>
          {open ? T('less') : T('more')}
        </button>
      )}
    </div>
  )
}

export function useDrag(storeKey: string) {
  const [off, setOff] = useState<Record<string, [number, number]>>(() => {
    try {
      return JSON.parse(localStorage.getItem(storeKey) || '{}') || {}
    } catch {
      return {}
    }
  })
  const svgRef = useRef<SVGSVGElement | null>(null)
  const drag = useRef<any>(null)
  const toSvg = (e: any): [number, number] => {
    const svg = svgRef.current
    if (!svg || !svg.getScreenCTM) return [e.clientX, e.clientY]
    const pt = svg.createSVGPoint()
    pt.x = e.clientX
    pt.y = e.clientY
    const ctm = svg.getScreenCTM()
    if (!ctm) return [e.clientX, e.clientY]
    const p = pt.matrixTransform(ctm.inverse())
    return [p.x, p.y]
  }
  const save = (o: Record<string, [number, number]>) => {
    try {
      localStorage.setItem(storeKey, JSON.stringify(o))
    } catch {
      /* ignore */
    }
  }
  const bind = (key: string, onClick?: () => void) => ({
    onPointerDown: (e: any) => {
      e.stopPropagation()
      const [x, y] = toSvg(e)
      drag.current = { key, x, y, base: off[key] || [0, 0], moved: false }
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        /* ignore */
      }
    },
    onPointerMove: (e: any) => {
      const d = drag.current
      if (!d || d.key !== key) return
      const [x, y] = toSvg(e)
      const dx = x - d.x
      const dy = y - d.y
      if (!d.moved && Math.hypot(dx, dy) < 4) return
      d.moved = true
      setOff((o) => ({ ...o, [key]: [d.base[0] + dx, d.base[1] + dy] }))
    },
    onPointerUp: (e: any) => {
      const d = drag.current
      drag.current = null
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        /* ignore */
      }
      if (!d) return
      if (d.moved) {
        setOff((o) => {
          save(o)
          return o
        })
      } else if (onClick) {
        onClick()
      }
    },
  })
  return {
    off,
    svgRef,
    bind,
    reset: () => {
      setOff({})
      save({})
    },
  }
}

export const curveOf = (a: [number, number], b: [number, number], lift: number): [number, number] => {
  const mx = (a[0] + b[0]) / 2
  const my = (a[1] + b[1]) / 2
  const cx = mx + (480 - mx) * 0.25
  const cy = my - lift - Math.hypot(a[0] - b[0], a[1] - b[1]) * 0.12
  return [cx, cy]
}

export const quad = (a: [number, number], c: [number, number], b: [number, number], t: number): [number, number] => [
  (1 - t) * (1 - t) * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0],
  (1 - t) * (1 - t) * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1],
]
