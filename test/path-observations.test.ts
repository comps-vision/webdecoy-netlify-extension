import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { classify } from '../src/sensor/classify';
import { pathObservation } from '../../clearance-worker/src/path-signals.generated';
import type { NetlifyContext } from '../src/sensor/netlify';

const fixtures: Array<{ path: string; observation: string }> = JSON.parse(
  readFileSync(new URL('../../../pkg/edgepath/testdata/observations.json', import.meta.url), 'utf8')
);
const headers = {
  'user-agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
  'accept-language': 'en',
  'sec-fetch-mode': 'navigate',
};

afterEach(() => vi.unstubAllGlobals());

it.each(fixtures)('classifies the shared path fixture $path', ({ path, observation }) => {
  const url = new URL(path, 'https://fixture.example');
  expect(classify(new Request(url, { headers }), url, pathObservation(url.pathname)).flags).toEqual(observation ? [observation] : []);
});

it('sends the path observations from the injected Netlify artifact', async () => {
  const env: Record<string, string> = {
    WEBDECOY_SITE_KEY: 'fixture-site',
    WEBDECOY_SCANNER_ID: 'fixture-scanner',
    WEBDECOY_SENSOR_KEY: 'fixture-key',
    WEBDECOY_INGEST: 'https://ingest.fixture',
  };
  vi.stubGlobal('Netlify', { env: { get: (name: string) => env[name] } });
  const payloads: Array<{ f: string[] }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_input: string, init: RequestInit) => {
    expect(new Headers(init.headers).get('x-wd-sensor-key')).toBe('fixture-key');
    payloads.push(JSON.parse(init.body as string));
    return new Response(null, { status: 204 });
  }));

  const artifact = readFileSync(
    process.env.WEBDECOY_NETLIFY_REPLAY_BUNDLE ?? new URL('../src/edge-functions/webdecoy-sensor.ts', import.meta.url)
  );
  const { default: handler } = await import(/* @vite-ignore */ 'data:text/javascript;base64,' + artifact.toString('base64'));
  for (const { path, observation } of fixtures) {
    payloads.length = 0;
    const pending: Promise<unknown>[] = [];
    const context: NetlifyContext = {
      ip: '192.0.2.5',
      requestId: 'fixture',
      site: { id: 'fixture', name: 'fixture', url: 'https://fixture.example' },
      waitUntil: (promise) => void pending.push(promise),
      next: async () => new Response('origin'),
    };
    expect(await handler(new Request(new URL(path, 'https://fixture.example'), { headers }), context)).toBeUndefined();
    await Promise.all(pending);
    expect(payloads.map(({ f }) => f)).toEqual(observation ? [[observation]] : []);
  }
});
