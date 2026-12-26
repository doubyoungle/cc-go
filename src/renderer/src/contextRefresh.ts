import type { UsageSnapshot } from './usageState'

/** Live SDK usage reports uncached input separately; historical calls already include caches. */
export function livePromptTokens(ev: UsageSnapshot): number | undefined {
  return ev.inputTokens !== undefined || ev.cacheReadTokens !== undefined || ev.cacheWriteTokens !== undefined
    ? (ev.inputTokens ?? 0) + (ev.cacheReadTokens ?? 0) + (ev.cacheWriteTokens ?? 0)
    : undefined
}

// Coalesce bursts of external transcript changes and reject out-of-order IPC results.
export function createContextRefresh(delay = 350) {
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = (): void => {
    generation++
    clearTimeout(timer)
  }
  return {
    cancel,
    schedule(active: () => boolean, load: () => Promise<UsageSnapshot>, apply: (usage: UsageSnapshot) => void) {
      cancel()
      const request = generation
      timer = setTimeout(async () => {
        if (!active()) return
        try {
          const latest = await load()
          if (request === generation && active()) apply(latest)
        } catch {
          // Leave the last known snapshot intact if the transcript is temporarily unavailable.
        }
      }, delay)
    }
  }
}
