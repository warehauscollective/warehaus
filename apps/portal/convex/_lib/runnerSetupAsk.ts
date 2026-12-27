/**
 * The setup Ask (GLOSSARY.md, milestone "Runner setup per project"). After a
 * runner claims a milestone it reads the repository's Runner setup (the Setup
 * recipe committed at `.warehaus/runner.json` plus the Runner secrets file on
 * its Mac) and reports it on `/agent/runner-setup` (protocol 10). When the
 * setup is missing or refused, the Portal opens one Ask per runner and
 * repository, waiting on the staff member who hosts that runner. It names the
 * repository, the runner, the full file path and the missing keys. Every
 * milestone waiting on the same setup is linked to the one Ask. A later report
 * that passes closes it by itself.
 *
 * The setup Ask never holds up the build. Only the local preview and the
 * Product Design Lead check wait on it.
 *
 * Pure: the decision and the text. The store is in `runnerSetupAskStore.ts`.
 */

import { SETUP_RECIPE_PATH, type RunnerSetupReport } from '@warehaus/runner-protocol';

/** Milestones one setup Ask links. Further milestones still wait; they are not listed. */
export const SETUP_ASK_MILESTONES_MAX = 50;

/** Whether a setup check needs the setup Ask: missing or refused, or a visual milestone whose check has nowhere to look. */
export function setupNeedsAsk(report: RunnerSetupReport, visual: boolean): boolean {
  if (report.status !== 'ready') return true;
  return visual && !report.preview && report.designCheck === 'none';
}

/**
 * The setup Ask's text. It names the repository, the runner, the file to fill
 * in with its full path, and the missing key names. Never a value.
 */
export function setupAskBody(report: RunnerSetupReport, runnerId: string): string {
  const head = `Runner setup for ${report.repo} is incomplete on runner ${runnerId}.`;
  const after = 'The local preview and the design check wait until it is filled in; the build goes on. This Ask closes by itself on the next check that passes.';
  if (report.status === 'ready') {
    return `${head} The Setup recipe (${SETUP_RECIPE_PATH}) says no preview and names no design check URL. Set designCheck.url to a fixed URL or "branch-preview" so the Product Design Lead check has a build to compare. ${after}`;
  }
  if (report.problem === 'secrets') {
    const keys = (report.missing ?? []).join(', ');
    return `${head} Fill in ${report.secretsPath ?? 'the Runner secrets file'} on that Mac with ${keys} (one KEY=value line each, any editor). ${after}`;
  }
  if (report.problem === 'recipe') {
    return `${head} Add the Setup recipe ${SETUP_RECIPE_PATH} at the root of ${report.repo}, on the milestone branch or main. Secret values go in ${report.secretsPath ?? 'the Runner secrets file'} on that Mac, never in the recipe. ${after}`;
  }
  return `${head} The setup is refused: ${report.error ?? 'it did not pass the check'}. Fix ${SETUP_RECIPE_PATH} in ${report.repo}${report.secretsPath ? ` or ${report.secretsPath} on that Mac` : ''}. ${after}`;
}

/** The milestones an open setup Ask links, with one more added at the end when it is not there and there is room. */
export function linkMilestone<T extends string>(linked: readonly T[] | undefined, milestoneId: T): T[] | null {
  const list = linked ?? [];
  if (list.includes(milestoneId)) return null;
  if (list.length >= SETUP_ASK_MILESTONES_MAX) return null;
  return [...list, milestoneId];
}
