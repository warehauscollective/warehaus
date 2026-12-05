'use client';

import { Icon } from '@/components/ui/Icon';
import type { CSSProperties, ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MOTION_SPRING, MOTION_TRANSITION, PRESS_SCALE, useReducedMotionSafe } from '@/lib/design/motion';
import { Bevel, Eyebrow as UiEyebrow } from '@warehaus/ui';
import { PORTAL_SURFACE_RADIUS } from '@/lib/design/portal-chrome';

export function Eyebrow({ children }: { children: ReactNode }) {
  return <UiEyebrow>{children}</UiEyebrow>;
}

export function Pill({
  children,
  color,
  className,
}: {
  children: ReactNode;
  color?: string;
  className?: string;
}) {
  return (
    <span className={className ? `ds-pill ${className}` : 'ds-pill'} style={color ? { color, borderColor: color } : undefined}>
      {children}
    </span>
  );
}

/** Filled status from the task review row: no border, muted text, chevron. */
export function StatusBadge({ children }: { children: ReactNode }) {
  return (
    <span
      className="ds-mono"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        border: 0,
        borderRadius: 999,
        padding: '3px 8px',
        fontSize: 12,
        lineHeight: '18px',
        color: 'var(--muted)',
        background: 'var(--surface-2)',
      }}
    >
      {children}
      <Icon name="ArrowDown2" size="2xs" />
    </span>
  );
}

export function Section({
  id,
  children,
  style,
}: {
  id: string;
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <section
      data-section={id}
      style={{
        paddingBlock: 'clamp(2.5rem, 1.5rem + 4vw, 4.5rem)',
        ...style,
      }}
    >
      {children}
    </section>
  );
}

export function Surface({
  children,
  style,
}: {
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <Bevel
      corners="br"
      radius={PORTAL_SURFACE_RADIUS}
      cut={1.75}
      shoulder={0.625}
      fill="var(--surface)"
      stroke="var(--border)"
      style={{ padding: 'var(--s-6)', ...style }}
    >
      {children}
    </Bevel>
  );
}

export function ButtonSpinner() {
  return (
    <span
      aria-hidden
      className="inline-block animate-spin"
      style={{
        width: 14,
        height: 14,
        borderRadius: 999,
        border: '1.5px solid currentColor',
        borderRightColor: 'transparent',
        flex: '0 0 auto',
      }}
    />
  );
}

const LABEL_ROW = 'inline-flex items-center justify-center gap-2';

/**
 * Button content with an optional loading state. When the caller passes
 * `loading` (true or false), both states sit in one grid cell so the button
 * keeps its width, and AnimatePresence cross-fades the label to spinner plus
 * label. Without `loading`, children render as before.
 */
export function ButtonContent({ loading, children }: { loading?: boolean; children: ReactNode }) {
  if (loading === undefined) return <>{children}</>;
  const cell: CSSProperties = { gridArea: '1 / 1' };
  return (
    <span style={{ display: 'inline-grid', placeItems: 'center' }}>
      <span aria-hidden className={LABEL_ROW} style={{ ...cell, visibility: 'hidden' }}>
        {children}
      </span>
      <span aria-hidden className={LABEL_ROW} style={{ ...cell, visibility: 'hidden' }}>
        <ButtonSpinner />
        {children}
      </span>
      <AnimatePresence initial={false}>
        <motion.span
          key={loading ? 'loading' : 'idle'}
          className={LABEL_ROW}
          style={cell}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={MOTION_TRANSITION.fast}
        >
          {loading ? <ButtonSpinner /> : null}
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** Loading-aware button state shared by the button primitives. */
export function buttonLoadingState({ disabled, loading }: { disabled?: boolean; loading?: boolean }) {
  const inactive = Boolean(disabled || loading);
  return {
    disabled: inactive,
    ariaBusy: loading ? true : undefined,
  } as const;
}

function usePress(inactive: boolean) {
  const reduced = useReducedMotionSafe();
  return inactive || reduced ? {} : { whileTap: { scale: PRESS_SCALE }, transition: MOTION_SPRING.press };
}

export function PrimaryButton({
  children,
  type = 'button',
  onClick,
  disabled,
  className,
  title,
  solidWhenDisabled = false,
  disabledOpacity = 0.55,
  width,
  minWidth,
  height,
  paddingInline,
  testId,
  form,
  loading,
}: {
  children: ReactNode;
  type?: 'button' | 'submit';
  onClick?: () => void;
  disabled?: boolean;
  /** Pending async action: disabled, aria-busy, spinner plus label, same width. */
  loading?: boolean;
  className?: string;
  title?: string;
  /** Keep the primary fill. The control stays disabled; the tooltip explains why. */
  solidWhenDisabled?: boolean;
  /** Opacity while disabled. Review actions waiting on a build use 0.4. */
  disabledOpacity?: number;
  /** Fixed width, border-box. */
  width?: number;
  /** Floor width, border-box. The control can grow with the label. */
  minWidth?: number;
  /** Fixed height, border-box. Vertical padding is dropped so the box stays exact. */
  height?: number;
  /** Horizontal padding in pixels. Replaces the default 1.1rem when set. */
  paddingInline?: number;
  testId?: string;
  /** Associate a submit control that sits outside the form, in a pinned footer. */
  form?: string;
}) {
  const fixed = width != null || minWidth != null || height != null;
  const state = buttonLoadingState({ disabled, loading });
  const press = usePress(state.disabled);
  return (
    <motion.button
      {...press}
      type={type}
      onClick={onClick}
      disabled={state.disabled}
      aria-disabled={state.disabled || undefined}
      aria-busy={state.ariaBusy}
      title={title}
      data-testid={testId}
      form={form}
      className={['inline-flex items-center justify-center gap-2', className].filter(Boolean).join(' ')}
      style={{
        background: 'var(--accent)',
        color: 'var(--accent-fg)',
        border: 0,
        borderRadius: 9,
        fontFamily: 'var(--font-body)',
        fontSize: 'var(--t-sm)',
        fontWeight: 600,
        boxSizing: fixed ? 'border-box' : undefined,
        width,
        minWidth: width != null ? width : minWidth,
        maxWidth: width,
        flexShrink: width != null ? 0 : undefined,
        height,
        lineHeight: height != null ? '20px' : undefined,
        whiteSpace: fixed ? 'nowrap' : undefined,
        padding: height != null ? `0 ${paddingInline ?? 16}px` : paddingInline != null ? `0.65rem ${paddingInline}px` : '0.65rem 1.1rem',
        cursor: loading ? 'progress' : disabled ? 'not-allowed' : 'pointer',
        opacity: disabled && !solidWhenDisabled ? disabledOpacity : 1,
      }}
    >
      <ButtonContent loading={loading}>{children}</ButtonContent>
    </motion.button>
  );
}

export function OutlineButton({
  children,
  type = 'button',
  onClick,
  disabled,
  describedBy,
  nowrap = false,
  width,
  minWidth,
  height,
  paddingInline,
  testId,
  className,
  disabledOpacity = 0.55,
  blueFocus = false,
  loading,
}: {
  children: ReactNode;
  type?: 'button' | 'submit';
  onClick?: () => void;
  disabled?: boolean;
  /** Pending async action: disabled, aria-busy, spinner plus label, same width. */
  loading?: boolean;
  describedBy?: string;
  className?: string;
  /** Opacity while disabled. Review actions waiting on a build use 0.4. */
  disabledOpacity?: number;
  /** One line, 44 tall. Used by the milestone “View tasks” control. */
  nowrap?: boolean;
  /** Fixed width, border-box. */
  width?: number;
  /** Floor width, border-box. The control grows if the label needs more. */
  minWidth?: number;
  /** Fixed height, border-box. Vertical padding is dropped so the box stays exact. */
  height?: number;
  /** Horizontal padding in pixels when width or height is fixed. */
  paddingInline?: number;
  testId?: string;
  /** Focus ring uses --info. Waiting-card attach uses this. */
  blueFocus?: boolean;
}) {
  const fixed = nowrap || width != null || minWidth != null;
  const state = buttonLoadingState({ disabled, loading });
  const press = usePress(state.disabled);
  return (
    <motion.button
      {...press}
      type={type}
      onClick={onClick}
      disabled={state.disabled}
      aria-busy={state.ariaBusy}
      data-testid={testId}
      data-focus-ring={blueFocus ? 'info' : undefined}
      aria-describedby={describedBy}
      className={['portal-outline-button', fixed ? 'inline-flex shrink-0 items-center justify-center' : 'inline-flex items-center justify-center', className].filter(Boolean).join(' ')}
      style={{
        boxSizing: 'border-box',
        background: 'transparent',
        color: 'var(--fg)',
        border: '1px solid var(--border)',
        borderRadius: 9,
        fontFamily: 'var(--font-body)',
        fontSize: 14,
        fontWeight: 500,
        width,
        minWidth: width != null ? width : minWidth,
        maxWidth: width,
        flexShrink: width != null ? 0 : undefined,
        height: height ?? (nowrap ? 44 : undefined),
        lineHeight: height != null ? '20px' : undefined,
        padding: height != null ? `0 ${paddingInline ?? 16}px` : nowrap ? '12px 16px' : '0.65rem 1rem',
        whiteSpace: fixed ? 'nowrap' : undefined,
        cursor: loading ? 'progress' : disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? disabledOpacity : 1,
      }}
    >
      <ButtonContent loading={loading}>{children}</ButtonContent>
    </motion.button>
  );
}

export function PortalCheckbox({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: 18, height: 18 }}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange?.(event.target.checked)}
        className="absolute inset-0 cursor-pointer opacity-0"
      />
      <span
        aria-hidden
        style={{
          width: 18,
          height: 18,
          borderRadius: 4,
          border: '1.5px solid var(--fg)',
          background: checked ? 'var(--fg)' : 'transparent',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {checked ? (
          <span
            style={{
              width: 8,
              height: 4,
              borderLeft: '2px solid var(--bg)',
              borderBottom: '2px solid var(--bg)',
              transform: 'rotate(-45deg)',
              marginTop: -2,
            }}
          />
        ) : null}
      </span>
    </span>
  );
}

export function PortalRadio({
  checked,
  disabled,
  name,
  onChange,
}: {
  checked?: boolean;
  disabled?: boolean;
  name?: string;
  onChange?: () => void;
}) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: 18, height: 18 }}>
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        readOnly={onChange == null}
        className="absolute inset-0 opacity-0"
        style={{ cursor: disabled ? 'not-allowed' : 'pointer' }}
      />
      <span
        aria-hidden
        style={{
          width: 18,
          height: 18,
          borderRadius: 999,
          border: '1.5px solid var(--fg)',
          opacity: disabled ? 0.45 : 1,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {checked ? (
          <span style={{ width: 8, height: 8, borderRadius: 999, background: 'var(--fg)' }} />
        ) : null}
      </span>
    </span>
  );
}

export function GhostButton({
  children,
  onClick,
  disabled,
  loading,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  /** Pending async action: disabled, aria-busy, spinner plus label, same width. */
  loading?: boolean;
}) {
  const state = buttonLoadingState({ disabled, loading });
  const press = usePress(state.disabled);
  return (
    <motion.button
      {...press}
      type="button"
      onClick={onClick}
      disabled={state.disabled}
      aria-busy={state.ariaBusy}
      className="inline-flex items-center justify-center"
      style={{
        background: 'transparent',
        color: 'var(--muted)',
        border: '1px solid var(--border)',
        borderRadius: 9,
        fontFamily: 'var(--font-body)',
        fontSize: 'var(--t-sm)',
        padding: '0.65rem 1.1rem',
        cursor: loading ? 'progress' : disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.55 : 1,
      }}
    >
      <ButtonContent loading={loading}>{children}</ButtonContent>
    </motion.button>
  );
}
