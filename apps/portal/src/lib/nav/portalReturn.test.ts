import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';
import { getPortalTabForPath } from '@warehaus/logic';
import {
  fixtureReturnDetail,
  isTaskLocation,
  pickRestoreScroller,
  portalReturnLoadId,
  readPageScroll,
  taskCloseLabel,
  taskIdFromHref,
} from './portalReturn';
import { installNavSim, uninstallNavSim, type NavSim } from './portalReturnSim.test-helper';

describe('task close label', () => {
  it('reads the path tab, and ?tab= only on fixture preview', () => {
    assert.equal(taskCloseLabel('/'), 'Back to dashboard');
    assert.equal(taskCloseLabel('/activity'), 'Back to activity');
    assert.equal(taskCloseLabel('/projects'), 'Back to board');
    assert.equal(taskCloseLabel('/preview?tab=activity'), 'Back to activity');
    assert.equal(taskCloseLabel('/preview?tab=dashboard'), 'Back to dashboard');
    assert.equal(taskCloseLabel(null), 'Back to board');
  });

  it('opens /resources and /account as pages, not a side panel', () => {
    assert.equal(getPortalTabForPath('/resources'), 'resources');
    assert.equal(getPortalTabForPath('/resources/res-1'), 'resources');
    assert.equal(getPortalTabForPath('/account'), 'account');
    assert.equal(taskCloseLabel('/resources'), 'Back to resources');
    assert.equal(taskCloseLabel('/account'), 'Back to account');
    for (const file of ['../../components/pages/ResourcesContent.tsx', '../../components/pages/AccountContent.tsx']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      assert.equal(source.includes('Close details'), false);
      assert.equal(source.includes('aria-label="Details"'), false);
    }
  });
});

describe('task close returns to its origin', () => {
  afterEach(() => uninstallNavSim());

  const origins: { name: string; start: string[]; open: (sim: NavSim) => void; projectId: string | null }[] = [
    { name: 'the dashboard', start: ['/'], open: (sim) => sim.open('t1', 'push', '/tasks/t1'), projectId: 'p1' },
    { name: 'Activity', start: ['/', '/activity'], open: (sim) => sim.open('t1', 'push', '/tasks/t1'), projectId: 'p1' },
    {
      name: 'a project board',
      start: ['/projects', '/projects/p1?taskView=list'],
      open: (sim) => sim.open('t1', 'push', '/tasks/t1'),
      projectId: 'p1',
    },
    { name: 'a search opened on Activity', start: ['/', '/activity'], open: (sim) => sim.open('t1', 'replace', '/tasks/t1'), projectId: 'p1' },
  ];

  for (const origin of origins) {
    it(`closes back to ${origin.name}, at the same scroll, with no extra history entry`, () => {
      const sim = installNavSim(origin.start);
      const from = sim.here();
      const before = sim.entries();
      sim.scroll = 640;
      origin.open(sim);
      assert.equal(sim.here(), '/tasks/t1');
      sim.scroll = 0;
      sim.close('t1', { projectId: origin.projectId });
      assert.equal(sim.here(), from);
      assert.equal(sim.scroll, 640);
      assert.deepEqual(sim.entries().slice(0, before.length), before);
    });
  }

  it('closes back to Activity after a task opened inside the dialog', () => {
    const sim = installNavSim(['/activity']);
    sim.scroll = 320;
    sim.open('t1', 'push', '/tasks/t1');
    sim.hop('t2', '/tasks/t2');
    const action = sim.close('t2', { projectId: 'p1' });
    assert.equal(action.kind, 'back');
    assert.equal(sim.here(), '/activity');
    assert.equal(sim.scroll, 320);
  });

  it('treats a task opened from a task URL as a hop, not a new origin', () => {
    const sim = installNavSim(['/activity']);
    sim.open('t1', 'push', '/tasks/t1');
    sim.open('t2', 'replace', '/tasks/t2');
    sim.close('t2', { projectId: 'p1' });
    assert.equal(sim.here(), '/activity');
  });

  it('a deep link with no in-app origin replaces to its project', () => {
    const sim = installNavSim(['/tasks/t1']);
    const action = sim.close('t1', { projectId: 'p1' });
    assert.deepEqual(action, { kind: 'replace', href: '/projects/p1', to: null });
    assert.deepEqual(sim.entries(), ['/projects/p1']);
  });

  it('ignores a stale return from an earlier tab or load, another task, or bad data', () => {
    const stale = [
      JSON.stringify({ path: '/activity', scroll: 10, windowScroll: 0, taskId: 't1', mode: 'push', load: 'earlier-load' }),
      JSON.stringify({ path: '//evil.example', scroll: 0, windowScroll: 0, taskId: 't1', mode: 'push', load: portalReturnLoadId() }),
      JSON.stringify({ path: '/activity', scroll: 0, windowScroll: 0, taskId: 't9', mode: 'push', load: portalReturnLoadId() }),
      '/activity',
      '{',
    ];
    for (const raw of stale) {
      const sim = installNavSim(['/activity', '/tasks/t1']);
      sim.storeRaw(raw);
      const action = sim.close('t1', { projectId: 'p1' });
      assert.deepEqual(action, { kind: 'replace', href: '/projects/p1', to: null }, raw);
      assert.deepEqual(sim.entries(), ['/activity', '/projects/p1'], raw);
      uninstallNavSim();
    }
  });

  it('a return is read once', () => {
    const sim = installNavSim(['/activity']);
    sim.open('t1', 'push', '/tasks/t1');
    sim.close('t1', { projectId: 'p1' });
    sim.open('t1', 'push', '/tasks/t1');
    assert.equal(sim.close('t1', { projectId: 'p1' }).kind, 'back');
    assert.equal(sim.here(), '/activity');
  });
});

describe('fixture preview close', () => {
  afterEach(() => uninstallNavSim());

  it('restores the tab, project, doc, and resource the task was opened from', () => {
    assert.equal(fixtureReturnDetail('/preview?tab=activity').tab, 'activity');
    assert.equal(fixtureReturnDetail('/preview?tab=account').tab, 'account');
    assert.equal(fixtureReturnDetail('/preview?tab=resources&doc=d1').doc, 'd1');
    assert.deepEqual(fixtureReturnDetail('/preview?tab=projects&project=p1'), {
      tab: 'projects',
      project: 'p1',
      task: null,
      doc: null,
      resource: null,
    });
    assert.equal(fixtureReturnDetail('/preview').tab, 'dashboard');
  });

  it('a board open inside preview only drops the task, and a row open goes back', () => {
    const sim = installNavSim(['/preview?tab=projects&project=p1']);
    sim.open('t1', 'inline', '');
    assert.equal(sim.close('t1', { fixtures: true, projectId: 'p1' }).kind, 'inline');
    assert.equal(sim.here(), '/preview?tab=projects&project=p1');
    uninstallNavSim();
    const row = installNavSim(['/preview?tab=activity']);
    row.open('t1', 'push', '/preview?tab=projects&task=t1');
    row.hop('t2', '/preview?tab=projects&task=t2');
    const action = row.close('t2', { fixtures: true, projectId: 'p1' });
    assert.equal(action.kind, 'back');
    assert.equal(row.here(), '/preview?tab=activity');
    assert.equal(fixtureReturnDetail(row.here()).tab, 'activity');
  });

  it('knows a task URL is not an origin', () => {
    assert.equal(isTaskLocation('/tasks/t1', ''), true);
    assert.equal(isTaskLocation('/preview', '?tab=projects&task=t1'), true);
    assert.equal(isTaskLocation('/activity', ''), false);
    assert.equal(taskIdFromHref('/tasks/t%201?x=1'), 't 1');
    assert.equal(taskIdFromHref('/projects/p1'), null);
  });
});

describe('restore scroll target', () => {
  it('reads the furthest-scrolled page scroller and restores into one tall enough', () => {
    assert.equal(readPageScroll([{ scrollTop: 0 }, { scrollTop: 480 }]), 480);
    const short = { scrollHeight: 900, clientHeight: 800 };
    const tall = { scrollHeight: 3000, clientHeight: 800 };
    assert.equal(pickRestoreScroller([short, tall], 480), tall);
    assert.equal(pickRestoreScroller([short], 480), null);
    assert.equal(pickRestoreScroller([tall], 0), null);
  });
});
