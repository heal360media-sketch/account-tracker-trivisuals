import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { ServiceRow } from '../types'

type Service = {
  label: string
  url: string
  header: string
  path: string
  keySlot: 1 | 2 | 3
  prefix?: string
  unit?: string
}

type Options = {
  services: string
  key_1: string
  key_2: string
  key_3: string
}

type Http = {
  http: {
    fetch: (
      url: string,
      init?: { headers?: Record<string, string> },
    ) => Promise<{ ok: boolean; status: number; text: string }>
  }
}

const rows = atom(
  { plugin: 'universal-balance-band', key: 'rows' } as const,
  [] as ServiceRow[],
)

// Labels the person chose to hide from the band.
const hidden = atom(
  { plugin: 'universal-balance-band', key: 'hidden' } as const,
  [] as string[],
)

// Whether the settings toggles are open.
const isOpen = atom(
  { plugin: 'universal-balance-band', key: 'isOpen' } as const,
  false,
)

function parseServices(raw: string): Service[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as Service[]) : []
  } catch {
    return []
  }
}

// Reads a dotted path such as "data.balance" out of a JSON value.
function getPath(value: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => {
    if (node !== null && typeof node === 'object') {
      return (node as Record<string, unknown>)[key]
    }
    return undefined
  }, value)
}

async function checkService(
  http: Http,
  service: Service,
  key: string,
): Promise<ServiceRow> {
  if (!key) {
    return { label: service.label, text: 'no key set', checkedAt: Date.now() }
  }
  try {
    const headerValue = service.prefix ? `${service.prefix} ${key}` : key
    const res = await http.http.fetch(service.url, {
      headers: { [service.header]: headerValue },
    })
    if (!res.ok) {
      return { label: service.label, text: `HTTP ${res.status}`, checkedAt: Date.now() }
    }
    const value = getPath(JSON.parse(res.text), service.path)
    const shown =
      typeof value === 'number'
        ? value.toFixed(2)
        : value === undefined
          ? 'no value at path'
          : String(value)
    const unit = service.unit ? ` ${service.unit}` : ''
    return { label: service.label, text: `${shown}${unit} left`, checkedAt: Date.now() }
  } catch {
    return { label: service.label, text: 'unavailable', checkedAt: Date.now() }
  }
}

async function refreshAll(
  http: Http,
  services: Service[],
  keys: Record<1 | 2 | 3, string>,
): Promise<ServiceRow[]> {
  return Promise.all(services.map(s => checkService(http, s, keys[s.keySlot])))
}

export const register: Register = (on, options) => {
  const opts = options as unknown as Options
  const services = parseServices(opts.services ?? '[]')
  const keys = {
    1: opts.key_1 ?? '',
    2: opts.key_2 ?? '',
    3: opts.key_3 ?? '',
  }

  on('session.start', async ($, e, next) => {
    const fresh = await refreshAll($, services, keys)
    await update($, rows, () => fresh)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const fresh = await refreshAll($, services, keys)
    await update($, rows, () => fresh)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (services.length === 0) {
      return next(e)
    }
    const list = await read($, rows)
    const off = await read($, hidden)
    const open = await read($, isOpen)
    const { Box, Text, Button } = $.ui.resolve(e)

    const shown = list.filter(r => !off.includes(r.label))
    const line = shown.length
      ? shown.map(r => `${r.label}: ${r.text}`).join(' · ')
      : 'all services hidden'

    return (
      <Box>
        <Box>
          <Text dimColor>{line}</Text>
          <Button
            key="settings"
            label={open ? 'Done' : 'Settings'}
            onPress={() => update($, isOpen, o => !o)}
          />
        </Box>
        {open
          ? services.map(s => (
              <Button
                key={s.label}
                label={`${off.includes(s.label) ? 'Show' : 'Hide'} ${s.label}`}
                onPress={() =>
                  update($, hidden, cur =>
                    cur.includes(s.label)
                      ? cur.filter(x => x !== s.label)
                      : [...cur, s.label],
                  )
                }
              />
            ))
          : null}
      </Box>
    )
  })
}
