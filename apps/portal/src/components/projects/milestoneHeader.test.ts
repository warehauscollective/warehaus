import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MILESTONE_PARAM } from '@/lib/nav/portalLink';
import { milestoneHeaderTrail, milestonePlayStatus, projectPageSearchKey } from './milestoneHeader';

function trail(tasksPage: boolean, page = true) {
  const calls: string[] = [];
  const result = milestoneHeaderTrail({
    tasksPage,
    projectName: 'Warehaus Portal',
    milestoneName: 'Visitor Check-In',
    page,
    onProjects: () => calls.push('projects'),
    onProject: () => calls.push('project'),
    onOverview: () => calls.push('overview'),
  });
  return { result, calls };
}

describe('milestone Page header trail', () => {
  it('shows Projects / project / milestone on the overview and goes back to the project', () => {
    const { result, calls } = trail(false);
    assert.deepEqual(result.full.map((crumb) => crumb.label), ['Projects', 'Warehaus Portal', 'Visitor Check-In']);
    assert.deepEqual(result.full.map((crumb) => crumb.testId), ['nav-breadcrumb-parent', 'nav-breadcrumb-middle', 'nav-breadcrumb-current']);
    assert.equal(result.full[2]?.onClick, undefined);
    assert.deepEqual(result.compact.map((crumb) => crumb.label), ['Projects', 'Warehaus Portal']);
    assert.equal(result.back.label, 'Warehaus Portal');
    result.back.onClick();
    result.full[0]?.onClick?.();
    assert.deepEqual(calls, ['project', 'projects']);
  });

  it('on Tasks, the milestone crumb and back lead to the overview', () => {
    const { result, calls } = trail(true);
    assert.equal(result.back.label, 'Visitor Check-In');
    result.back.onClick();
    result.full[2]?.onClick?.();
    assert.deepEqual(calls, ['overview', 'overview']);
  });

  it('drops the Projects crumb on a project tile', () => {
    const { result } = trail(false, false);
    assert.deepEqual(result.compact.map((crumb) => crumb.label), ['Warehaus Portal']);
    assert.deepEqual(result.full.map((crumb) => crumb.label), ['Warehaus Portal', 'Visitor Check-In']);
  });
});

describe('milestone compact row status action', () => {
  it('moves one step, plays Shipped from Ready to Ship, and has none on Shipped or Parked', () => {
    assert.equal(milestonePlayStatus('Idea'), 'Planning');
    assert.equal(milestonePlayStatus('Awaiting Go'), 'Building');
    assert.equal(milestonePlayStatus('Ready to Ship'), 'Shipped');
    assert.equal(milestonePlayStatus('Shipped'), null);
    assert.equal(milestonePlayStatus('Parked'), null);
  });
});

describe('back to the tab you came from', () => {
  it('closing a milestone (clearing ?milestone=) does not re-read the project tab', () => {
    const open = projectPageSearchKey(`tab=details&${MILESTONE_PARAM}=m123`, MILESTONE_PARAM);
    const closed = projectPageSearchKey('tab=details', MILESTONE_PARAM);
    assert.equal(open, closed);
    assert.notEqual(projectPageSearchKey('tab=activity', MILESTONE_PARAM), closed);
  });
});
