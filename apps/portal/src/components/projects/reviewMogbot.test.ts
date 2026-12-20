import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MilestoneReviewSurface, reviewModelFromMilestone, type ReviewSurfaceModel } from './MilestoneReview';

Object.assign(globalThis, { React });

const MOGBOT = 'mogbot://open?repo=warehauscollective%2Fwarehaus&branch=milestone%2Fx';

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

describe('Open in Mogbot is not on the review card', () => {
  // Figma 2026-12-20: the Overview has one Open in Mogbot button, in the milestone
  // loop's Branch · PR (OpenInMogbotButton); the ReviewCard's Mogbot row is hidden.
  it('renders no Mogbot row, even for a milestone that carries the link', () => {
    const html = card({ ...base, mogbotUrl: MOGBOT } as ReviewSurfaceModel);
    assert.equal(html.includes('review-mogbot'), false);
    assert.equal(html.includes('Open in Mogbot'), false);
    assert.equal(html.includes('mogbot://'), false);
  });

  it('does not carry mogbotUrl from the milestone view into the review model', () => {
    const review = {
      iteration: 1, previewUrl: null, prNumber: null, prTitle: null, branch: 'milestone/x', commit: null, builtAt: null,
      designCheck: 'pending' as const, designCheckNote: null, previewBuild: null, previewBuildAttempt: null, previewBuildAt: null,
      previewDelete: null, previewDeleteAttempt: null, previewDeleteAt: null, deployFinishedAt: null, history: [],
    };
    const milestone = { id: 'm', name: 'M', status: 'Ready to Ship' as const, approval: 'unreviewed' as const, rows: [], review, mogbotUrl: MOGBOT };
    assert.equal('mogbotUrl' in reviewModelFromMilestone(milestone), false);
  });

  it('never imports the native bridge or reads the user agent', () => {
    for (const file of ['./MilestoneReview.tsx', './MilestoneListCard.tsx', './OpenInMogbotButton.tsx']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      assert.equal(source.includes(['@warehaus', 'native-bridge'].join('/')), false, file);
      assert.equal(/userAgent/.test(source), false, file);
    }
  });
});
