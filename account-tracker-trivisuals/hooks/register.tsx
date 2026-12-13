import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Balance, Balances, Claude, ServiceId, Total, Used, Window } from '../types'

const claude = atom({ plugin: 'account-tracker-trivisuals', key: 'claude' } as const, null)
const balances = atom({ plugin: 'account-tracker-trivisuals', key: 'balances' } as const, {})
const used = atom({ plugin: 'account-tracker-trivisuals', key: 'used' } as const, {})
const totals = atom({ plugin: 'account-tracker-trivisuals', key: 'totals' } as const, null)
const isHidden = atom({ plugin: 'account-tracker-trivisuals', key: 'isHidden' } as const, false)

const KLING = ['plugin:kling-ai:kling-ai', 'claude.ai kling-ai']
const SERVICES: { id: ServiceId; name: string }[] = [
  { id: 'kling', name: 'Kling' },
  { id: 'kie', name: 'Kie' },
  { id: 'heygen', name: 'HeyGen' },
]
const NAMES: Record<string, string> = {
  five_hour: '5-hour',
  seven_day: 'Weekly',
  spend_limit: 'Spend',
}
// The Kling tools that are charged.
const KLING_PAID = /kling.*__(text_to_image|image_to_image|text_to_video|image_to_video|motion_control|omni_ref_video)$/i
// A session that has not written for this long is taken as closed.
const ACTIVE_MS = 90_000

// Which services a tool call may spend on. A shell command counts when it
// names the service; a script that does not is not seen.
const charged = (tool: string, command: string): ServiceId[] => {
  const ids: ServiceId[] = []

  if (KLING_PAID.test(tool)) ids.push('kling')
  if (/kie/i.test(command) || /__kie/i.test(tool)) ids.push('kie')
  if (/heygen/i.test(command) || /__(render_video|render_project\w*|video_edits_render)$/.test(tool)) {
    ids.push('heygen')
  }

  return ids
}

const span = (ms: number) => {
  const minutes = Math.max(0, Math.floor(ms / 60000))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)

  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes % 60}m`
  return `${minutes}m`
}

const filled = (percent: number) =>
  Math.max(0, Math.min(10, Math.round(percent / 10)))

const tone = (percent: number) =>
  percent >= 90 ? 'red' : percent >= 70 ? 'yellow' : 'green'

const figure = (value: number) => Math.round(value * 100) / 100

async function readClaude($: EngineInterface) {
  const usage = await $.session.usage()
  const snapshot: Claude = {
    now: await $.clock.now(),
    startedAt: usage.startedAt,
    contextPercent: usage.context.percent ?? null,
    windows: usage.rateLimits,
  }
  await update($, claude, () => snapshot)
}

async function askKling($: EngineInterface): Promise<Balance> {
  const ask = (server: string) => $.mcp.call(server, 'query_membership_and_credits')
  const reply = await ask(KLING[0]!).catch(() => ask(KLING[1]!))
  const block = reply.content.find(one => one.type === 'text')

  if (reply.isError || block?.type !== 'text' || !block.text) throw new Error('no reply')

  const data = JSON.parse(block.text)

  return { left: Number(data.availableRemainCredits), unit: 'credits', plan: String(data.membershipType ?? '') }
}

// The key is sent to KIE's own balance address and nowhere else.
async function askKie($: EngineInterface): Promise<Balance> {
  const key = await $.env.get('KIE_API_KEY')

  if (!key) return { unit: 'credits', note: 'set KIE_API_KEY to show it' }

  const reply = await $.http.fetch('https://api.kie.ai/api/v1/chat/credit', {
    headers: { Authorization: `Bearer ${key}` },
  })
  const body = JSON.parse(reply.text)

  if (!reply.ok || body.code !== 200) return { unit: 'credits', note: 'KIE refused the request' }

  return { left: Number(body.data), unit: 'credits' }
}

// The key is sent to HeyGen's own account address and nowhere else.
async function askHeygen($: EngineInterface): Promise<Balance> {
  const key = await $.env.get('HEYGEN_API_KEY')

  if (!key) return { unit: 'credits', note: 'set HEYGEN_API_KEY to show it' }

  const reply = await $.http.fetch('https://api.heygen.com/v3/users/me', {
    headers: { 'x-api-key': key },
  })

  if (!reply.ok) return { unit: 'credits', note: 'HeyGen refused the request' }

  const { data } = JSON.parse(reply.text)

  if (data.wallet) {
    const unit = data.wallet.currency === 'usd' ? 'USD' : 'credits'

    return { left: Number(data.wallet.remaining_balance), unit }
  }

  if (data.usage_based) return { left: Number(data.usage_based.remaining_credits), unit: 'credits' }

  const credits = data.subscription?.credits
  const left = Number(credits?.premium_credits?.remaining ?? 0) + Number(credits?.add_on_credits?.remaining ?? 0)

  return { left, unit: 'credits', plan: data.subscription?.plan }
}

// Returns the balance now. A failed read keeps the last figure; its age shows.
async function readBalance($: EngineInterface, id: ServiceId) {
  try {
    const found = 
      id === 'kling' ? await askKling($) : id === 'kie' ? await askKie($) : await askHeygen($)

    if (found.left !== undefined && !Number.isFinite(found.left)) throw new Error('no figure')

    const next: Balance = { ...found, checkedAt: await $.clock.now() }
    await update($, balances, all => ({ ...all, [id]: next }))

    return next.left
  } catch {
    await update($, balances, all =>
      all[id]?.left === undefined ? { ...all, [id]: { unit: 'credits', note: 'unavailable' } } : all,
    )

    return undefined
  }
}

async function readBalances($: EngineInterface) {
  await Promise.all(SERVICES.map(one => readBalance($, one.id)))
}

// Writes this session's figures where the other sessions can read them, and
// sums the figures of those still running.
async function share($: EngineInterface) {
  try {
    const now = await $.clock.now()
    const own = `usage:${await $.session.id()}`
    await $.store.set(own, { used: await read($, used), seenAt: now })
    const sum: Total = { used: {}, sessions: 0 }

    for (const key of await $.store.keys()) {
      if (!key.startsWith('usage:')) continue

      const row = (await $.store.get(key)) as { used: Used; seenAt: number } | undefined

      if (!row) continue

      if (now - row.seenAt <= ACTIVE_MS) {
        sum.sessions += 1

        for (const one of SERVICES) {
          sum.used[one.id] = (sum.used[one.id] ?? 0) + (row.used[one.id] ?? 0)
        }
      } else if (now - row.seenAt > 3_600_000) {
        await $.store.delete(key)
      }
    }

    await update($, totals, () => sum)
  } catch {
    // The store was busy; the next tick writes again.
  }
}

export const register: Register = on => {
  // The balance when this session's first unfinished job was sent.
  const before: Partial<Record<ServiceId, number>> = {}
  const running: Used = {}

  // Credits are one pool per account, so this session's share is the fall in
  // the balance across its own calls.
  on('tool.call', async ($, e, next) => {
    const command = 'command' in e && typeof e.command === 'string' ? e.command : ''
    const ids = charged(e.tool, command)

    if (ids.length === 0) return next(e)

    for (const id of ids) {
      if (!running[id]) before[id] = await readBalance($, id)
      running[id] = (running[id] ?? 0) + 1
    }

    try {
      return await next(e)
    } finally {
      for (const id of ids) {
        running[id] = (running[id] ?? 1) - 1
        const after = await readBalance($, id)
        const start = before[id]

        if (start !== undefined && after !== undefined) {
          const fall = Math.max(0, start - after)
          before[id] = after
          await update($, used, all => ({ ...all, [id]: (all[id] ?? 0) + fall }))
        }
      }
      await share($)
    }
  })

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'tracker',
      description: 'Show or hide the account tracker above the prompt',
    })
    $.clock.every(30_000, async () => {
      await readClaude($)
      await share($)
    })
    $.clock.every(300_000, () => readBalances($))
    void readClaude($)
    void readBalances($)
    void share($)

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await readClaude($)

    return next(e)
  })

  // A balance can also move from other sessions or the service's own site.
  on('turn.complete', async ($, e, next) => {
    void readBalances($)

    return next(e)
  })

  on('command.run', { command: 'tracker' }, async $ => {
    const hide = !(await read($, isHidden))
    await update($, isHidden, () => hide)

    return { text: hide ? 'Tracker hidden.' : 'Tracker shown.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const snapshot = await read($, claude)

    if (e.props.hasSurvey || snapshot === null || (await read($, isHidden))) {
      return next(e)
    }

    const held: Balances = await read($, balances)
    const own: Used = await read($, used)
    const all = await read($, totals)
    const { Box, Button, Text } = $.ui.resolve(e)

    const limit = (one: Window) => (
      <Box marginRight={3}>
        <Text>{NAMES[one.kind] ?? one.kind} </Text>
        <Text color={tone(one.percentUsed)}>{'▬'.repeat(filled(one.percentUsed))}</Text>
        <Text dimColor>{'▬'.repeat(10 - filled(one.percentUsed))}</Text>
        <Text>
          {' '}
          {Math.round(one.percentUsed)}% used, {Math.max(0, Math.round(100 - one.percentUsed))}% left
        </Text>
        {one.resetsAt && (
          <Text dimColor> · resets in {span(Date.parse(one.resetsAt) - snapshot.now)}</Text>
        )}
      </Box>
    )

    const service = ({ id, name }: (typeof SERVICES)[number]) => {
      const one = held[id]

      if (!one) return null

      if (one.left === undefined) {
        return <Text dimColor>{`${name}: ${one.note}`}</Text>
      }

      const usedText = all
        ? `this session used ${figure(own[id] ?? 0)} · all sessions used ${figure(all.used[id] ?? 0)}`
        : `this session used ${figure(own[id] ?? 0)}`
      const age = one.checkedAt === undefined ? '' : ` · checked ${span(snapshot.now - one.checkedAt)} ago`

      return (
        <Text>{`${name}: ${figure(one.left)} ${one.unit} left${one.plan ? ` (${one.plan})` : ''} · ${usedText}${age}`}</Text>
      )
    }

    return (
      <Box flexDirection="column">
        <Box flexWrap="wrap">
          {snapshot.windows.length === 0 && (
            <Text dimColor>Plan limits appear after the next reply.</Text>
          )}
          {snapshot.windows.map(limit)}
        </Box>
        {SERVICES.map(service)}
        <Box flexWrap="wrap">
          <Text dimColor>
            {snapshot.contextPercent !== null && `Context ${Math.round(snapshot.contextPercent)}% · `}
            {`Session ${span(snapshot.now - snapshot.startedAt)}`}
            {all && ` · ${all.sessions} session(s) open`}{' '}
          </Text>
          <Button
            key="refresh"
            label="Refresh"
            onPress={async () => {
              await readClaude($)
              await readBalances($)
              await share($)
            }}
          />
          <Button key="hide" label="Hide" onPress={() => update($, isHidden, () => true)} />
        </Box>
        {await next(e)}
      </Box>
    )
  })
}
