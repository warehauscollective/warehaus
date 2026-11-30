import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FEED_EMPTY_BODY, MilestoneRunFeed, feedRunnerLine, fixtureRunFeed, usageStripCells } from './MilestoneRunFeed';

// The test runner compiles JSX to React.createElement, so React has to be in scope.
Object.assign(globalThis, { React });

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const render = (view: string | null) => {
  const fixture = fixtureRunFeed(view);
  return renderToStaticMarkup(createElement(MilestoneRunFeed, { ...fixture, onLoadEarlier: () => undefined }));
};
const rows = (html: string) => html.match(/<li data-testid="run-usage-row"[\s\S]*?<\/li>/g) ?? [];

describe('run feed usage', () => {
  it('names the model and effort in the runner line, and the mode when the run sent none', () => {
    const run = fixtureRunFeed(null).model!.run!;
    assert.equal(feedRunnerLine(run), 'Runner peter-mbp · claude-opus-5-5 · medium effort · Claude Code');
    assert.equal(feedRunnerLine({ ...run, model: null, effort: null }), 'Runner peter-mbp · interactive · Claude Code');
  });

  it('shows the milestone totals strip as on the frames', () => {
    const html = render(null);
    assert.match(text(html), /MILESTONE USAGE PLANNING \$0\.42 1 run · 61k tokens · 2m 10s BUILD \$9\.86 6 runs · 1\.9M tokens · 48m DESIGN CHECK \$0\.71 1 run · 140k tokens · 4m 02s MILESTONE TOTAL \$10\.99 8 runs · 2\.1M tokens · 54m/);
    assert.deepEqual(
      usageStripCells(fixtureRunFeed(null).usage!).map((cell) => cell.key),
      ['PLANNING', 'BUILD', 'DESIGN CHECK', 'MILESTONE TOTAL'],
    );
  });

  it('lists each run with its kind, time, title, model and usage, or Usage not reported', () => {
    const html = render(null);
    assert.match(text(html), /RUNS · 5/);
    const list = rows(html);
    assert.equal(list.length, 5);
    // The wide columns and the stacked ones are both in the markup; CSS shows one.
    assert.match(text(list[0]!), /^BUILD 11:42 AM Task 04 · Build milestone overview claude-opus-5-5 · medium effort IN 31\.0k OUT 9\.8k CACHE 688k COST \$2\.61 TIME 9m 40s TURNS 52/);
    assert.match(text(list[1]!), /^DESIGN CHECK 11:20 AM Design check · Ready to Ship screens claude-sonnet-5-5 · low effort IN 12\.4k OUT 2\.1k CACHE 128k COST \$0\.71 TIME 4m 02s TURNS 17/);
    assert.match(text(list[2]!), /^BUILD 10:58 AM Task 03 · Approve responsive layout claude-opus-5-5 · medium effort IN 18\.2k OUT 6\.4k CACHE 412k COST \$1\.84 TIME 7m 03s TURNS 38/);
    assert.match(text(list[3]!), /^PLAN 10:21 AM Plan · Optimize Runner Performance and Visibility claude-opus-5-5 · high effort IN 9\.1k OUT 3\.3k CACHE 48k COST \$0\.42 TIME 2m 10s TURNS 11/);
    assert.match(text(list[4]!), /^BUILD Nov 29 Task 02 · Interactive session claude-opus-5-5 · medium effort Usage not reported/);
    assert.match(list[4]!, /data-usage="not-reported"/);
  });

  it('puts the latest events and the footer after the runs', () => {
    const plain = text(render(null));
    assert.ok(plain.indexOf('RUNS · 5') < plain.indexOf('LATEST EVENTS'));
    assert.match(plain, /Load earlier Events are short summaries\. No secrets, no full logs\.$/);
    assert.doesNotMatch(plain, /Showing/);
  });

  it('shows the offline line before the totals', () => {
    const plain = text(render('offline'));
    assert.match(plain, /RUN FEED · RUNNER OFFLINE Runner peter-mbp · claude-opus-5-5 · medium effort · Claude Code peter-mbp has not reported for a while\. Its open run stays claimed until the runner comes back or ends it\. MILESTONE USAGE/);
  });

  it('has no totals or runs while empty, loading or failed', () => {
    for (const view of ['empty', 'planning', 'error']) {
      const html = render(view);
      assert.doesNotMatch(html, /run-feed-usage|run-usage-row/);
    }
    assert.match(text(render('empty')), new RegExp(FEED_EMPTY_BODY.replace(/\./g, '\\.')));
    assert.equal(FEED_EMPTY_BODY, 'Events show here once a runner starts work on this milestone. Usage totals start with the first planning run.');
    const loading = renderToStaticMarkup(
      createElement(MilestoneRunFeed, { state: 'loading', model: fixtureRunFeed(null).model, usage: fixtureRunFeed(null).usage }),
    );
    assert.doesNotMatch(loading, /run-feed-usage|run-usage-row/);
  });

  it('leaves the strip out when the milestone has no runs counted', () => {
    const fixture = fixtureRunFeed(null);
    const usage = { ...fixture.usage!, total: { ...fixture.usage!.total, runs: 0 } };
    assert.doesNotMatch(renderToStaticMarkup(createElement(MilestoneRunFeed, { ...fixture, usage })), /run-feed-usage/);
  });
});
