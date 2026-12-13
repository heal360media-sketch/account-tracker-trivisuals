import { expect, mock, test } from 'claude-code/testing'

const BAND = {
  plugin: 'account-tracker-trivisuals',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 8, bodyColumns: 120, scroll: { offset: 0, bodyRows: 8 }, view: {} },
  surface: 'desktop',
} as const

test('the band shows limits and each service balance and use', async ($, on) => {
  const now = Date.parse('2026-12-12T08:00:00Z')
  let kling = 518
  let kie = 2000

  const clock = mock.clock(on, { now })
  mock.store(on, {
    'usage:other': { used: { kling: 7, kie: 3 }, seenAt: now },
    'usage:closed': { used: { kling: 99 }, seenAt: now - 600_000 },
  })
  // No HeyGen key: its line asks for one.
  mock.env(on, { KIE_API_KEY: 'test-key' })
  on('session.id', () => ({ value: 'mine' }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') kie -= 25
    else kling -= 10

    return { result: {} }
  })
  on('command.register', () => ({ value: { command: 'tracker' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({
    value: {
      startedAt: now - 3_900_000,
      context: { percent: 21 },
      rateLimits: [{ kind: 'five_hour', percentUsed: 31, resetsAt: '2026-12-12T09:10:00Z' }],
    } as never,
  }))
  on('mcp.call', () => ({
    value: {
      isError: false,
      content: [{ type: 'text', text: JSON.stringify({ membershipType: 'SVIP', availableRemainCredits: kling }) }],
    },
  }))
  on('http.fetch', (_, e) => {
    expect(e.url).toBe('https://api.kie.ai/api/v1/chat/credit')

    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ code: 200, data: kie }) } }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()

  const ui = await $.ui.mount(BAND)
  await $.tool.call({ tool: 'mcp__plugin_kling-ai_kling-ai__text_to_image' } as never)
  await $.tool.call({ tool: 'Bash', command: 'node kie-cli.mjs run some-model' })
  await clock.settle()

  for (const line of [
    /31% used, 69% left/,
    /Kling: 508 credits left \(SVIP\) · this session used 10 · all sessions used 17/,
    /Kie: 1975 credits left · this session used 25 · all sessions used 28/,
    /HeyGen: set HEYGEN_API_KEY/,
  ]) {
    expect(await ui.find({ type: 'Text', text: line })).toBeDefined()
  }
  await ui.unmount()
})
