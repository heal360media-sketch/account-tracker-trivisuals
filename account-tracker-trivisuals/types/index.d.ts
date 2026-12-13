export type Window = { kind: string; percentUsed: number; resetsAt?: string }

export type Claude = {
  now: number
  startedAt: number
  contextPercent: number | null
  windows: Window[]
}

export type ServiceId = 'kling' | 'kie' | 'heygen'

export type Balance = {
  left?: number
  unit: string
  plan?: string
  checkedAt?: number
  // Why there is no figure.
  note?: string
}

export type Balances = Partial<Record<ServiceId, Balance>>
export type Used = Partial<Record<ServiceId, number>>
export type Total = { used: Used; sessions: number }

declare module 'claude-code' {
  interface PluginState {
    'account-tracker-trivisuals': {
      claude: Claude | null
      balances: Balances
      used: Used
      totals: Total | null
      isHidden: boolean
    }
  }
}
