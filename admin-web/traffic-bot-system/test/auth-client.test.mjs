import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

// Exercise the same TypeScript module the browser imports, without a DOM runner.
const source = readFileSync(new URL('../src/lib/auth-client.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const client = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

test('protected requests use a bearer token only for the configured API', async (t) => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  globalThis.window = Object.assign(new EventTarget(), { localStorage: storage, sessionStorage: storage });
  t.after(() => { delete globalThis.window; });
  let status = 200;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.ok(url.startsWith(client.API_BASE_URL + '/'));
    assert.equal(init.headers.get('Authorization'), 'Bearer test-token');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    return new Response('{}', { status });
  });
  await assert.rejects(client.authorizedFetch('/ai/analyze-logs'), /Sign in/);
  client.saveAccessToken('test-token');
  await assert.rejects(client.authorizedFetch('https://example.org'), /Invalid API path/);
  await assert.rejects(client.authorizedFetch('//example.org'), /Invalid API path/);
  assert.equal(fetch.mock.callCount(), 0);

  await client.me('test-token');
  await client.authorizedFetch('/ai/analyze-logs', { method: 'POST' });
  status = 403;
  await client.authorizedFetch('/firewall/rules');
  assert.equal(client.getAccessToken(), 'test-token');
  status = 401;
  storage.setItem('log-curator:raw-access-log', 'example');
  await client.authorizedFetch('/streams/status');
  assert.equal(client.getAccessToken(), null);
  assert.equal(storage.getItem('log-curator:raw-access-log'), null);
  assert.equal(fetch.mock.callCount(), 4);
});
