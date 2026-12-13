export type ServiceRow = { label: string; text: string; checkedAt: number }

declare module 'claude-code' {
  interface PluginState {
    'universal-balance-band': { rows: ServiceRow[]; hidden: string[]; isOpen: boolean }
  }
}
