import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { Dashboard } from '../dashboard.tsx';

const server = setupServer();

function renderDashboard(client?: QueryClient) {
  const queryClient =
    client ??
    new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

  return render(
    <QueryClientProvider client={queryClient}>
      <Dashboard />
    </QueryClientProvider>,
  );
}

describe('Dashboard component', () => {
  beforeAll(() => {
    server.listen();
  });
  afterEach(() => {
    server.resetHandlers();
  });
  afterAll(() => {
    server.close();
  });

  it('renders API connected badge when health query succeeds', async () => {
    server.use(
      http.get('*/health', () => {
        return HttpResponse.json({
          status: 'ok',
          uptime: 1234,
        });
      }),
    );

    renderDashboard();

    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(await screen.findByText(/API Connected/)).toBeInTheDocument();
  });

  it('renders API offline badge when health query fails', async () => {
    server.use(
      http.get('*/health', () => {
        return new HttpResponse(null, { status: 503 });
      }),
    );

    renderDashboard();

    expect(await screen.findByText('API Offline')).toBeInTheDocument();
  });
});
