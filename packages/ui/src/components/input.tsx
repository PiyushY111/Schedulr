import * as React from 'react';

import { cn } from '../lib/cn.ts';

const fieldBase =
  'flex w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/30';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  className?: string | undefined;
  type?: React.HTMLInputTypeAttribute;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', ...props }, ref) => (
    <input type={type} className={cn(fieldBase, 'h-9', className)} ref={ref} {...props} />
  ),
);
Input.displayName = 'Input';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  className?: string | undefined;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => (
    <textarea className={cn(fieldBase, 'min-h-24 py-2', className)} ref={ref} {...props} />
  ),
);
Textarea.displayName = 'Textarea';

export interface NativeSelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  className?: string | undefined;
}

/** A styled native `<select>`: keyboard and screen-reader behaviour for free. */
export const NativeSelect = React.forwardRef<HTMLSelectElement, NativeSelectProps>(
  ({ className, ...props }, ref) => (
    <select className={cn(fieldBase, 'h-9 pr-8', className)} ref={ref} {...props} />
  ),
);
NativeSelect.displayName = 'NativeSelect';

export interface LabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  className?: string | undefined;
}

export const Label = React.forwardRef<HTMLLabelElement, LabelProps>(
  ({ className, ...props }, ref) => (
    // eslint-disable-next-line jsx-a11y/label-has-associated-control -- callers pass htmlFor
    <label className={cn('text-sm font-medium leading-none', className)} ref={ref} {...props} />
  ),
);
Label.displayName = 'Label';
