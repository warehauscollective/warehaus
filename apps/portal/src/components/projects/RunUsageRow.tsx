import type { CSSProperties } from 'react';
import { RUN_KIND_LABEL, type RunRow } from '@convex/_lib/agentRun';
import { USAGE_NOT_REPORTED, modelLine, runWhen, usageCells } from './runUsageFormat';

const meta: CSSProperties = { fontSize: 11, lineHeight: '17px', color: 'var(--muted)', whiteSpace: 'nowrap' };
const value: CSSProperties = { fontSize: 12, lineHeight: '18px', fontWeight: 500, color: 'var(--fg)', whiteSpace: 'nowrap' };
/** Column widths of Molecule/Row/Run at 1440, so the six columns line up row to row. */
const WIDE_COLUMNS = '52px 44px 48px 48px 56px 40px';

/**
 * Molecule/Row/Run. `responsive` is the run feed: kind and time on the left,
 * the usage columns on the right from 768 up, stacked below. `stacked` is
 * the runner modal at every width.
 */
export function RunUsageRow({
  run,
  now,
  layout,
  yesterday = false,
}: {
  run: RunRow;
  now: number;
  layout: 'responsive' | 'stacked';
  /** Say Yesterday for a run started the day before. The runner modal does; the feed shows the date. */
  yesterday?: boolean;
}) {
  const wide = layout === 'responsive';
  const cells = usageCells(run.usage);
  const model = modelLine(run.model, run.effort);
  const when = runWhen(run.startedAt, now, { yesterday });
  return (
    <li
      data-testid="run-usage-row"
      data-run-kind={run.kind}
      data-usage={cells ? 'reported' : 'not-reported'}
      className={wide ? 'flex flex-col gap-1 md:flex-row md:items-start md:gap-6' : 'flex flex-col gap-1'}
      style={{ borderTop: '1px solid var(--border)', padding: '14px 0', listStyle: 'none' }}
    >
      {wide ? (
        <span className="ds-mono flex gap-3 md:w-[118px] md:shrink-0 md:flex-col md:gap-1">
          <span className="order-2 md:order-1" style={meta}>
            {RUN_KIND_LABEL[run.kind]}
          </span>
          <time className="order-1 md:order-2" dateTime={new Date(run.startedAt).toISOString()} style={meta}>
            {when}
          </time>
        </span>
      ) : (
        <span className="ds-mono flex gap-3">
          <time dateTime={new Date(run.startedAt).toISOString()} style={meta}>
            {when}
          </time>
          <span style={meta}>{RUN_KIND_LABEL[run.kind]}</span>
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span style={{ fontSize: 14, lineHeight: '21px', fontWeight: 500, color: 'var(--fg)', overflowWrap: 'anywhere' }}>{run.title}</span>
        {model ? (
          <span className="ds-mono" style={{ ...meta, whiteSpace: 'normal' }}>
            {model}
          </span>
        ) : null}
        {!cells ? (
          <span className={wide ? 'ds-mono md:hidden' : 'ds-mono'} data-testid="run-usage-none" style={meta}>
            {USAGE_NOT_REPORTED}
          </span>
        ) : null}
        {cells ? (
          <span className={wide ? 'ds-mono flex flex-wrap gap-x-4 gap-y-1 pt-1 md:hidden' : 'ds-mono flex flex-wrap gap-x-4 gap-y-1 pt-1'}>
            {cells.map((cell) => (
              <span key={cell.key} className="flex flex-col">
                <span style={{ ...meta, fontSize: 10, lineHeight: '14px' }}>{cell.key}</span>
                <span style={value}>{cell.value}</span>
              </span>
            ))}
          </span>
        ) : null}
      </span>
      {wide ? (
        cells ? (
          <span className="ds-mono hidden md:grid" style={{ gridTemplateColumns: WIDE_COLUMNS, columnGap: 16 }} data-testid="run-usage-cells">
            {cells.map((cell) => (
              <span key={cell.key} className="flex flex-col">
                <span style={{ ...meta, fontSize: 10, lineHeight: '14px' }}>{cell.key}</span>
                <span style={value}>{cell.value}</span>
              </span>
            ))}
          </span>
        ) : (
          <span className="ds-mono hidden self-center md:block" style={meta}>
            {USAGE_NOT_REPORTED}
          </span>
        )
      ) : null}
    </li>
  );
}
