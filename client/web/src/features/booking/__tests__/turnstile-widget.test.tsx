import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TurnstileWidget } from '../components/turnstile-widget.tsx';
import type { TurnstileApi, TurnstileRenderOptions } from '../lib/turnstile.ts';

let options: TurnstileRenderOptions | undefined;
const fake: TurnstileApi = {
  render: vi.fn((_el: HTMLElement, opts: TurnstileRenderOptions) => {
    options = opts;
    return 'widget-1';
  }),
  reset: vi.fn(),
  remove: vi.fn(),
};

beforeEach(() => {
  options = undefined;
  vi.mocked(fake.render).mockClear();
  vi.mocked(fake.reset).mockClear();
  vi.mocked(fake.remove).mockClear();
  window.turnstile = fake;
});

afterEach(() => {
  delete window.turnstile;
});

describe('TurnstileWidget', () => {
  it('renders the booking widget explicitly with our action and cData', async () => {
    render(<TurnstileWidget siteKey="site-key" cData="intro" resetKey={0} onToken={vi.fn()} />);

    await vi.waitFor(() => {
      expect(fake.render).toHaveBeenCalledOnce();
    });
    expect(options).toMatchObject({ sitekey: 'site-key', action: 'booking', cData: 'intro' });
    expect(screen.getByRole('group', { name: 'Security check' })).toBeInTheDocument();
  });

  it('hands solved tokens up, and clears them when they expire or fail', async () => {
    const onToken = vi.fn();
    render(<TurnstileWidget siteKey="k" cData="intro" resetKey={0} onToken={onToken} />);
    await vi.waitFor(() => {
      expect(options).toBeDefined();
    });

    act(() => options?.callback?.('tok-1'));
    act(() => options?.['expired-callback']?.());
    act(() => options?.['error-callback']?.());

    expect(onToken.mock.calls).toEqual([['tok-1'], [null], [null]]);
  });

  it('keeps a visible fallback until the check is done', async () => {
    render(<TurnstileWidget siteKey="k" cData="intro" resetKey={0} onToken={vi.fn()} />);
    await vi.waitFor(() => {
      expect(options).toBeDefined();
    });
    expect(screen.getByText(/quick security check/i)).toBeInTheDocument();

    act(() => options?.callback?.('tok'));

    expect(screen.queryByText(/quick security check/i)).not.toBeInTheDocument();
  });

  it('resets the widget when resetKey changes (a token is single-use)', async () => {
    const onToken = vi.fn();
    const { rerender } = render(
      <TurnstileWidget siteKey="k" cData="intro" resetKey={0} onToken={onToken} />,
    );
    await vi.waitFor(() => {
      expect(fake.render).toHaveBeenCalled();
    });

    rerender(<TurnstileWidget siteKey="k" cData="intro" resetKey={1} onToken={onToken} />);

    expect(fake.reset).toHaveBeenCalledWith('widget-1');
    expect(onToken).toHaveBeenLastCalledWith(null);
  });

  it('removes the widget on unmount', async () => {
    const { unmount } = render(
      <TurnstileWidget siteKey="k" cData="intro" resetKey={0} onToken={vi.fn()} />,
    );
    await vi.waitFor(() => {
      expect(fake.render).toHaveBeenCalled();
    });

    unmount();

    expect(fake.remove).toHaveBeenCalledWith('widget-1');
  });
});
