export type Readings = {
  claude5h: number // percent remaining
  claudeWeek: number // percent remaining
  kling: number // credits
  kie: number // credits
  asOf: string
}

declare module 'claude-code' {
  interface PluginState {
    'tracker-band': { readings: Readings }
  }
}
