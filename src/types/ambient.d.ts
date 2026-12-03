declare module '*.css' {
  const css: string
  export default css
}

declare module '@deepseek-ai/dsh-llm' {
  export function createUserMessage(input: {
    content: Array<{ type: string; text: string }>
    source?: Record<string, any>
  }): any
}

declare module '@deepseek-ai/dsh-llm/brand' {
  export function ToolCallId(id: string): string
}

declare module 'yaml' {
  export function parse(input: string): any
  const def: { parse(input: string): any }
  export default def
}

interface Window {
  __ModuleLoader__?: {
    load(entry: { id: string; factory: (require: (id: string) => any) => any }): void
  }
}
