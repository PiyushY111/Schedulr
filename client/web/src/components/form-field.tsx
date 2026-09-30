import { Eye, EyeOff } from 'lucide-react';
import * as React from 'react';

import { Alert, Input, Label } from '@scheduler/ui';
import type { InputProps } from '@scheduler/ui';

export interface TextFieldProps extends InputProps {
  id: string;
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
}

/** Label + input + hint/error, wired with aria-invalid and aria-describedby. */
export const TextField = React.forwardRef<HTMLInputElement, TextFieldProps>(
  ({ id, label, error, hint, className, ...props }, ref) => {
    const hintId = `${id}-hint`;
    const errorId = `${id}-error`;
    const describedBy = [error ? errorId : undefined, hint ? hintId : undefined]
      .filter(Boolean)
      .join(' ');
    return (
      <div className="space-y-1.5">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          ref={ref}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={className}
          {...props}
        />
        {error && (
          <p id={errorId} className="text-sm text-destructive">
            {error}
          </p>
        )}
        {hint && !error && (
          <p id={hintId} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )}
      </div>
    );
  },
);
TextField.displayName = 'TextField';

/** A TextField with a show/hide toggle (a real button with aria-pressed). */
export const PasswordField = React.forwardRef<HTMLInputElement, Omit<TextFieldProps, 'type'>>(
  (props, ref) => {
    const [visible, setVisible] = React.useState(false);
    const Icon = visible ? EyeOff : Eye;
    return (
      <div className="relative">
        <TextField {...props} ref={ref} type={visible ? 'text' : 'password'} className="pr-10" />
        <button
          type="button"
          aria-label="Show password"
          aria-pressed={visible}
          aria-controls={props.id}
          onClick={() => {
            setVisible((shown) => !shown);
          }}
          className="absolute right-1 top-6 flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    );
  },
);
PasswordField.displayName = 'PasswordField';

/** The form-level error region: announced as soon as it appears. */
export function FormAlert({ message }: { message: string | undefined }) {
  if (!message) return null;
  return (
    <Alert role="alert" variant="destructive">
      {message}
    </Alert>
  );
}
