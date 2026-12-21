/**
 * 会话能力清单：把 Claude Code CLI 的 `system:init` 事件里报告的
 * `mcp_servers` / `agents` / `skills` 归一化成界面可用的结构。
 *
 * CLI 对这几项给过不同形态（字符串数组 / 带 name 的对象数组），这里统一成
 * 稳定结构，界面只读这一份。纯函数，无副作用，方便单测。
 */
import type { SessionCapabilities } from '../shared/types'

export interface McpServerEntry {
  name: string
  status?: string
}

/** init 里的 mcp_servers → [{ name, status }]（兼容字符串条目） */
export function mcpServersFromInit(value: unknown): McpServerEntry[] {
  if (!Array.isArray(value)) return []
  const out: McpServerEntry[] = []
  for (const raw of value) {
    if (typeof raw === 'string') {
      if (raw) out.push({ name: raw })
      continue
    }
    const o = raw as { name?: unknown; status?: unknown }
    const name = typeof o?.name === 'string' ? o.name : ''
    if (!name) continue
    out.push({ name, status: typeof o?.status === 'string' ? o.status : undefined })
  }
  return out
}

/** init 里的 agents / skills → 名字数组（字符串或带 name 的对象） */
export function namesFromInit(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const raw of value) {
    if (typeof raw === 'string') {
      if (raw) out.push(raw)
      continue
    }
    const o = raw as { name?: unknown }
    if (typeof o?.name === 'string' && o.name) out.push(o.name)
  }
  return out
}

/** 从一个 init 事件对象里拼出完整的能力清单 */
export function capabilitiesFromInit(init: {
  mcpServers?: unknown
  agents?: unknown
  skills?: unknown
}): SessionCapabilities {
  return {
    mcpServers: mcpServersFromInit(init.mcpServers),
    agents: namesFromInit(init.agents),
    skills: namesFromInit(init.skills)
  }
}
