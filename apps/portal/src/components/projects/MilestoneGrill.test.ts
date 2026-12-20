import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MilestoneRoadmapView } from '@convex/_lib/milestones';
import { PREVIEW_MILESTONE_BRIEF, withGrillFixture } from '@/lib/data/milestoneRoadmap';
import { GRILL_NO_REPOSITORY } from '@convex/_lib/grillSession';
import { briefAnswers, briefMetaLine, grillCard, grillSavedLine, statusGrillAction } from './milestoneGrillView';
import { canNextRound, fixturePreview, grillViewState, type GrillPreviewState } from './grillSessionView';

Object.assign(globalThis, { React });
const { MilestoneBriefSection, MilestoneGrillCard } = await import('./MilestoneGrill');
const { GrillSessionView } = await import('./GrillSessionModal');

const AT = Date.parse('2026-11-30T15:42:00Z');
const base = {
  id: 'm-1',
  name: 'Optimize Runner Performance and Visibility',
  objective: 'See token usage.',
  goals: ['Every run shows its model'],
  status: 'Planning',
} as Pick<MilestoneRoadmapView, 'id' | 'name' | 'objective' | 'goals' | 'status' | 'planning' | 'grill'>;
const open = { ...base, grill: { status: 'open' as const, brief: PREVIEW_MILESTONE_BRIEF.slice(0, 2).join('\n\n'), updatedAt: AT } };
const done = { ...base, grill: { status: 'done' as const, brief: PREVIEW_MILESTONE_BRIEF.join('\n\n'), updatedAt: AT } };

const brief = (milestone: Pick<MilestoneRoadmapView, 'status' | 'grill'>) =>
  renderToStaticMarkup(createElement(MilestoneBriefSection, { milestone }));
const card = (milestone: typeof base) =>
  renderToStaticMarkup(
    createElement(MilestoneGrillCard, {
      milestone,
      onOpen: () => undefined,
      onStart: () => undefined,
      onFinish: () => undefined,
    }),
  );

describe('brief answers', () => {
  it('reads question and answer blocks, and a block with no question', () => {
    assert.deepEqual(briefAnswers('Who is it for?\nStaff.\n\nPlain note.'), [
      { question: 'Who is it for?', answer: 'Staff.' },
      { question: null, answer: 'Plain note.' },
    ]);
    assert.deepEqual(briefAnswers('## What is out?\nA: Billing.'), [{ question: 'What is out?', answer: 'Billing.' }]);
    assert.deepEqual(briefAnswers('   '), []);
  });

  it('counts answers in the meta lines', () => {
    assert.equal(briefMetaLine(undefined), 'Not grilled');
    assert.equal(briefMetaLine(open.grill), 'Grilling · 2 answers so far');
    assert.equal(briefMetaLine({ ...open.grill, brief: '' }), 'Grilling · No answers yet');
    assert.equal(briefMetaLine(done.grill), 'From grilling · 4 answers · Nov 30, 10:42 AM');
    assert.equal(grillSavedLine(done.grill), '4 answers saved to the Brief · last at 10:42 AM');
    assert.equal(grillSavedLine({ ...open.grill, brief: '' }), 'No answers saved to the Brief yet');
  });
});

describe('Brief section', () => {
  it('grilled: every answer and the runner note', () => {
    const html = brief(done);
    assert.match(html, /data-brief="grilled"/);
    assert.equal(html.match(/data-testid="milestone-brief-answer"/g)?.length, 4);
    assert.match(html, /What did we decide\?/);
    assert.match(html, /The runner reads the Brief when it plans and when it builds each task\./);
  });

  it('grilling: answers so far and the note that planning waits', () => {
    const html = brief(open);
    assert.match(html, /data-brief="grilling"/);
    assert.equal(html.match(/data-testid="milestone-brief-answer"/g)?.length, 2);
    assert.match(html, /Planning waits for Done grilling, plan now\./);
  });

  it('none: the empty line on Idea or Planning, nothing once building', () => {
    const html = brief({ status: 'Planning' });
    assert.match(html, /data-brief="none"/);
    assert.match(html, /No grilled answers yet\./);
    assert.equal(brief({ status: 'Building' }), '');
    assert.match(brief({ status: 'Building', grill: done.grill }), /data-brief="grilled"/);
  });
});

describe('Grill first card', () => {
  it('offers Grill first on Idea or Planning, not while a plan is written or later', () => {
    assert.equal(grillCard({ status: 'Idea' }), 'offer');
    assert.equal(grillCard({ status: 'Planning', planning: 'queued' }), 'offer');
    assert.equal(grillCard({ status: 'Planning', planning: 'running' }), null);
    assert.equal(grillCard({ status: 'Building' }), null);
    assert.equal(grillCard({ status: 'Planning', grill: open.grill }), 'hold');
    const html = card({ ...base, planning: 'queued' });
    assert.match(html, /data-grill="offer"/);
    assert.match(html, /Waiting for a runner to plan/);
    assert.match(html, />Grill first</);
    assert.equal(card({ ...base, status: 'Building' }), '');
  });

  it('while open: on hold, Done grilling, plan now, Answer questions and the saved line', () => {
    const html = card(open);
    assert.match(html, /PLANNING · ON HOLD/);
    assert.match(html, /Done grilling, plan now/);
    assert.match(html, /data-testid="milestone-grill-answer"[^>]*>Answer questions</);
    assert.match(html, /Answer the runner&#x27;s questions in the grilling window\./);
    assert.match(html, /2 answers saved to the Brief · last at 10:42 AM/);
  });

  it('the planning line is about planning, not grilling; a refused start shows its reason', () => {
    const idea = card({ ...base, status: 'Idea' });
    assert.match(idea, /Grill before planning/);
    assert.doesNotMatch(idea, /Waiting for a runner/);
    const refused = renderToStaticMarkup(
      createElement(MilestoneGrillCard, {
        milestone: { ...base, status: 'Idea' },
        error: GRILL_NO_REPOSITORY,
        onOpen: () => undefined,
        onStart: () => undefined,
        onFinish: () => undefined,
      }),
    );
    assert.match(refused, /role="alert"[^>]*>This project has no repository for a runner, so grilling cannot start\./);
  });

  it('has no prompt to copy any more', () => {
    const html = card(open);
    assert.doesNotMatch(html, /Copy grilling prompt|Paste the grilling prompt|Grok/);
    assert.doesNotMatch(html, /grilling-prompt/);
  });
});

describe('status grill action', () => {
  it('starts on Idea or Planning, continues while open, gone later and while planning runs', () => {
    assert.deepEqual(statusGrillAction({ status: 'Idea' }), { label: 'Grill to docs', mode: 'start' });
    assert.deepEqual(statusGrillAction({ status: 'Planning', planning: 'queued' }), { label: 'Grill to docs', mode: 'start' });
    assert.deepEqual(statusGrillAction({ status: 'Planning', grill: open.grill }), { label: 'Continue grilling', mode: 'open' });
    assert.equal(statusGrillAction({ status: 'Planning', planning: 'running' }), null);
    assert.equal(statusGrillAction({ status: 'Awaiting Go' }), null);
    assert.equal(statusGrillAction({ status: 'Building', grill: done.grill }), null);
  });
});

describe('grill fixtures', () => {
  const seed = { id: 'm-x', status: 'Building', rows: [], openCount: 1, doneCount: 0 } as unknown as MilestoneRoadmapView;
  it('open, done and none', () => {
    assert.equal(withGrillFixture(seed, 'open').grill?.status, 'open');
    assert.equal(withGrillFixture(seed, 'done').grill?.status, 'done');
    assert.equal(withGrillFixture(seed, 'none').grill, undefined);
    assert.equal(withGrillFixture(seed, 'none').status, 'Planning');
  });
});

describe('milestone grilling modal after answers are sent', () => {
  const modal = (state: GrillPreviewState) => {
    const p = fixturePreview(state, 'milestone', AT);
    return renderToStaticMarkup(
      createElement(GrillSessionView, {
        session: p.session,
        scope: 'milestone',
        targetName: base.name,
        now: AT,
        readOnly: p.readOnly,
        sessions: p.sessions,
        onClose: () => undefined,
        onSend: () => undefined,
        onRetry: () => undefined,
        onFinish: () => undefined,
        onFinishGrilling: () => undefined,
        onNextRound: () => undefined,
      }),
    );
  };
  const buttons = (html: string) => (html.match(/<button[^>]*data-testid="([^"]+)"/g) ?? []).map((tag) => /data-testid="([^"]+)"/.exec(tag)![1]);

  it('answered: Finish grilling and Next round; no new round starts on its own', () => {
    assert.equal(grillViewState(fixturePreview('answered', 'milestone', AT).session), 'answered');
    assert.deepEqual(buttons(modal('answered')), ['grill-finish-grilling', 'grill-next-round']);
  });

  it('round 12: Next round is hidden and only Finish grilling shows', () => {
    const session = fixturePreview('answered-last', 'milestone', AT).session!;
    assert.equal(canNextRound(session), false);
    assert.deepEqual(buttons(modal('answered-last')), ['grill-finish-grilling']);
  });

  it('finishing, ended by Claude and the read-only transcript offer only Close', () => {
    assert.equal(grillViewState(fixturePreview('finishing', 'milestone', AT).session), 'finishing');
    assert.deepEqual(buttons(modal('finishing')), ['grill-close']);
    assert.deepEqual(buttons(modal('ended')), ['grill-close']);
    const transcript = modal('transcript');
    assert.match(transcript, /data-grill-state="transcript"/);
    // The earlier session has no open action without onOpenSession: Close is the only button.
    assert.deepEqual(buttons(transcript), ['grill-close']);
    assert.doesNotMatch(transcript, /textarea|grill-composer/);
  });
});
