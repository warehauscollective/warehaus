import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import schema from '../schema';
import { runnerOf } from './agentRun';

type IndexDef = { indexDescriptor: string; fields: string[] };
type TableDef = { indexes: IndexDef[]; validator: { fields: Record<string, { isOptional: string; kind: string; members?: { value: unknown }[] }> } };

const agentRuns = (schema as unknown as { tables: Record<string, TableDef> }).tables.agentRuns;

describe('agentRuns queue (ADR-0015)', () => {
  it('has a queued status', () => {
    const status = agentRuns.validator.fields.status;
    assert.ok(status.members?.some((member) => member.value === 'queued'));
  });

  it('lets a queued row have no runner', () => {
    assert.equal(agentRuns.validator.fields.runnerId.isOptional, 'optional');
  });

  it('carries readyAt and attempt', () => {
    assert.equal(agentRuns.validator.fields.readyAt.kind, 'float64');
    assert.equal(agentRuns.validator.fields.attempt.kind, 'float64');
  });

  it('indexes the queue by status, kind and readyAt', () => {
    const index = agentRuns.indexes.find((row) => row.indexDescriptor === 'by_status_kind_readyAt');
    assert.deepEqual(index?.fields, ['status', 'kind', 'readyAt']);
  });

  it('reads a queued row as held by no runner', () => {
    assert.equal(runnerOf({}), '');
    assert.equal(runnerOf({ runnerId: 'mac-mini' }), 'mac-mini');
  });
});
