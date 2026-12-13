import { atom, read } from 'claude-code'
import type { Register } from 'claude-code'

import type { Readings } from '../types'

// Readings taken 13 Dec 2026 ~12:40 UTC. Update these values when you want fresh numbers.
const readings = atom(
  { plugin: 'tracker-band', key: 'readings' } as const,
  {
    claude5h: 98,
    claudeWeek: 51,
    kling: 3.0,
    kie: 3.03,
    asOf: '13/12/26, ~12:40 UTC',
  } as Readings,
)

const WIDTH = 6

// Draws a bar of filled and empty blocks for a percent remaining.
const meter = (pct: number) => {
  const filled = Math.round((Math.max(0, Math.min(100, pct)) / 100) * WIDTH)
  return '▰'.repeat(filled) + '▱'.repeat(WIDTH - filled)
}

export const register: Register = on => {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const r = await read($, readings)
    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box>
        <Text dimColor wrap="truncate">
          Claude 5h {meter(r.claude5h)} {r.claude5h}% · Wk {meter(r.claudeWeek)}{' '}
          {r.claudeWeek}% · Kling {r.kling.toFixed(2)} · KIE {r.kie.toFixed(2)} · {r.asOf}
        </Text>
      </Box>
    )
  })
}
