import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { backToBuildingOffer, openTasksLine } from './backToBuilding';

describe('Back to Building offer', () => {
  it('shows staff the open count on a Ready to Ship milestone with open tasks', () => {
    assert.deepEqual(backToBuildingOffer({ staff: true, status: 'Ready to Ship', openCount: 3 }), { line: '3 open tasks' });
    assert.equal(openTasksLine(1), '1 open task');
  });

  it('is hidden for clients, other statuses, no open task, and a running merge', () => {
    assert.equal(backToBuildingOffer({ staff: false, status: 'Ready to Ship', openCount: 2 }), null);
    assert.equal(backToBuildingOffer({ staff: true, status: 'Building', openCount: 2 }), null);
    assert.equal(backToBuildingOffer({ staff: true, status: 'Ready to Ship', openCount: 0 }), null);
    assert.equal(backToBuildingOffer({ staff: true, status: 'Ready to Ship', openCount: 2, locked: true }), null);
  });
});
