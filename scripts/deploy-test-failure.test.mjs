import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { DEFAULT_LOG, SHARED_DEV, sharedDevEndpoint, testReports } from './deploy-test-failure.mjs';

test('only graceful-mastiff-960 is accepted', () => {
  assert.deepEqual(sharedDevEndpoint(`https://${SHARED_DEV}.convex.site`), { ok: true, url: `https://${SHARED_DEV}.convex.site/deploy-run` });
  for (const bad of [
    'https://unique-turtle-383.convex.site',
    `http://${SHARED_DEV}.convex.site`,
    `https://${SHARED_DEV}.convex.site.evil.example`,
    `https://evil.example/${SHARED_DEV}.convex.site`,
    '',
    undefined,
  ]) {
    assert.equal(sharedDevEndpoint(bad).ok, false, String(bad));
  }
});

test('the recorded run is started, Convex deployed, then Vercel failed with the fixture log', () => {
  const reports = testReports('k17run', 'a'.repeat(40), readFileSync(DEFAULT_LOG, 'utf8'));
  assert.deepEqual(reports.map((report) => report.event), ['started', 'convex_ok', 'failed']);
  const failed = reports[2];
  assert.equal(failed.step, 'vercel');
  assert.match(failed.log, /Module not found/);
  assert.ok(Buffer.byteLength(failed.log, 'utf8') <= 4096);
});
