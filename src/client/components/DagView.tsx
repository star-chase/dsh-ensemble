/**
 * Interactive SVG Workflow DAG visualization: renders tasks grouped into left-to-right
 * dependency stages (orchestra movements) with live dependency & artifact-handoff beams.
 */
import { useMemo } from 'react'
import { h } from '../h.js'
import { T } from '../i18n.js'
import { buildDagWaves, clip, statusText } from '../model.js'

const COL_W = 200
const COL_GAP = 56
const NODE_H = 74
const ROW_GAP = 18
const PAD_X = 24
const PAD_Y = 44

function nodeStroke(n: any): string {
  if (n.status === 'failed' || n.verifyStatus === 'failed') return '#ee5d4a'
  if (n.status === 'succeeded' && n.verifyStatus !== 'verifying' && n.verifyStatus !== 'fixing') return '#86c79f'
  if (n.status === 'running' || n.verifyStatus === 'verifying' || n.verifyStatus === 'fixing') return '#d98a5b'
  if (n.status === 'blocked' || n.status === 'queued') return '#d6cdb5'
  return '#4b5166'
}

export function DagView({ tasks, go }: { tasks: any[]; go: any }) {
  const dag = useMemo(() => buildDagWaves(tasks), [tasks])

  if (!dag.nodes.length) {
    return (
      <div className="sw-card" data-sw="dag-view">
        <div className="sw-empty">{T('dag.empty')}</div>
      </div>
    )
  }

  const maxRows = Math.max(1, ...dag.waves.map((w) => w.length))
  const width = Math.max(540, PAD_X * 2 + dag.waves.length * COL_W + Math.max(0, dag.waves.length - 1) * COL_GAP)
  const height = Math.max(190, PAD_Y + maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP + 28)

  const pos = new Map<string, { x: number; y: number; n: any }>()
  dag.waves.forEach((col, wIdx) => {
    const colH = col.length * NODE_H + Math.max(0, col.length - 1) * ROW_GAP
    const startY = PAD_Y + Math.max(0, (height - PAD_Y - 20 - colH) / 2)
    col.forEach((n, rIdx) => {
      const x = PAD_X + wIdx * (COL_W + COL_GAP)
      const y = startY + rIdx * (NODE_H + ROW_GAP)
      pos.set(n.id, { x, y, n })
    })
  })

  return (
    <div className="sw-card" data-sw="dag-view" style={{ overflowX: 'auto' }}>
      <div className="sw-sub" style={{ marginBottom: 8 }}>
        {T('dag.summary', { n: dag.nodes.length, e: dag.edges.length, w: dag.waves.length })}
      </div>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={T('dag.aria')}
        style={{ display: 'block', minWidth: width }}
      >
        <defs>
          <marker
            id="dag-arrow-ready"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#86c79f" />
          </marker>
          <marker
            id="dag-arrow-pending"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#d6cdb5" />
          </marker>
          <marker
            id="dag-arrow-failed"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#ee5d4a" />
          </marker>
        </defs>

        {dag.waves.map((col, wIdx) => {
          const x = PAD_X + wIdx * (COL_W + COL_GAP)
          const stages = [...new Set(col.map((n) => n.stage).filter(Boolean))]
          const title = stages.length
            ? `${T('dag.wave', { n: wIdx + 1 })} · ${stages.slice(0, 2).join('/')}`
            : T('dag.wave', { n: wIdx + 1 })
          return (
            <g key={`w${wIdx}`}>
              <rect
                x={x - 6}
                y={10}
                width={COL_W + 12}
                height={height - 18}
                rx={10}
                fill="rgba(255,255,255,0.02)"
                stroke="rgba(255,255,255,0.06)"
              />
              <text x={x + 4} y={29} fill="#9097a6" fontSize={11} fontWeight={600}>
                {clip(title, 26)}
              </text>
            </g>
          )
        })}

        {dag.edges.map((e) => {
          const a = pos.get(e.from)
          const b = pos.get(e.to)
          if (!a || !b) return null
          const x1 = a.x + COL_W
          const y1 = a.y + NODE_H / 2
          const x2 = b.x - 2
          const y2 = b.y + NODE_H / 2
          const mx = (x1 + x2) / 2
          const stroke = e.state === 'ready' ? '#86c79f' : e.state === 'failed' ? '#ee5d4a' : '#d6cdb5'
          const marker =
            e.state === 'ready'
              ? 'url(#dag-arrow-ready)'
              : e.state === 'failed'
                ? 'url(#dag-arrow-failed)'
                : 'url(#dag-arrow-pending)'
          return (
            <g key={`${e.from}->${e.to}`} data-dag-edge={`${e.from}->${e.to}`}>
              <path
                d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke={stroke}
                strokeWidth={e.state === 'ready' ? 2 : 1.5}
                strokeDasharray={e.state === 'pending' ? '5 4' : undefined}
                opacity={e.state === 'pending' ? 0.7 : 0.92}
                markerEnd={marker}
              />
              {e.state === 'ready' && e.filesCount > 0 && (
                <g transform={`translate(${mx},${(y1 + y2) / 2 - 8})`}>
                  <rect
                    x={-22}
                    y={-9}
                    width={44}
                    height={16}
                    rx={8}
                    fill="#18221e"
                    stroke="#86c79f"
                    strokeWidth={0.8}
                  />
                  <text textAnchor="middle" y={3} fill="#86c79f" fontSize={9.5}>
                    +{e.filesCount}
                  </text>
                </g>
              )}
            </g>
          )
        })}

        {dag.nodes.map((n) => {
          const p = pos.get(n.id)
          if (!p) return null
          const stroke = nodeStroke(n)
          const clickable = Boolean(n.sessionId)
          const topLabel = [n.stepKey || n.id.slice(0, 12), n.role ? `@${n.role}` : ''].filter(Boolean).join(' · ')
          const foot = [
            statusText(n.status),
            n.changedCount > 0 ? T('dag.files', { n: n.changedCount }) : '',
            n.worktreeBranch ? 'wt' : '',
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <g
              key={n.id}
              transform={`translate(${p.x},${p.y})`}
              data-dag-node={n.id}
              style={{ cursor: clickable ? 'pointer' : 'default' }}
              onClick={() => clickable && go.open(n.sessionId)}
            >
              <rect
                width={COL_W}
                height={NODE_H}
                rx={9}
                fill="#171a24"
                stroke={stroke}
                strokeWidth={1.6}
                strokeDasharray={n.status === 'blocked' ? '4 3' : undefined}
              />
              <circle cx={14} cy={17} r={4.5} fill={stroke} />
              <text x={25} y={20} fill="#ece8de" fontSize={11.5} fontWeight={600}>
                {clip(topLabel, 22)}
              </text>
              <text x={12} y={40} fill="#c8cbd6" fontSize={11}>
                {clip(n.goal, 24)}
              </text>
              <text x={12} y={59} fill="#9097a6" fontSize={10}>
                {clip(foot, 28)}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}
