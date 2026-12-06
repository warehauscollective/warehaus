import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import '../../styles/global.css';
import { MilestoneReviewSurface, type ReviewSurfaceModel } from './MilestoneReview';

/**
 * Organism/ReviewCard backend states (Figma 719:10269, ADR-0009 decisions 3, 4 and 6):
 * backend-pushing 1359:10012 / 1359:10055, backend-on-branch 1359:10098 / 1359:10142,
 * backend-replaced 1359:10186 / 1359:10231 (ReplacedFallback: no branch recorded), backend-failed 1359:10276 / 1359:10322
 * (hidden layer "fallback / log unavailable" for FailedNoLog), Approved 719:10263 / 719:10264,
 * open-in-mogbot 1464:14610 / 1464:14659 (staff only; the link is null for everyone else).
 * Chromatic takes each at 1440 and 390, in Dark and Light.
 */
const ready: ReviewSurfaceModel = {
  milestoneId: 'story-milestone',
  milestoneName: 'Inline client create',
  iteration: 2,
  status: 'Ready to Ship',
  approval: 'unreviewed',
  previewUrl: 'https://warehaus-portal-q7x2k9fbe-warehaus.vercel.app',
  localPreviewUrl: 'http://localhost:3100',
  prNumber: 108,
  prTitle: 'Inline client create',
  branch: 'feat/client-project-create',
  commit: 'aacb3e7',
  builtAt: Date.UTC(2026, 10, 17, 16, 20),
  designCheck: 'pass',
  designCheckNote: null,
  history: [],
  tasks: [],
};

const pushing: ReviewSurfaceModel = { ...ready, previewBackend: 'pushing' };
const onBranch: ReviewSurfaceModel = { ...ready, previewBackend: 'pushed' };
const replaced: ReviewSurfaceModel = {
  ...ready,
  previewBackend: 'replaced',
  previewBackendBy: 'milestone/project-page-milestone-filters',
};
const failed: ReviewSurfaceModel = {
  ...ready,
  previewBackend: 'failed',
  previewBackendLogUrl: 'https://github.com/warehauscollective/warehaus/actions/runs/1234567890',
};
const replacedFallback: ReviewSurfaceModel = { ...ready, previewBackend: 'replaced', previewBackendBy: null };
const failedNoLog: ReviewSurfaceModel = {
  ...ready,
  previewBackend: 'failed',
  previewBackendLogUrl: 'https://example.com/not-an-actions-run',
};
const approved: ReviewSurfaceModel = {
  ...ready,
  approval: 'approved',
  previewBackend: 'pushed',
  history: [
    {
      iteration: 2,
      decision: 'approve',
      notes: '',
      decidedByName: 'Peter',
      decidedAt: Date.UTC(2026, 10, 17, 17, 4),
      source: 'portal',
      taskCount: 0,
    },
  ],
};
const openInMogbot: ReviewSurfaceModel = {
  ...ready,
  mogbotUrl: 'mogbot://open?repo=warehauscollective%2Fwarehaus&branch=feat%2Fclient-project-create&milestone=story-milestone&local=http%3A%2F%2Flocalhost%3A3100',
};

const desktopModes = {
  chromatic: {
    modes: {
      'dark 1440': { theme: 'dark', viewport: 1440 },
      'light 1440': { theme: 'light', viewport: 1440 },
    },
  },
};
const phoneModes = {
  chromatic: {
    modes: {
      'dark phone': { theme: 'dark', viewport: 390 },
      'light phone': { theme: 'light', viewport: 390 },
    },
  },
};

function Card({ model, phone = false, staff = true }: { model: ReviewSurfaceModel; phone?: boolean; staff?: boolean }) {
  return (
    <div style={{ padding: phone ? 16 : 32, maxWidth: phone ? 390 : 1172, boxSizing: 'border-box' }}>
      <MilestoneReviewSurface model={model} layout="card" phone={phone} isPeter staff={staff} cover />
    </div>
  );
}

const meta = {
  title: 'Portal/Review card/Backend on shared dev',
  component: Card,
  parameters: { layout: 'fullscreen', ...desktopModes },
} satisfies Meta<typeof Card>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Pushing: Story = { args: { model: pushing } };
export const OnBranch: Story = { args: { model: onBranch } };
export const Replaced: Story = { args: { model: replaced } };
export const Failed: Story = { args: { model: failed } };
export const ReplacedFallback: Story = { args: { model: replacedFallback } };
export const FailedNoLog: Story = { args: { model: failedNoLog } };
export const Approved: Story = { args: { model: approved } };
export const OpenInMogbot: Story = { args: { model: openInMogbot } };

export const PushingPhone: Story = { args: { model: pushing, phone: true }, parameters: phoneModes };
export const OnBranchPhone: Story = { args: { model: onBranch, phone: true }, parameters: phoneModes };
export const ReplacedPhone: Story = { args: { model: replaced, phone: true }, parameters: phoneModes };
export const FailedPhone: Story = { args: { model: failed, phone: true }, parameters: phoneModes };
export const ReplacedFallbackPhone: Story = { args: { model: replacedFallback, phone: true }, parameters: phoneModes };
export const FailedNoLogPhone: Story = { args: { model: failedNoLog, phone: true }, parameters: phoneModes };
export const ApprovedPhone: Story = { args: { model: approved, phone: true }, parameters: phoneModes };
export const OpenInMogbotPhone: Story = { args: { model: openInMogbot, phone: true }, parameters: phoneModes };

/** A viewer who is not staff gets the card with no backend line. */
export const NotStaff: Story = { args: { model: failed, staff: false } };
