# ADR-0013: Milestone status is reconciled from its task set

Status: Accepted, Peter, 2026-12-27. Settled in the Milestone workflow architecture review (candidate 1, Milestone reconciler). Built in the Portal milestone "Milestone reconciler" (Warehaus Portal), pull request 291.

## Context

A Building milestone moved to Ready to Ship only when the runner reported a task done (`markReady`, called from `completeTask` and the Cursor `reportBuild`). A task marked Done by staff, the staff API or MCP, closeout or a Notion pull never moved it, and no sweep caught it, so milestones stayed in Building with every task done until a person noticed. Underneath, twelve writers patched task status directly instead of going through the Task change module, and five classifiers disagreed about what done means (Parked, `isDone`, status 'Done').

Options considered: keep the trigger and add more call sites; a periodic sweep only; or reconcile after every task write. Each extra call site is one more rule living at a writer, and a sweep alone leaves a visible lag. We chose to reconcile on write, with a sweep as a backstop.

## Decisions

1. **Every task write goes through the Task change module**, with a Task change cause: person, runner, sweep, Notion pull or closeout. The cause, not the caller, decides the side effects: Notion write-back (never for a Notion pull), releasing a runner claim, closing blocked Asks. The direct patches in the agent, runner registry and Notion pull code go.
2. **One task-state rule.** Done, open and Parked are decided in one place, the Milestone task set's rule. The other classifiers become views over it. The module always writes `isDone` and status together.
3. **After its writes, the Task change module reconciles each affected milestone once, in the same mutation.** The affected milestones are each changed task's milestone and every milestone its parent task is linked to. A Cursor build that closes six tasks reconciles once.
4. **The reconciler moves only Building to Ready to Ship**, through the Status change gate with a new cause, `tasks_done`, when the task set is all done. It never moves Idea, Planning, Awaiting Go, Parked or Shipped, and never acts during an active merge run. It also keeps the design approval Ask in step (ADR-0008 decision 5). `markReady` is removed.
5. **The reconciler never sends a milestone back.** A Ready to Ship milestone that gains an open task stays Ready to Ship. Its tile shows the number of open tasks and a staff action, Back to Building (cause `request_changes`). No Ask opens on Peter.
6. **The move is credited to the write that caused it**: "All tasks done · Ready to Ship (Peter)", "(Runner studio-mini)", "(Notion)", "(Sweep)".
7. **Over 200 tasks the milestone stays in Building** with one too-many-tasks note, as today. The reconciler does not paginate.
8. **A bounded backstop sweep** on the existing 10-minute cron reconciles Building milestones, 25 per tick, by cursor, writing nothing when nothing changes.
9. **Task `stage` is out of scope.** It mirrors milestone statuses but is a Notion-backed field (ADR-0002); whether to derive it is a separate question.

## Consequences

- A milestone whose tasks are all done reaches Ready to Ship whoever finished the last task, and Peter's approval Ask, the design check and the preview start from there as before.
- Staff decide every move backwards. The reconciler can only bring a milestone forward to review.
- Tests go through the real handlers: staff Done on the last task, a Notion pull ticking the last subtask, a reopened task on a Ready to Ship milestone, and the sweep after a raw patch.
