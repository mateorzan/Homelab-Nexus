// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { loadConfig, missingRequiredSettings } from '../src/config.js';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
it('enables SiteWatcher only when configured and does not replace required services', async () => {
  vi.spyOn(fs, 'readFile').mockRejectedValue(new Error('no Docker secrets'));
  for (const name of ['BESZEL_URL', 'UPTIMEKUMA_URL', 'GOTIFY_URL', 'OPNSENSE_URL', 'SITEWATCHER_URL']) vi.stubEnv(name, '');
  expect((await loadConfig()).services).toEqual([]);
  vi.stubEnv('SITEWATCHER_URL', ' https://status.example/sites ');
  const { services, credentials } = await loadConfig();
  expect(services.map((service) => service.id)).toEqual(['sitewatcher']);
  expect(services[0].url).toBe('https://status.example/sites');
  expect(missingRequiredSettings(services, credentials)).toContain('UPTIMEKUMA_URL');
});

it('does not expose a rejected credential-bearing source URL in the summary config', async () => {
  vi.spyOn(fs, 'readFile').mockRejectedValue(new Error('no Docker secrets'));
  vi.stubEnv('SITEWATCHER_URL', 'https://owner:secret@status.example/sites?token=private');
  const { services } = await loadConfig();
  const configured = services.find((service) => service.id === 'sitewatcher');
  expect(configured).toBeDefined();
  expect(configured?.url).toBe('');
});
