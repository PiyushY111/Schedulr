import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import {
  AnimatedCounter,
  Badge,
  BentoCard,
  BentoGrid,
  Button,
  ConfirmMorph,
  HookSidebar,
  Stepper,
} from '../../index.ts';

/** Components ported from or styled after DevClub UI (`@devclubnst/ui`). */
afterEach(cleanup);

const STEPS = [
  { id: 'time', title: 'Pick a time' },
  { id: 'details', title: 'Your details' },
  { id: 'done', title: 'Confirmed' },
];

describe('Stepper', () => {
  it('marks the current step and tells screen readers which are done', () => {
    render(<Stepper steps={STEPS} currentStep={1} ariaLabel="Booking progress" />);

    const nav = screen.getByRole('navigation', { name: 'Booking progress' });
    const items = Array.from(nav.querySelectorAll('li'));
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[0]).toHaveTextContent('Pick a time, completed');
    expect(items[2]).toHaveTextContent('Confirmed, upcoming');
  });

  it('lets people go back to a finished step, never forward', async () => {
    const user = userEvent.setup();
    const onStepChange = vi.fn();
    render(<Stepper steps={STEPS} currentStep={1} onStepChange={onStepChange} />);

    await user.click(screen.getByRole('button', { name: /Pick a time/ }));

    expect(onStepChange).toHaveBeenCalledWith(0);
    expect(screen.getByRole('button', { name: /Confirmed/ })).toBeDisabled();
  });

  it('renders nothing without steps, and has no axe violations', async () => {
    const { container, rerender } = render(<Stepper steps={[]} currentStep={0} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<Stepper steps={STEPS} currentStep={2} />);
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('Badge', () => {
  it('shows a decorative live dot only when asked', () => {
    const { container, rerender } = render(<Badge>Booked</Badge>);
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();

    rerender(
      <Badge variant="success" pulse>
        Live
      </Badge>,
    );
    expect(screen.getByText('Live')).toBeVisible();
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe('Button (CandyButton finish)', () => {
  it('still renders as its child with asChild (one element, no extra spans)', () => {
    render(
      <Button asChild>
        <a href="/book">Book</a>
      </Button>,
    );

    const link = screen.getByRole('link', { name: 'Book' });
    expect(link.children).toHaveLength(0);
  });
});

describe('AnimatedCounter', () => {
  it('gives screen readers the plain number, grouped', () => {
    render(<AnimatedCounter value={12345} />);

    expect(screen.getByText('12,345')).toHaveClass('sr-only');
  });

  it('keeps a suffix next to the number', () => {
    const { container } = render(<AnimatedCounter value={3} suffix="+" />);

    expect(screen.getByText('+')).toBeVisible();
    // The digit wheels repeat 0–9 for sighted users; the sr-only copy is the one read out.
    expect(container.querySelector('.sr-only')).toHaveTextContent(/^3$/);
  });
});

describe('BentoGrid', () => {
  it('labels each tile by its title and holds live content', async () => {
    const { container } = render(
      <BentoGrid>
        <BentoCard title="Next 7 days" description="Confirmed bookings">
          <p>4</p>
        </BentoCard>
      </BentoGrid>,
    );

    expect(screen.getByRole('region', { name: 'Next 7 days' })).toHaveTextContent('4');
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('HookSidebar', () => {
  const items = [
    { label: 'Dashboard', href: '/app' },
    { label: 'Calendar', href: '/app/calendar' },
  ];

  it('renders each item through the app router and marks the current page', async () => {
    const { container } = render(
      <HookSidebar
        label="Owner navigation"
        items={items}
        activeIndex={1}
        renderLink={(item, { children, ...props }) => (
          <a href={item.href} {...props}>
            {children}
          </a>
        )}
      />,
    );

    const nav = screen.getByRole('navigation', { name: 'Owner navigation' });
    expect(nav).toContainElement(screen.getByRole('link', { name: 'Dashboard' }));
    expect(screen.getByRole('link', { name: 'Calendar' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
    expect((await axe(container)).violations).toEqual([]);
  });

  it('passes clicks through (the drawer closes on navigation)', async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    render(
      <HookSidebar
        label="Menu"
        items={items}
        activeIndex={0}
        onNavigate={onNavigate}
        renderLink={(item, { children, ...props }) => (
          <a
            href={item.href}
            {...props}
            onClick={(event) => {
              event.preventDefault();
              props.onClick(event);
            }}
          >
            {children}
          </a>
        )}
      />,
    );

    await user.click(screen.getByRole('link', { name: 'Calendar' }));

    expect(onNavigate).toHaveBeenCalledWith(1);
  });
});

describe('ConfirmMorph', () => {
  const renderMorph = (onConfirm: () => Promise<unknown>) =>
    render(
      <ConfirmMorph
        label="Revoke"
        prompt="Revoke this link?"
        confirmLabel="Revoke"
        pendingLabel="Revoking"
        doneLabel="Revoked"
        onConfirm={onConfirm}
      />,
    );

  it('asks first, puts focus on the safe choice, then confirms and announces it', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(() => Promise.resolve());
    renderMorph(onConfirm);

    await user.click(screen.getByRole('button', { name: 'Revoke' }));
    const group = await screen.findByRole('group', { name: 'Revoke this link?' });
    expect(within(group).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(within(group).getByRole('button', { name: 'Revoke' }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    // The face fades in (opacity animates); jsdom runs no frames, so check presence.
    expect(
      await screen.findByText('Revoked', { selector: 'span:not([role])' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Revoked');
  });

  it('cancels with Escape without acting', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(() => Promise.resolve());
    renderMorph(onConfirm);

    await user.click(screen.getByRole('button', { name: 'Revoke' }));
    await screen.findByRole('group', { name: 'Revoke this link?' });
    await user.keyboard('{Escape}');

    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Cancelled');
  });

  it('offers a retry when the action fails', async () => {
    const user = userEvent.setup();
    const onConfirm = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(undefined);
    renderMorph(onConfirm);

    await user.click(screen.getByRole('button', { name: 'Revoke' }));
    await user.click(
      within(await screen.findByRole('group', { name: 'Revoke this link?' })).getByRole('button', {
        name: 'Revoke',
      }),
    );
    await user.click(await screen.findByRole('button', { name: 'Retry' }));

    expect(onConfirm).toHaveBeenCalledTimes(2);
    // The face fades in (opacity animates); jsdom runs no frames, so check presence.
    expect(
      await screen.findByText('Revoked', { selector: 'span:not([role])' }),
    ).toBeInTheDocument();
  });
});
