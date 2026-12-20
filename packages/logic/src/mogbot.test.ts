import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildMogbotLink, isMogbotMilestoneBranch, isMogbotRepo } from './mogbot';

const BASE = { repo: 'warehauscollective/warehaus', branch: 'milestone/review-and-iterate-in-mogbot' };

describe('buildMogbotLink', () => {
  it('builds the open link with only repo and branch, both encoded', () => {
    const link = buildMogbotLink(BASE);
    assert.equal(link, 'mogbot://open?repo=warehauscollective%2Fwarehaus&branch=milestone%2Freview-and-iterate-in-mogbot');
    const url = new URL(link!);
    assert.equal(url.protocol, 'mogbot:');
    assert.equal(url.host, 'open');
    assert.deepEqual([...url.searchParams.keys()], ['repo', 'branch']);
    assert.equal(url.searchParams.get('repo'), BASE.repo);
    assert.equal(url.searchParams.get('branch'), BASE.branch);
  });

  it('ignores extra input: no milestone id, preview or token reaches the link', () => {
    const link = buildMogbotLink({
      ...BASE,
      milestoneId: 'k57abc123',
      previewUrl: 'https://x.vercel.app',
      localPreviewUrl: 'http://localhost:3100',
    } as Parameters<typeof buildMogbotLink>[0]);
    assert.equal(link, buildMogbotLink(BASE));
  });

  it('trims the values', () => {
    assert.equal(buildMogbotLink({ repo: ` ${BASE.repo} `, branch: ` ${BASE.branch}\n` }), buildMogbotLink(BASE));
  });

  it('returns null for a repo that is not owner/name', () => {
    for (const repo of ['', 'warehaus', 'a/b/c', '-owner/name', 'owner/', '/name', 'owner/na me', 'owner/..', 'https://github.com/a/b', 'a/b&branch=main']) {
      assert.equal(buildMogbotLink({ ...BASE, repo }), null, repo);
    }
  });

  it('returns null for a branch that fails the milestone/<slug> rule', () => {
    for (const branch of ['', 'main', 'milestone/', 'milestone/Upper', 'milestone/-x', 'feature/x', 'milestone/a/b', 'milestone/a&repo=x', `milestone/${'a'.repeat(49)}`]) {
      assert.equal(buildMogbotLink({ ...BASE, branch }), null, branch);
    }
    assert.notEqual(buildMogbotLink({ ...BASE, branch: `milestone/${'a'.repeat(48)}` }), null);
  });
});

describe('Mogbot rules', () => {
  it('matches the runner branch and repo rules', () => {
    assert.equal(isMogbotMilestoneBranch('milestone/launch-2'), true);
    assert.equal(isMogbotMilestoneBranch('main'), false);
    assert.equal(isMogbotRepo('warehauscollective/warehaus'), true);
    assert.equal(isMogbotRepo('warehaus'), false);
  });
});
