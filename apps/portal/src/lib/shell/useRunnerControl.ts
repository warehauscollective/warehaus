'use client';

import { SHELL_EVENT, type RunnerAction } from '@warehaus/native-bridge';
import { useCallback, useEffect, useRef, useState } from 'react';
import { postToShell } from './attentionSync';
import {
  RUNNER_ACTION_TIMEOUT_MS,
  RUNNER_CONTROL_IDLE,
  RUNNER_NO_ANSWER,
  RUNNER_NOT_SENT,
  runnerActionResultFrom,
  runnerControlAnswered,
  runnerControlGaveUp,
  runnerControlStarted,
  type RunnerControlState,
} from './runnerControl';

/**
 * Sends Update now or Restart runner to the Mac app and listens for its
 * `runnerActionResult`. One action at a time; the page stops waiting after
 * RUNNER_ACTION_TIMEOUT_MS. Use it only where runnerControlReach says `here`.
 */
export function useRunnerControl(): { state: RunnerControlState; run: (action: RunnerAction) => void } {
  const [state, setState] = useState<RunnerControlState>(RUNNER_CONTROL_IDLE);
  const pending = useRef<RunnerAction | null>(null);
  pending.current = state.pending;

  useEffect(() => {
    const onMessage = (event: Event) => {
      const result = runnerActionResultFrom((event as CustomEvent<unknown>).detail);
      if (result) setState((current) => runnerControlAnswered(current, result));
    };
    window.addEventListener(SHELL_EVENT, onMessage);
    return () => window.removeEventListener(SHELL_EVENT, onMessage);
  }, []);

  useEffect(() => {
    const action = state.pending;
    if (!action) return;
    const timer = window.setTimeout(() => setState((current) => runnerControlGaveUp(current, action, RUNNER_NO_ANSWER)), RUNNER_ACTION_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [state.pending]);

  const run = useCallback((action: RunnerAction) => {
    if (pending.current) return;
    pending.current = action;
    setState((current) => runnerControlStarted(current, action));
    if (!postToShell(window, { type: action })) {
      setState((current) => runnerControlGaveUp(current, action, RUNNER_NOT_SENT));
    }
  }, []);

  return { state, run };
}
