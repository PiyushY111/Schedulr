import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import type { BookingEmailView } from '@scheduler/shared';

import type { IanaZone } from '../../../lib/time.ts';
import { owner } from '../../../test/fixtures.ts';
import { ME_KEY } from '../../auth/api.ts';
import { BookingEmails } from '../components/booking-emails.tsx';

const EMAIL: BookingEmailView = {
  id: 'm1',
  template: 'booking.confirmed.invitee',
  to: 'invitee@example.com',
  status: 'SENT',
  createdAt: '2026-10-01T10:00:00Z',
  sentAt: '2026-10-01T10:00:01Z',
  lastEvent: null,
};

function renderAs(isAdmin: boolean) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(ME_KEY, { ...owner, isAdmin });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <BookingEmails emails={[EMAIL]} zone={'UTC' as IanaZone} hour12={false} locale="en" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('booking emails (multi-user)', () => {
  it('links each email to the message log for the operator', () => {
    renderAs(true);

    expect(screen.getByRole('link', { name: /Confirmation/ })).toHaveAttribute(
      'href',
      '/app/email/messages/m1',
    );
  });

  it('shows status only, no message-log link, to other accounts', () => {
    renderAs(false);

    expect(screen.getByText(/Confirmation/)).toBeInTheDocument();
    expect(screen.getByText('Sent')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
