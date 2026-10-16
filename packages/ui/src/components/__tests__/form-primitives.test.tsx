import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  Alert,
  Avatar,
  Badge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
  NativeSelect,
  Textarea,
} from '../../index.ts';

describe('form primitives', () => {
  it('labels inputs, textareas and selects', () => {
    render(
      <form>
        <Label htmlFor="n">Name</Label>
        <Input id="n" aria-invalid="true" />
        <Label htmlFor="b">Bio</Label>
        <Textarea id="b" />
        <Label htmlFor="s">Week</Label>
        <NativeSelect id="s">
          <option>Monday</option>
        </NativeSelect>
      </form>,
    );

    expect(screen.getByLabelText('Name')).toHaveAttribute('type', 'text');
    expect(screen.getByLabelText('Bio').tagName).toBe('TEXTAREA');
    expect(screen.getByLabelText('Week')).toHaveDisplayValue('Monday');
  });

  it('renders badges and alerts with their variants', () => {
    render(
      <>
        <Badge variant="success">This device</Badge>
        <Alert role="alert" variant="destructive">
          Nope
        </Alert>
        <Badge>Default</Badge>
        <Alert>Info</Alert>
      </>,
    );

    expect(screen.getByText('This device')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Nope');
  });
});

describe('Avatar', () => {
  it('shows the image with the name as alt text', () => {
    render(<Avatar src="https://example.com/a.webp" name="Jane Doe" />);

    expect(screen.getByRole('img', { name: 'Jane Doe' })).toHaveAttribute(
      'src',
      'https://example.com/a.webp',
    );
  });

  it('falls back to initials without an image or when it fails to load', () => {
    const { rerender } = render(<Avatar src={null} name="Jane Q Doe" />);
    expect(screen.getByRole('img', { name: 'Jane Q Doe' })).toHaveTextContent('JQ');

    rerender(<Avatar src="https://example.com/broken.webp" name="Ada" />);
    fireEvent.error(screen.getByRole('img', { name: 'Ada' }));
    expect(screen.getByRole('img', { name: 'Ada' })).toHaveTextContent('A');
  });
});

describe('Avatar retry', () => {
  it('shows a new image after an earlier one failed to load', () => {
    const { rerender } = render(<Avatar src="https://example.com/old.webp" name="Bea Retry" />);
    fireEvent.error(screen.getByRole('img', { name: 'Bea Retry' }));

    rerender(<Avatar src="https://example.com/new.webp" name="Bea Retry" />);

    expect(screen.getByRole('img', { name: 'Bea Retry' })).toHaveAttribute(
      'src',
      'https://example.com/new.webp',
    );
  });

  it('can be decorative when the name is shown next to it', () => {
    render(<Avatar src="https://example.com/a.webp" name="Cy Decorative" decorative />);

    expect(screen.queryByRole('img', { name: 'Cy Decorative' })).toBeNull();
  });
});

describe('Dialog', () => {
  it('opens with an accessible title and description', async () => {
    render(
      <Dialog>
        <DialogTrigger>Open</DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Log out other devices?</DialogTitle>
            <DialogDescription>They will need to sign in again.</DialogDescription>
          </DialogHeader>
          <DialogFooter>ok</DialogFooter>
        </DialogContent>
      </Dialog>,
    );

    fireEvent.click(screen.getByText('Open'));

    expect(
      await screen.findByRole('dialog', { name: 'Log out other devices?' }),
    ).toHaveAccessibleDescription('They will need to sign in again.');
  });
});
