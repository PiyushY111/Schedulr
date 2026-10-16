import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ThemeToggle } from '../../components/theme-toggle.tsx';
import { useTheme } from '../theme-context.ts';
import { ThemeProvider } from '../theme.tsx';

function TestConsumer() {
  const { theme, setTheme } = useTheme();
  return (
    <div>
      <span data-testid="current-theme">{theme}</span>
      <button
        onClick={() => {
          setTheme('dark');
        }}
      >
        Set Dark
      </button>
      <button
        onClick={() => {
          setTheme('light');
        }}
      >
        Set Light
      </button>
      <button
        onClick={() => {
          setTheme('system');
        }}
      >
        Set System
      </button>
    </div>
  );
}

describe('Theme management', () => {
  beforeEach(() => {
    document.documentElement.className = '';
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    document.documentElement.className = '';
  });

  it('defaults to system theme and toggles dark/light class', () => {
    render(
      <ThemeProvider>
        <TestConsumer />
      </ThemeProvider>,
    );

    expect(screen.getByTestId('current-theme')).toHaveTextContent('system');

    fireEvent.click(screen.getByText('Set Dark'));
    expect(screen.getByTestId('current-theme')).toHaveTextContent('dark');
    expect(document.documentElement).toHaveClass('dark');
    expect(localStorage.getItem('theme')).toBe('dark');

    fireEvent.click(screen.getByText('Set Light'));
    expect(screen.getByTestId('current-theme')).toHaveTextContent('light');
    expect(document.documentElement).not.toHaveClass('dark');
    expect(document.documentElement).toHaveClass('light');
    expect(localStorage.getItem('theme')).toBe('light');
  });

  it('survives when localStorage throws an error', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Access denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Quota exceeded');
    });

    render(
      <ThemeProvider defaultTheme="light">
        <TestConsumer />
      </ThemeProvider>,
    );

    expect(screen.getByTestId('current-theme')).toHaveTextContent('light');
    expect(() => fireEvent.click(screen.getByText('Set Dark'))).not.toThrow();
    expect(screen.getByTestId('current-theme')).toHaveTextContent('dark');
    expect(document.documentElement).toHaveClass('dark');
  });

  it('renders ThemeToggle dropdown and selects theme', () => {
    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>,
    );

    const toggle = screen.getByRole('button', { name: 'Toggle theme' });
    expect(toggle).toBeInTheDocument();

    fireEvent.pointerDown(toggle, { button: 0 });
    expect(screen.getByText('Dark')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Dark'));
    expect(document.documentElement).toHaveClass('dark');

    fireEvent.pointerDown(toggle, { button: 0 });
    fireEvent.click(screen.getByText('Light'));
    expect(document.documentElement).toHaveClass('light');

    fireEvent.pointerDown(toggle, { button: 0 });
    fireEvent.click(screen.getByText('System'));
    expect(localStorage.getItem('theme')).toBe('system');
  });

  it('throws when useTheme is called outside ThemeProvider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {
      // Suppress expected React error logging
    });

    expect(() => render(<TestConsumer />)).toThrow('useTheme must be used within a ThemeProvider');

    spy.mockRestore();
  });
});
