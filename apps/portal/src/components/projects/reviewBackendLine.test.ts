import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  APPROVED_AWAITING,
  APPROVED_HELPER,
  BACKEND_FAILED,
  BACKEND_FAILED_NO_LOG,
  BACKEND_ON_BRANCH,
  BACKEND_PUSHING,
  BACKEND_REPLACED_UNKNOWN,
  BACKEND_VIEW_LOG,
  MilestoneReviewSurface,
  backendReplacedCopy,
  deriveReviewVisual,
  previewBackendLine,
  reviewModelFromMilestone,
  type ReviewSurfaceModel,
} from './MilestoneReview';

Object.assign(globalThis, { React });

const LOG = 'https://github.com/warehauscollective/warehaus/actions/runs/1234567890';
const staff = { staff: true };

const base: ReviewSurfaceModel = {
  milestoneId: 'm',
  iteration: 2,
  status: 'Ready to Ship',
  approval: 'unreviewed',
  previewUrl: 'https://warehaus-portal-q7x2k9fbe-warehaus.vercel.app',
  localPreviewUrl: 'http://localhost:3100',
  prNumber: 108,
  prTitle: 'Inline client create',
  branch: 'feat/client-project-create',
  commit: 'aacb3e7',
  builtAt: 1,
  designCheck: 'pass',
  designCheckNote: null,
  history: [],
  tasks: [],
};

function card(model: ReviewSurfaceModel, extra: Record<string, unknown> = {}) {
  return renderToStaticMarkup(createElement(MilestoneReviewSurface, { model, layout: 'card', staff: true, ...extra }));
}

describe('backend state to copy', () => {
  it('uses the copy of the approved frames, character for character', () => {
    assert.equal(BACKEND_PUSHING, 'Pushing this branch’s backend to shared dev…');
    assert.equal(BACKEND_ON_BRANCH, 'Shared dev is running this branch’s backend');
    assert.equal(
      backendReplacedCopy('milestone/project-page-milestone-filters'),
      'Shared dev is now running the backend from milestone/project-page-milestone-filters',
    );
    assert.equal(backendReplacedCopy(null), 'Shared dev is now running the backend from another branch');
    assert.equal(BACKEND_REPLACED_UNKNOWN, 'Shared dev is now running the backend from another branch');
    assert.equal(BACKEND_FAILED_NO_LOG, 'Backend push failed · log unavailable');
    assert.equal(APPROVED_HELPER, `Approved · awaiting merge and deploy · ${APPROVED_AWAITING}`);
    assert.equal(BACKEND_FAILED, 'Backend push failed');
    assert.equal(BACKEND_VIEW_LOG, 'View log');
  });

  it('maps each stored state to one line', () => {
    assert.deepEqual(previewBackendLine({ previewBackend: 'pushing' }, staff), { kind: 'pushing', text: BACKEND_PUSHING, logHref: null });
    assert.deepEqual(previewBackendLine({ previewBackend: 'pushed' }, staff), { kind: 'on-branch', text: BACKEND_ON_BRANCH, logHref: null });
    assert.deepEqual(previewBackendLine({ previewBackend: 'replaced', previewBackendBy: 'main' }, staff), {
      kind: 'replaced',
      text: 'Shared dev is now running the backend from main',
      logHref: null,
    });
    assert.deepEqual(previewBackendLine({ previewBackend: 'failed', previewBackendLogUrl: LOG }, staff), {
      kind: 'failed',
      text: BACKEND_FAILED,
      logHref: LOG,
    });
  });

  it('shows no line until a push is reported', () => {
    assert.equal(previewBackendLine({}, staff), null);
    assert.equal(previewBackendLine({ previewBackend: null, previewBackendLogUrl: LOG, previewBackendBy: 'main' }, staff), null);
  });

  it('names no branch it was not given', () => {
    for (const by of [undefined, null, '', '   ']) {
      assert.equal(
        previewBackendLine({ previewBackend: 'replaced', previewBackendBy: by }, staff)?.text,
        'Shared dev is now running the backend from another branch',
      );
    }
  });

  it('links only an Actions run of this repository', () => {
    for (const url of [
      null,
      '',
      'http://github.com/warehauscollective/warehaus/actions/runs/1',
      'https://github.com/someone-else/warehaus/actions/runs/1',
      'https://github.com/warehauscollective/warehaus/actions/runs/1/job/2',
      'https://evil.example/github.com/warehauscollective/warehaus/actions/runs/1',
      'javascript:alert(1)',
    ]) {
      assert.deepEqual(previewBackendLine({ previewBackend: 'failed', previewBackendLogUrl: url }, staff), {
        kind: 'failed',
        text: BACKEND_FAILED_NO_LOG,
        logHref: null,
      });
    }
  });

  it('gives a viewer who is not staff nothing, in every state', () => {
    for (const state of ['pushing', 'pushed', 'replaced', 'failed'] as const) {
      assert.equal(
        previewBackendLine({ previewBackend: state, previewBackendLogUrl: LOG, previewBackendBy: 'main' }, { staff: false }),
        null,
      );
    }
  });
});

describe('backend line on the review card', () => {
  it('keeps the card on ready in every backend state', () => {
    for (const state of ['pushing', 'pushed', 'replaced', 'failed'] as const) {
      assert.equal(deriveReviewVisual({ ...base, previewBackend: state }), 'ready');
    }
  });

  it('renders the line inside the Vercel preview block, not the local one', () => {
    const html = card({ ...base, previewBackend: 'pushed' });
    const local = html.indexOf('data-testid="review-local-preview-box"');
    const vercel = html.indexOf('data-testid="review-preview-box"');
    const line = html.indexOf('data-testid="review-backend-line"');
    assert.ok(local >= 0 && vercel > local && line > vercel);
    assert.equal(html.split('data-testid="review-backend-line"').length - 1, 1);
    assert.match(html, /data-backend-state="on-branch"/);
    assert.ok(html.includes(BACKEND_ON_BRANCH));
  });

  it('renders pushing and replaced with their copy', () => {
    const pushing = card({ ...base, previewBackend: 'pushing' });
    assert.match(pushing, /data-backend-state="pushing"/);
    assert.ok(pushing.includes(BACKEND_PUSHING));
    const replaced = card({ ...base, previewBackend: 'replaced', previewBackendBy: 'milestone/project-page-milestone-filters' });
    assert.match(replaced, /data-backend-state="replaced"/);
    assert.ok(replaced.includes('Shared dev is now running the backend from milestone/project-page-milestone-filters'));
  });

  it('colours the Replaced icon with portal-warning and keeps its words on fg', () => {
    const html = card({ ...base, previewBackend: 'replaced', previewBackendBy: 'main' });
    assert.match(html, /data-testid="review-backend-icon" style="[^"]*color:var\(--portal-warning\)/);
    assert.match(html, /<p class="ds-mono" style="[^"]*color:var\(--fg\)[^"]*">Shared dev is now running the backend from main<\/p>/);
  });

  it('colours only the Failed icon with danger; the words stay on fg', () => {
    const html = card({ ...base, previewBackend: 'failed', previewBackendLogUrl: LOG });
    assert.match(html, /data-testid="review-backend-icon" style="[^"]*color:var\(--danger\)/);
    assert.match(html, /<p class="ds-mono" style="[^"]*color:var\(--fg\)[^"]*">Backend push failed<\/p>/);
  });

  it('shows the Approved helper line and a muted eyebrow bullet', () => {
    const html = card({
      ...base,
      approval: 'approved',
      previewBackend: 'pushed',
      history: [{ iteration: 2, decision: 'approve', notes: '', decidedByName: 'Peter', decidedAt: 1, source: 'portal', taskCount: 0 }],
    });
    assert.match(html, /data-review-state="approved"/);
    assert.ok(html.includes(APPROVED_HELPER));
    assert.match(html, /<svg[^>]*style="color:var\(--muted\)[^"]*"[^>]*><circle/);
    assert.equal(html.includes('var(--success'), false);
    assert.ok(html.includes(BACKEND_ON_BRANCH));
  });

  it('keeps the preview link on a failed push and opens the log in a new tab', () => {
    const html = card({ ...base, previewBackend: 'failed', previewBackendLogUrl: LOG });
    assert.match(html, /data-testid="review-open-preview"/);
    assert.match(html, /data-review-state="ready"/);
    assert.ok(html.includes(BACKEND_FAILED));
    const link = /<a [^>]*data-testid="review-backend-log"[^>]*>View log<\/a>/.exec(html)?.[0] ?? '';
    assert.ok(link.includes(`href="${LOG}"`));
    assert.ok(link.includes('target="_blank"'));
    assert.ok(link.includes('rel="noreferrer"'));
  });

  it('shows Backend push failed · log unavailable with no link when the stored log link is not an Actions run', () => {
    const html = card({ ...base, previewBackend: 'failed', previewBackendLogUrl: 'https://evil.example/log' });
    assert.ok(html.includes(BACKEND_FAILED_NO_LOG));
    assert.equal(html.includes('review-backend-log'), false);
    assert.equal(html.includes('evil.example'), false);
  });

  it('shows the line in the waiting block while the Vercel build is still running', () => {
    const html = card({ ...base, previewUrl: null, localPreviewUrl: null, previewBuild: 'building', previewBackend: 'pushing' });
    assert.match(html, /data-review-state="building"/);
    assert.ok(html.includes(BACKEND_PUSHING));
  });

  it('shows no backend line without the staff flag, and none when no push was reported', () => {
    const client = card({ ...base, previewBackend: 'failed', previewBackendLogUrl: LOG, previewBackendBy: 'main' }, { staff: false });
    assert.equal(client.includes('review-backend-line'), false);
    assert.equal(client.includes(BACKEND_FAILED), false);
    assert.equal(client.includes(LOG), false);
    assert.equal(card(base).includes('review-backend-line'), false);
  });

  it('carries the backend fields from the milestone review into the model', () => {
    const review = {
      iteration: 2,
      previewUrl: base.previewUrl,
      prNumber: 108,
      prTitle: 'Inline client create',
      branch: base.branch,
      commit: base.commit,
      builtAt: 1,
      designCheck: 'pass' as const,
      designCheckNote: null,
      previewBuild: null,
      previewBuildAttempt: null,
      previewBuildAt: null,
      previewDelete: null,
      previewDeleteAttempt: null,
      previewDeleteAt: null,
      previewBackend: 'replaced' as const,
      previewBackendLogUrl: null,
      previewBackendBy: 'main',
      deployFinishedAt: null,
      history: [],
    };
    const model = reviewModelFromMilestone({ id: 'm', name: 'Milestone', status: 'Ready to Ship', approval: 'unreviewed', rows: [], review });
    assert.equal(model.previewBackend, 'replaced');
    assert.equal(model.previewBackendBy, 'main');
    assert.equal(model.previewBackendLogUrl, null);
    const older = reviewModelFromMilestone({
      id: 'm',
      name: 'Milestone',
      status: 'Ready to Ship',
      approval: 'unreviewed',
      rows: [],
      review: { ...review, previewBackend: undefined, previewBackendLogUrl: undefined, previewBackendBy: undefined },
    });
    assert.equal(previewBackendLine(older, staff), null);
  });
});
