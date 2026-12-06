import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildMogbotLink, isMogbotMilestoneBranch, isMogbotRepo } from './mogbot';

const BASE = { repo: 'warehauscollective/warehaus', branch: 'milestone/review-and-iterate-in-mogbot', milestoneId: 'k57abc123' };
const VERCEL = 'https://warehaus-portal-git-milestone-review-warehaus-collective.vercel.app';
const LOCAL = 'http://localhost:3100/projects';

describe('buildMogbotLink', () => {
  it('builds the open link with repo, branch and milestone, every value encoded', () => {
    assert.equal(
      buildMogbotLink(BASE),
      'mogbot://open?repo=warehauscollective%2Fwarehaus&branch=milestone%2Freview-and-iterate-in-mogbot&milestone=k57abc123',
    );
  });

  it('adds the Vercel preview and the local preview in that order', () => {
    const link = buildMogbotLink({ ...BASE, previewUrl: VERCEL, localPreviewUrl: LOCAL });
    assert.equal(
      link,
      `mogbot://open?repo=warehauscollective%2Fwarehaus&branch=milestone%2Freview-and-iterate-in-mogbot&milestone=k57abc123&preview=${encodeURIComponent(VERCEL)}&local=${encodeURIComponent(LOCAL)}`,
    );
    const url = new URL(link!);
    assert.equal(url.protocol, 'mogbot:');
    assert.equal(url.host, 'open');
    assert.equal(url.searchParams.get('repo'), BASE.repo);
    assert.equal(url.searchParams.get('branch'), BASE.branch);
    assert.equal(url.searchParams.get('milestone'), BASE.milestoneId);
    assert.equal(url.searchParams.get('preview'), VERCEL);
    assert.equal(url.searchParams.get('local'), LOCAL);
  });

  it('treats empty preview values as absent', () => {
    assert.equal(buildMogbotLink({ ...BASE, previewUrl: '  ', localPreviewUrl: null }), buildMogbotLink(BASE));
  });

  it('encodes characters that would break the query', () => {
    const link = buildMogbotLink({ ...BASE, localPreviewUrl: 'http://localhost:3100/a?b=1&c=2#d' });
    assert.match(link!, /&local=http%3A%2F%2Flocalhost%3A3100%2Fa%3Fb%3D1%26c%3D2%23d$/);
    assert.equal(new URL(link!).searchParams.get('local'), 'http://localhost:3100/a?b=1&c=2#d');
  });

  it('returns null for a repo that is not owner/name', () => {
    for (const repo of ['', 'warehaus', 'a/b/c', '-owner/name', 'owner/', '/name', 'owner/na me', 'owner/..', 'https://github.com/a/b']) {
      assert.equal(buildMogbotLink({ ...BASE, repo }), null, repo);
    }
  });

  it('returns null for a branch that fails the milestone/<slug> rule', () => {
    for (const branch of ['', 'main', 'milestone/', 'milestone/Upper', 'milestone/-x', 'feature/x', 'milestone/a/b', `milestone/${'a'.repeat(49)}`]) {
      assert.equal(buildMogbotLink({ ...BASE, branch }), null, branch);
    }
    assert.notEqual(buildMogbotLink({ ...BASE, branch: `milestone/${'a'.repeat(48)}` }), null);
  });

  it('returns null without a usable milestone id', () => {
    for (const milestoneId of ['', ' ', 'a b', 'a/b']) {
      assert.equal(buildMogbotLink({ ...BASE, milestoneId }), null, milestoneId);
    }
  });

  it('returns null when the Vercel preview points at production or is not https', () => {
    for (const previewUrl of [
      'https://unique-turtle-383.convex.cloud',
      'https://warehaus-portal.vercel.app?d=unique-turtle-383',
      'prod:unique-turtle-383|key',
      'prod:anything',
      'https://x.vercel.app/?deploy=prod:abc',
      'http://warehaus-portal-git-x-warehaus-collective.vercel.app',
      'https://localhost:3100',
      'https://graceful-mastiff-960.convex.site',
      'https://user:pw@warehaus-portal-git-x-warehaus-collective.vercel.app',
      'not a url',
    ]) {
      assert.equal(buildMogbotLink({ ...BASE, previewUrl }), null, previewUrl);
    }
  });

  it('returns null when the local preview is not localhost or names production', () => {
    for (const localPreviewUrl of [
      'http://example.com',
      'http://warehaus-portal.vercel.app',
      'https://warehaus-portal-git-x-warehaus-collective.vercel.app',
      'http://localhost:3100/?convex=https://unique-turtle-383.convex.cloud',
      'file:///tmp/index.html',
      'localhost:3100',
    ]) {
      assert.equal(buildMogbotLink({ ...BASE, localPreviewUrl }), null, localPreviewUrl);
    }
    assert.notEqual(buildMogbotLink({ ...BASE, localPreviewUrl: 'http://127.0.0.1:3200' }), null);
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
