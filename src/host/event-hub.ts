/** SSE event fan-out with per-actor visibility filtering and heartbeats. */
export class EventHub {
  clients: Set<{ res: any; actor: string | null }>
  visible: ((actor: string | null, event: Record<string, any>) => boolean) | undefined

  constructor(visible?: (actor: string | null, event: Record<string, any>) => boolean) {
    this.clients = new Set()
    this.visible = visible
  }

  subscribe(res: any, actor?: string | null): () => void {
    const client = { res, actor: actor || null }
    this.clients.add(client)
    return () => {
      this.clients.delete(client)
    }
  }

  publish(event: Record<string, any>): void {
    const type = event.type || 'message'
    const frame = `event: ${type}\ndata: ${JSON.stringify(event)}\n\n`
    for (const client of this.clients) {
      const allow = type === 'heartbeat' || (this.visible ? this.visible(client.actor, event) : Boolean(client.actor))
      if (!allow) continue
      try {
        client.res.write(frame)
      } catch {
        this.clients.delete(client)
      }
    }
  }

  heartbeat(): void {
    this.publish({ type: 'heartbeat', at: new Date().toISOString() })
  }
}
