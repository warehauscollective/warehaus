import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { fieldStamp } from './_lib/outboxKind';
import { projectListViewFields } from './_lib/projectListViewFields';
import { runnerAppUpdateValidator } from './_lib/runnerAppUpdate';
import { runnerUsageLimitsValidator } from './_lib/runnerUsageLimits';

/**
 * Portal Convex schema — separate deployment from Motoko/agent.
 * Every tenant-scoped table leads indexes with `orgId`.
 *
 * Synced tables: Notion → allowlisted worker → upsert here.
 * Native tables: milestones, milestoneResources, activity, taskResponses,
 * clientUploads, billing. There is no Notion milestones database.
 */

const notionSyncFields = {
  notionPageId: v.string(),
  externalId: v.optional(v.string()),
  lastSyncedAt: v.number(),
  /**
   * Set while the row must not be shown to clients.
   * Cleared when a later pull shows the row again. The Convex copy stays.
   */
  syncHiddenAt: v.optional(v.number()),
  syncHiddenReason: v.optional(
    v.union(v.literal('gate'), v.literal('ancestor'), v.literal('trashed')),
  ),
};

export default defineSchema({
  /**
   * Tenant root. Other tables' `orgId` points here (`clients._id`).
   * This table itself is not indexed by orgId — the row id *is* the org.
   */
  clients: defineTable({
    ...notionSyncFields,
    companyName: v.string(),
    slug: v.string(),
    /** SERVER — commercial state */
    status: v.string(),
    /** SERVER — gate input */
    portalAccess: v.union(v.literal('Enabled'), v.literal('Disabled')),
    primaryEmail: v.optional(v.string()),
    phone: v.optional(v.string()),
    source: v.optional(v.string()),
    /** Stripe Customer id — maps webhooks → org (never Notion) */
    stripeCustomerId: v.optional(v.string()),
    /**
     * Trimmed lowercase company name for the duplicate check.
     * Absent until a later upsert writes it. This is not a backfill.
     */
    nameKey: v.optional(v.string()),
    /**
     * Portal choice for task and milestone reads.
     * Absent means Notion. Notion sync does not write this field.
     */
    taskPlatform: v.optional(v.union(v.literal('notion'), v.literal('linear'))),
  })
    .index('by_slug', ['slug'])
    .index('by_notionPageId', ['notionPageId'])
    .index('by_externalId', ['externalId'])
    .index('by_stripeCustomerId', ['stripeCustomerId'])
    .index('by_nameKey', ['nameKey']),

  projects: defineTable({
    orgId: v.id('clients'),
    ...notionSyncFields,
    name: v.string(),
    /**
     * Staff only. The GitHub repository a runner works this project in, as
     * `owner/name`. A project with none is never handed to a runner. Convex
     * only: not written to Notion and never returned to a client.
     */
    agentRepo: v.optional(v.string()),
    /**
     * Staff only. Which agent builds this project's milestones. Absent means
     * Claude Code. Convex only: not written to Notion and never returned to
     * a client. The Cursor API key is not stored here.
     */
    agentDriver: v.optional(v.union(v.literal('claude_code'), v.literal('cursor'))),
    /**
     * Staff only. The `main` commit production runs, saved by each deploy run
     * that succeeds. Absent until the first one; the deploy target's baseline
     * stands in. Convex only.
     */
    deployedCommit: v.optional(v.string()),
    deployedAt: v.optional(v.number()),
    /**
     * Staff only. `main` as it was last compared with the deployed commit:
     * the commits production does not run yet. Convex only.
     */
    deployPending: v.optional(
      v.object({
        sha: v.string(),
        total: v.number(),
        commits: v.array(v.object({ sha: v.string(), title: v.string(), pr: v.optional(v.number()) })),
        checkedAt: v.number(),
        /** What the commits change. Absent on a list made before parts were read. */
        parts: v.optional(
          v.object({
            convexFunctions: v.boolean(),
            convexSchema: v.boolean(),
            portalWeb: v.boolean(),
            macApp: v.boolean(),
          }),
        ),
        /** The Mac app version on `main`. No longer read: the Portal numbers each release. */
        macVersion: v.optional(v.string()),
        /** Mac app or runner code changed between the last Mac app release and `main`. */
        macChanged: v.optional(v.boolean()),
        /** The last Mac app release's commit that Mac compare started from. */
        macBase: v.optional(v.string()),
      }),
    ),
    description: v.optional(v.string()),
    status: v.string(),
    progress: v.optional(v.number()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    liveUrl: v.optional(v.string()),
    figmaLink: v.optional(v.string()),
    docsUrl: v.optional(v.string()),
    /**
     * The project's source links (Figma files, docs). Portal-owned: staff edit
     * them, nothing writes them to Notion. The first link is the main source.
     * One Figma link may be marked as the Design System file (`designSystem`) and
     * one as the App file (`appScreens`); one link may carry both (ADR-0018).
     * At most 20 (`SOURCE_LINK_LIMIT` in `_lib/sourceLinks.ts`).
     */
    sourceLinks: v.optional(
      v.array(
        v.object({
          id: v.string(),
          url: v.string(),
          kind: v.union(v.literal('figma'), v.literal('doc'), v.literal('other')),
          name: v.string(),
          note: v.optional(v.string()),
          /** Set on the one Figma link that is the project's design-system file. At most one per project. */
          designSystem: v.optional(v.literal(true)),
          /** Set on the one Figma link that is the project's App file (its screens). At most one per project. */
          appScreens: v.optional(v.literal(true)),
        }),
      ),
    ),
    /**
     * Deprecated (ADR-0016, decision 5). Never read. Kept only so the schema
     * still accepts production documents that hold it; Convex refuses a push
     * while any document carries a field the validator lacks.
     * `projectSourceLinks:clearLegacyDesignSystemUrl` moves it onto the
     * matching Figma link's design-system mark and unsets it, and every
     * source-link save unsets it. Remove it in a later milestone, once no
     * production project holds it.
     */
    designSystemUrl: v.optional(v.string()),
    /** Set once the Notion Figma Link and Docs URL were copied into sourceLinks. A pull never seeds again. */
    sourceLinksSeededAt: v.optional(v.number()),
    stack: v.optional(v.array(v.string())),
    /** SERVER gate inputs */
    type: v.array(v.string()),
    archive: v.boolean(),
    publishToWarehaus: v.boolean(),
    priority: v.optional(v.string()),
    source: v.optional(v.string()),
  })
    .index('by_orgId', ['orgId'])
    .index('by_orgId_status', ['orgId', 'status'])
    .index('by_notionPageId', ['notionPageId'])
    .index('by_externalId', ['externalId']),

  tasks: defineTable({
    orgId: v.id('clients'),
    projectId: v.id('projects'),
    ...notionSyncFields,
    name: v.string(),
    /**
     * Status and isDone are written only through the Task change module
     * (`_lib/taskChange.ts`) with a task change cause, which runs the
     * Milestone reconciler afterwards (ADR-0013). Done, open and Parked come
     * from `taskState` in `_lib/milestoneTaskSet.ts`: Stage Parked wins,
     * otherwise done when isDone is set or status is Done.
     */
    status: v.string(),
    isDone: v.boolean(),
    date: v.optional(v.string()),
    /**
     * Person on this client. The name is stored beside the id so a task list
     * can return it without another read. Absent until a pull or a staff edit.
     */
    assigneeContactId: v.optional(v.id('contacts')),
    assigneeName: v.optional(v.string()),
    /** Set when staff archive the task. The row stays. Clients and the board skip it. */
    archivedAt: v.optional(v.number()),
    /** CLIENT select. Missing until Notion has the property. */
    stage: v.optional(v.union(v.string(), v.null())),
    /**
     * Last Stage from Notion, or the Stage a task-stage write confirmed.
     * Null means Notion had no stage.
     */
    stageSynced: v.optional(v.union(v.string(), v.null())),
    /** Set while stage is a staff move Notion has not confirmed. Staff-only. */
    stagePendingAt: v.optional(v.number()),
    /**
     * tasks.lastEditedTime the unsent move is based on.
     * Outbox expectedLastEditedTime. Not a wall clock.
     */
    stagePendingBaseEditedTime: v.optional(v.string()),
    /** Ready to Ship link for the unsent move. Not pullRequestUrl. */
    stagePendingPullRequest: v.optional(v.string()),
    /** Who made the unsent move, so the drain keeps the actor. */
    stagePendingBy: v.optional(v.string()),
    /** SERVER self-relation, one level deep. */
    parentNotionPageId: v.optional(v.union(v.string(), v.null())),
    parentTaskId: v.optional(v.id('tasks')),
    /** SERVER notion ids until the join rows are resolved. */
    resourceNotionIds: v.optional(v.array(v.string())),
    /** SERVER. Never returned to a client. */
    pullRequestUrl: v.optional(v.union(v.string(), v.null())),
    lastEditedTime: v.optional(v.union(v.string(), v.null())),
    publishToWarehaus: v.boolean(),
    estimate: v.optional(v.string()),
    priority: v.optional(v.string()),
    source: v.optional(v.string()),
    /**
     * SERVER. Page body, or the Description property when the body is empty.
     * Client queries omit it while the tier is SERVER.
     */
    description: v.optional(v.string()),
    /**
     * Where `description` came from. `body` is read-only in the portal.
     * `none` means the page was read and both sources were empty.
     */
    descriptionSource: v.optional(
      v.union(v.literal('body'), v.literal('property'), v.literal('none')),
    ),
    /** Staff-only. Set when Notion Stage is not a portal stage. Cleared on the next clean pull. */
    syncNotice: v.optional(v.string()),
    /**
     * Portal-only link to a milestone on this same project.
     * Top-level tasks only. Notion sync does not write it.
     */
    milestoneId: v.optional(v.id('milestones')),
    /** Roadmap order while milestoneId is set. Cleared with that link. */
    milestoneOrder: v.optional(v.number()),
    /**
     * Where a milestone task came from: the brief, a change request, or a
     * staff add. Staff only. Absent on tasks that came from Notion.
     */
    origin: v.optional(
      v.union(v.literal('brief'), v.literal('review'), v.literal('manual'), v.literal('planner')),
    ),
    /** Review iteration that asked for this task. Set with origin review. Staff only. */
    round: v.optional(v.number()),
    /**
     * The task this iteration task revises. The task stays top level: this is
     * a link, not a parent. Set on a task made from a design check finding
     * that named its task (decision 0021). Staff only.
     */
    revisesTaskId: v.optional(v.id('tasks')),
    /**
     * Design or Build (`_lib/designGate.ts`). Missing reads as build. A
     * milestone with a design task holds its build tasks until Peter
     * approves the designs. Staff only.
     */
    kind: v.optional(v.union(v.literal('design'), v.literal('build'))),
    /**
     * A design task's step (ADR-0018): it works in the Design System file or
     * in the App file. Missing on build tasks and on design tasks written
     * before the steps. Staff only.
     */
    designStep: v.optional(v.union(v.literal('system'), v.literal('screens'))),
    /** Runner id working this task. Set on claim, cleared when the run ends. Staff only. */
    claimedBy: v.optional(v.string()),
    claimedAt: v.optional(v.number()),
    /** Commit the runner pushed for this task. Staff only. */
    lastCommitSha: v.optional(v.string()),
    /** Why the runner stopped on this task. Staff only. */
    blockedReason: v.optional(v.string()),
    /**
     * The Blocked cause (decision 0012): Needs input, Failed or Stalled. Set
     * with the reason when a run blocks the task, cleared with it. Absent on a
     * task a person moved to Blocked. Staff only.
     */
    blockedCause: v.optional(v.union(v.literal('needs_input'), v.literal('failed'), v.literal('stalled'))),
    /**
     * Staff's answer to a Needs input task (Answer and rerun), with the
     * question it answers. It goes into the next run's prompt and is cleared
     * when the task is Done or asks again. Staff only.
     */
    rerunAnswer: v.optional(v.object({ question: v.string(), answer: v.string(), by: v.string(), at: v.number() })),
    /**
     * Portal project move. Tasks.Projects is SERVER, so this is not written
     * to Notion. The next pull keeps this project until Notion already matches.
     */
    portalProjectId: v.optional(v.id('projects')),
    /**
     * Staff-only copies of NEVER Notion fields, so task links can be rebuilt.
     * Client serializers do not read them.
     */
    figmaFrame: v.optional(v.union(v.string(), v.null())),
    repoBranch: v.optional(v.union(v.string(), v.null())),
    nextAction: v.optional(v.union(v.string(), v.null())),
    /** Milliseconds. Set when a merged field or a source link changes. */
    updatedAt: v.optional(v.number()),
    /**
     * Last writer per field (ADR-0003). A task change stamps every field it
     * saves; a pull replaces a stamped field only with a newer Notion edit.
     */
    fieldStamps: v.optional(
      v.object({
        status: v.optional(fieldStamp),
        stage: v.optional(fieldStamp),
        priority: v.optional(fieldStamp),
        nextAction: v.optional(fieldStamp),
        date: v.optional(fieldStamp),
        estimate: v.optional(fieldStamp),
        source: v.optional(fieldStamp),
        publishToWarehaus: v.optional(fieldStamp),
        description: v.optional(fieldStamp),
        resources: v.optional(fieldStamp),
        assignee: v.optional(fieldStamp),
      }),
    ),
  })
    .index('by_orgId', ['orgId'])
    .index('by_orgId_projectId', ['orgId', 'projectId'])
    .index('by_orgId_milestoneId', ['orgId', 'milestoneId'])
    .index('by_parentTaskId', ['parentTaskId'])
    .index('by_notionPageId', ['notionPageId'])
    .index('by_externalId', ['externalId'])
    .index('by_stagePendingAt', ['stagePendingAt'])
    .index('by_projectId', ['projectId'])
    .index('by_projectId_status', ['projectId', 'status'])
    .index('by_projectId_stage', ['projectId', 'stage'])
    .index('by_projectId_updatedAt', ['projectId', 'updatedAt'])
    .index('by_status', ['status'])
    .index('by_stage', ['stage'])
    .index('by_updatedAt', ['updatedAt']),

  /**
   * Task → Shared Resource. Only a link whose resource org matches the task org.
   * Client queries never read this table. They use sharedResources.listForClient.
   */
  taskResources: defineTable({
    orgId: v.id('clients'),
    taskId: v.id('tasks'),
    resourceId: v.id('sharedResources'),
  })
    .index('by_orgId_taskId', ['orgId', 'taskId'])
    .index('by_orgId_resourceId', ['orgId', 'resourceId']),

  /**
   * One objective inside one project. Portal only — no notionPageId.
   * Approval is a human decision. It does not close the milestone's tasks.
   */
  milestones: defineTable({
    orgId: v.id('clients'),
    projectId: v.id('projects'),
    name: v.string(),
    objective: v.string(),
    /** Ordered outcome lines. Text only — not tasks and not checkboxes. */
    goals: v.array(v.string()),
    /**
     * The one Status field. Every write goes through `changeMilestoneStatus`
     * in `_lib/milestoneLifecycle.ts`, which applies `transitionMilestone`
     * (`_lib/milestoneStatus.ts`). Staff can set Shipped when every task
     * that is not Parked is Done. The play button never moves to Shipped.
     * A Building milestone whose tasks are all done moves to Ready to Ship
     * after any task change, whoever wrote it (Milestone reconciler, cause
     * `tasks_done`, ADR-0013). It only moves forward; staff use Back to
     * Building.
     */
    status: v.union(
      v.literal('Idea'),
      v.literal('Planning'),
      v.literal('Awaiting Go'),
      v.literal('Building'),
      v.literal('Ready to Ship'),
      v.literal('Shipped'),
      v.literal('Parked'),
    ),
    approval: v.union(
      v.literal('unreviewed'),
      v.literal('approved'),
      v.literal('changes_requested'),
    ),
    /** Set only when a human approves or requests changes. */
    note: v.optional(v.string()),
    approverContactId: v.optional(v.id('contacts')),
    /** When that human decided. */
    decidedAt: v.optional(v.number()),
    /**
     * When Peter approved this milestone's design (Approve designs on the tile).
     * Staff only. Clients never receive it. Absent until he approves.
     */
    designApprovedAt: v.optional(v.number()),
    designApproverContactId: v.optional(v.id('contacts')),
    /**
     * When Peter approved the design system (Approve designs while the
     * 'Set up design system' task gate holds). Screen design tasks wait for
     * it; build still waits for designApprovedAt. Staff only.
     */
    designSystemApprovedAt: v.optional(v.number()),
    /**
     * The library change a Design system task reported (ADR-0018,
     * `_lib/designPublish.ts`). It waits on Peter until `publishedAt` is set
     * by Published, and Screens tasks wait with it. A later change replaces
     * it. Staff only.
     */
    designPublish: v.optional(
      v.object({
        /** At most 40. Empty when an older runner did not list them. */
        parts: v.array(
          v.object({
            name: v.string(),
            layer: v.string(),
            change: v.union(v.literal('new'), v.literal('changed'), v.literal('breaking')),
            note: v.string(),
            affects: v.array(v.string()),
          }),
        ),
        links: v.array(v.string()),
        requestedAt: v.number(),
        publishedAt: v.optional(v.number()),
      }),
    ),
    /** Clients do not see a milestone until this is true. Inserts stay false. */
    publishToWarehaus: v.boolean(),
    /**
     * Open review iteration. Missing means 1. Clients never receive this.
     * Approve needs Status Ready to Ship. Approve does not move it to Shipped.
     */
    iteration: v.optional(v.number()),
    /**
     * Staff-only preview. A localhost:3100 link, or the Vercel review deployment.
     * Never returned to a client. Never unique-turtle-383.
     */
    previewUrl: v.optional(v.string()),
    /**
     * Staff contact who attached previewUrl by hand. Absent when the preview
     * worker stored the link, or when no link is attached. No index: reads
     * stay on the milestone document.
     */
    previewAttachedBy: v.optional(v.id('contacts')),
    previewAttachedAt: v.optional(v.number()),
    previewPrNumber: v.optional(v.number()),
    previewPrTitle: v.optional(v.string()),
    previewBranch: v.optional(v.string()),
    previewCommit: v.optional(v.string()),
    previewBuiltAt: v.optional(v.number()),
    /** Vercel deployment id for the review preview. Cleared once the delete is confirmed. */
    previewDeploymentId: v.optional(v.string()),
    designCheck: v.optional(v.union(v.literal('pass'), v.literal('fixes'), v.literal('pending'))),
    designCheckNote: v.optional(v.string()),
    /**
     * Set when staff marked this iteration's design check passed or failed by
     * hand (decision 0021). Cleared when the check is written again. `was` is
     * the value the hand result replaced. The Activity row keeps who and when.
     */
    designCheckOverride: v.optional(
      v.object({
        result: v.union(v.literal('pass'), v.literal('fail')),
        reason: v.string(),
        contactId: v.id('contacts'),
        name: v.string(),
        at: v.number(),
        was: v.union(v.literal('pass'), v.literal('fixes'), v.literal('pending')),
      }),
    ),
    /**
     * Preview build phase for this iteration, as the review card shows it.
     * Absent once a preview URL is stored. The build's attempt and time live
     * on its `preview_build` Workflow run row (ADR-0014).
     */
    previewBuild: v.optional(v.union(v.literal('building'), v.literal('failed'))),
    /** Old (ADR-0014 decision 13): no longer written. Read only for a build from before the Workflow run module; `workflowRuns.clearOldRunFields` clears it, and a later release drops it. */
    previewBuildAttempt: v.optional(v.number()),
    /** Old, as `previewBuildAttempt`. */
    previewBuildAt: v.optional(v.number()),
    /**
     * Iteration whose Vercel preview the Portal already started on entering
     * Ready to Ship. Keeps a second entry in the same iteration from starting another.
     */
    previewDispatchIteration: v.optional(v.number()),
    /** At Shipped, or when the pull request closes, removing the preview. `removed` means the Vercel build is gone. Absent until a delete is attempted. */
    previewDelete: v.optional(v.union(v.literal('removing'), v.literal('failed'), v.literal('removed'))),
    previewDeleteAttempt: v.optional(v.number()),
    /** Last delete attempt. When `previewDelete` is `removed`, this is the time the preview was deleted. */
    previewDeleteAt: v.optional(v.number()),
    /**
     * The branch's Convex code on shared dev graceful-mastiff-960 (ADR-0009
     * decisions 3, 4 and 6). `pushed` marks the one milestone whose backend
     * shared dev runs; `replaced` means another branch took its place. Staff
     * only. Absent until the preview workflow reports a push.
     */
    previewBackend: v.optional(v.union(v.literal('pushing'), v.literal('pushed'), v.literal('failed'), v.literal('replaced'))),
    previewBackendBranch: v.optional(v.string()),
    previewBackendCommit: v.optional(v.string()),
    /** The Actions run of a failed push. Only with `failed`. */
    previewBackendLogUrl: v.optional(v.string()),
    /** When `previewBackend` last changed. */
    previewBackendAt: v.optional(v.number()),
    /** The branch that replaced this one on shared dev. Only with `replaced`. */
    previewBackendBy: v.optional(v.string()),
    /** Set only when a real production deploy finishes. Absent means it has not finished. */
    deployFinishedAt: v.optional(v.number()),
    /** When the milestone's pull request merged into the default branch. Set by the GitHub webhook. Staff only. */
    mergedAt: v.optional(v.number()),
    /** The squash commit on the default branch, as the merge workflow reported it. Staff only. */
    mergeCommit: v.optional(v.string()),
    /**
     * Old (ADR-0014 decision 13). A merge run now lives on its `merge`
     * Workflow run row, and the Portal reads it with `loadMergeRun`. These
     * fields are written only to finish a merge run dispatched before the
     * Workflow run module; `workflowRuns.clearOldRunFields` clears them once
     * that run is over, and a later release drops them and `by_mergeRunStatus`.
     *
     * Staff only. The merge run Peter started by moving the milestone to Shipped
     * (ADR-0009, decisions 9 and 10, amendment A4 and A5).
     */
    mergeRunStatus: v.optional(v.union(v.literal('dispatching'), v.literal('running'), v.literal('failed'))),
    /** Starts at 1. Retry adds one. A report for an older attempt is ignored. */
    mergeRunAttempt: v.optional(v.number()),
    mergeRunStartedAt: v.optional(v.number()),
    /** The workflow run on GitHub, once it reports. */
    mergeRunWorkflowUrl: v.optional(v.string()),
    /**
     * Why the run failed. `conflict` and `checks` are the branch's fault and send
     * the milestone back to Building; the others stay at Ready to Ship with Retry.
     * `capacity` means GitHub never gave the Mac tests a machine.
     */
    mergeRunFailureKind: v.optional(
      v.union(
        v.literal('conflict'),
        v.literal('checks'),
        v.literal('capacity'),
        v.literal('dispatch'),
        v.literal('no_report'),
        v.literal('workflow'),
      ),
    ),
    /** The line staff read on a failed merge. */
    mergeRunFailureReason: v.optional(v.string()),
    /**
     * On a Deploy fix milestone: the failed Deploy to main run it fixes, so the
     * milestone view can link back to the failure record. Staff only.
     */
    deployRunId: v.optional(v.id('deployRuns')),
    /** Optional person on this client. Convex only. Not written to Notion. */
    ownerContactId: v.optional(v.id('contacts')),
    /** Calendar day, YYYY-MM-DD. Absent means not set. */
    dueDate: v.optional(v.string()),
    /**
     * Set when staff archive the milestone. The row stays. Lists, the board,
     * the runner and clients skip it. Tasks archived with it carry the same time.
     */
    archivedAt: v.optional(v.number()),
    /** Person who created the milestone in the Portal. Absent on older rows. */
    createdByContactId: v.optional(v.id('contacts')),
    /**
     * Staff-only localhost link shown on the milestone tile. Not previewUrl,
     * and not used for Approve & deploy. Read with the milestone. No index.
     */
    localPreviewUrl: v.optional(v.string()),
    /**
     * Automatic local preview (runner protocol 8, `_lib/localPreview.ts`).
     * Staff only. Written only when it changes: on a claim, a runner report,
     * a status change out of Building and Ready to Ship, a pause or removal of
     * the runner, or Start again. Never timed writes.
     */
    localPreviewState: v.optional(
      v.union(v.literal('starting'), v.literal('live'), v.literal('stopped'), v.literal('failed'), v.literal('none')),
    ),
    /** Why the preview Stopped or Failed, or why there is none (no preview in the Setup recipe, or the Runner setup is missing). */
    localPreviewReason: v.optional(v.string()),
    /** The runner that builds the milestone and hosts its preview. */
    localPreviewRunnerId: v.optional(v.string()),
    /** That runner's display name, for the "opens only on that Mac" note. */
    localPreviewHost: v.optional(v.string()),
    /** The port the runner serves the preview on, 3100 up. */
    localPreviewPort: v.optional(v.number()),
    /** Who wrote localPreviewUrl. A `staff` link is never overwritten by the runner. */
    localPreviewSource: v.optional(v.union(v.literal('runner'), v.literal('staff'))),
    /** Set by staff Start again. The runner restarts a preview it started before this time. */
    localPreviewRestartAt: v.optional(v.number()),
    /**
     * Staff-only Figma link shown on the milestone tile. Read with the
     * milestone. No index. Clients never receive it.
     */
    figmaUrl: v.optional(v.string()),
    /**
     * Staff-only Figma section links reported by finished design tasks, oldest
     * first, at most 20. figmaUrl stays the hand-set link. No index. Clients
     * never receive it.
     */
    figmaFrameUrls: v.optional(v.array(v.string())),
    /** What design tasks called their section links: name, page and which file. One entry per link in figmaFrameUrls at most. Staff only. */
    figmaLinkNames: v.optional(
      v.array(
        v.object({
          url: v.string(),
          name: v.optional(v.string()),
          page: v.optional(v.string()),
          file: v.optional(v.union(v.literal('system'), v.literal('screens'))),
        }),
      ),
    ),
    /** Where the milestone was created. Staff only. Absent on older rows. */
    createdVia: v.optional(
      v.union(v.literal('grok'), v.literal('claude'), v.literal('portal'), v.literal('other')),
    ),
    /**
     * Planning job for the runner. `queued` when a milestone enters Planning
     * with no tasks. `running` once a runner claims it. `blocked` when the run
     * failed or stuck and is waiting on staff to retry. Absent otherwise.
     */
    planning: v.optional(v.union(v.literal('queued'), v.literal('running'), v.literal('blocked'))),
    /** Iteration the queued or running plan belongs to. Staff only. */
    planningIteration: v.optional(v.number()),
    /** Set with a blocked planning job. Cleared when it is queued again or the plan lands. */
    planningBlockedReason: v.optional(v.string()),
    /**
     * When the planning state last changed: queued, claimed, written, blocked
     * or retried. Set in the same patch as that change, never on its own.
     * Feeds the staff "Updated" stamp. Staff only.
     */
    loopChangedAt: v.optional(v.number()),
    /** When Status last changed. Set by the one status writer. Absent on milestones older than the field. */
    statusChangedAt: v.optional(v.number()),
    /** Staff pressed Regenerate. The next plan replaces the drafted To do tasks. */
    planningReplace: v.optional(v.boolean()),
    /**
     * Optional grilling step before planning. While `open` no planning run is
     * queued. `brief` holds the settled answers (at most 8 KB) and goes to the
     * planner and every task run. `by` is the staff name or bot token that last
     * changed it. Staff only.
     */
    grill: v.optional(
      v.object({
        status: v.union(v.literal('open'), v.literal('done')),
        brief: v.string(),
        updatedAt: v.number(),
        by: v.string(),
      }),
    ),
    /** The milestone's one branch, `milestone/<slug>`. Set on create. Absent on older rows. Staff only. */
    branch: v.optional(v.string()),
    /** The milestone's one pull request. Set by the GitHub webhook or the runner. Staff only. */
    prUrl: v.optional(v.string()),
  })
    .index('by_orgId', ['orgId'])
    .index('by_orgId_projectId', ['orgId', 'projectId'])
    .index('by_projectId', ['projectId'])
    .index('by_previewPrNumber', ['previewPrNumber'])
    .index('by_previewBackend', ['previewBackend'])
    .index('by_status', ['status'])
    .index('by_planning', ['planning'])
    .index('by_branch', ['branch'])
    .index('by_localPreviewRunner', ['localPreviewRunnerId', 'localPreviewState'])
    .index('by_mergeRunStatus', ['mergeRunStatus']),

  /**
   * One Deploy to main run on a project (ADR-0009). Staff only. The Portal
   * starts the GitHub deploy workflow and the workflow reports each step back.
   * A project has at most one run that is starting or running.
   */
  deployRuns: defineTable({
    orgId: v.id('clients'),
    projectId: v.id('projects'),
    /** The `main` commit this run deploys. */
    sha: v.string(),
    status: v.union(v.literal('starting'), v.literal('running'), v.literal('failed'), v.literal('done')),
    /** The step in hand, or the step that failed. */
    step: v.optional(
      v.union(
        v.literal('dispatch'),
        v.literal('convex'),
        v.literal('vercel'),
        v.literal('mac_build'),
        v.literal('mac_sign'),
        v.literal('mac_notarize'),
        v.literal('mac_publish'),
      ),
    ),
    convexDone: v.optional(v.boolean()),
    /** What the run deploys. Absent on a run from before targets: the web only. */
    targets: v.optional(v.array(v.union(v.literal('web'), v.literal('mac')))),
    /** Steps that succeeded on this commit. Kept across a retry, which skips them. */
    stepsDone: v.optional(
      v.array(
        v.union(
          v.literal('convex'),
          v.literal('vercel'),
          v.literal('mac_build'),
          v.literal('mac_sign'),
          v.literal('mac_notarize'),
          v.literal('mac_publish'),
        ),
      ),
    ),
    startedBy: v.id('contacts'),
    /**
     * Set when the Portal started the run by itself on Peter's behalf (then
     * `startedBy` is Peter): a Deploy fix merged and `main` held only the fix.
     * Absent when someone pressed Deploy to main.
     */
    startedVia: v.optional(v.literal('deploy_fix')),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    /**
     * Starts at 1. Retry adds one. The same number as its `deploy` Workflow
     * run row: the workflow gets it as an input and sends it back on every
     * report, and a report for another attempt is ignored (ADR-0014).
     */
    attempt: v.number(),
    /** Shipped milestones this run releases. */
    milestoneIds: v.array(v.id('milestones')),
    /** Commits on `main` in this run that belong to no milestone. */
    looseCount: v.number(),
    /** The workflow run on GitHub, once it reports. */
    workflowUrl: v.optional(v.string()),
    /** The version this run's Mac app release takes (`nextMacVersion`). Passed to the workflow. */
    macVersion: v.optional(v.string()),
    /**
     * Old: why the Mac app release failed, on runs from before `failureReason`.
     * No longer written. `workflowRuns.clearOldRunFields` moves it into
     * `failureReason` (ADR-0014 decision 13), and a later release drops it.
     */
    macFailure: v.optional(v.string()),
    /**
     * Why the run failed, one line from the workflow (the first failing test
     * or error line) or the Portal's note, for any step. Cleared on a retry.
     */
    failureReason: v.optional(v.string()),
    /**
     * The failure record's log: about the last 4 KB (`DEPLOY_LOG_MAX_BYTES`) of
     * the failed step's output, tokens masked, from the workflow. Staff only:
     * `deploys.summary` returns it and no client query reads it. Cleared on a retry.
     */
    failureLog: v.optional(v.string()),
    /** When `failureLog` was stored. */
    failureLogAt: v.optional(v.number()),
    /** The open Ask on Peter after a failure. Cleared when a retry succeeds. */
    askId: v.optional(v.id('milestoneNotes')),
    /**
     * A test failure record seeded on shared dev (`deploys.seedTestFailureRun`).
     * Never dispatched; Retry and the automatic redeploy refuse it.
     */
    testFailure: v.optional(v.literal(true)),
  }).index('by_projectId', ['projectId']),

  /**
   * One Troubleshoot & fix request on a failed Deploy to main run. A queued
   * row is the runner job: a runner takes it, diagnoses the failure and
   * deploys nothing. A run has at most one that is queued or running. Staff
   * only: `deploys.summary` reads the newest one. No client query reads this table.
   */
  deployResolutions: defineTable({
    orgId: v.id('clients'),
    projectId: v.id('projects'),
    /** The failed deploy run being diagnosed. */
    runId: v.id('deployRuns'),
    /** The run's attempt that failed. A retry that fails again is a new failure. */
    attempt: v.number(),
    /** The runner job this row queues. */
    kind: v.literal('deploy_resolve'),
    status: v.union(v.literal('queued'), v.literal('running'), v.literal('done'), v.literal('failed')),
    /** The runner run working it. Set while `running`, and kept once it ends. */
    agentRunId: v.optional(v.id('agentRuns')),
    /** The diagnosis, on a `done` row: press Retry, do something first, or change the code. */
    category: v.optional(v.union(v.literal('transient'), v.literal('operator'), v.literal('code_fix'))),
    summary: v.optional(v.string()),
    nextAction: v.optional(v.string()),
    /** On a `code_fix` row: what the fix will change. Waits for a staff approval before any milestone opens. */
    plan: v.optional(v.string()),
    /** On a `code_fix` row: the files the fix expects to change, repository relative, capped (`DEPLOY_DIAGNOSIS_FILES_MAX`). */
    expectedFiles: v.optional(v.array(v.string())),
    /** On an `operator` row: the steps Peter takes by hand, in order. Also the body of the Ask on Peter. */
    manualSteps: v.optional(v.array(v.string())),
    /** The open Ask on Peter an `operator` diagnosis opened. */
    askId: v.optional(v.id('milestoneNotes')),
    /** The staff member who approved the plan (the second press), and when. */
    approvedBy: v.optional(v.id('contacts')),
    approvedAt: v.optional(v.number()),
    /** The staff member who stopped the diagnosis, on a `failed` row. */
    stoppedBy: v.optional(v.id('contacts')),
    /**
     * The fix milestone, on a `code_fix` row. Its `prUrl` is the pull request,
     * set when the runner opens it, so the link is read from there.
     */
    fixMilestoneId: v.optional(v.id('milestones')),
    /** Why there is no diagnosis, on a `failed` row. */
    failure: v.optional(v.string()),
    requestedBy: v.id('contacts'),
    requestedAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_runId', ['runId'])
    .index('by_status', ['status']),

  /**
   * One human review of one iteration. Idempotent on milestone + iteration.
   * Staff-only. No Notion write. Clients never query this table.
   */
  milestoneReviews: defineTable({
    orgId: v.id('clients'),
    milestoneId: v.id('milestones'),
    iteration: v.number(),
    decision: v.union(v.literal('approve'), v.literal('request_changes')),
    notes: v.string(),
    decidedBy: v.id('contacts'),
    decidedAt: v.number(),
    source: v.union(v.literal('portal'), v.literal('chat')),
    prNumber: v.optional(v.number()),
    commit: v.optional(v.string()),
    /** Tasks created for this change request. Empty on approve. */
    createdTaskIds: v.array(v.id('tasks')),
  })
    .index('by_org_milestone_iteration', ['orgId', 'milestoneId', 'iteration'])
    .index('by_milestone_iteration', ['milestoneId', 'iteration']),

  /**
   * One Product Design Lead check on a milestone (decision 0021): the row is
   * made when the runner sends the first screenshot of a `design_check` run,
   * and gets its result when the runner reports. A row with no `result` is a
   * check still running; it is deleted with its screenshots when the run ends
   * without a report. Staff only. No client query reads this table.
   */
  designChecks: defineTable({
    orgId: v.id('clients'),
    milestoneId: v.id('milestones'),
    runId: v.id('agentRuns'),
    runnerId: v.string(),
    /** The review iteration the check looked at. */
    iteration: v.number(),
    /** Absent while the check is running. */
    result: v.optional(v.union(v.literal('pass'), v.literal('fail'))),
    checkedAt: v.optional(v.number()),
    /** The commit the runner built. */
    commit: v.optional(v.string()),
    screens: v.optional(
      v.array(v.object({ screen: v.string(), path: v.optional(v.string()), figma: v.optional(v.string()) })),
    ),
    /**
     * `task` is the number of the task the finding revises, as the runner
     * reported it. `taskId` is the iteration task made from the finding.
     */
    findings: v.optional(
      v.array(
        v.object({
          frame: v.string(),
          screen: v.string(),
          text: v.string(),
          task: v.optional(v.number()),
          taskId: v.optional(v.id('tasks')),
        }),
      ),
    ),
    /** One per screen and frame. Only a file this run sent is ever named here. */
    screenshots: v.array(v.object({ screen: v.string(), frame: v.string(), storageId: v.id('_storage') })),
  })
    .index('by_run', ['runId'])
    .index('by_milestone', ['milestoneId']),

  /**
   * A grilling session on a milestone or a project: rounds of questions the
   * runner writes and answers staff give in the Portal. The Portal never calls
   * a model. Caps (12 rounds, 10 questions a round, 2 KB an answer) are kept
   * by `_lib/grillSession.ts`. Staff only. No client query reads this table.
   */
  grillSessions: defineTable({
    orgId: v.id('clients'),
    target: v.union(v.literal('milestone'), v.literal('project')),
    /** Set when `target` is `milestone`. */
    milestoneId: v.optional(v.id('milestones')),
    /** Set when `target` is `project`. */
    projectId: v.optional(v.id('projects')),
    status: v.union(
      v.literal('queued'),
      v.literal('running'),
      v.literal('awaiting_answers'),
      /** The latest round is answered; the session waits for staff to press Next round or Finish grilling. */
      v.literal('answered'),
      v.literal('done'),
      v.literal('failed'),
      v.literal('cancelled'),
    ),
    rounds: v.array(
      v.object({
        questions: v.array(
          v.object({
            id: v.string(),
            title: v.string(),
            question: v.string(),
            choices: v.optional(v.array(v.string())),
            recommended: v.string(),
          }),
        ),
        answers: v.optional(v.array(v.object({ id: v.string(), answer: v.string(), acceptedRecommended: v.boolean() }))),
      }),
    ),
    /** Staff pressed Finish grilling: the next turn writes the summary from every round and asks nothing. */
    finishRequested: v.optional(v.boolean()),
    /** The settled outcome, written when the session is done. */
    summary: v.optional(v.string()),
    /** Why the session failed or was cancelled. Never a credential. */
    reason: v.optional(v.string()),
    /** The runner turn working the session, while one is. */
    runId: v.optional(v.id('agentRuns')),
    createdBy: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_status', ['status'])
    .index('by_milestoneId', ['milestoneId'])
    .index('by_projectId', ['projectId']),

  /**
   * One piece of runner work on a milestone: a task, or a planning run.
   * Staff only. No client query reads this table.
   */
  agentRuns: defineTable({
    orgId: v.id('clients'),
    /** Absent on a grilling run for a project grilling session and on a deploy diagnosis, which have no milestone. */
    milestoneId: v.optional(v.id('milestones')),
    /** Set on a grilling run: the session it writes the next round of. */
    grillSessionId: v.optional(v.id('grillSessions')),
    /** Set on a deploy diagnosis: the resolution it works. */
    deployResolutionId: v.optional(v.id('deployResolutions')),
    /** Absent on a planning run and on a design check. */
    taskId: v.optional(v.id('tasks')),
    /**
     * Set on an assist job (ADR-0015 decision 8): the milestone form request
     * itself, Improve brief or Generate from Brief. The queue row is the whole
     * job: no checkout, outside the run slots, expired after 2 minutes. The
     * owner reads it through `milestoneAssist.job`; their finished rows are
     * deleted on their next request. Nothing is written to the milestone.
     */
    assist: v.optional(
      v.object({
        projectId: v.id('projects'),
        kind: v.union(v.literal('improve_brief'), v.literal('done_when')),
        /** The built system and user text. Name, brief and glossary terms only; never decisions. */
        prompt: v.object({ system: v.string(), user: v.string() }),
        /** The staff member who pressed the button (auth user id). */
        createdBy: v.string(),
        /** The parsed improved brief, or the Done when lines joined by newlines. */
        result: v.optional(v.string()),
        /** The short line the form shows when the job failed or expired. */
        error: v.optional(v.string()),
        /** Set when the 2-minute expiry ended the job (status `cancelled`). */
        expired: v.optional(v.boolean()),
      }),
    ),
    /**
     * Retired: an assist job queued while requests still lived in the removed
     * `assistJobs` table. Never written; kept so such rows still validate. The
     * claim drops a queued job with no `assist` request.
     */
    assistJobId: v.optional(v.string()),
    /**
     * `design_check` is the Product Design Lead check on a visual milestone at Ready to Ship (decision 0021).
     * `grilling` is a runner turn that writes the next round of a grilling session.
     * `deploy_resolve` diagnoses a failed Deploy to main run. It deploys nothing.
     * `assist` is a milestone form assist job (ADR-0015): its `assist` field holds the request.
     * A queued `build` job is one per Building milestone; its claim picks the task.
     */
    kind: v.union(
      v.literal('planning'),
      v.literal('task'),
      v.literal('build'),
      v.literal('design_check'),
      v.literal('grilling'),
      v.literal('deploy_resolve'),
      v.literal('assist'),
    ),
    /** The runner that claimed the run. Absent while the run is queued: a queued row has no runner. */
    runnerId: v.optional(v.string()),
    tool: v.union(v.literal('claude_code'), v.literal('cursor')),
    mode: v.union(v.literal('interactive'), v.literal('headless')),
    /**
     * `queued` is a runner job waiting in the queue (ADR-0015): no runner holds
     * it yet. A claim sets the runner and moves it to `running`.
     */
    status: v.union(v.literal('queued'), v.literal('running'), v.literal('succeeded'), v.literal('failed'), v.literal('cancelled')),
    startedAt: v.number(),
    /**
     * Queue only (ADR-0015): the earliest time a runner may claim the job.
     * Claims read the oldest ready job of each kind through
     * `by_status_kind_readyAt`. Absent on a run that was never queued.
     */
    readyAt: v.optional(v.number()),
    /**
     * Queue only (ADR-0015): which try this is, counting from 1. A stalled run
     * is requeued once with attempt 2 before it goes to Blocked. Absent on a
     * run that was never queued, which counts as attempt 1.
     */
    attempt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    /** Why a run failed or stuck. Staff only. Never a credential. */
    blockedReason: v.optional(v.string()),
    /**
     * The end of the agent's output from a failed task run: at most 4 KB,
     * credentials masked before it is stored. Staff only. Never on a blocked
     * or done run.
     */
    failureOutput: v.optional(v.string()),
    /**
     * Set when staff pressed Stop run. The run is closed at once; the runner
     * is told to stop it for as long as it still lists the run as held.
     */
    stoppedAt: v.optional(v.number()),
    /** Cursor cloud agent id. Staff only. Not a secret. */
    externalId: v.optional(v.string()),
    /** Build runs: when this Cursor agent first started. A resumed build keeps it, so the 2-hour cap counts the whole agent. */
    agentStartedAt: v.optional(v.number()),
    /** Cursor agent link. Staff only. Not a secret. */
    externalUrl: v.optional(v.string()),
    /**
     * When the runner itself said this run was over, or was seen idle after
     * the Portal closed it. Absent on a run the stuck sweep closed and the
     * runner has not answered for: that run still holds the milestone for a
     * grace window, so Retry cannot start a second run over it.
     */
    settledAt: v.optional(v.number()),
    /**
     * The run's last sign of life (protocol 4): the runner lists the runs it
     * holds on every claim and ping. Written at most once a minute. Absent on
     * a run from an older runner, which never shows Stalled.
     */
    aliveAt: v.optional(v.number()),
    /**
     * Protocol 7: the model the run used (as Claude reported it, else the one
     * it was started with) and its effort. Written in the patch that closes
     * the run. Absent on a run from an older runner. Staff only.
     */
    model: v.optional(v.string()),
    effort: v.optional(v.string()),
    /** Protocol 7: tokens, cost and time Claude reported for the run. Staff only. */
    usage: v.optional(
      v.object({
        inputTokens: v.optional(v.number()),
        outputTokens: v.optional(v.number()),
        cacheReadTokens: v.optional(v.number()),
        cacheWriteTokens: v.optional(v.number()),
        costUsd: v.optional(v.number()),
        durationMs: v.optional(v.number()),
        turns: v.optional(v.number()),
      }),
    ),
  })
    .index('by_milestone', ['milestoneId', 'startedAt'])
    .index('by_task', ['taskId'])
    .index('by_runner_status', ['runnerId', 'status'])
    .index('by_milestone_status', ['milestoneId', 'status'])
    .index('by_status', ['status', 'startedAt'])
    .index('by_status_kind_readyAt', ['status', 'kind', 'readyAt'])
    .index('by_assist_createdBy', ['assist.createdBy']),

  /**
   * Short lines for a milestone's run feed. Summaries and payloads are
   * masked and cut down before they are stored. Staff only.
   */
  agentEvents: defineTable({
    orgId: v.id('clients'),
    milestoneId: v.id('milestones'),
    /** Absent on an event the portal writes itself, such as Ready to Ship. */
    runId: v.optional(v.id('agentRuns')),
    type: v.string(),
    summary: v.string(),
    /** Trimmed hook payload as JSON text. Never the environment, never a credential. */
    payload: v.optional(v.string()),
    /** Sender's key for one event, so a retried hook is stored once. */
    key: v.optional(v.string()),
    at: v.number(),
  })
    .index('by_run', ['runId', 'at'])
    .index('by_milestone_time', ['milestoneId', 'at']),

  /**
   * One row per runner: its request window, when it last called, and its
   * registration. Only a hash of a registered runner's secret is stored.
   * Revoking clears `tokenHash` and `registeredAt`, so `by_registeredAt`
   * holds only live registrations.
   */
  agentRunners: defineTable({
    runnerId: v.string(),
    windowStart: v.number(),
    count: v.number(),
    /** Absent for a runner registered from the Portal that has not called yet. */
    lastSeenAt: v.optional(v.number()),
    tokenHash: v.optional(v.string()),
    registeredAt: v.optional(v.number()),
    registeredBy: v.optional(v.string()),
    /**
     * The staff contact who confirmed the pairing. A blocked Ask about this
     * Mac's own set-up (its Cursor key) waits on them. Absent on a runner
     * paired before it was stored: those Asks wait on Peter.
     */
    registeredByContact: v.optional(v.id('contacts')),
    revokedAt: v.optional(v.number()),
    /** The runner protocol version from its last heartbeat. */
    protocolVersion: v.optional(v.number()),
    /** Set while the runner app on that Mac is paused. Cleared when it resumes. */
    pausedAt: v.optional(v.number()),
    /**
     * Whether the runner's last claim said it can work a grilling turn
     * (`grilling: true`). Grilling is not a protocol version, so an older
     * runner app on the same version leaves this false or absent.
     */
    grilling: v.optional(v.boolean()),
    /**
     * Whether the runner's last claim or ping said it takes milestone form
     * assist jobs (`assist: true`). An older runner app leaves this absent, and
     * the form then says the runner needs updating.
     */
    assist: v.optional(v.boolean()),
    /**
     * The Mac app version on that Mac, from its last ping (`appVersion`, set by
     * the app as `WAREHAUS_APP_VERSION`). Absent for an app from before
     * automatic updates, which does not send it.
     */
    appVersion: v.optional(v.string()),
    /**
     * Where the Mac app's self-update stands, from its last ping that said
     * (`appUpdate`, cleaned by `appUpdatePhase` in packages/runner-protocol).
     * `version` on downloading, ready and installing; `reason` on failed.
     * Absent until an app that reports it pings. Stored only when it changed.
     */
    appUpdate: v.optional(runnerAppUpdateValidator),
    /**
     * Protocol 9 (ADR-0012): the plan limits used by the Claude and Cursor
     * accounts signed in on that Mac, from a ping, cleaned by
     * `usageLimitsReport` in packages/runner-protocol. Written at most once
     * every 5 minutes and only when it changed (`runnerUsagePatch`). Staff
     * only: read by the admin `runnerHealth` query, never by a client query.
     */
    usageLimits: v.optional(runnerUsageLimitsValidator),
    /** When the Portal stored `usageLimits`. */
    usageReportedAt: v.optional(v.number()),
  })
    .index('by_runnerId', ['runnerId'])
    .index('by_registeredAt', ['registeredAt']),

  /**
   * A merged milestone branch one runner still has to remove from its Mac:
   * the worktree and the local branch. One row per runner that ran the
   * milestone, queued when the merged milestone is Shipped and deleted when
   * that runner reports it cleaned. Staff only. No client query reads it.
   */
  branchCleanups: defineTable({
    orgId: v.id('clients'),
    milestoneId: v.id('milestones'),
    runnerId: v.string(),
    /** `owner/name`, lowercased. */
    repo: v.string(),
    /** `milestone/<slug>`. Nothing else is ever queued. */
    branch: v.string(),
    /** The milestone's merge time. A branch with no recorded merge is never queued. */
    mergedAt: v.number(),
    createdAt: v.number(),
    /** Why the runner last left the branch in place. Absent until it says so. */
    keptReason: v.optional(v.string()),
  })
    .index('by_runner', ['runnerId'])
    .index('by_milestone', ['milestoneId']),

  /**
   * Runner app builds published by CI on a production deploy (decision 0005).
   * The zip lives in Convex file storage, so the download is never public:
   * staff get it from the Portal and runners through their own secret.
   */
  runnerAppReleases: defineTable({
    version: v.string(),
    /** Monotonic build number. The app updates to a higher one. */
    build: v.number(),
    storageId: v.id('_storage'),
    sha256: v.string(),
    size: v.number(),
    minMacOS: v.string(),
    publishedAt: v.number(),
    /**
     * The `main` commit the release was built from. Deploy to main measures
     * Mac app changes from it. Absent on a release from before it was sent.
     */
    sha: v.optional(v.string()),
  })
    .index('by_build', ['build']),

  /**
   * A runner set-up waiting for staff to confirm its code. The CLI holds the
   * secret and the poll key; only their hashes are here. Swept after expiry.
   */
  agentRunnerPairings: defineTable({
    code: v.string(),
    pollKeyHash: v.string(),
    tokenHash: v.string(),
    proposedRunnerId: v.string(),
    status: v.union(v.literal('open'), v.literal('confirmed')),
    createdAt: v.number(),
    expiresAt: v.number(),
    runnerId: v.optional(v.string()),
    confirmedAt: v.optional(v.number()),
    confirmedBy: v.optional(v.string()),
  })
    .index('by_code', ['code'])
    .index('by_expiresAt', ['expiresAt']),

  /**
   * Staff notes on a milestone, added by a person or a bot through the staff
   * API. No client query reads this table.
   */
  milestoneNotes: defineTable({
    orgId: v.id('clients'),
    milestoneId: v.id('milestones'),
    body: v.string(),
    /** Token name or staff name that wrote the note. */
    addedBy: v.string(),
    createdAt: v.number(),
    /**
     * An Ask (GLOSSARY.md): the note waits on one staff member. `open` is true
     * while it waits and cleared when it is answered, so the open lists stay
     * short. Written through `_lib/askStore.ts`.
     */
    open: v.optional(v.literal(true)),
    /**
     * The staff contact the Ask waits on. Kept after it is answered. Absent on
     * a plain note, and on an Ask written where Peter has no contact.
     */
    waitingOn: v.optional(v.id('contacts')),
    /** Why it is an Ask. Set with `open` and kept after it is answered. */
    reason: v.optional(v.union(v.literal('approval'), v.literal('blocked'), v.literal('design'), v.literal('setup'))),
    /** The blocked task. Absent on an approval request. */
    taskId: v.optional(v.id('tasks')),
    /** An urgent Ask, such as a Partly deployed Deploy to main. Absent otherwise. */
    urgent: v.optional(v.literal(true)),
    /**
     * A setup Ask (`_lib/runnerSetupAsk.ts`): the runner and repository whose
     * Runner setup is missing. At most one is open per runner and repository.
     * It lives on the first milestone that waited on it; `setupMilestoneIds`
     * links every milestone waiting on it, that one included.
     */
    setupRunnerId: v.optional(v.string()),
    setupRepo: v.optional(v.string()),
    setupMilestoneIds: v.optional(v.array(v.id('milestones'))),
  })
    .index('by_milestone_createdAt', ['milestoneId', 'createdAt'])
    .index('by_open', ['open', 'createdAt'])
    .index('by_waitingOn_open', ['waitingOn', 'open', 'createdAt'])
    .index('by_milestone_open', ['milestoneId', 'open'])
    .index('by_setup_open', ['setupRunnerId', 'setupRepo', 'open']),

  /**
   * Milestone → Shared Resource. Same org only.
   * A curated set, not the union of every task resource.
   */
  milestoneResources: defineTable({
    orgId: v.id('clients'),
    milestoneId: v.id('milestones'),
    resourceId: v.id('sharedResources'),
    sortOrder: v.number(),
  })
    .index('by_orgId', ['orgId'])
    .index('by_orgId_milestoneId', ['orgId', 'milestoneId'])
    .index('by_orgId_resourceId', ['orgId', 'resourceId']),

  /**
   * Project context: brief fields, glossary terms, and decisions for one project.
   * STAFF ONLY. Never read through clientQuery. Convex is the source of truth;
   * these rows are not part of the Notion sync.
   */
  projectContextEntries: defineTable({
    orgId: v.id('clients'),
    projectId: v.id('projects'),
    kind: v.union(v.literal('brief'), v.literal('term'), v.literal('decision')),
    /** brief: field key. term: lower-cased term. decision: zero-padded number. */
    key: v.string(),
    /** brief: field label. term: the term as written. decision: its title. */
    title: v.string(),
    body: v.string(),
    /** Decisions only. Counts from 1 per project and is never reused. */
    number: v.optional(v.number()),
    source: v.union(
      v.literal('portal'),
      v.literal('grok'),
      v.literal('claude'),
      v.literal('other'),
    ),
    updatedByContactId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index('by_projectId_kind_key', ['projectId', 'kind', 'key']),

  contacts: defineTable({
    orgId: v.id('clients'),
    ...notionSyncFields,
    name: v.string(),
    email: v.string(),
    /** SERVER — Better Auth join key */
    authUserId: v.optional(v.string()),
    role: v.union(
      v.literal('Client Admin'),
      v.literal('Client Member'),
      v.literal('Warehaus Staff'),
    ),
    portalAccess: v.union(v.literal('Enabled'), v.literal('Disabled')),
    phone: v.optional(v.string()),
    source: v.optional(v.string()),
  })
    .index('by_orgId', ['orgId'])
    .index('by_authUserId', ['authUserId'])
    .index('by_email', ['email'])
    .index('by_notionPageId', ['notionPageId'])
    .index('by_externalId', ['externalId']),

  sharedResources: defineTable({
    orgId: v.id('clients'),
    projectId: v.optional(v.id('projects')),
    ...notionSyncFields,
    title: v.string(),
    description: v.optional(v.string()),
    type: v.optional(v.string()),
    url: v.optional(v.string()),
    mimeType: v.optional(v.string()),
    byteSize: v.optional(v.number()),
    checksum: v.optional(v.string()),
    blobPathname: v.optional(v.string()),
    blobUrl: v.optional(v.string()),
    /** SERVER — never serialize to client */
    sourceNotionUrl: v.optional(v.string()),
    publishToWarehaus: v.boolean(),
    archive: v.boolean(),
    source: v.optional(v.string()),
    /**
     * 'portal': made by staff in the Portal. Convex only, never sent to
     * Notion, and the Notion pull never touches it (see
     * `_lib/portalResources.ts`). Its notionPageId is a synthetic
     * `portal-resource:` id. Omitted on Notion-synced rows, which stay
     * read-only in the Portal.
     */
    origin: v.optional(v.literal('portal')),
    /**
     * Portal resources only. Rich-text content as sanitized Tiptap JSON
     * (a serialized ProseMirror doc). Sanitized on write, never raw HTML.
     */
    body: v.optional(v.string()),
  })
    .index('by_orgId', ['orgId'])
    .index('by_notionPageId', ['notionPageId'])
    .index('by_externalId', ['externalId']),

  /**
   * Files and links on a Portal resource (origin 'portal'), in order.
   * Convex only. Files live in Convex storage and arrive through a minted
   * upload intent with a size cap. Read by resourceId, bounded.
   */
  resourceAttachments: defineTable({
    orgId: v.id('clients'),
    resourceId: v.id('sharedResources'),
    kind: v.union(v.literal('file'), v.literal('link')),
    /** kind 'file' only. */
    storageId: v.optional(v.id('_storage')),
    /** kind 'link' only. http(s) only. */
    url: v.optional(v.string()),
    /** kind 'file' only. */
    filename: v.optional(v.string()),
    mimeType: v.optional(v.string()),
    byteSize: v.optional(v.number()),
    /** Display label. A link falls back to its URL, a file to its filename. */
    title: v.optional(v.string()),
    sortOrder: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_resourceId_sortOrder', ['resourceId', 'sortOrder'])
    .index('by_storageId', ['storageId']),

  clientDocs: defineTable({
    orgId: v.id('clients'),
    projectId: v.optional(v.id('projects')),
    ...notionSyncFields,
    title: v.string(),
    summary: v.optional(v.string()),
    docType: v.string(),
    order: v.optional(v.number()),
    /** Safe AST / markdown after block allowlist — no Notion hosts */
    body: v.optional(v.string()),
    status: v.union(v.literal('Draft'), v.literal('Published')),
    publishToWarehaus: v.boolean(),
    source: v.optional(v.string()),
  })
    .index('by_orgId', ['orgId'])
    .index('by_orgId_status', ['orgId', 'status'])
    .index('by_notionPageId', ['notionPageId'])
    .index('by_externalId', ['externalId']),

  clientDocImages: defineTable({
    orgId: v.id('clients'),
    docId: v.id('clientDocs'),
    blobPathname: v.string(),
    blobUrl: v.string(),
    alt: v.optional(v.string()),
    width: v.optional(v.number()),
    checksum: v.optional(v.string()),
    lastSyncedAt: v.number(),
  })
    .index('by_orgId', ['orgId'])
    .index('by_orgId_docId', ['orgId', 'docId']),

  /** Convex-native — not synced in from Notion */
  activity: defineTable({
    orgId: v.id('clients'),
    projectId: v.optional(v.id('projects')),
    /** Set when the row is about one milestone. Older rows omit it. */
    milestoneId: v.optional(v.id('milestones')),
    name: v.string(),
    summary: v.optional(v.string()),
    type: v.string(),
    tone: v.optional(v.string()),
    timestamp: v.number(),
  })
    .index('by_orgId', ['orgId'])
    .index('by_orgId_timestamp', ['orgId', 'timestamp'])
    .index('by_orgId_type', ['orgId', 'type'])
    .index('by_timestamp', ['timestamp'])
    .index('by_milestoneId_timestamp', ['milestoneId', 'timestamp']),

  taskResponses: defineTable({
    orgId: v.id('clients'),
    taskId: v.id('tasks'),
    contactId: v.id('contacts'),
    type: v.union(
      v.literal('approve'),
      v.literal('request-change'),
      v.literal('comment'),
    ),
    body: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_orgId', ['orgId'])
    .index('by_orgId_taskId', ['orgId', 'taskId']),

  /** Client → Convex `_storage` uploads (never Notion) */
  clientUploads: defineTable({
    orgId: v.id('clients'),
    uploadedByContactId: v.id('contacts'),
    storageId: v.id('_storage'),
    filename: v.string(),
    mimeType: v.optional(v.string()),
    byteSize: v.number(),
    scanStatus: v.union(
      v.literal('pending'),
      v.literal('clean'),
      v.literal('infected'),
      v.literal('error'),
    ),
    needsReview: v.boolean(),
    reviewedBy: v.optional(v.id('contacts')),
    reviewedAt: v.optional(v.number()),
    projectId: v.optional(v.id('projects')),
    createdAt: v.number(),
  })
    .index('by_orgId', ['orgId'])
    .index('by_orgId_needsReview', ['orgId', 'needsReview'])
    .index('by_orgId_createdAt', ['orgId', 'createdAt'])
    .index('by_storageId', ['storageId']),

  /**
   * Minted with generateUploadUrl. finalizeUpload requires it so a browser
   * cannot attach an arbitrary storage id. Bookkeeping only — swept with
   * orphaned upload blobs.
   */
  uploadIntents: defineTable({
    orgId: v.id('clients'),
    contactId: v.id('contacts'),
    createdAt: v.number(),
    consumedAt: v.optional(v.number()),
    storageId: v.optional(v.id('_storage')),
    /** Set when staff mint the intent for a file on a Portal resource. */
    resourceId: v.optional(v.id('sharedResources')),
  })
    .index('by_orgId_createdAt', ['orgId', 'createdAt'])
    .index('by_createdAt', ['createdAt']),

  syncMeta: defineTable({
    key: v.string(),
    lastSyncedAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    details: v.optional(v.string()),
  }).index('by_key', ['key']),

  quarantine: defineTable({
    orgId: v.optional(v.id('clients')),
    notionPageId: v.string(),
    database: v.string(),
    reason: v.string(),
    payload: v.optional(v.string()),
    /** Notion last_edited_time. Same page and edit must not insert twice. */
    editedAtMs: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_notionPageId', ['notionPageId'])
    .index('by_createdAt', ['createdAt']),

  /** Webhook delivery dedupe / audit */
  syncEvents: defineTable({
    eventId: v.string(),
    receivedAt: v.number(),
    processedAt: v.optional(v.number()),
    status: v.union(
      v.literal('queued'),
      v.literal('done'),
      v.literal('error'),
    ),
    payload: v.optional(v.string()),
    error: v.optional(v.string()),
  })
    .index('by_eventId', ['eventId'])
    .index('by_receivedAt', ['receivedAt'])
    .index('by_processedAt', ['processedAt']),

  /** Stripe → Convex billing (never Notion) */
  billingSubscriptions: defineTable({
    orgId: v.id('clients'),
    stripeSubscriptionId: v.string(),
    status: v.string(),
    planName: v.string(),
    cancelAtPeriodEnd: v.boolean(),
    currentPeriodEnd: v.optional(v.number()),
    lastSyncedAt: v.number(),
  })
    .index('by_orgId', ['orgId'])
    .index('by_stripeSubscriptionId', ['stripeSubscriptionId']),

  billingInvoices: defineTable({
    orgId: v.id('clients'),
    stripeInvoiceId: v.string(),
    number: v.optional(v.string()),
    status: v.string(),
    amountDue: v.number(),
    currency: v.string(),
    hostedInvoiceUrl: v.optional(v.string()),
    invoicePdf: v.optional(v.string()),
    periodStart: v.optional(v.number()),
    periodEnd: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_orgId', ['orgId'])
    .index('by_orgId_createdAt', ['orgId', 'createdAt'])
    .index('by_stripeInvoiceId', ['stripeInvoiceId']),

  billingEvents: defineTable({
    eventId: v.string(),
    type: v.string(),
    receivedAt: v.number(),
    processedAt: v.optional(v.number()),
    status: v.union(
      v.literal('queued'),
      v.literal('done'),
      v.literal('error'),
      v.literal('ignored'),
    ),
    orgId: v.optional(v.id('clients')),
    error: v.optional(v.string()),
  })
    .index('by_eventId', ['eventId'])
    .index('by_receivedAt', ['receivedAt']),

  /**
   * Pending invites only. Login never reads this table.
   * Rows exist only after a pull decides UPSERT_PENDING_INVITE, or after
   * Notion confirms a staff invite.
   */
  pendingInvites: defineTable({
    orgId: v.id('clients'),
    notionPageId: v.string(),
    name: v.string(),
    email: v.string(),
    role: v.union(
      v.literal('Client Admin'),
      v.literal('Client Member'),
      v.literal('Warehaus Staff'),
    ),
    inviteStatus: v.union(
      v.literal('Pending'),
      v.literal('Accepted'),
      v.literal('Declined'),
      v.literal('Expired'),
      v.literal('Revoked'),
    ),
    source: v.optional(v.string()),
    notionLastEditedTime: v.optional(v.string()),
    lastSyncedAt: v.number(),
  })
    .index('by_orgId', ['orgId'])
    .index('by_notionPageId', ['notionPageId'])
    .index('by_email', ['email']),

  /**
   * Add-only. One short-lived row per invite token hash, consumed once when
   * the invited person creates their account. Not an in-memory permit.
   */
  inviteSignupPermits: defineTable({
    tokenHash: v.string(),
    email: v.string(),
    expiresAt: v.number(),
  })
    .index('by_tokenHash', ['tokenHash'])
    .index('by_email', ['email']),

  /** Raw invite tokens are never stored. Only the SHA-256 hash. */
  inviteTokens: defineTable({
    orgId: v.id('clients'),
    contactNotionPageId: v.string(),
    clientNotionPageId: v.string(),
    emailNormalized: v.string(),
    tokenHash: v.string(),
    status: v.union(
      v.literal('live'),
      /** Held by accept, decline, or revoke until Notion confirms or the write dies. */
      v.literal('pending'),
      v.literal('used'),
      v.literal('killed'),
      v.literal('expired'),
    ),
    expiresAt: v.number(),
    createdByContactId: v.optional(v.id('contacts')),
    createdAt: v.number(),
    usedAt: v.optional(v.number()),
    /** Bumped when a dead write releases the token, so the next enqueue is a new row. */
    attempt: v.optional(v.number()),
  })
    .index('by_orgId', ['orgId'])
    .index('by_tokenHash', ['tokenHash'])
    .index('by_contactNotionPageId', ['contactNotionPageId'])
    .index('by_status_expiresAt', ['status', 'expiresAt'])
    .index('by_orgId_createdBy_createdAt', ['orgId', 'createdByContactId', 'createdAt']),

  /**
   * Resend cooldown for verification mail. One row per normalized address,
   * including addresses that cannot register, so the window does not reveal them.
   */
  verificationResend: defineTable({
    email: v.string(),
    lastAttemptAt: v.number(),
  }).index('by_email', ['email']),

  /**
   * Notion writes waiting to be sent. Nothing that grants access is inserted
   * from a row until Notion confirms and a later handler runs.
   * `conflict` means Notion changed since the last read; the row is not retried.
   */
  notionOutbox: defineTable({
    idempotencyKey: v.string(),
    /**
     * One of `OUTBOX_KINDS` (`_lib/outboxKind.ts`). Stored as a string so a
     * deploy never fails on an old row; every writer passes the typed validator.
     */
    kind: v.string(),
    orgId: v.id('clients'),
    database: v.string(),
    notionPageId: v.optional(v.string()),
    /** ISO last_edited_time the caller last read. Required for property updates. */
    expectedLastEditedTime: v.optional(v.string()),
    payload: v.string(),
    actor: v.union(v.literal('staff'), v.literal('clientAdmin'), v.literal('system')),
    actorId: v.optional(v.string()),
    status: v.union(
      v.literal('queued'),
      v.literal('inflight'),
      v.literal('done'),
      v.literal('failed'),
      v.literal('dead'),
      v.literal('conflict'),
    ),
    attempts: v.number(),
    nextAttemptAt: v.number(),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    claimedAt: v.optional(v.number()),
    staffNotifiedAt: v.optional(v.number()),
    resultJson: v.optional(v.string()),
  })
    .index('by_idempotencyKey', ['idempotencyKey'])
    .index('by_status_nextAttemptAt', ['status', 'nextAttemptAt'])
    .index('by_orgId', ['orgId'])
    .index('by_notionPageId', ['notionPageId'])
    .index('by_createdAt', ['createdAt']),

  /** Last values the portal wrote, plus the response last_edited_time. */
  notionWriteState: defineTable({
    notionPageId: v.string(),
    orgId: v.id('clients'),
    database: v.string(),
    lastValues: v.string(),
    lastEditedTime: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index('by_notionPageId', ['notionPageId'])
    .index('by_orgId', ['orgId']),

  auditEvents: defineTable({
    orgId: v.id('clients'),
    actorKind: v.union(
      v.literal('clientAdmin'),
      v.literal('staff'),
      v.literal('system'),
      v.literal('notionEdit'),
    ),
    actorId: v.optional(v.string()),
    action: v.string(),
    notionPageId: v.optional(v.string()),
    notionUrl: v.optional(v.string()),
    before: v.optional(v.string()),
    after: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_orgId', ['orgId'])
    .index('by_orgId_createdAt', ['orgId', 'createdAt'])
    .index('by_notionPageId', ['notionPageId'])
    .index('by_createdAt', ['createdAt']),

  /** Portal notices only. No Notion comments in this foundation. */
  notices: defineTable({
    orgId: v.id('clients'),
    audience: v.union(v.literal('staff'), v.literal('clientAdmin')),
    message: v.string(),
    contactNotionPageId: v.optional(v.string()),
    edgeCase: v.optional(v.string()),
    createdAt: v.number(),
    readAt: v.optional(v.number()),
  })
    .index('by_orgId', ['orgId'])
    .index('by_audience_createdAt', ['audience', 'createdAt']),

  /**
   * Per-staff read receipts. `notices.readAt` stays unused for unread:
   * one staff member marking read must not clear it for everyone else.
   */
  noticeReads: defineTable({
    noticeId: v.id('notices'),
    contactId: v.id('contacts'),
    readAt: v.number(),
  })
    .index('by_noticeId_contactId', ['noticeId', 'contactId'])
    .index('by_contactId', ['contactId']),

  /**
   * Per-user in-portal notification toggles. One row per contact.
   * Email delivery stays off — these flags are not a send list.
   */
  notificationPrefs: defineTable({
    contactId: v.id('contacts'),
    awaitingGo: v.boolean(),
    syncProblems: v.boolean(),
    draftRecaps: v.boolean(),
    inviteNotices: v.boolean(),
    needsAttention: v.boolean(),
    sharedRecaps: v.boolean(),
    weeklySummary: v.boolean(),
    updatedAt: v.number(),
  }).index('by_contactId', ['contactId']),

  /**
   * Per-user integrations. One row per staff contact. Mogbot stores no secret:
   * the switch only says whether this person sees Open in Mogbot, on every
   * device. Portal only: kept off `contacts`, which syncs to Notion.
   */
  integrationPrefs: defineTable({
    contactId: v.id('contacts'),
    mogbot: v.boolean(),
    updatedAt: v.number(),
  }).index('by_contactId', ['contactId']),

  /**
   * The saved project list view: quick filter chip, menu filters and sort.
   * One row per contact. No row means the default view. Portal only: nothing
   * here goes to Notion.
   */
  projectListPrefs: defineTable({
    contactId: v.id('contacts'),
    ...projectListViewFields,
    updatedAt: v.number(),
  }).index('by_contactId', ['contactId']),

  /**
   * Staff API tokens. The raw token is shown once at creation and is not stored.
   * `tokenHash` is the SHA-256 hex of the token. Clients never read this table.
   */
  apiTokens: defineTable({
    name: v.string(),
    tokenHash: v.string(),
    tokenPrefix: v.string(),
    scope: v.union(v.literal('read'), v.literal('read-write')),
    revokedAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
    createdAt: v.number(),
    createdByContactId: v.optional(v.id('contacts')),
    /** Staff org stamped on bot tokens so client create can enqueue. */
    homeOrgId: v.optional(v.id('clients')),
    rateLimit: v.number(),
    rateWindowMs: v.number(),
    windowStartedAt: v.number(),
    windowCount: v.number(),
  })
    .index('by_tokenHash', ['tokenHash'])
    .index('by_name', ['name'])
    .index('by_createdAt', ['createdAt']),

  /**
   * One row per token and Idempotency-Key. The pending row is inserted in the
   * same mutation that reads the index, before any other write.
   */
  apiIdempotency: defineTable({
    tokenId: v.id('apiTokens'),
    key: v.string(),
    requestHash: v.string(),
    state: v.union(v.literal('pending'), v.literal('done')),
    status: v.optional(v.number()),
    body: v.optional(v.string()),
    createdAt: v.number(),
  }).index('by_tokenId_key', ['tokenId', 'key']),

  /**
   * Staff-only links on a task. Kinds match the portal API.
   * Repo branch is included so the Notion field is not dropped.
   * `agent` is a Cursor agent URL. Client queries do not read this table.
   * `state` is the chip label (open, closed, merged, a check, or a deploy phase).
   */
  taskLinks: defineTable({
    orgId: v.id('clients'),
    taskId: v.id('tasks'),
    kind: v.union(
      v.literal('chat request'),
      v.literal('PR'),
      v.literal('deploy'),
      v.literal('agent'),
      v.literal('Figma frame'),
      v.literal('Notion page or doc'),
      v.literal('Repo branch'),
    ),
    url: v.string(),
    title: v.optional(v.string()),
    addedBy: v.string(),
    createdAt: v.number(),
    /**
     * Webhook bookkeeping for a PR or deploy link.
     * Staff-only. Client queries do not read this table.
     * `state` is open, closed, merged, a check conclusion, or a deploy phase.
     */
    state: v.optional(v.string()),
    sha: v.optional(v.string()),
    updatedAt: v.optional(v.number()),
  })
    .index('by_taskId', ['taskId'])
    .index('by_taskId_url', ['taskId', 'url'])
    .index('by_sha', ['sha'])
    .index('by_orgId_taskId', ['orgId', 'taskId']),

  /** Staff API comments. Not Notion comments, and not client task responses. */
  taskComments: defineTable({
    orgId: v.id('clients'),
    taskId: v.id('tasks'),
    body: v.string(),
    addedBy: v.string(),
    createdAt: v.number(),
  })
    .index('by_taskId_createdAt', ['taskId', 'createdAt'])
    .index('by_orgId_taskId', ['orgId', 'taskId']),

  /**
   * Shared-dev inbox for password reset and verification mail when Resend
   * is not configured. Empty unless DEV_MAILBOX_ENABLED is exactly "true".
   */
  devMailbox: defineTable({
    to: v.string(),
    subject: v.string(),
    text: v.string(),
    html: v.string(),
    createdAt: v.number(),
  }).index('by_createdAt', ['createdAt']),

  /**
   * One row per attempt of a GitHub workflow the Portal starts: merge,
   * deploy, preview build or preview backend (ADR-0014). Written only by
   * `_lib/workflowRun.ts`. A finished row never changes again, so a late
   * report from an old attempt cannot touch a newer one.
   *
   * - `subject` is what the run is for (a milestone or deploy id), and
   *   `attempt` counts per kind and subject.
   * - `concurrencyKey` is the caller's one-at-a-time key: no second active
   *   run starts under the same key.
   * - `startDeadline` counts from `dispatchedAt`; `runDeadline` from
   *   `startedAt`, so queue time never eats the run's own limit.
   *   `runWithinMs` is the workflow's job limits added up plus ten minutes
   *   (`WORKFLOW_POLICIES`; `workflowLimits.test.ts` holds them to the
   *   workflow files).
   * - `githubRunId` comes from the workflow's started report. Past a
   *   deadline the `workflow-run-deadlines` cron asks GitHub about it before
   *   the run is failed, and moves `runDeadline` on while GitHub says it is
   *   still queued or running, up to twice `runWithinMs`.
   * - `outcome`: succeeded, failed or cancelled as the workflow reported;
   *   did_not_start (dispatch refused, or no started report by
   *   `startDeadline`); no_report (GitHub says over, its result in
   *   `reason`); timed_out (GitHub still running at twice the window).
   */
  workflowRuns: defineTable({
    kind: v.union(
      v.literal('merge'),
      v.literal('deploy'),
      v.literal('preview_build'),
      v.literal('preview_backend'),
    ),
    subject: v.string(),
    attempt: v.number(),
    concurrencyKey: v.string(),
    repo: v.string(),
    workflow: v.string(),
    ref: v.string(),
    inputs: v.record(v.string(), v.string()),
    /** Env var of the GitHub token that dispatched the run; the deadline check reads the run with the same one. */
    tokenEnv: v.optional(v.union(v.literal('DEPLOY_GITHUB_TOKEN'), v.literal('REVIEW_PREVIEW_GITHUB_TOKEN'))),
    runWithinMs: v.number(),
    githubRunId: v.optional(v.number()),
    workflowUrl: v.optional(v.string()),
    status: v.union(v.literal('dispatched'), v.literal('running'), v.literal('finished')),
    dispatchedAt: v.number(),
    startedAt: v.optional(v.number()),
    startDeadline: v.number(),
    runDeadline: v.optional(v.number()),
    /** No longer written: the deadline check is capped at twice the run window instead. */
    checks: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
    outcome: v.optional(
      v.union(
        v.literal('succeeded'),
        v.literal('failed'),
        v.literal('cancelled'),
        v.literal('did_not_start'),
        v.literal('no_report'),
        v.literal('timed_out'),
      ),
    ),
    reason: v.optional(v.string()),
    /**
     * The caller's own name for a failure the workflow reported, such as a
     * merge's `conflict` or `checks`. The module stores it and never reads it.
     */
    failureKind: v.optional(v.string()),
  })
    .index('by_status_and_start_deadline', ['status', 'startDeadline'])
    .index('by_status_and_run_deadline', ['status', 'runDeadline'])
    .index('by_kind_and_subject', ['kind', 'subject', 'attempt'])
    .index('by_concurrency_key_and_status', ['concurrencyKey', 'status']),
});
