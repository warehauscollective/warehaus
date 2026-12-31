import { figmaLinkViews, type DesignPublish, type FigmaLinkName } from '@convex/_lib/designPublish';
import type { SourceLink } from '@convex/_lib/sourceLinks';
import {
  buildRoadmap,
  clientMaySeeMilestone,
  type MilestoneReviewView,
  type MilestoneRoadmapView,
  type RoadmapTaskInput,
} from '@convex/_lib/milestones';
import { roadmapCounts } from '@convex/_lib/milestoneTaskSet';
import type { PortalTask } from '@/lib/data/view-models';
import { designGate, milestoneWorkType } from '@convex/_lib/designGate';
import { mergeFailureLine } from '@convex/_lib/shipMerge';

/**
 * A milestone with new rows, its counts worked out by the same rule the
 * server uses. `canClose` is kept only on a staff view, which already has it.
 */
export function withRows(milestone: MilestoneRoadmapView, rows: MilestoneRoadmapView['rows']): MilestoneRoadmapView {
  const { canClose, ...counts } = roadmapCounts(rows);
  return { ...milestone, rows, ...counts, ...('canClose' in milestone ? { canClose } : {}) };
}

const LAUNCH_ID = 'm-launch';
const DRAFT_ID = 'm-draft';

function gate(project: { name: string; publishToWarehaus?: boolean; internal?: boolean }) {
  return {
    name: project.name,
    types: project.internal ? ['Internal'] : [],
    publishToWarehaus: project.publishToWarehaus !== false,
    archive: false,
    hidden: false,
    orgVisible: true,
  };
}

function toInput(task: PortalTask): RoadmapTaskInput {
  const onLaunch = task.id === 't-doing' || task.id === 't-done';
  return {
    id: task.id,
    name: task.name,
    status: task.status,
    isDone: task.isDone,
    stage: task.stage ?? null,
    pullRequestUrl:
      task.id === 't-doing'
        ? 'https://github.com/warehauscollective/warehaus/pull/83'
        : (task.pullRequestUrl ?? null),
    parentTaskId: task.parentTaskId ?? null,
    milestoneId: onLaunch ? LAUNCH_ID : null,
    milestoneOrder: task.id === 't-done' ? 0 : task.id === 't-doing' ? 1 : null,
    resourceCount: task.resourceCount ?? 0,
    publishToWarehaus: task.publishToWarehaus !== false,
    hidden: task.syncHidden === true,
    // Staff-only in the built roadmap. A client fixture never receives these.
    origin: onLaunch ? (task.id === 't-doing' ? 'review' : 'brief') : null,
    round: task.id === 't-doing' ? 2 : null,
  };
}

/**
 * Fixture review surface for the Northwind site.
 * The draft milestone is unpublished, so a client never receives it.
 */
export function fixtureMilestones(
  project: { id: string; name: string; publishToWarehaus?: boolean; internal?: boolean },
  tasks: readonly PortalTask[],
  audience: 'staff' | 'client',
): MilestoneRoadmapView[] {
  if (project.id !== 'p-site') return [];
  const projectGate = gate(project);
  const inputs = tasks.filter((task) => task.projectId === project.id).map(toInput);
  const launchRoad = buildRoadmap({
    audience,
    milestoneId: LAUNCH_ID,
    tasks: inputs,
    projectVisibleToClient: true,
  });
  const draftRoad = buildRoadmap({
    audience,
    milestoneId: DRAFT_ID,
    tasks: inputs,
    projectVisibleToClient: true,
  });
  const attachable = inputs
    .filter((task) => !task.milestoneId && !task.hidden)
    .map((task) => ({ id: task.id, name: task.name }));
  const milestones: MilestoneRoadmapView[] = [
    {
      id: LAUNCH_ID,
      name: 'Launch the homepage',
      objective: 'The homepage matches the approved frame and is ready to review.',
      goals: ['Hero matches the approved frame', 'Menu page stays one column'],
      status: 'Ready to Ship',
      workType: 'both',
      approval: 'unreviewed',
      note: null,
      approverName: null,
      decidedAt: null,
      publishToWarehaus: true,
      createdAt: Date.UTC(2026, 9, 12),
      ownerContactId: 'ct-maya',
      ownerName: 'Maya Chen',
      dueDate: '2026-11-20',
      creatorName: 'Maya Chen',
      resources: [{ id: 'r-notes', title: 'Kickoff recap', url: 'https://example.com/recap', type: 'Meeting notes' }],
      openCount: launchRoad.openCount,
      doneCount: launchRoad.doneCount,
      ...(launchRoad.canClose != null ? { canClose: launchRoad.canClose } : {}),
      countIsDecision: false,
      rows: launchRoad.rows,
      ...(audience === 'staff'
        ? {
            attachableTasks: attachable,
            resourceChoices: [{ id: 'r-notes', title: 'Kickoff recap' }],
            createdVia: 'grok' as const,
          }
        : {}),
    },
    {
      id: DRAFT_ID,
      name: 'Billing export draft',
      objective: 'Invoices export without a second approval step.',
      goals: ['Export uses the published columns'],
      status: 'Planning',
      workType: 'build',
      approval: 'unreviewed',
      note: null,
      approverName: null,
      decidedAt: null,
      publishToWarehaus: false,
      createdAt: Date.UTC(2026, 9, 20),
      resources: [],
      openCount: draftRoad.openCount,
      doneCount: draftRoad.doneCount,
      ...(draftRoad.canClose != null ? { canClose: draftRoad.canClose } : {}),
      countIsDecision: false,
      rows: draftRoad.rows,
      ...(audience === 'staff'
        ? { attachableTasks: attachable, resourceChoices: [], createdVia: 'portal' as const }
        : {}),
    },
  ];
  return milestones.filter((milestone) =>
    audience === 'staff'
      ? true
      : clientMaySeeMilestone({ publishToWarehaus: milestone.publishToWarehaus, project: projectGate }),
  );
}

/** The deep link the server would build for the fixture branch (buildMogbotLink). */
export const FIXTURE_MOGBOT_URL =
  'mogbot://open?repo=warehauscollective%2Fwarehaus&branch=milestone%2Forder-ahead';
/** The fixture link for the second tile, the one with a run going. */
export const FIXTURE_MOGBOT_RUN_URL =
  'mogbot://open?repo=warehauscollective%2Fwarehaus&branch=milestone%2Floyalty-rewards';

const PREVIEW_REVIEW_AT = Date.parse('2026-11-03T15:00:00Z');

/** Fixture Peter tile: Ready to Ship with a review preview so Approve attaches under the stage. */
function readyTileReview(): MilestoneReviewView {
  return {
    iteration: 2,
    previewUrl: 'https://warehaus-portal-git-order-ahead-warehaus-collective.vercel.app',
    prNumber: 108,
    prTitle: 'Order-ahead landing page',
    branch: 'feat/order-ahead',
    commit: 'aacb3e7',
    builtAt: null,
    designCheck: 'pending',
    designCheckNote: null,
    previewBuild: null,
    previewBuildAttempt: null,
    previewBuildAt: null,
    previewDelete: null,
    previewDeleteAttempt: null,
    previewDeleteAt: null,
    deployFinishedAt: null,
    history: [],
  };
}

function previewChild(id: string) {
  return {
    id,
    name: `Subtask ${id}`,
    status: 'To Do',
    isDone: false,
    stage: null,
    resourceCount: 0,
  };
}

/** Every non-Parked task is Done, so the Shipped option unlocks. */
function withTasksDone(milestone: MilestoneRoadmapView): MilestoneRoadmapView {
  const mark = <T extends { stage?: string | null; status: string; isDone: boolean }>(task: T): T =>
    task.stage === 'Parked' ? task : { ...task, status: 'Done', isDone: true };
  const rows = milestone.rows.map((row) => ({
    ...mark(row),
    children: row.children.map((child) => mark(child)),
  }));
  return withRows(milestone, rows);
}

function withLongChip(milestone: MilestoneRoadmapView): MilestoneRoadmapView {
  const children = Array.from({ length: 9 }, (_, index) => previewChild(`long-sub-${index}`));
  const done = Array.from({ length: 12 }, (_, index) => ({ ...previewChild(`long-done-${index}`), isDone: true, children: [] }));
  const open = Array.from({ length: 126 }, (_, index) => ({ ...previewChild(`long-open-${index}`), children: [] }));
  const rows = [...done, { ...previewChild('long-parent'), name: 'Parent', children }, ...open];
  return withRows(milestone, rows);
}

const LOOP_TITLES = [
  'Design project overview',
  'Design milestone detail',
  'Approve responsive layout',
  'Build milestone overview',
  'Connect resource links',
  'Outline run feed copy',
];

/** Fixture brief, as a grilling session saves it: question, answer, blank line. */
export const PREVIEW_MILESTONE_BRIEF = [
  'Who is this for?\nStaff who run milestones on the Portal, Peter first. Clients never see run usage.',
  'What does done look like?\nEvery run on the feed shows its model and effort, tokens, cost, duration and turns. The milestone shows totals for planning, build and the design check.',
  'What is out of scope?\nBudgets, alerts and billing. How runs are charged does not change.',
  'What did we decide?\nA design check run has its own line in the totals and does not count toward build.',
];
const PREVIEW_GRILL_AT = Date.parse('2026-11-30T15:42:00Z');

/**
 * `?grill=open|done|none&details=grill`: a Planning milestone grilling (two
 * answers so far), grilled (four answers, plan queued), or never grilled.
 */
export function withGrillFixture(milestone: MilestoneRoadmapView, state: string): MilestoneRoadmapView {
  const base: MilestoneRoadmapView = { ...milestone, status: 'Planning', rows: [], openCount: 0, doneCount: 0 };
  delete base.grill;
  delete base.planning;
  if (state === 'open') {
    return { ...base, grill: { status: 'open', brief: PREVIEW_MILESTONE_BRIEF.slice(0, 2).join('\n\n'), updatedAt: PREVIEW_GRILL_AT } };
  }
  if (state === 'done') {
    return { ...base, planning: 'queued', grill: { status: 'done', brief: PREVIEW_MILESTONE_BRIEF.join('\n\n'), updatedAt: PREVIEW_GRILL_AT } };
  }
  return { ...base, planning: 'queued' };
}

function withLoopFixture(milestone: MilestoneRoadmapView, loop: string): MilestoneRoadmapView {
  const building = loop === 'building' || loop === 'cursor' || loop === 'blocked';
  const rows = loop === 'generating' || loop === 'empty' || loop === 'failed'
    ? []
    : LOOP_TITLES.map((name, index) => ({
        id: `loop-${index + 1}`,
        name,
        status: building && index < 3 ? 'Done' : building && index === 3 && loop === 'blocked' ? 'Blocked' : building && index === 3 ? 'In Progress' : 'To Do',
        isDone: building && index < 3,
        stage: null,
        resourceCount: 0,
        children: [],
        portalOwned: true,
        origin: 'planner' as const,
        ...(building && index < 3 ? { commit: ['4c1e9aa', '7d02b1f', '91ae3c0'][index] } : {}),
        ...(loop === 'blocked' && index === 3 ? { blockedReason: 'runner stopped responding', blockedCause: 'stalled' as const } : {}),
      }));
  return {
    ...withRows(milestone, rows),
    name: 'Client experience launch',
    status: building ? 'Building' : 'Planning',
    planning: loop === 'generating' ? 'running' : loop === 'failed' ? 'blocked' : undefined,
    // The planner's tasks carry no kind, so they are build. No tasks, no type.
    workType: milestoneWorkType(rows) ?? undefined,
    ...(loop === 'failed' ? { planningBlockedReason: 'Couldn’t draft tasks' } : {}),
    branch: 'milestone/client-experience-launch',
    prUrl: 'https://github.com/warehauscollective/warehaus/pull/152',
  };
}

const GATE_TITLES: { name: string; kind?: 'design' }[] = [
  { name: 'Design the tile Status box', kind: 'design' },
  { name: 'Design the task Kind field', kind: 'design' },
  { name: 'Build the Status box' },
  { name: 'Build the Kind field' },
  { name: 'Hold build tasks in the runner claim' },
];

const SYSTEM_FILE = 'https://www.figma.com/design/E9GFLqViSvJOhiykGlZP62/Warehaus-Portal-Design-System';
const APP_FILE = 'https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio-App';

const GATE_SOURCE_LINKS: SourceLink[] = [
  { id: 'gate-system', url: SYSTEM_FILE, kind: 'figma', name: 'Warehaus Portal Design System', designSystem: true },
  { id: 'gate-app', url: APP_FILE, kind: 'figma', name: 'Warehaus Studio App', appScreens: true },
];

/** Section links the `?gate=publish` and `?gate=waiting` tiles carry. */
const GATE_FIGMA_LINKS: FigmaLinkName[] = [
  { url: `${SYSTEM_FILE}?node-id=101-1`, name: '01 · Inputs', page: 'Primitives', file: 'system' },
  { url: `${SYSTEM_FILE}?node-id=104-1`, name: '04 · Data display and states', page: 'Patterns', file: 'system' },
  { url: `${APP_FILE}?node-id=1352-10004`, name: '01 · Projects (Home)', page: 'Projects Pages', file: 'screens' },
  { url: `${APP_FILE}?node-id=1352-49584`, name: '03 · Milestone Details', page: 'Projects Pages', file: 'screens' },
];

const GATE_PUBLISH: DesignPublish = {
  parts: [
    { name: 'SearchField', layer: 'Primitives', change: 'new', note: 'new component', affects: [] },
    { name: 'Banner', layer: 'Patterns', change: 'changed', note: 'optional action added', affects: [] },
    { name: 'ListRow', layer: 'Patterns', change: 'breaking', note: 'subtitle renamed to meta', affects: ['Projects list', 'Milestone overview'] },
  ],
  links: GATE_FIGMA_LINKS.slice(0, 2).map((link) => link.url),
  requestedAt: Date.parse('2026-11-25T15:00:00Z'),
};

/**
 * `?gate=designs|publish|waiting|build`: a visual milestone in Building, in
 * each phase of the design gate. Two design tasks, then three build tasks.
 * `publish` waits on Peter to publish the library: the first task is the
 * Design system step, done, and the second is Screens.
 */
function withDesignGateFixture(milestone: MilestoneRoadmapView, phase: string): MilestoneRoadmapView {
  const publishing = phase === 'publish';
  const designsDone = phase !== 'designs' && !publishing;
  const approvedAt = phase === 'build' ? Date.parse('2026-11-26T15:00:00Z') : null;
  const rows = GATE_TITLES.map((task, index) => {
    const design = task.kind === 'design';
    const done = design ? designsDone || index === 0 : false;
    const doing = design ? !done && !publishing : approvedAt != null && index === 2;
    return {
      id: `gate-${index + 1}`,
      name: task.name,
      status: done ? 'Done' : doing ? 'In Progress' : 'To Do',
      isDone: done,
      stage: null,
      resourceCount: 0,
      children: [],
      portalOwned: true,
      origin: 'planner' as const,
      ...(design ? { kind: 'design' as const, designStep: index === 0 ? ('system' as const) : ('screens' as const) } : {}),
    };
  });
  const gateRows = rows.map((row) => ({ kind: row.kind ?? null, designStep: row.designStep ?? null, status: row.status, isDone: row.isDone, stage: null }));
  const designPublish = phase === 'designs' ? undefined : { ...GATE_PUBLISH, ...(publishing ? {} : { publishedAt: GATE_PUBLISH.requestedAt }) };
  const gate = designGate(gateRows, approvedAt, null, designPublish);
  const figmaLinks =
    gate.phase === 'publish' || gate.phase === 'design-approval'
      ? figmaLinkViews({ urls: GATE_FIGMA_LINKS.map((link) => link.url), names: GATE_FIGMA_LINKS, sourceLinks: GATE_SOURCE_LINKS, publish: designPublish })
      : [];
  return {
    ...withRows(milestone, rows),
    name: 'Design gate and task kinds',
    status: 'Building',
    ...(approvedAt != null ? { designApprovedAt: approvedAt } : { designApprovedAt: undefined }),
    designGate: gate,
    ...(designPublish ? { designPublish } : {}),
    workType: milestoneWorkType(gateRows) ?? undefined,
    branch: 'milestone/design-gate-and-task-kinds',
    // The Figma button opens the first section link: the App file's in design approval, the library's at the publish stop.
    figmaUrl: null,
    figmaFrameUrls: figmaLinks.map((link) => link.url),
    figmaLinks,
  };
}

function previewMilestone(
  patch: Pick<MilestoneRoadmapView, 'id' | 'name' | 'objective' | 'status' | 'approval'> &
    Partial<Pick<MilestoneRoadmapView, 'decidedAt' | 'resources' | 'note' | 'approverName' | 'buildRun' | 'rows' | 'workType'>>,
): MilestoneRoadmapView {
  return {
    goals: [],
    note: null,
    approverName: null,
    decidedAt: null,
    publishToWarehaus: true,
    resources: [],
    openCount: 1,
    doneCount: 0,
    countIsDecision: false,
    rows: [],
    // A build milestone unless the preview says otherwise.
    workType: 'build',
    ...patch,
  };
}

/**
 * Fixture-only list previews. `?chip=long` stretches the first chip.
 * `?tiles=states` adds an in-progress tile, a reviewed tile, an approved tile awaiting merge, and a tile whose status is Shipped.
 * `?tiles=building` adds four Building tiles, one per Building indicator state: live, Queued, Blocked and Stalled.
 * `?gate=designs|waiting|build` turns the first tile into a visual milestone in each Building phase.
 * An empty search leaves the list alone.
 */
export const SHIP_FIXTURE_STATES = ['confirm', 'locked', 'merging', 'merging-staff', 'failed', 'failed-staff', 'shipped', 'shipped-staff'] as const;
const SHIP_FIXTURE_PULL = 'https://github.com/warehauscollective/warehaus/pull/212';
const SHIP_FIXTURE_LOG = 'https://github.com/warehauscollective/warehaus/actions/runs/1';

/** Fixture QA: who looks at a `?ship=` state. `locked` and the `-staff` states are other staff; the rest are Peter. */
export function shipPreviewIsPeter(state: string | null | undefined): boolean {
  return Boolean(state) && state !== 'locked' && !state!.endsWith('-staff');
}

/**
 * Fixture-only ship states on the first tile (Portal milestone Shipped status
 * trigger), so each screen opens without a real merge. Every state has an open
 * pull request and every task Done. `confirm` opens Peter's confirm step,
 * `locked` is the menu other staff see, `merging` locks the status, `failed`
 * shows the reason, the log link and Retry, and `shipped` is on main and not
 * deployed. Add `-staff` to see a state as other staff. With `&details=ship`
 * the milestone page opens on the same state (`details=ship-confirm` for the
 * confirm step).
 */
export function withShipFixture(milestone: MilestoneRoadmapView, state: string): MilestoneRoadmapView {
  const kind = state.replace(/-staff$/, '');
  const base: MilestoneRoadmapView = {
    ...withTasksDone(milestone),
    status: 'Ready to Ship',
    approval: 'unreviewed',
    prUrl: SHIP_FIXTURE_PULL,
    canClose: true,
  };
  delete base.mergeRun;
  delete base.deploy;
  if (kind === 'merging') return { ...base, mergeRun: { state: 'merging' } };
  if (kind === 'failed') {
    return { ...base, mergeRun: { state: 'failed', reason: mergeFailureLine('dispatch'), logUrl: SHIP_FIXTURE_LOG } };
  }
  if (kind === 'shipped') {
    return { ...base, status: 'Shipped', deploy: 'not-deployed', mergeRun: { state: 'merged', deployable: true } };
  }
  return base;
}

export const LOCAL_PREVIEW_FIXTURES = ['dimmed', 'starting', 'live', 'live-other-mac', 'stopped', 'failed', 'legacy', 'manual'] as const;
export type LocalPreviewFixture = (typeof LOCAL_PREVIEW_FIXTURES)[number];
const LOCAL_PREVIEW_FIXTURE_BRANCH = 'milestone/local-preview';
const LOCAL_PREVIEW_FIXTURE_HOST = 'studio-mini';

/**
 * `?localPreview=<state>`: the first milestone's Local preview button in one
 * state (docs/design/local-preview.md). `live-other-mac` is the same Live
 * preview hosted on another Mac than the viewer's: the link still opens, and
 * the panel says it opens only on that Mac.
 */
export function withLocalPreviewFixture(milestone: MilestoneRoadmapView, state: string): MilestoneRoadmapView {
  if (!(LOCAL_PREVIEW_FIXTURES as readonly string[]).includes(state)) return milestone;
  const base: MilestoneRoadmapView = { ...milestone, status: 'Building', branch: LOCAL_PREVIEW_FIXTURE_BRANCH };
  delete base.localPreviewUrl;
  delete base.localPreviewState;
  delete base.localPreviewReason;
  delete base.localPreviewRunnerId;
  delete base.localPreviewHost;
  delete base.localPreviewPort;
  delete base.localPreviewSource;
  const runner = {
    localPreviewRunnerId: 'runner-studio-mini',
    localPreviewHost: LOCAL_PREVIEW_FIXTURE_HOST,
    localPreviewPort: 3101,
    localPreviewSource: 'runner' as const,
  };
  switch (state as LocalPreviewFixture) {
    case 'dimmed':
      return { ...base, status: 'Planning' };
    case 'starting':
      return { ...base, ...runner, localPreviewState: 'starting' };
    case 'live':
      return { ...base, ...runner, status: 'Ready to Ship', localPreviewState: 'live', localPreviewUrl: 'http://localhost:3101/' };
    case 'live-other-mac':
      return {
        ...base,
        ...runner,
        localPreviewHost: 'build-mini-2',
        localPreviewPort: 3102,
        localPreviewState: 'live',
        localPreviewUrl: 'http://localhost:3102/',
      };
    case 'stopped':
      return {
        ...base,
        ...runner,
        localPreviewState: 'stopped',
        localPreviewReason: 'Stopped to make room for Deploy fix',
        localPreviewUrl: 'http://localhost:3101/',
      };
    case 'failed':
      return {
        ...base,
        ...runner,
        localPreviewState: 'failed',
        localPreviewReason: 'npm install failed in the preview worktree',
        localPreviewUrl: 'http://localhost:3101/',
      };
    case 'legacy':
      return base;
    case 'manual':
      return { ...base, localPreviewUrl: 'http://localhost:3200', localPreviewSource: 'staff' };
  }
}

export function applyFixtureMilestonePreview(
  milestones: readonly MilestoneRoadmapView[],
  search: string,
): MilestoneRoadmapView[] {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  let next = [...milestones];
  if (params.get('chip') === 'long' && next[0]) {
    const first = next[0];
    next = [withLongChip(first), ...next.slice(1)];
  }
  if (params.get('close') === 'ready') {
    next = next.map((milestone, index) => (index === 0 ? withTasksDone(milestone) : milestone));
  }
  if (params.get('tiles') === 'nofigma') {
    return next.map((milestone, index) => (
      index === 0
        ? { ...milestone, localPreviewUrl: 'http://localhost:3201', figmaUrl: null }
        : milestone
    ));
  }
  if (params.get('tiles') === 'mogbot') {
    // Open in Mogbot with no run going (first tile) and with a run going (second tile): hover
    // shows the run tooltip, a tap on a phone shows the warning before the link opens.
    return next.map((milestone, index) => {
      if (index === 0) return { ...milestone, mogbotUrl: FIXTURE_MOGBOT_URL, runActive: false };
      if (index === 1) return { ...milestone, mogbotUrl: FIXTURE_MOGBOT_RUN_URL, runActive: true };
      return { ...milestone, mogbotUrl: null, runActive: false };
    });
  }
  if (params.get('tiles') === 'links' || params.get('tiles') === 'ready') {
    const ready = params.get('tiles') === 'ready';
    return next.map((milestone, index) => {
      if (index !== 0) return { ...milestone, localPreviewUrl: null, figmaUrl: null, mogbotUrl: null };
      return {
        ...milestone,
        localPreviewUrl: 'http://localhost:3200',
        // Staff only, like the local preview: the card shows it to staff alone (docs/mogbot.md).
        mogbotUrl: FIXTURE_MOGBOT_URL,
        figmaUrl: 'https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Portal',
        figmaFrameUrls: [
          'https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1352-10004',
          'https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1352-49584',
          'https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1158-42100',
        ],
        ...(ready ? { review: readyTileReview() } : {}),
      };
    });
  }
  // `?details=deploy-fix` (or `deploy-fix-partly`): the first milestone as a Deploy fix, with its back-link.
  const details = params.get('details');
  if ((details === 'deploy-fix' || details === 'deploy-fix-partly') && next[0]) {
    const partly = details === 'deploy-fix-partly';
    next = [
      { ...next[0], name: 'Deploy fix: 37c0fcf', status: 'Building', deployFix: { sha: '37c0fcf', partly, at: Date.UTC(2026, 11, 14, 20, 40) } },
      ...next.slice(1),
    ];
  }
  const localPreview = params.get('localPreview');
  if (localPreview && next[0]) next = [withLocalPreviewFixture(next[0], localPreview), ...next.slice(1)];
  const ship = params.get('ship');
  if (ship && next[0]) next = [withShipFixture(next[0], ship), ...next.slice(1)];
  const gatePhase = params.get('gate');
  if (gatePhase && next[0]) next = [withDesignGateFixture(next[0], gatePhase), ...next.slice(1)];
  const loop = params.get('loop');
  if (loop && next[0]) next = [withLoopFixture(next[0], loop), ...next.slice(1)];
  const grill = params.get('grill');
  if (grill && next[0]) next = [withGrillFixture(next[0], grill), ...next.slice(1)];
  if (params.get('shipped') === '1' && !next.some((milestone) => milestone.id === 'm-preview-shipped')) {
    next = [
      ...next,
      previewMilestone({
        id: 'm-preview-shipped',
        name: 'Design system foundation',
        workType: 'design',
        objective: 'Core components, tokens and responsive layouts.',
        status: 'Shipped',
        approval: 'approved',
        decidedAt: PREVIEW_REVIEW_AT,
        approverName: 'Northwind',
        resources: [
          { id: 'r-ds', title: 'Tokens', url: null },
          { id: 'r-ds-2', title: 'Components', url: null },
        ],
      }),
    ];
  }
  if (params.get('tiles') === 'building') {
    const now = Date.now();
    const building = (id: string, name: string, buildRun: NonNullable<MilestoneRoadmapView['buildRun']>) =>
      previewMilestone({ id, name, objective: `${name} is Building.`, status: 'Building', approval: 'unreviewed', buildRun });
    return [
      building('m-preview-build-live', 'Live run', { running: true, aliveAt: now, blocked: false }),
      building('m-preview-build-queued', 'Queued run', { running: false, blocked: false }),
      building('m-preview-build-blocked', 'Blocked run', { running: false, blocked: true }),
      building('m-preview-build-stalled', 'Stalled run', { running: true, aliveAt: now - 6 * 60_000, blocked: false }),
      ...next,
    ];
  }
  if (params.get('tiles') !== 'states') return next;
  return [
    ...next,
    previewMilestone({
      id: 'm-preview-active',
      name: 'Case study',
      workType: 'design',
      objective: 'The case study is in progress.',
      status: 'Building',
      approval: 'unreviewed',
    }),
    previewMilestone({
      id: 'm-preview-reviewed',
      name: 'Navigation pass',
      workType: 'both',
      objective: 'The navigation notes were reviewed.',
      status: 'Building',
      approval: 'changes_requested',
      decidedAt: PREVIEW_REVIEW_AT,
      resources: [{ id: 'r-nav', title: 'Navigation notes', url: null }],
    }),
    previewMilestone({
      id: 'm-preview-approved',
      name: 'Approved, awaiting merge',
      workType: 'both',
      objective: 'The brand system is approved.',
      // Approval keeps Ready to Ship. Shipped comes with the deploy, or with Mark complete.
      status: 'Ready to Ship',
      approval: 'approved',
      decidedAt: PREVIEW_REVIEW_AT,
      approverName: 'Northwind',
      note: 'Approved with the brand file.',
      resources: [
        { id: 'r-brand', title: 'Brand file', url: null },
        { id: 'r-brand-2', title: 'Logo sheet', url: null },
      ],
    }),
    previewMilestone({
      id: 'm-preview-shipped',
      name: 'Production launch',
      objective: 'The homepage is shipped.',
      status: 'Shipped',
      approval: 'approved',
      decidedAt: PREVIEW_REVIEW_AT,
      approverName: 'Northwind',
    }),
  ];
}
