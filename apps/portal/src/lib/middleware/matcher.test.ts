import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { config } from '../../../middleware';

// Next compiles each matcher source as a full-path pattern. The single
// matcher here is a plain regex group, so anchoring it reproduces that.
const matchers = config.matcher.map((source) => new RegExp(`^${source}$`));
const runsMiddleware = (path: string) => matchers.some((re) => re.test(path));

describe('middleware matcher', () => {
  it('lets the favicon files through without the auth redirect', () => {
    for (const path of ['/icon.svg', '/apple-icon.png', '/favicon.ico']) {
      assert.equal(runsMiddleware(path), false, path);
    }
  });

  it('still runs on pages', () => {
    for (const path of ['/', '/login', '/projects', '/preview/approvals']) {
      assert.equal(runsMiddleware(path), true, path);
    }
  });
});
