import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  cn,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  Skeleton,
  Toaster,
} from '../../index.ts';

describe('UI package components', () => {
  it('merges class names correctly with cn()', () => {
    expect(cn('p-4', 'p-2')).toBe('p-2');
    expect(cn('font-bold', undefined, 'text-red-500')).toBe('font-bold text-red-500');
  });

  it('renders Button with variants and sizes', () => {
    const { rerender } = render(<Button>Click me</Button>);
    const button = screen.getByRole('button', { name: 'Click me' });
    expect(button).toBeInTheDocument();
    // The candy finish paints the variant's colour through --candy.
    expect(button).toHaveClass('[--candy:var(--primary)]', 'text-primary-foreground');

    rerender(
      <Button variant="destructive" size="sm">
        Delete
      </Button>,
    );
    const deleteBtn = screen.getByRole('button', { name: 'Delete' });
    expect(deleteBtn).toHaveClass('[--candy:var(--destructive)]');
    expect(deleteBtn).toHaveClass('h-8');
  });

  it('renders Card components correctly', () => {
    render(
      <Card data-testid="card">
        <CardHeader>
          <CardTitle>Card Title</CardTitle>
          <CardDescription>Card Description</CardDescription>
        </CardHeader>
        <CardContent>
          <p>Main content</p>
        </CardContent>
        <CardFooter>
          <span>Footer note</span>
        </CardFooter>
      </Card>,
    );

    expect(screen.getByTestId('card')).toBeInTheDocument();
    expect(screen.getByText('Card Title')).toBeInTheDocument();
    expect(screen.getByText('Card Description')).toBeInTheDocument();
    expect(screen.getByText('Main content')).toBeInTheDocument();
    expect(screen.getByText('Footer note')).toBeInTheDocument();
  });

  it('renders Skeleton with pulse animation', () => {
    render(<Skeleton data-testid="skeleton" className="h-4 w-20" />);
    const skeleton = screen.getByTestId('skeleton');
    expect(skeleton).toBeInTheDocument();
    expect(skeleton).toHaveClass('animate-pulse');
  });

  it('announces a labelled Skeleton as a status region', () => {
    render(<Skeleton aria-label="Loading today" />);
    expect(screen.getByRole('status', { name: 'Loading today' })).toBeInTheDocument();
  });

  it('keeps an unlabelled Skeleton out of the accessibility tree roles', () => {
    const { container } = render(<Skeleton />);
    expect(container.firstElementChild).not.toHaveAttribute('role');
  });

  it('renders Toaster without crashing', () => {
    const { container } = render(<Toaster />);
    expect(container).toBeInTheDocument();
  });

  it('renders and opens Sheet drawer', () => {
    render(
      <Sheet>
        <SheetTrigger asChild>
          <Button>Open Sheet</Button>
        </SheetTrigger>
        <SheetContent side="left">
          <SheetHeader>
            <SheetTitle>Sheet Navigation</SheetTitle>
            <SheetDescription>Drawer navigation links</SheetDescription>
          </SheetHeader>
          <p>Nav Links</p>
          <SheetFooter>
            <span>Drawer Footer</span>
          </SheetFooter>
        </SheetContent>
      </Sheet>,
    );

    const trigger = screen.getByRole('button', { name: 'Open Sheet' });
    expect(trigger).toBeInTheDocument();

    fireEvent.click(trigger);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Sheet Navigation')).toBeInTheDocument();
    expect(screen.getByText('Drawer navigation links')).toBeInTheDocument();
    expect(screen.getByText('Nav Links')).toBeInTheDocument();
    expect(screen.getByText('Drawer Footer')).toBeInTheDocument();
  });

  it('renders and opens DropdownMenu', () => {
    render(
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button>Open Menu</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel inset>My Account</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem inset>
            Profile
            <DropdownMenuShortcut>⌘P</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>More options</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem>Sub Item</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuCheckboxItem checked>Show Status</DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup value="opt1">
            <DropdownMenuRadioItem value="opt1">Option 1</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="opt2">Option 2</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>,
    );

    const trigger = screen.getByRole('button', { name: 'Open Menu' });
    fireEvent.pointerDown(trigger, { button: 0 });

    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getByText('My Account')).toBeInTheDocument();
    expect(screen.getByText('Profile')).toBeInTheDocument();
    expect(screen.getByText('More options')).toBeInTheDocument();
    expect(screen.getByText('⌘P')).toBeInTheDocument();
    expect(screen.getByRole('menuitemcheckbox')).toBeInTheDocument();
    expect(screen.getByText('Option 1')).toBeInTheDocument();
  });
});
