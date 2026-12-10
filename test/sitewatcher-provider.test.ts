// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { check } from '../src/providers/sitewatcher.js';
import type { ProviderCtx, SiteWatcherMetrics } from '../src/types.js';

const ctx: ProviderCtx = {
  service: { id: 'sitewatcher', name: 'SiteWatcher', icon: '', url: 'https://status.example/homelab/' },
  credentials: {},
};
const totals = { successful: 99, failed: 1, unknown: 0, sample_count: 100, success_percent: 99 };
const site = (state: unknown, history: unknown = totals) => ({
  domain: 'example.org', current_state: state, latest_availability: 'available', totals: history,
});
function response(data: unknown) {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => data });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
afterEach(() => vi.unstubAllGlobals());

describe('SiteWatcher public status page', () => {
  it('fetches only the configured public page and preserves the 0–100 percentage', async () => {
    const fetch = response({ domains: [site('available')] });
    const result = await check(ctx);
    expect(fetch.mock.calls[0][0]).toBe('https://status.example/homelab/data?days=1');
    expect(fetch.mock.calls[0][1].headers).toEqual({});
    expect(result.status).toBe('up');
    expect((result.metrics as SiteWatcherMetrics).sites[0]).toEqual({
      name: 'example.org', state: 'available', successPercent: 99,
    });
    expect(result.alerts).toBeUndefined();
  });
  it.each(['paused', 'no_recent_data', 'future-state'])('does not use historical availability for %s', async (state) => {
    response({ domains: [site(state)] });
    const result = await check(ctx);
    expect(result.status).toBe('unknown');
    expect((result.metrics as SiteWatcherMetrics).sites[0].state).not.toBe('available');
  });
  it.each([{ state: ['available'] }, { state: { value: 'available' } }, { state: null }])('does not coerce malformed current states into healthy', async ({ state }) => {
    response({ domains: [site(state)] });
    const result = await check(ctx);
    expect(result.status).toBe('unknown');
    expect((result.metrics as SiteWatcherMetrics).sites[0].state).toBe('no_recent_data');
  });
  it('counts current outages and preserves partial coverage', async () => {
    response({ domains: [site('available'), { ...site('unavailable'), domain: 'down.example' }] });
    expect((await check(ctx)).status).toBe('degraded');
    response({ domains: [site('unavailable')] });
    expect((await check(ctx)).status).toBe('down');
    response({ domains: [site('available'), { ...site('no_recent_data'), domain: 'unknown.example' }] });
    expect((await check(ctx)).status).toBe('degraded');
  });
  it.each([
    { successful: 0, failed: 0, unknown: 0, sample_count: 0, success_percent: 100 },
    { successful: 0, failed: 0, unknown: 3, sample_count: 3, success_percent: null },
    { ...totals, success_percent: null },
    { ...totals, success_percent: '99' },
    { ...totals, success_percent: 101 },
  ])('does not invent a percentage for incomplete or unknown history', async (history) => {
    response({ domains: [site('available', history)] });
    expect(((await check(ctx)).metrics as SiteWatcherMetrics).sites[0].successPercent).toBeNull();
  });
  it.each([null, {}, { domains: null }, { domains: [null] }, { domains: [{ domain: '' }] }])('fails safely on malformed JSON', async (data) => {
    response(data);
    const result = await check(ctx);
    expect(result.status).toBe('unknown');
    expect(result.metrics).toBeUndefined();
  });
  it('handles an empty public page and network failure without alerts', async () => {
    response({ domains: [] });
    expect((await check(ctx)).status).toBe('unknown');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('private upstream details')));
    const result = await check(ctx);
    expect(result.status).toBe('unknown');
    expect(result.health).not.toContain('private');
    expect(result.alerts).toBeUndefined();
  });
  it.each(['file:///etc/passwd', 'https://user:secret@example.com/status', 'https://example.com/status?token=secret'])('rejects credentials and unsupported URL forms', async (url) => {
    const fetch = response({ domains: [] });
    expect((await check({ ...ctx, service: { ...ctx.service, url } })).status).toBe('unknown');
    expect(fetch).not.toHaveBeenCalled();
  });
});
