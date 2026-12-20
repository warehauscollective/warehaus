import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import '../../styles/global.css';
import { OpenInMogbotButton } from './OpenInMogbotButton';

/**
 * Molecule/OpenInMogbot (Figma 1530:18876): State=default | run-in-progress, at
 * 1440 and 390. The tooltip shows on hover and the touch warning after the first
 * tap during a run; both are tested in OpenInMogbotButton.test.ts.
 */
const url = 'mogbot://open?repo=warehauscollective%2Fwarehaus&branch=milestone%2Fclient-project-create';

const meta = {
  title: 'Portal/Molecules/Open in Mogbot',
  component: OpenInMogbotButton,
  args: { url, runActive: false, narrow: false },
  decorators: [(Story) => <div style={{ padding: 24, minHeight: 80 }}><Story /></div>],
  parameters: {
    chromatic: {
      modes: {
        'dark 1440': { theme: 'dark', viewport: 1440 },
        'light 1440': { theme: 'light', viewport: 1440 },
      },
    },
  },
} satisfies Meta<typeof OpenInMogbotButton>;

export default meta;
type Story = StoryObj<typeof meta>;

const phoneModes = {
  chromatic: {
    modes: {
      'dark phone': { theme: 'dark', viewport: 390 },
      'light phone': { theme: 'light', viewport: 390 },
    },
  },
};

export const Default: Story = {};
export const RunInProgress: Story = { args: { runActive: true } };
export const DefaultPhone: Story = { args: { narrow: true }, parameters: phoneModes };
export const RunInProgressPhone: Story = { args: { runActive: true, narrow: true }, parameters: phoneModes };
