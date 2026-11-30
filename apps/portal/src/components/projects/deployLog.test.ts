import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { deployLogFixture, type DeployLogRow } from '@convex/_lib/deploy';
import { DeployLogView, deploySteps, workflowLabel, type DeployLogListState } from './DeployLog';

// The test runner compiles JSX to React.createElement, so React has to be in scope.
Object.assign(globalThis, { React });

const NOW = Date.UTC(2026, 10, 30, 12);
const base: DeployLogRow = deployLogFixture('list')[0]!;
const view = (rows: DeployLogRow[], state: DeployLogListState = 'ready', narrow = false) =>
  renderToStaticMarkup(
    createElement(DeployLogView, { rows, summary: null, state, narrow, now: NOW, onLoadMore: () => undefined }),
  );
const states = (row: DeployLogRow) => deploySteps(row).map((step) => step.state);

describe('deploySteps', () => {
  it('a done run has every step done, the start on Dispatch and the finish on Vercel', () => {
    const steps = deploySteps(base);
    assert.deepEqual(states(base), ['done', 'done', 'done']);
    assert.equal(steps[0]?.note, 'Started 15:02 UTC');
    assert.equal(steps[2]?.note, 'Built 15:06 UTC');
  });

  it('a run failed at Vercel shows Dispatch and Convex done and Vercel failed', () => {
    const failed = deployLogFixture('failed')[0]!;
    assert.deepEqual(states(failed), ['done', 'done', 'failed']);
  });

  it('a run that never started fails at Dispatch and the rest did not run', () => {
    const steps = deploySteps({ ...base, status: 'failed', step: 'dispatch', convexDone: false });
    assert.deepEqual(steps.map((step) => step.state), ['failed', 'waiting', 'waiting']);
    assert.equal(steps[1]?.note, 'Did not run');
  });

  it('a running run marks the step in hand active', () => {
    assert.deepEqual(states(deployLogFixture('running')[0]!), ['done', 'done', 'active']);
    assert.deepEqual(states({ ...base, status: 'starting', step: null, finishedAt: null }), ['active', 'waiting', 'waiting']);
    assert.deepEqual(states({ ...base, status: 'running', step: null, convexDone: false, finishedAt: null }), ['done', 'active', 'waiting']);
  });
});

describe('workflowLabel', () => {
  it('names the run number from a GitHub Actions URL', () => {
    assert.equal(workflowLabel('https://github.com/o/r/actions/runs/152'), 'Workflow portal-deploy #152');
    assert.equal(workflowLabel('https://example.com'), 'Workflow');
  });
});

describe('DeployLogView', () => {
  it('lists one row per run, newest first, with the first row open at 1440', () => {
    const rows = deployLogFixture('list');
    const html = view(rows);
    assert.equal(html.match(/data-testid="deploy-log-row"/g)?.length, rows.length);
    assert.equal(html.match(/data-testid="deploy-log-detail"/g)?.length, 1);
    assert.ok(html.indexOf(rows[0]!.sha) < html.indexOf(rows[1]!.sha));
    assert.match(html, /Deploys · 3/);
  });

  it('opens workflow links in a new tab without a referrer', () => {
    const html = view(deployLogFixture('list'));
    assert.match(html, /href="https:\/\/github.com\/warehauscollective\/warehaus\/actions\/runs\/3" target="_blank" rel="noreferrer"/);
  });

  it('links released milestones to their tile', () => {
    const html = view(deployLogFixture('list'));
    assert.match(html, /href="\?milestone=fixture-filters"/);
    assert.match(html, /1 commit with no milestone/);
  });

  it('shows the failure line on a failed run', () => {
    const html = view(deployLogFixture('failed'));
    assert.match(html, /data-deploy-status="failed"/);
    assert.match(html, /Failed · Vercel/);
    assert.match(html, /data-testid="deploy-log-failure"/);
  });

  it('has empty, loading and Show more states', () => {
    assert.match(view([]), /data-testid="deploy-log-empty"/);
    assert.match(view([], 'loading'), /data-testid="deploy-log-loading"/);
    const more = view(deployLogFixture('list'), 'more');
    assert.match(more, /data-testid="deploy-log-more"/);
    assert.match(more, /Show more/);
    assert.doesNotMatch(view(deployLogFixture('list')), /deploy-log-more/);
  });

  it('at 390 rows carry Details and no inline detail', () => {
    const html = view(deployLogFixture('list'), 'ready', true);
    assert.doesNotMatch(html, /data-testid="deploy-log-detail"/);
    assert.match(html, />Details</);
  });
});

describe('ProjectRoadmap Deploys tab', () => {
  const source = readFileSync(new URL('./ProjectRoadmap.tsx', import.meta.url), 'utf8');

  it('offers the tab only when useDeploysTab says so, and renders DeployLog only for staff', () => {
    assert.match(source, /\.\.\.\(deploysTab \? \[\{ id: 'deploys', label: 'Deploys' \}\] : \[\]\)/);
    assert.match(source, /projectTab === 'deploys' && page && staff \? \(\s*<DeployLog/);
    assert.match(source, /pane === 'deploys' && staff/);
  });
});

describe('useDeploysTab', () => {
  const source = readFileSync(new URL('./DeployLog.tsx', import.meta.url), 'utf8');

  it('skips the summary read for clients and fixtures', () => {
    assert.match(source, /const querying = staff && page && live && !fixtures;/);
    assert.match(source, /if \(!staff\) return null;/);
  });
});
