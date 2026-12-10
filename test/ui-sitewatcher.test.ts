// @vitest-environment jsdom
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

class Events {
  static current: Events;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() { Events.current = this; }
  close() { /* noop */ }
  emit(services: unknown[]) {
    this.onmessage?.({ data: JSON.stringify({ generatedAt: Date.now(), overallStatus: 'ok', services, alerts: [], resolvedAlerts: [] }) });
  }
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 20));
const service = (sites: unknown[]) => ({
  id: 'sitewatcher', name: 'SiteWatcher', status: 'up', health: '', url: 'https://status.example/sites',
  checkTime: Date.now(), metrics: { kind: 'sitewatcher', sites },
});
beforeAll(async () => {
  localStorage.setItem('homelab-nexus-language', 'en');
  const html = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../public/index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.lastIndexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  vi.stubGlobal('EventSource', Events);
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = String(input);
    const data = url.includes('/api/summary') ? { generatedAt: Date.now(), services: [], alerts: [], resolvedAlerts: [] }
      : url.includes('/api/health') ? { status: 'ok', version: 'test' }
      : url.includes('/api/bookmarks') ? { bookmarks: [] } : url.includes('/api/monitor-urls') ? { urls: {} }
      : { bgImage: null, bgBlur: 20, bgPresets: [] };
    return { ok: true, json: async () => data };
  }));
  await import('../public/app.js');
  await flush();
});
afterAll(() => vi.unstubAllGlobals());

it('keeps the Sites section hidden when no source is configured', () => {
  expect(document.getElementById('sitewatcher-wrap')?.hidden).toBe(true);
});
it('keeps Sites separate, renders names safely and distinguishes pause/no data/history', async () => {
  Events.current.emit([service([
    { name: '<img src=x onerror=alert(1)>', state: 'available', successPercent: 99 },
    { name: 'down.example', state: 'unavailable', successPercent: 50 },
    { name: 'paused.example', state: 'paused', successPercent: null },
    { name: 'unknown.example', state: 'no_recent_data', successPercent: null },
  ])]);
  await flush();
  const wrap = document.getElementById('sitewatcher-wrap')!;
  expect(wrap.hidden).toBe(false);
  expect(wrap.textContent).toContain('Sites');
  expect(wrap.querySelector('img')).toBeNull();
  expect(wrap.textContent).toContain('<img src=x onerror=alert(1)>');
  expect(wrap.textContent).toContain('Paused');
  expect(wrap.textContent).toContain('No recent data');
  expect(wrap.textContent).toContain('99.00%');
  expect(wrap.textContent).not.toContain('null');
  expect(document.querySelectorAll('#kuma .monitor')).toHaveLength(0);
  const language = document.getElementById('language-select') as HTMLSelectElement;
  language.value = 'es'; language.dispatchEvent(new Event('change', { bubbles: true }));
  expect(wrap.textContent).toContain('Sitios');
  expect(wrap.textContent).toContain('En pausa');
});
it('does not present a cached available state as current after source failure', async () => {
  Events.current.emit([{ ...service([{ name: 'cached.example', state: 'available', successPercent: 100 }]),
    status: 'unknown', metricsStaleSince: Date.now() - 90_000 }]);
  await flush();
  const wrap = document.getElementById('sitewatcher-wrap')!;
  expect(wrap.classList.contains('stale')).toBe(true);
  expect(wrap.querySelector('.monitor-badge.up')).toBeNull();
  expect(wrap.querySelector('.monitor-badge')?.textContent).toBe('Sin datos recientes');
  Events.current.emit([{ id: 'sitewatcher', status: 'unknown', checkTime: Date.now() }]);
  await flush();
  expect(wrap.textContent).toContain('Fuente no disponible');
  expect(wrap.querySelectorAll('.monitor')).toHaveLength(0);
});
