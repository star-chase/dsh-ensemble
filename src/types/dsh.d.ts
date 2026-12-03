export interface DshContext {
  logger: { info(...args: any[]): void; warn?(...args: any[]): void; error?(...args: any[]): void }
  webServer: {
    register(spec: { kind: string; path: string; handler: (req: any, res: any) => Promise<void> | void }): () => void
  }
  connection?: { admit?(req: any): { peer?: { principal?: { kind?: string } } } | null }
  tools: {
    register(tool: any): () => void
    execute(input: any): Promise<any>
  }
  agents: { get(sessionId: string): any }
  sessionController: {
    create(
      opts: Record<string, any>,
      signal?: AbortSignal,
    ): Promise<{ sessionId: string; agentPreset?: string; [k: string]: any }>
    list(filter?: Record<string, any>, signal?: AbortSignal): Promise<{ items?: any[] }>
    prompt(opts: Record<string, any>, signal?: AbortSignal): Promise<any>
    cancel(opts: { sessionId: string }): any
    selectModel?(opts: Record<string, any>): Promise<any>
    inspect?(sessionId: string, signal?: AbortSignal): Promise<any>
  }
  skills?: any
  approval?: {
    config?: { policy?: string }
    overrideOf?(session: any): string | undefined
    setPolicy?(agent: any, policy: string): void
  }
  tokenMeter?: {
    measure?(session: any): { totalTokens?: number; surfaceTokens?: number; [k: string]: any } | null
  }
  permissionPresets?: {
    current?(session: any): string | undefined
    set?(session: any, preset: string): void
    optionOf?(preset: string): any
  }
  sandboxPolicy?: {
    resolve?(input: { session: any }): { mode?: string; workspaceRoot?: string } | null
  }
  workspaceController?: { archiveSession?(opts: any): Promise<any> }
  workspaceRegistry?: { archiveSession?(sessionId: string, opts?: any): Promise<any> }
  commands?: { register?(spec: any): () => void }
  dispatchBoard?: any
  on(event: string, listener: (...args: any[]) => any, opts?: Record<string, any>): () => void
  effect(fn: () => (() => void) | void, label?: string): void
  provide(name: string, service: any): void
}

export interface DshClientContext {
  locale: {
    register(ns: string, dict: Record<string, Record<string, string>>): () => void
    getLocale(): { active?: string } | null
    subscribe(fn: () => void): () => void
    bind(ns: string): (key: string) => string
  }
  uiWorkspace: {
    openSession(sessionId: string): void
  }
  slots: {
    inject(slot: string, factory: () => any): () => void
    register(meta: Record<string, any>, component: any): any
  }
  sidebarRightTabs: {
    register(spec: Record<string, any>): () => void
  }
  effect(fn: () => (() => void) | void, label?: string): void
}
