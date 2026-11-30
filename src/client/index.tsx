/**
 * dsh-ensemble web client entry point for @deepseek-ai/dsh@0.2.2-rc.5.
 * Registers the per-session「合奏」conversation tab and right-sidebar compact view.
 */
import type { DshClientContext } from '../types/dsh.d.ts'
import { h } from './h.js'
import { langStore } from './i18n.js'
import { SwarmView } from './SwarmView.js'

const NS = 'dsh-ensemble'
const VIEW_ID = 'dsh-ensemble'

export const inject = ['slots', 'locale', 'uiWorkspace', 'sidebarRightTabs']

export function apply(ctx: DshClientContext) {
  ctx.effect(
    () =>
      ctx.locale.register(NS, {
        zh: { 'view.ensemble': '合奏', 'side.title': '合奏', 'side.desc': '这个会话的完整合奏视图，按侧栏宽度排版' },
        en: {
          'view.ensemble': '合奏 Ensemble',
          'side.title': '合奏 Ensemble',
          'side.desc': 'The full Ensemble view of this session, sized for the sidebar',
        },
      }),
    'dsh-ensemble: dictionaries',
  )

  ctx.effect(() => {
    langStore.dsh = ctx.locale.getLocale()
    for (const f of langStore.subs) f()
    return ctx.locale.subscribe(() => {
      langStore.dsh = ctx.locale.getLocale()
      for (const f of langStore.subs) f()
    })
  }, 'dsh-ensemble: follow DSH language')

  const t = ctx.locale.bind(NS)
  const openSession = (id: string) => ctx.uiWorkspace.openSession(id)

  ctx.effect(
    () =>
      ctx.slots.inject('conversation.view', () =>
        ctx.slots.register(
          {
            name: 'conversation.view',
            id: VIEW_ID,
            order: 20,
            locale: NS,
            label: () => t('view.ensemble'),
            inject: (sessionId: string) => ({ sessionId, openSession }),
          },
          function EnsembleView(props: { sessionId: string; openSession: (id: string) => void }) {
            return <SwarmView sessionId={props.sessionId} openSession={props.openSession} host="tab" />
          },
        ),
      ),
    'dsh-ensemble: conversation view',
  )

  const SIDE_ID = 'dsh-ensemble/sidebar'
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: SIDE_ID,
        kind: 'dsh-ensemble',
        priority: 'extension',
        title: () => t('side.title'),
        guide: [{ id: 'ensemble', order: 60, title: () => t('side.title'), description: () => t('side.desc') }],
      }),
    'dsh-ensemble: sidebar page type',
  )

  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab', () =>
        ctx.slots.register(
          {
            name: 'sidebar.right.pane.tab',
            key: SIDE_ID,
            locale: NS,
            inject: (sessionId: string) => ({ sessionId, openSession }),
          },
          function EnsembleSide(props: { sessionId: string; openSession: (id: string) => void }) {
            return (
              <div className="sw-side-scroll">
                <SwarmView sessionId={props.sessionId} openSession={props.openSession} host="sidebar" />
              </div>
            )
          },
        ),
      ),
    'dsh-ensemble: sidebar page body',
  )
}
