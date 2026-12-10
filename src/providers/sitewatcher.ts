import type { ProviderCtx, ProviderResult, SiteWatcherMetrics } from '../types.js';
import { fetchJson } from './http.js';

type Site = SiteWatcherMetrics['sites'][number];

function percentage(value: unknown): number | null {
  if (!value || typeof value !== 'object') return null;
  const { successful, failed, success_percent: percent } = value as Record<string, unknown>;
  if (typeof successful !== 'number' || !Number.isSafeInteger(successful) || successful < 0
      || typeof failed !== 'number' || !Number.isSafeInteger(failed) || failed < 0
      || successful + failed === 0) return null;
  return typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 100
    ? percent : null;
}

export function publicStatusPageUrl(input: string): URL {
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || url.search || url.hash) throw new Error('Public status-page URL required');
  return url;
}

export async function check(ctx: ProviderCtx): Promise<ProviderResult> {
  try {
    const url = publicStatusPageUrl(ctx.service.url);
    url.pathname = url.pathname.replace(/\/+$/, '') + '/data';
    url.search = '?days=1';
    const data = await fetchJson<{ domains?: unknown }>(url.toString());
    if (!data || !Array.isArray(data.domains)) throw new Error('Invalid public summary');
    const sites: Site[] = data.domains.map((raw: unknown) => {
      if (!raw || typeof raw !== 'object') throw new Error('Invalid site');
      const row = raw as Record<string, unknown>;
      if (typeof row.domain !== 'string' || !row.domain.trim()) throw new Error('Invalid site name');
      const state = (typeof row.current_state === 'string'
        && ['available', 'unavailable', 'paused'].includes(row.current_state)
        ? row.current_state : 'no_recent_data') as Site['state'];
      return { name: row.domain, state, successPercent: percentage(row.totals) };
    });
    const up = sites.some((site) => site.state === 'available');
    const down = sites.some((site) => site.state === 'unavailable');
    const missing = sites.some((site) => site.state === 'no_recent_data');
    const status = !up && !down ? 'unknown' : down && !up ? 'down'
      : down || missing ? 'degraded' : 'up';
    return { status, health: `${sites.length} sites`, metrics: { kind: 'sitewatcher', sites } };
  } catch {
    // The source is unavailable, not proof that its monitored websites are down.
    return { status: 'unknown', health: 'SiteWatcher source unavailable' };
  }
}
