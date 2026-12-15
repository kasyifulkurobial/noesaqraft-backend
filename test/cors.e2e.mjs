// An origin the API does not allow is refused with 403 (not a 500), preflight included; allowed origins keep working.
//   API_URL=http://127.0.0.1:4100/api/v1 node --test test/cors.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const BASE = new URL(process.env.API_URL || 'http://localhost:4000/api/v1');

// fetch() may not set the Origin header, so the request is made with node:http
function call(method, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: BASE.hostname, port: BASE.port, path: `${BASE.pathname}${path}`, method, headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('CORS: a refused origin is a 403', async (t) => {
  await t.test('1. A request from an origin that is not allowed is 403 with the CORS message', async () => {
    const r = await call('GET', '/health', { Origin: 'https://evil.example' });
    assert.equal(r.status, 403, r.body);
    assert.match(r.body, /Origin is not allowed by the CORS policy/);
    assert.equal(r.headers['access-control-allow-origin'], undefined, 'no CORS headers are granted');
  });

  await t.test('2. A preflight from an origin that is not allowed is 403 too', async () => {
    const r = await call('OPTIONS', '/contacts', { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' });
    assert.equal(r.status, 403, r.body);
  });

  await t.test('3. A local origin is allowed and gets its CORS headers', async () => {
    const r = await call('GET', '/health', { Origin: 'http://localhost:3000' });
    assert.equal(r.status, 200, r.body);
    assert.equal(r.headers['access-control-allow-origin'], 'http://localhost:3000');
    assert.equal(r.headers['access-control-allow-credentials'], 'true');
  });

  await t.test('4. A request without an Origin header (server to server, curl) is allowed', async () => {
    assert.equal((await call('GET', '/health')).status, 200);
  });
});
