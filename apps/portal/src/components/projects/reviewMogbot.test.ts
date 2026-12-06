import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MilestoneReviewSurface, OPEN_IN_MOGBOT, mogbotHelper, reviewModelFromMilestone, type ReviewSurfaceModel } from './MilestoneReview';

Object.assign(globalThis, { React });

const MOGBOT = 'mogbot://open?repo=warehauscollective%2Fwarehaus&branch=milestone%2Fx&milestone=m';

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

function card(model: ReviewSurfaceModel) {
  return renderToStaticMarkup(createElement(MilestoneReviewSurface, { model, layout: 'card', staff: true }));
}

describe('Open in Mogbot on the review card', () => {
  it('uses the copy of the approved frame, character for character', () => {
    assert.equal(OPEN_IN_MOGBOT, 'Open in Mogbot');
    assert.equal(
      mogbotHelper('feat/client-project-create'),
      'Staff only · opens feat/client-project-create in Mogbot. Pushes from Mogbot update this card and the preview.',
    );
  });

  it('renders a plain link to the mogbot:// URL beside the previews, only when the link is set', () => {
    const html = card({ ...base, mogbotUrl: MOGBOT });
    const link = /<a href="([^"]+)" data-testid="review-open-in-mogbot"[^>]*>Open in Mogbot<\/a>/.exec(html);
    assert.ok(link, 'Open in Mogbot link');
    assert.equal(link[1]?.replaceAll('&amp;', '&'), MOGBOT);
    assert.equal(/target=/.test(link[0]), false);
    assert.ok(html.indexOf('review-preview-box') < html.indexOf('review-open-in-mogbot'));
    assert.match(html, /Pushes from Mogbot update this card and the preview\./);
    for (const mogbotUrl of [null, undefined]) {
      assert.equal(card({ ...base, mogbotUrl }).includes('review-mogbot'), false);
    }
  });

  it('carries mogbotUrl from the milestone view into the model', () => {
    const review = {
      iteration: 1, previewUrl: null, prNumber: null, prTitle: null, branch: 'milestone/x', commit: null, builtAt: null,
      designCheck: 'pending' as const, designCheckNote: null, previewBuild: null, previewBuildAttempt: null, previewBuildAt: null,
      previewDelete: null, previewDeleteAttempt: null, previewDeleteAt: null, deployFinishedAt: null, history: [],
    };
    const milestone = { id: 'm', name: 'M', status: 'Ready to Ship' as const, approval: 'unreviewed' as const, rows: [], review };
    assert.equal(reviewModelFromMilestone({ ...milestone, mogbotUrl: MOGBOT }).mogbotUrl, MOGBOT);
    assert.equal(reviewModelFromMilestone(milestone).mogbotUrl, null);
  });

  it('never imports the native bridge or reads the user agent', () => {
    for (const file of ['./MilestoneReview.tsx', './MilestoneListCard.tsx']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      assert.equal(source.includes(['@warehaus', 'native-bridge'].join('/')), false, file);
      assert.equal(/userAgent/.test(source), false, file);
    }
  });
});
