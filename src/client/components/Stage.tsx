/**
 * Graph tab: replay toolbar, orchestra stage SVG (`Stage`, `Seat`, `FlyingNote`),
 * musical score timeline (`Staff`), and mention network (`Mentions`).
 */
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { h } from '../h.js'
import { srvText, T, tagLabel } from '../i18n.js'
import { avUrl, clip, dur, hhmmss, reducedMotion, replay } from '../model.js'
import { DagView } from './DagView.js'
import { Avatar, CompactCtx, curveOf, quad, useDrag } from './Shared.js'

const STG = {
  base: '#12141c',
  ink: '#ece8de',
  mu: '#9097a6',
  key: '#f1d9a0',
  ver: '#a8c8d8',
  bench: '#6b7183',
  done: '#86c79f',
  wait: '#d6cdb5',
  err: '#ee5d4a',
  idle: '#343848',
}
const ACCENTS = ['#d98a5b', '#8fbf9f', '#69aeb2', '#c7798a', '#b3b768']
const TONES = [...ACCENTS, STG.ver, STG.bench, STG.err, STG.key]
const TONE_VER = 5
const TONE_BENCH = 6
const TONE_ERR = 7
const TONE_KEY = 8
const TICK_COLOR: Record<string, string> = { ok: STG.done, bad: STG.err, acc: '#d9a95a', warn: '#e8894a' }
const easeIO = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * t)
const easeOut = (t: number) => 1 - (1 - t) ** 3
const seeded = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}
const hashStr = (s: string) => {
  let x = 0
  for (let i = 0; i < s.length; i += 1) x = (x * 31 + s.charCodeAt(i)) | 0
  return Math.abs(x)
}

const statusWord = (st: string) =>
  T(
    st === 'running'
      ? 'lg.running'
      : st === 'waiting'
        ? 'lg.waiting'
        : st === 'done'
          ? 'lg.done'
          : st === 'error'
            ? 'lg.error'
            : 'lg.idle',
  )

const TRAIL = 7

function FlyingNote({
  from,
  to,
  ctl,
  ms,
  color,
  still,
  delay,
}: {
  key?: string | number
  from: [number, number]
  to: [number, number]
  ctl: [number, number]
  ms: number
  color: string
  still: boolean
  delay: number
}) {
  const head = useRef<SVGTextElement | null>(null)
  const trail = useRef<Array<SVGCircleElement | null>>([])
  const burst = useRef<Array<SVGCircleElement | null>>([])

  useEffect(() => {
    const el = head.current
    if (!el) return undefined
    if (still) {
      const [x, y] = quad(from, ctl, to, 0.5)
      el.setAttribute('transform', `translate(${x},${y})`)
      return undefined
    }
    let raf = 0
    const t0 = performance.now() + (delay || 0)
    const BURST = 420
    const tick = (now: number) => {
      const lapse = now - t0
      if (lapse < 0) {
        raf = requestAnimationFrame(tick)
        return
      }
      const t = Math.min(1, lapse / ms)
      const [x, y] = quad(from, ctl, to, easeIO(t))
      const fade = t < 0.88 ? 1 : Math.max(0, (1 - t) / 0.12)
      el.setAttribute(
        'transform',
        `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${(Math.sin(t * 9) * 12).toFixed(0)})`,
      )
      el.setAttribute('opacity', String(fade))
      for (let i = 0; i < TRAIL; i += 1) {
        const c = trail.current[i]
        if (!c) continue
        const [tx, ty] = quad(from, ctl, to, easeIO(Math.max(0, t - (i + 1) * 0.045)))
        c.setAttribute('cx', tx.toFixed(1))
        c.setAttribute('cy', ty.toFixed(1))
        c.setAttribute('opacity', String(fade * (1 - i / TRAIL) * 0.55))
      }
      if (t < 1) {
        raf = requestAnimationFrame(tick)
        return
      }
      const p = Math.min(1, (lapse - ms) / BURST)
      burst.current.forEach((c, i) => {
        if (!c) return
        const a = (i / 6) * Math.PI * 2 + 0.4
        const rr = easeOut(p) * 17
        c.setAttribute('cx', (to[0] + Math.cos(a) * rr).toFixed(1))
        c.setAttribute('cy', (to[1] + Math.sin(a) * rr).toFixed(1))
        c.setAttribute('r', (2.2 - p * 1.4).toFixed(2))
        c.setAttribute('opacity', String((1 - p) * 0.9))
      })
      for (const c of trail.current) if (c) c.setAttribute('opacity', '0')
      el.setAttribute('opacity', '0')
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [from[0], from[1], to[0], to[1], ms, still, delay])

  return (
    <g data-note-group="1" style={{ pointerEvents: 'none' }}>
      {!still &&
        Array.from({ length: TRAIL }, (_, i) => (
          <circle
            key={`t${i}`}
            ref={(n) => {
              trail.current[i] = n
            }}
            r={3.6 - i * 0.35}
            fill={color}
            opacity={0}
            cx={from[0]}
            cy={from[1]}
          />
        ))}
      {!still &&
        Array.from({ length: 6 }, (_, i) => (
          <circle
            key={`b${i}`}
            ref={(n) => {
              burst.current[i] = n
            }}
            r={2}
            fill={color}
            opacity={0}
            cx={to[0]}
            cy={to[1]}
          />
        ))}
      <text
        ref={head}
        data-note="1"
        fontSize={22}
        fill={color}
        textAnchor="middle"
        style={{ filter: 'url(#sw-glow)' }}
        opacity={still ? 0.9 : 0}
      >
        ♪
      </text>
    </g>
  )
}

function Seat({
  k,
  seatId,
  x,
  y,
  rad,
  labelOn,
  compact,
  status,
  label,
  avatar,
  tone,
  dim,
  just,
  arrive,
  bind,
  reduce,
  ariaStatus,
  onTip,
  onLeave,
  tipAt,
}: any) {
  const prev = useRef(status)
  const [spark, setSpark] = useState(0)
  useEffect(() => {
    if (prev.current !== 'done' && status === 'done' && !reduce) setSpark((n) => n + 1)
    prev.current = status
  }, [status])

  const rr = rad + 4
  const circ = 2 * Math.PI * rr
  const col =
    status === 'running'
      ? tone
      : status === 'done'
        ? STG.done
        : status === 'waiting'
          ? STG.wait
          : status === 'error'
            ? STG.err
            : STG.idle
  const ringCls = `sw-prog${!reduce && status === 'running' ? ' sw-ring-run' : !reduce && status === 'waiting' ? ' sw-ring-wait' : ''}`
  const clipId = `sw-clip-${k.replace(/[^a-z0-9]/gi, '_')}`
  const sx = x + rad * 0.66
  const sy = y + rad * 0.52

  return (
    <g
      className="sw-seat"
      data-seat={seatId || k}
      data-status={status}
      tabIndex={0}
      role="button"
      aria-label={`${label}, ${ariaStatus}`}
      style={{ cursor: 'grab', touchAction: 'none', opacity: dim }}
      onPointerEnter={() => onTip(k, tipAt[0], tipAt[1])}
      onPointerLeave={onLeave}
      onFocus={() => onTip(k, tipAt[0], tipAt[1])}
      onBlur={onLeave}
      {...bind}
      onPointerDown={(e) => {
        onLeave()
        bind.onPointerDown(e)
      }}
    >
      {avatar && (
        <g style={{ pointerEvents: 'none' }} opacity={0.6}>
          <path d={`M${sx},${sy + 8} L${sx},${sy + 17}`} stroke="#4a4f60" strokeWidth={1.2} />
          <rect
            x={sx - 8}
            y={sy - 4}
            width={16}
            height={11}
            rx={1.5}
            fill="#1d202b"
            stroke="#444a5c"
            strokeWidth={0.8}
            transform={`rotate(-10 ${sx} ${sy})`}
          />
          {[0, 1, 2].map((i) => (
            <line
              key={i}
              x1={sx - 6}
              x2={sx + 6}
              y1={sy - 1.2 + i * 2.6}
              y2={sy - 1.2 + i * 2.6}
              stroke="#4b5164"
              strokeWidth={0.5}
              transform={`rotate(-10 ${sx} ${sy})`}
            />
          ))}
          {!reduce && (
            <rect
              className="sw-sweep"
              x={sx - 1.5}
              y={sy - 4}
              width={3}
              height={11}
              fill={STG.key}
              style={{ '--del': `${-(hashStr(k) % 9)}s` } as any}
              transform={`rotate(-10 ${sx} ${sy})`}
            />
          )}
        </g>
      )}
      <g className={status === 'error' && !reduce ? 'sw-ring-err' : undefined}>
        {(status === 'running' || just) && (
          <circle cx={x} cy={y} r={rr + 12} fill={col} opacity={0.05} style={{ pointerEvents: 'none' }} />
        )}
        {(status === 'running' || just) && (
          <circle cx={x} cy={y} r={rr + 6} fill={col} opacity={0.09} style={{ pointerEvents: 'none' }} />
        )}
        <circle cx={x} cy={y} r={rr} fill="none" stroke={STG.idle} strokeWidth={2} opacity={0.9} />
        <circle
          cx={x}
          cy={y}
          r={rr}
          fill="none"
          stroke={col}
          strokeWidth={2.6}
          strokeLinecap="round"
          transform={`rotate(-90 ${x} ${y})`}
          className={ringCls}
          strokeDasharray={status === 'waiting' ? '5 4' : String(circ.toFixed(1))}
          strokeDashoffset={
            status === 'done' || status === 'error' || status === 'waiting'
              ? 0
              : status === 'running'
                ? (circ * 0.16).toFixed(1)
                : circ.toFixed(1)
          }
        />
        <circle data-seat-body="1" cx={x} cy={y} r={rad} fill="#0d0f15" stroke="#232634" strokeWidth={1} />
        {avatar ? (
          <g style={{ pointerEvents: 'none' }}>
            <clipPath id={clipId}>
              <circle cx={x} cy={y} r={rad - 2} />
            </clipPath>
            <image
              href={avUrl(avatar) + (status === 'running' && !reduce ? '.webp' : '')}
              x={x - rad + 2}
              y={y - rad + 2}
              width={(rad - 2) * 2}
              height={(rad - 2) * 2}
              clipPath={`url(#${clipId})`}
            />
          </g>
        ) : (
          <text x={x} y={y + 5} textAnchor="middle" fill={STG.mu} fontSize={14} style={{ pointerEvents: 'none' }}>
            {k === 'user' ? T('you') : '◎'}
          </text>
        )}
        {just && (
          <circle
            cx={x}
            cy={y}
            r={rr + 3}
            fill="none"
            stroke={STG.key}
            strokeWidth={1.4}
            opacity={0.85}
            style={{ pointerEvents: 'none' }}
          />
        )}
        {arrive != null && !reduce && (
          <circle
            key={`f${arrive}`}
            className="sw-flash"
            cx={x}
            cy={y}
            r={rr}
            fill="none"
            stroke={STG.key}
            strokeWidth={2}
            style={{ animationDelay: `${arrive}ms`, pointerEvents: 'none' }}
          />
        )}
        {spark > 0 && !reduce && (
          <g key={`s${spark}`} style={{ pointerEvents: 'none' }}>
            {(
              [
                [0, -rr - 2, 1],
                [rr * 0.8, -rr * 0.7, 0.7],
                [-rr * 0.8, -rr * 0.7, 0.6],
              ] as Array<[number, number, number]>
            ).map(([dx, dy, s], i) => (
              <path
                key={i}
                className="sw-spark"
                d="M0,-5 L1.3,-1.3 L5,0 L1.3,1.3 L0,5 L-1.3,1.3 L-5,0 L-1.3,-1.3 Z"
                fill={STG.key}
                transform={`translate(${x + dx},${y + dy}) scale(${s})`}
                style={{ animationDelay: `${i * 90}ms` }}
              />
            ))}
          </g>
        )}
      </g>
      {labelOn !== false && (
        <text
          x={x}
          y={y + rad + (compact ? 13 : 15)}
          textAnchor="middle"
          fill={STG.ink}
          fontSize={compact ? 11.5 : 11}
          style={{
            pointerEvents: 'none',
            paintOrder: 'stroke',
            stroke: STG.base,
            strokeWidth: 3,
            strokeLinejoin: 'round',
          }}
        >
          {label}
        </text>
      )}
      <circle
        className="sw-focus"
        cx={x}
        cy={y}
        r={rr + 6}
        fill="none"
        stroke="var(--acc)"
        strokeWidth={1.6}
        strokeDasharray="2 3"
        style={{ pointerEvents: 'none' }}
      />
    </g>
  )
}

function Stage({ model, rp, cur, lastPost, go, speed, sessionId }: any) {
  const { threads, people, members } = model
  const compact = useContext(CompactCtx)
  const W = compact ? 480 : 960
  const H = compact ? 560 : 548
  const cx = W / 2
  const cyB = compact ? 450 : 424
  const Rx = compact ? 170 : 372
  const Ry = compact ? 330 : 292
  const reduce = reducedMotion()
  const dg = useDrag(`dsh-ensemble:stage:${sessionId}${compact ? ':c' : ''}`)
  const [tip, setTip] = useState<{ k: string; px: number; py: number; w: number } | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const parRaf = useRef(0)

  useEffect(() => {
    const el = wrapRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return undefined
    const io = new IntersectionObserver(([en]) => {
      el.classList.toggle('sw-paused', !en.isIntersecting)
    })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  const keyset = new Set<string>(members.map((m: any) => m.key))
  const verifyThreads = threads.filter((t: any) => t.kind === 'verify')
  const verifierKeys = new Set<string>(verifyThreads.map((t: any) => t.members[0]).filter((k: string) => keyset.has(k)))
  const seated = new Set<string>()
  const sections: any[] = []
  for (const t of threads.filter((x: any) => x.kind === 'work')) {
    const w = t.members[0]
    if (!keyset.has(w)) continue
    const own = sections.find((s) => s.seats.includes(w))
    if (own) {
      own.tids.push(t.id)
      continue
    }
    seated.add(w)
    sections.push({ id: t.id, label: t.title, tids: [t.id], seats: [w], kind: 'work' })
  }
  const vseats = [...verifierKeys].filter((k) => !seated.has(k))
  for (const k of vseats) seated.add(k)
  if (vseats.length) {
    sections.push({
      id: 'verify',
      label: T('stage.verify'),
      tids: verifyThreads.map((t: any) => t.id),
      seats: vseats,
      kind: 'verify',
    })
  }
  const bench = members.filter((m: any) => !seated.has(m.key)).map((m: any) => m.key)
  if (bench.length) sections.push({ id: 'bench', label: T('stage.bench'), tids: [], seats: bench, kind: 'bench' })
  let wi = 0
  sections.forEach((s) => {
    s.tone = s.kind === 'verify' ? TONE_VER : s.kind === 'bench' ? TONE_BENCH : wi++ % ACCENTS.length
  })

  const nSeats = sections.reduce((n, s) => n + s.seats.length, 0)
  const GAP = 0.8
  const units = Math.max(1, nSeats + Math.max(0, sections.length - 1) * GAP)
  const a0 = Math.PI * 1.045
  const span = Math.PI * 0.91
  const per = span / units
  const dense = nSeats > 7
  const r0 = (nSeats > 9 ? 19 : nSeats > 5 ? 22 : 25) * (compact ? 0.74 : 1)
  let u = 0
  const pos: Record<string, [number, number]> = {}
  const seatInfo: any[] = []
  sections.forEach((s, si) => {
    const start = u
    s.seats.forEach((k: string) => {
      const a = a0 + (u + 0.5) * per
      const inner = dense && seatInfo.length % 2 === 1 ? 0.84 : 1
      const x = cx + Rx * inner * Math.cos(a)
      const y = cyB + Ry * inner * Math.sin(a)
      pos[k] = [x, y]
      seatInfo.push({ k, x, y, a, s })
      u += 1
    })
    s.a1 = a0 + start * per
    s.a2 = a0 + u * per
    s.mid = (s.a1 + s.a2) / 2
    if (si < sections.length - 1) u += GAP
  })
  pos.dispatcher = [cx, cyB + 6]
  pos.user = [62, H - 44]
  pos.monitor = [W - 62, H - 44]

  const at = (k: string): [number, number] | null => {
    const p = pos[k]
    if (!p) return null
    const o = dg.off[k] || [0, 0]
    return [p[0] + o[0], p[1] + o[1]]
  }
  const prog = (tids: string[]) =>
    tids.reduce(
      (a, id) => {
        const p = rp.prog.get(id) || { k: 0, n: 1 }
        return [a[0] + p.k, a[1] + p.n]
      },
      [0, 0],
    )
  const failing = (tids: string[]) =>
    tids.some((id) => {
      const t = threads.find((x: any) => x.id === id)
      const s = rp.st.get(t && t.kind === 'verify' ? t.writerId : id)
      return s && s.fail
    })
  const statusOf = (k: string, s: any) => {
    if (!s || s.kind === 'bench') return rp.waiting.has(k) ? 'running' : 'idle'
    const [kk, nn] = prog(s.tids)
    if (s.kind === 'verify') {
      if (failing(s.tids)) return 'error'
      if (rp.waiting.has(k)) return 'running'
      return nn > 0 && kk >= nn ? 'done' : 'idle'
    }
    if (failing(s.tids)) return 'error'
    if (rp.waiting.has(k)) return 'running'
    const t = threads.find((x: any) => x.id === s.tids[0])
    const st = rp.st.get(s.tids[0])
    if (st && st.reported && t && t.hasVerify && !st.verified) return 'waiting'
    return kk >= nn && nn > 0 ? 'done' : 'idle'
  }
  const sectionStatus = (s: any) => {
    const sts = s.seats.map((k: string) => statusOf(k, s))
    if (sts.includes('error')) return 'error'
    if (sts.includes('running')) return 'running'
    if (sts.includes('waiting')) return 'waiting'
    if (s.kind === 'bench') return 'idle'
    return sts.every((x: string) => x === 'done') ? 'done' : 'idle'
  }

  const work = threads.filter((t: any) => t.kind === 'work')
  const doneN = work.filter((t: any) => {
    const p = rp.prog.get(t.id)
    return p && p.k >= p.n && !rp.st.get(t.id).fail
  }).length
  const dStatus = [...rp.waiting.keys()].length ? 'running' : work.length && doneN === work.length ? 'done' : 'idle'
  const just = new Set<string>(lastPost ? [lastPost.from, ...lastPost.to] : [])
  const recipients = new Set<string>(lastPost ? lastPost.to : [])
  const edges = new Map<string, number>()
  for (const p of model.posts.slice(0, cur)) {
    for (const t of p.to) {
      const k = `${p.from}>${t}`
      edges.set(k, (edges.get(k) || 0) + 1)
    }
  }
  const lastKeys = lastPost ? lastPost.to.map((t: string) => `${lastPost.from}>${t}`) : []
  const hov = tip && tip.k
  const arc = (rad: number, s: any) => {
    const pts: string[] = []
    for (let a = s.a1 + per * 0.06; a <= s.a2 - per * 0.06 + 1e-6; a += 0.03) {
      pts.push(`${(cx + Rx * rad * Math.cos(a)).toFixed(1)},${(cyB + Ry * rad * Math.sin(a)).toFixed(1)}`)
    }
    return pts.length > 1 ? `M${pts.join('L')}` : ''
  }
  const used = (k: string) =>
    k === 'user' || (k === 'monitor' && model.posts.slice(0, cur).some((p: any) => p.from === 'monitor'))
  const flights = lastPost
    ? lastPost.to
        .map((t: string) => ({ a: at(lastPost.from), b: at(t), k: `${lastPost.from}>${t}` }))
        .filter((f: any) => f.a && f.b)
    : []
  const ms = Math.max(350, Math.min(1000, 850 / speed))
  const stag = Math.min(90, 260 / Math.max(1, speed))
  const tagTone =
    lastPost && (lastPost.tag === '未通过' || lastPost.tag === '验收问题')
      ? '#ff9a8a'
      : lastPost && (lastPost.tag === '通过' || lastPost.tag === '完成')
        ? '#b6f0cc'
        : STG.key
  const stageY0 = cyB - Ry
  const depthOf = (y: number) => Math.max(0, Math.min(1, (y - stageY0) / (Ry + 40)))
  const seatNodes = seatInfo
    .map((x) => ({ ...x, st: statusOf(x.k, x.s), p: at(x.k) as [number, number] }))
    .sort((p, q) => p.p[1] - q.p[1])
  const beamOf = (n: any) =>
    n.st === 'running' ? 1 : n.st === 'error' ? 1 : recipients.has(n.k) ? 0.85 : n.st === 'waiting' ? 0.4 : 0

  const showTip = (k: string, x: number, y: number) => {
    const svg = dg.svgRef.current
    const wrap = wrapRef.current
    if (!svg || !wrap || !svg.getScreenCTM) return
    const m = svg.getScreenCTM()
    if (!m) return
    const wr = wrap.getBoundingClientRect()
    setTip({ k, px: x * m.a + m.e - wr.left, py: y * m.d + m.f - wr.top, w: wr.width })
  }
  const onMove = (e: any) => {
    if (reduce || e.buttons) return
    const svg = dg.svgRef.current
    if (!svg) return
    const rc = svg.getBoundingClientRect()
    const nx = ((e.clientX - rc.left) / rc.width - 0.5) * 2
    const ny = ((e.clientY - rc.top) / rc.height - 0.5) * 2
    cancelAnimationFrame(parRaf.current)
    parRaf.current = requestAnimationFrame(() => {
      svg.style.setProperty('--px', nx.toFixed(3))
      svg.style.setProperty('--py', ny.toFixed(3))
    })
  }
  const onOut = () => {
    const svg = dg.svgRef.current
    cancelAnimationFrame(parRaf.current)
    if (svg) {
      svg.style.setProperty('--px', '0')
      svg.style.setProperty('--py', '0')
    }
  }
  const seatFor = (
    k: string,
    x: number,
    y: number,
    rad: number,
    status: string,
    label: string,
    avatar: string | null,
    tone: string,
    depth?: number,
  ) => {
    const m = people.get(k)
    const sid = m && m.session
    const related = !hov || hov === k || edges.has(`${hov}>${k}`) || edges.has(`${k}>${hov}`)
    return (
      <Seat
        key={k}
        k={k}
        seatId={k.startsWith('m:') && m ? m.name : k}
        x={x}
        y={y}
        rad={rad}
        status={status}
        label={label}
        avatar={avatar}
        tone={tone}
        dim={related ? 0.78 + 0.22 * (depth == null ? 1 : depth) : 0.45}
        labelOn={
          !compact ||
          status === 'running' ||
          status === 'error' ||
          just.has(k) ||
          hov === k ||
          k === 'dispatcher' ||
          k === 'user'
        }
        compact={compact}
        just={just.has(k)}
        arrive={recipients.has(k) ? Math.round(ms * 0.9 + Math.max(0, lastPost.to.indexOf(k)) * stag) : null}
        reduce={reduce}
        ariaStatus={statusWord(status)}
        bind={dg.bind(k, () => sid && go.open(sid))}
        onTip={showTip}
        onLeave={() => setTip(null)}
        tipAt={[x, y - rad - 6]}
      />
    )
  }

  const keyBoost = dStatus === 'running' ? 1 : 0.72
  const dust: any[] = []
  if (!reduce) {
    for (let i = 0; i < 14; i += 1) {
      dust.push({
        x: cx - 70 + seeded(i + 1) * 140,
        y: 70 + seeded(i + 40) * (cyB - 20),
        c: STG.key,
        d: seeded(i + 80) * 14 - 7,
        dur: 7 + seeded(i + 120) * 5,
        del: -seeded(i + 160) * 10,
        r: 0.8 + seeded(i + 200) * 0.9,
      })
    }
    seatNodes
      .filter((n) => n.st === 'running')
      .slice(0, 7)
      .forEach((n, j) => {
        for (let i = 0; i < 3; i += 1) {
          dust.push({
            x: n.p[0] - 18 + seeded(j * 7 + i + 300) * 36,
            y: n.p[1] - 70 + seeded(j * 7 + i + 340) * 90,
            c: TONES[n.s.tone],
            d: seeded(j * 7 + i + 380) * 10 - 5,
            dur: 6 + seeded(j * 7 + i + 420) * 4,
            del: -seeded(j * 7 + i + 460) * 8,
            r: 0.8 + seeded(j * 7 + i + 500) * 0.8,
          })
        }
      })
  }

  const userAt = at('user')!
  const monAt = at('monitor')!
  const dispAt = at('dispatcher')!
  const dispOff = dg.off.dispatcher

  const svg = (
    <svg
      ref={dg.svgRef}
      className="sw-gsvg"
      viewBox={`0 0 ${W} ${H}`}
      data-sw="stage"
      role="img"
      aria-label={T('stage.aria')}
      style={{ touchAction: 'none' }}
      onPointerMove={onMove}
      onPointerLeave={onOut}
    >
      <defs>
        <filter id="sw-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation={3} result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <radialGradient id="sw-floor" cx="50%" cy="55%" r="55%">
          <stop offset="0%" stopColor="#2b2619" stopOpacity={0.95} />
          <stop offset="55%" stopColor="#1a1c25" stopOpacity={0.9} />
          <stop offset="100%" stopColor={STG.base} stopOpacity={0} />
        </radialGradient>
        <radialGradient id="sw-vig" cx="50%" cy="58%" r="75%">
          <stop offset="60%" stopColor={STG.base} stopOpacity={0} />
          <stop offset="100%" stopColor="#0a0b10" stopOpacity={0.85} />
        </radialGradient>
        {TONES.map((c, i) => (
          <linearGradient key={`b${i}`} id={`sw-b${i}`} x1={0} y1={0} x2={0} y2={1}>
            <stop offset="0%" stopColor={c} stopOpacity={0} />
            <stop offset="100%" stopColor={c} stopOpacity={i === TONE_KEY ? 0.2 : 0.2} />
          </linearGradient>
        ))}
        {TONES.map((c, i) => (
          <radialGradient key={`p${i}`} id={`sw-p${i}`}>
            <stop offset="0%" stopColor={c} stopOpacity={0.34} />
            <stop offset="100%" stopColor={c} stopOpacity={0} />
          </radialGradient>
        ))}
      </defs>

      <g className="sw-par1">
        <rect x={-20} y={-20} width={W + 40} height={H + 40} fill={STG.base} />
        <ellipse cx={cx} cy={cyB + 24} rx={Rx + 90} ry={Ry + 50} fill="url(#sw-floor)" />
        <ellipse
          cx={cx}
          cy={cyB + 20}
          rx={Rx + 70}
          ry={Ry + 36}
          fill="none"
          stroke="#262a37"
          strokeWidth={1.2}
          strokeDasharray="2 7"
        />
      </g>
      <rect x={0} y={0} width={W} height={H} fill="url(#sw-vig)" style={{ pointerEvents: 'none' }} />

      {[...edges.entries()].map(([k, c]) => {
        const [fa, fb] = k.split('>')
        const a = at(fa)
        const b = at(fb)
        if (!a || !b) return null
        const ctl = curveOf(a, b, 36)
        const hot = lastKeys.includes(k)
        const rel = hov && (fa === hov || fb === hov)
        const dx = b[0] - a[0]
        const dy = b[1] - a[1]
        const len = Math.hypot(dx, dy) || 1
        const nx = -dy / len
        const ny = dx / len
        const lines = hot || rel ? [-2, -1, 0, 1, 2] : [-1, 0, 1]
        return (
          <g key={k} data-staff={k} opacity={hot || rel ? 1 : hov ? 0.1 : Math.min(0.55, 0.16 + c * 0.05)}>
            {lines.map((i) => (
              <path
                key={i}
                d={`M${(a[0] + nx * i * 2.6).toFixed(1)},${(a[1] + ny * i * 2.6).toFixed(1)} Q${(ctl[0] + nx * i * 2.6).toFixed(1)},${(ctl[1] + ny * i * 2.6).toFixed(1)} ${(b[0] + nx * i * 2.6).toFixed(1)},${(b[1] + ny * i * 2.6).toFixed(1)}`}
                fill="none"
                stroke={hot || rel ? STG.key : '#5b6075'}
                strokeWidth={hot || rel ? 1.1 : 0.8}
              />
            ))}
          </g>
        )
      })}

      <g className="sw-par2" style={{ pointerEvents: 'none' }}>
        <g style={{ opacity: keyBoost, transition: 'opacity .6s' }}>
          <g className={reduce ? undefined : 'sw-keylight'}>
            <path
              d={`M${cx - 16},-10 L${cx + 16},-10 L${cx + 128},${cyB + 70} L${cx - 128},${cyB + 70} Z`}
              fill={`url(#sw-b${TONE_KEY})`}
            />
            <ellipse cx={cx} cy={cyB + 78} rx={160} ry={26} fill={`url(#sw-p${TONE_KEY})`} />
          </g>
        </g>
        {seatNodes.map((n) => {
          const bo = beamOf(n)
          const rad = r0 * (0.88 + 0.12 * depthOf(n.p[1]))
          const wdt = rad * 1.9
          const ti = n.st === 'error' ? TONE_ERR : n.s.tone
          return (
            <g key={n.k} className="sw-beam" data-beam={n.k} style={{ opacity: bo }}>
              <path
                d={`M${n.p[0] - 4},${n.p[1] - rad - 175} L${n.p[0] + 4},${n.p[1] - rad - 175} L${n.p[0] + wdt},${n.p[1] + rad + 10} L${n.p[0] - wdt},${n.p[1] + rad + 10} Z`}
                fill={`url(#sw-b${ti})`}
              />
              <ellipse cx={n.p[0]} cy={n.p[1] + rad + 10} rx={wdt * 0.95} ry={7} fill={`url(#sw-p${ti})`} />
            </g>
          )
        })}
        {dust.map((p, i) => (
          <circle
            key={`d${i}`}
            className="sw-dust"
            cx={p.x.toFixed(1)}
            cy={p.y.toFixed(1)}
            r={p.r.toFixed(2)}
            fill={p.c}
            style={
              { '--dx': `${p.d.toFixed(1)}px`, '--dur': `${p.dur.toFixed(1)}s`, '--del': `${p.del.toFixed(1)}s` } as any
            }
          />
        ))}
      </g>

      {sections.map((s) => {
        const [kk, nn] = prog(s.tids)
        const st = sectionStatus(s)
        const tone = TONES[s.tone]
        const lp = [cx + Rx * 1.19 * Math.cos(s.mid), cyB + Ry * 1.19 * Math.sin(s.mid)]
        const below = Math.sin(s.mid) > -0.35
        const lab =
          s.kind === 'verify'
            ? T('stage.verify')
            : s.kind === 'bench'
              ? T('stage.bench')
              : s.tids.length > 1
                ? T('stage.more', { label: clip(s.label, compact ? 9 : 11), n: s.tids.length })
                : clip(s.label, compact ? 9 : 11)
        const arcCol = st === 'done' ? STG.done : st === 'error' ? STG.err : st === 'waiting' ? STG.wait : tone
        const halo = { paintOrder: 'stroke', stroke: STG.base, strokeWidth: 3, strokeLinejoin: 'round' } as any
        return (
          <g key={s.id} data-section={s.id} data-status={st} className="sw-sec">
            <path
              d={arc(1.13, s)}
              fill="none"
              stroke={arcCol}
              strokeWidth={3}
              strokeLinecap="round"
              opacity={st === 'idle' ? 0.4 : 0.9}
              strokeDasharray={st === 'waiting' ? '7 6' : undefined}
            />
            <text
              x={lp[0]}
              y={lp[1] + (below ? 12 : 0)}
              textAnchor="middle"
              fill={STG.ink}
              fontSize={compact ? 12 : 11.5}
              fontWeight={600}
              style={halo}
            >
              {lab}
            </text>
            {s.kind !== 'bench' && (
              <line
                x1={lp[0] - 8}
                x2={lp[0] + 8}
                y1={lp[1] + (below ? 17 : 5)}
                y2={lp[1] + (below ? 17 : 5)}
                stroke={tone}
                strokeWidth={1.5}
                strokeLinecap="round"
                opacity={0.8}
              />
            )}
            {s.kind !== 'bench' && (
              <text
                x={lp[0]}
                y={lp[1] + (below ? 29 : 17)}
                textAnchor="middle"
                fill={st === 'done' ? STG.done : STG.mu}
                fontSize={11}
                style={{ ...halo, fontVariantNumeric: 'tabular-nums' }}
              >
                {kk}/{nn}
              </text>
            )}
          </g>
        )
      })}

      <g className="sw-par3">
        {seatNodes.map((n) => {
          const m = people.get(n.k)
          const dp = depthOf(n.p[1])
          return seatFor(
            n.k,
            n.p[0],
            n.p[1],
            r0 * (0.88 + 0.12 * dp),
            n.st,
            `@${m ? m.name : n.k}`,
            m && m.avatar,
            TONES[n.s.tone],
            dp,
          )
        })}
        {seatFor('user', userAt[0], userAt[1], 18, 'idle', T('you'), null, STG.bench)}
        {used('monitor') && seatFor('monitor', monAt[0], monAt[1], 16, 'idle', T('monitor'), null, STG.bench)}
      </g>

      <g data-podium="dispatcher" data-status={dStatus}>
        <rect
          x={cx - 74}
          y={cyB + 52 + (dispOff ? dispOff[1] : 0)}
          width={148}
          height={34}
          rx={6}
          fill="#1c1a17"
          stroke="#6a5a38"
          transform={dispOff ? `translate(${dispOff[0]},0)` : undefined}
        />
        <line
          x1={cx - 66}
          x2={cx + 66}
          y1={cyB + 53.5 + (dispOff ? dispOff[1] : 0)}
          y2={cyB + 53.5 + (dispOff ? dispOff[1] : 0)}
          stroke={STG.key}
          strokeWidth={1}
          opacity={0.55}
          transform={dispOff ? `translate(${dispOff[0]},0)` : undefined}
        />
        <text
          x={cx + (dispOff ? dispOff[0] : 0)}
          y={cyB + 74 + (dispOff ? dispOff[1] : 0)}
          textAnchor="middle"
          fill={dStatus === 'done' ? STG.done : STG.ink}
          fontSize={12}
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {T('stage.podium', { a: doneN, b: work.length })}
        </text>
      </g>

      {seatFor('dispatcher', dispAt[0], dispAt[1], 33, dStatus, '', 'baton', STG.key)}

      {flights.map((f: any, i: number) => (
        <FlyingNote
          key={`n${cur}-${i}`}
          from={f.a}
          to={f.b}
          ctl={curveOf(f.a, f.b, 36)}
          ms={Math.round(ms * (1 + (seeded(cur * 3 + i) - 0.5) * 0.16))}
          delay={i * stag}
          color={tagTone}
          still={reduce}
        />
      ))}
    </svg>
  )

  const tm = tip && people.get(tip.k)
  const tseat = tip && seatNodes.find((n) => n.k === tip.k)
  const tstat = tip ? (tip.k === 'dispatcher' ? dStatus : tseat ? tseat.st : 'idle') : 'idle'
  const tprog = tseat && tseat.s.kind !== 'bench' ? prog(tseat.s.tids) : null
  const tlast = tip && model.latestBy.get(tip.k)
  const card = tip && tm && (
    <div
      className={`sw-tip${tip.py < 190 ? ' below' : ''}`}
      role="tooltip"
      data-sw="tip"
      style={{ left: Math.max(120, Math.min(tip.w - 120, tip.px)), top: tip.py }}
    >
      <div className="sw-row">
        <Avatar person={tm} size="sm" />
        <div className="sw-grow">
          <div className="nm">@{tm.name}</div>
          <div className="rl">{clip(tm.role, 52)}</div>
        </div>
      </div>
      <div className="sw-sub" style={{ marginTop: 5 }}>
        {statusWord(tstat) + (tprog ? ` · ${tprog[0]}/${tprog[1]}` : '') + (tm.model ? ` · ${tm.model}` : '')}
      </div>
      <div className="sw-sub">
        {T('tip.last') + (tlast ? `#${tlast.n} ${clip(srvText(tlast.text).replace(/[*`]/g, ''), 84)}` : T('ov.silent'))}
      </div>
      {tm.session && (
        <div className="sw-sub" style={{ color: 'var(--acc)' }}>
          {T('tip.open')}
        </div>
      )}
    </div>
  )

  return (
    <div ref={wrapRef} className="sw-stagewrap" data-sw="stagewrap">
      {svg}
      {card}
    </div>
  )
}

function Staff({ posts, cur, total, onSeek, real, people }: any) {
  const compact = useContext(CompactCtx)
  const W = compact ? 480 : 960
  const x0 = compact ? 30 : 40
  const x1 = compact ? 452 : 920
  const y0 = 26
  const gap = 9
  const t0 = total ? new Date(posts[0].at).getTime() : 0
  const tN = total ? new Date(posts[total - 1].at).getTime() : 0
  const xOf = (i: number) =>
    real && tN > t0
      ? x0 + ((new Date(posts[i].at).getTime() - t0) / (tN - t0)) * (x1 - x0)
      : x0 + (total <= 1 ? 0 : i / (total - 1)) * (x1 - x0)
  const px = cur <= 0 ? x0 - 14 : cur >= total ? x1 + 14 : (xOf(cur - 1) + xOf(Math.min(total - 1, cur))) / 2
  const lane = (p: any) => {
    const m = people.get(p.from)
    if (p.from === 'dispatcher') return 2
    if (p.from === 'user') return 0
    if (p.from === 'monitor') return 4
    const n = m ? m.name.length + m.name.charCodeAt(0) : 1
    return 1 + (n % 4)
  }
  const svgRef = useRef<SVGSVGElement | null>(null)
  const down = useRef(false)
  const seek = (e: any) => {
    const svg = svgRef.current
    if (!svg) return
    const r = svg.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * W
    if (real && tN > t0) {
      const target = t0 + ((x - x0) / (x1 - x0)) * (tN - t0)
      let n = 0
      while (n < total && new Date(posts[n].at).getTime() <= target) n += 1
      onSeek(n)
    } else {
      onSeek(
        Math.round(Math.max(0, Math.min(1, (x - x0) / (x1 - x0))) * (total <= 1 ? 0 : total - 1)) + (total ? 1 : 0),
      )
    }
  }
  const bars: number[] = []
  for (let i = 5; i < total; i += 5) bars.push(i)

  return (
    <svg
      ref={svgRef}
      className="sw-staff"
      viewBox={`0 0 ${W} 92`}
      data-sw="staff"
      role="slider"
      aria-label={T('staff.aria')}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={cur}
      style={{ touchAction: 'none', cursor: 'ew-resize' }}
      onPointerDown={(e) => {
        down.current = true
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          /* ignore */
        }
        seek(e)
      }}
      onPointerMove={(e) => {
        if (down.current) seek(e)
      }}
      onPointerUp={() => {
        down.current = false
      }}
    >
      <defs>
        <linearGradient id="sw-phg" x1={0} y1={0} x2={1} y2={0}>
          <stop offset="0%" stopColor={STG.key} stopOpacity={0} />
          <stop offset="50%" stopColor={STG.key} stopOpacity={0.3} />
          <stop offset="100%" stopColor={STG.key} stopOpacity={0} />
        </linearGradient>
      </defs>
      <text x={compact ? 2 : 6} y={52} fontSize={compact ? 28 : 34} fill="#4b5164">
        𝄞
      </text>
      {[0, 1, 2, 3, 4].map((i) => (
        <line key={i} x1={x0} x2={x1} y1={y0 + i * gap} y2={y0 + i * gap} stroke="#2e3240" strokeWidth={1} />
      ))}
      <line x1={x0} x2={x0} y1={y0} y2={y0 + 4 * gap} stroke="#4b5164" strokeWidth={1.4} />
      {bars.map((i) => {
        const x = (xOf(i - 1) + xOf(i)) / 2
        return (
          <g key={`bar${i}`} data-bar={i / 5 + 1}>
            <line x1={x} x2={x} y1={y0} y2={y0 + 4 * gap} stroke="#454a5c" strokeWidth={1} />
            <text x={x + 3} y={y0 - 6} fontSize={8.5} fill={STG.mu} style={{ fontVariantNumeric: 'tabular-nums' }}>
              {i / 5 + 1}
            </text>
          </g>
        )
      })}
      <line x1={x1 + 2} x2={x1 + 2} y1={y0} y2={y0 + 4 * gap} stroke="#4b5164" strokeWidth={1} />
      <line x1={x1 + 6} x2={x1 + 6} y1={y0} y2={y0 + 4 * gap} stroke="#4b5164" strokeWidth={2.6} />
      {posts.map((p: any, i: number) => {
        const x = xOf(i)
        const y = y0 + lane(p) * gap
        const on = i < cur
        const c =
          TICK_COLOR[
            p.tag === '未通过' || p.tag === '验收问题'
              ? 'bad'
              : p.tag === '通过' || p.tag === '完成'
                ? 'ok'
                : p.tag === '派单' || p.tag === '交验收' || p.tag === '复验'
                  ? 'acc'
                  : p.tag === '新成员' || p.tag === '移除成员'
                    ? 'warn'
                    : 'acc'
          ] || '#d9a95a'
        return (
          <g key={i} data-tick={i + 1} opacity={on ? 1 : 0.26}>
            <line x1={x + 3.4} x2={x + 3.4} y1={y} y2={y - 20} stroke={c} strokeWidth={1.2} />
            <ellipse cx={x} cy={y} rx={4.2} ry={3.2} fill={c} transform={`rotate(-18 ${x} ${y})`} />
          </g>
        )
      })}
      <g data-playhead={cur} style={{ pointerEvents: 'none' }}>
        <rect x={px - 10} y={4} width={20} height={80} fill="url(#sw-phg)" />
        <line x1={px} x2={px} y1={6} y2={84} stroke={STG.key} strokeWidth={1.6} />
        <path d={`M${px - 5},3 L${px + 5},3 L${px},11 Z`} fill={STG.key} />
      </g>
      {total > 0 && (
        <text x={x0} y={88} fontSize={10} fill={STG.mu}>
          {hhmmss(posts[0].at)}
        </text>
      )}
      {total > 1 && (
        <text x={x1} y={88} fontSize={10} fill={STG.mu} textAnchor="end">
          {hhmmss(posts[total - 1].at)}
        </text>
      )}
    </svg>
  )
}

function Mentions({ model, cur, lastPost, go, sessionId }: any) {
  const { posts, people } = model
  const compact = useContext(CompactCtx)
  const dg = useDrag(`dsh-ensemble:mentions:${sessionId}${compact ? ':c' : ''}`)
  const used = new Set<string>(['user', 'dispatcher'])
  const edges = new Map<string, number>()
  posts.slice(0, cur).forEach((p: any) => {
    used.add(p.from)
    p.to.forEach((t: string) => {
      used.add(t)
      const k = `${p.from}>${t}`
      edges.set(k, (edges.get(k) || 0) + 1)
    })
  })
  const keys = [...used].filter((k) => people.has(k))
  const W = compact ? 480 : 960
  const H = compact ? 520 : 560
  const cx = W / 2
  const cy = H / 2
  const NR = compact ? 21 : 27
  const base: Record<string, [number, number]> = { dispatcher: [cx, cy] }
  const others = keys.filter((k) => k !== 'dispatcher')
  others.forEach((k, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, others.length)
    base[k] = [cx + (compact ? 165 : 300) * Math.cos(a), cy + (compact ? 205 : 200) * Math.sin(a)]
  })
  const pos = (k: string): [number, number] | null => {
    const b = base[k]
    const o = dg.off[k] || [0, 0]
    return b ? [b[0] + o[0], b[1] + o[1]] : null
  }
  const lastKey = lastPost ? `${lastPost.from}>${lastPost.to[0]}` : ''

  return (
    <svg
      ref={dg.svgRef}
      className="sw-gsvg"
      viewBox={`0 0 ${W} ${H}`}
      data-sw="mentions"
      role="img"
      aria-label={T('mentions.aria')}
      style={{ touchAction: 'none' }}
    >
      <defs>
        <marker id="sw-arr" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto">
          <path d="M0,0L10,5L0,10z" fill="#5b6075" />
        </marker>
      </defs>
      {[...edges.entries()].map(([k, c]) => {
        const [a, b] = k.split('>')
        const pa = pos(a)
        const pb = pos(b)
        if (!pa || !pb) return null
        const [x1, y1] = pa
        const [x2, y2] = pb
        const dx = x2 - x1
        const dy = y2 - y1
        const len = Math.hypot(dx, dy) || 1
        const sx = x1 + (dx / len) * (NR + 1)
        const sy = y1 + (dy / len) * (NR + 1)
        const ex = x2 - (dx / len) * (NR + 5)
        const ey = y2 - (dy / len) * (NR + 5)
        const hot = k === lastKey
        return (
          <g key={k}>
            <line
              x1={sx}
              y1={sy}
              x2={ex}
              y2={ey}
              stroke={hot ? 'var(--acc)' : '#5b6075'}
              strokeWidth={1 + Math.min(6, c * 0.8)}
              markerEnd="url(#sw-arr)"
              opacity={hot ? 1 : 0.8}
            />
            <text x={(sx + ex) / 2} y={(sy + ey) / 2 - 4} fill="#9097a6" fontSize={10} textAnchor="middle">
              {c}
            </text>
          </g>
        )
      })}
      {keys.map((k) => {
        const m = people.get(k)
        const p = pos(k)!
        const [x, y] = p
        const sid = m.session
        return (
          <g
            key={k}
            data-node={k.startsWith('m:') ? m.name : k}
            style={{ cursor: 'grab', touchAction: 'none' }}
            {...dg.bind(k, () => sid && go.open(sid))}
          >
            <circle
              cx={x}
              cy={y}
              r={NR}
              fill="#181b25"
              stroke={lastPost && (lastPost.from === k || lastPost.to.includes(k)) ? 'var(--acc)' : '#4a4332'}
              strokeWidth={2}
            />
            {m.avatar ? (
              <image
                href={avUrl(m.avatar)}
                x={x - NR * 0.7}
                y={y - NR * 0.7}
                width={NR * 1.4}
                height={NR * 1.4}
                style={{ pointerEvents: 'none' }}
              />
            ) : (
              <text x={x} y={y + 5} textAnchor="middle" fill="#9097a6" fontSize={14}>
                {k === 'user' ? T('you') : '◎'}
              </text>
            )}
            <text x={x} y={y + NR + 17} textAnchor="middle" fill="#ece8de" fontSize={compact ? 12 : 11}>
              @{m.name}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

export function Graph({ model, state, go, cursor, setCursor, live, setLive }: any) {
  const { posts, people } = model
  const [view, setView] = useState<'stage' | 'dag' | 'mentions'>('stage')
  const [playing, setPlaying] = useState(false)
  const [pacing, setPacing] = useState('even')
  const [speed, setSpeed] = useState(1)
  const total = posts.length
  const cur = live ? total : Math.min(cursor, total)
  const rp = useMemo(() => replay(model, cur), [model, cur])

  useEffect(() => {
    if (!playing) return undefined
    if (cur >= total) {
      setPlaying(false)
      return undefined
    }
    const next = posts[cur]
    const gap =
      pacing === 'real' && next && posts[cur - 1]
        ? Math.min(2600, Math.max(250, new Date(next.at).getTime() - new Date(posts[cur - 1].at).getTime()))
        : 900
    const timer = setTimeout(() => {
      setLive(false)
      setCursor(cur + 1)
    }, gap / speed)
    return () => clearTimeout(timer)
  }, [playing, cur, total, pacing, speed])

  const span = total > 1 ? new Date(posts[total - 1].at).getTime() - new Date(posts[0].at).getTime() : 0
  const set = (n: number) => {
    setLive(false)
    setCursor(Math.max(0, Math.min(total, n)))
  }
  const lastPost = cur > 0 ? posts[cur - 1] : null

  return (
    <div>
      <div className="sw-play" data-sw="playbar">
        <button
          type="button"
          className="sw-btn"
          title={T('g.start')}
          onClick={() => {
            setPlaying(false)
            set(0)
          }}
        >
          ⏮
        </button>
        <button
          type="button"
          className="sw-btn"
          title={T('g.prev')}
          onClick={() => {
            setPlaying(false)
            set(cur - 1)
          }}
        >
          ◀
        </button>
        <button
          type="button"
          className="sw-btn on"
          title={playing ? T('g.pause') : T('g.play')}
          onClick={() => {
            if (!playing && cur >= total) set(0)
            setPlaying(!playing)
          }}
        >
          {playing ? '⏸' : '▶'}
        </button>
        <button
          type="button"
          className="sw-btn"
          title={T('g.next')}
          onClick={() => {
            setPlaying(false)
            set(cur + 1)
          }}
        >
          ▶|
        </button>
        <input
          type="range"
          min={0}
          max={total}
          value={cur}
          onChange={(e) => {
            setPlaying(false)
            set(Number(e.target.value))
          }}
          aria-label={T('g.progress')}
        />
        <span className="sw-sub">{T('g.summary', { cur, total, dur: dur(span) })}</span>
        <button
          type="button"
          className={`sw-btn${live ? ' on' : ''}`}
          onClick={() => {
            setPlaying(false)
            setLive(true)
          }}
        >
          ● {T('g.live')}
        </button>
        <span className="sw-seg">
          <button
            type="button"
            className={view === 'stage' ? 'on' : ''}
            data-graph-view="stage"
            onClick={() => setView('stage')}
          >
            {T('g.stage')}
          </button>
          <button
            type="button"
            className={view === 'dag' ? 'on' : ''}
            data-graph-view="dag"
            onClick={() => setView('dag')}
          >
            {T('g.dag')}
          </button>
          <button
            type="button"
            className={view === 'mentions' ? 'on' : ''}
            data-graph-view="mentions"
            onClick={() => setView('mentions')}
          >
            {T('g.mentions')}
          </button>
        </span>
        <select value={pacing} onChange={(e) => setPacing(e.target.value)} aria-label={T('g.pacing')}>
          <option value="even">{T('g.even')}</option>
          <option value="real">{T('g.real')}</option>
        </select>
        <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label={T('g.speed')}>
          {[0.5, 1, 2, 4, 8].map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
      </div>

      {view === 'stage' ? (
        <Stage model={model} rp={rp} cur={cur} lastPost={lastPost} go={go} speed={speed} sessionId={state.sessionId} />
      ) : view === 'dag' ? (
        <DagView tasks={state.tasks || []} go={go} />
      ) : (
        <Mentions model={model} cur={cur} lastPost={lastPost} go={go} sessionId={state.sessionId} />
      )}

      {view === 'stage' && (
        <Staff
          posts={posts}
          cur={cur}
          total={total}
          onSeek={(n: number) => {
            setPlaying(false)
            set(n)
          }}
          real={pacing === 'real'}
          people={people}
        />
      )}

      {view === 'stage' && (
        <div className="sw-legend" data-sw="legend">
          <span>
            <i style={{ borderColor: 'var(--ok)' }} />
            {T('lg.done')}
          </span>
          <span>
            <i style={{ borderColor: '#d98a5b', borderTopColor: 'transparent' }} />
            {T('lg.running')}
          </span>
          <span>
            <i style={{ borderColor: '#d6cdb5', borderStyle: 'dashed' }} />
            {T('lg.waiting')}
          </span>
          <span>
            <i style={{ borderColor: 'var(--bad)' }} />
            {T('lg.error')}
          </span>
          <span>{T('lg.msg')}</span>
          <span>{T('lg.drag')}</span>
        </div>
      )}

      {lastPost && (
        <div className="sw-sub" style={{ marginTop: 8 }}>
          #{lastPost.n} @{people.get(lastPost.from)?.name || lastPost.from} →{' '}
          {lastPost.to.map((k: string) => `@${people.get(k)?.name || k}`).join(', ')}
          {lastPost.tag ? ` [${tagLabel(lastPost.tag)}]` : ''} {clip(srvText(lastPost.text).replace(/[*`]/g, ''), 120)}
        </div>
      )}
    </div>
  )
}
