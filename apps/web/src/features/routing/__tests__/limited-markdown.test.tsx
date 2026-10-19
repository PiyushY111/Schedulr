import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { LimitedMarkdown } from '../components/limited-markdown.tsx';

describe('LimitedMarkdown', () => {
  it('renders paragraphs, bold, italic and https links', () => {
    const { container } = render(
      <LimitedMarkdown
        text={'Hello **there**, *friend*.\n\nRead [our guide](https://example.com/guide).'}
      />,
    );

    expect(container.querySelectorAll('p')).toHaveLength(2);
    expect(screen.getByText('there').tagName).toBe('STRONG');
    expect(screen.getByText('friend').tagName).toBe('EM');
    expect(screen.getByRole('link', { name: 'our guide' })).toHaveAttribute(
      'href',
      'https://example.com/guide',
    );
  });

  it('escapes HTML and never links javascript: or http:', () => {
    const { container } = render(
      <LimitedMarkdown
        text={'<img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](http://example.com)'}
      />,
    );

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});
