import type * as React from 'react';
import { useController } from 'react-hook-form';

import type { PublicQuestion } from '@scheduler/shared';
import { cn, Input, Label, Textarea } from '@scheduler/ui';

import { fieldDomId } from '../lib/form-model.ts';
import type { AnswerValue, BookingFormControl } from '../lib/form-model.ts';

/** Up to this many options show as radios; more become a dropdown. */
const MAX_RADIO_OPTIONS = 5;

const selectClass =
  'native-select flex h-10 w-full rounded-lg border border-input bg-card pl-3 pr-10 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive';

interface QuestionFieldProps {
  question: PublicQuestion;
  control: BookingFormControl;
  /** Owner preview: shown, not answerable. */
  disabled?: boolean;
}

/** One invitee question, rendered by type, with its label, help text and error wired up. */
export function QuestionField({ question, control, disabled = false }: QuestionFieldProps) {
  const name = `form.answers.${question.id}` as const;
  const { field, fieldState } = useController({ control, name });
  const id = fieldDomId(name);
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const error = fieldState.error?.message;
  const describedBy =
    [question.helpText ? helpId : undefined, error ? errorId : undefined]
      .filter(Boolean)
      .join(' ') || undefined;
  const value: AnswerValue = field.value;
  const common = {
    id,
    name: field.name,
    disabled,
    required: question.required,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy,
    onBlur: field.onBlur,
  } as const;

  const help = question.helpText && (
    <p id={helpId} className="text-xs text-muted-foreground">
      {question.helpText}
    </p>
  );
  const errorText = error && (
    <p id={errorId} className="text-sm text-destructive">
      {error}
    </p>
  );
  const optional = !question.required && (
    <span className="ml-1 text-xs font-normal text-muted-foreground">(optional)</span>
  );

  if (question.type === 'CHECKBOX') {
    return (
      <div className="space-y-1">
        <div className="flex items-start gap-2">
          <input
            {...common}
            ref={field.ref}
            type="checkbox"
            className="mt-0.5 h-4 w-4"
            checked={value === true}
            onChange={(event) => {
              field.onChange(event.target.checked);
            }}
          />
          <Label htmlFor={id} className="leading-5">
            {question.label}
          </Label>
        </div>
        {help}
        {errorText}
      </div>
    );
  }

  const choices = question.type === 'MULTI_SELECT' || question.type === 'SINGLE_SELECT';
  const asRadios =
    question.type === 'SINGLE_SELECT' && question.options.length <= MAX_RADIO_OPTIONS;
  if (question.type === 'MULTI_SELECT' || asRadios) {
    const chosen = Array.isArray(value) ? value : [];
    return (
      <fieldset
        className="space-y-2"
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
      >
        <legend className="text-sm font-medium">
          {question.label}
          {optional}
        </legend>
        {help}
        {question.options.map((option, index) => {
          const optionId = `${id}-${String(index)}`;
          const checked = asRadios ? value === option : chosen.includes(option);
          return (
            <div key={option} className="flex items-center gap-2">
              <input
                id={optionId}
                ref={index === 0 ? field.ref : undefined}
                name={field.name}
                type={asRadios ? 'radio' : 'checkbox'}
                value={option}
                disabled={disabled}
                className="h-4 w-4"
                checked={checked}
                onBlur={field.onBlur}
                onChange={(event) => {
                  if (asRadios) field.onChange(option);
                  else
                    field.onChange(
                      event.target.checked
                        ? [...chosen, option]
                        : chosen.filter((item) => item !== option),
                    );
                }}
              />
              <Label htmlFor={optionId} className="font-normal">
                {option}
              </Label>
            </div>
          );
        })}
        {errorText}
      </fieldset>
    );
  }

  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const onChange = (next: string) => {
    field.onChange(next);
  };
  let input: React.ReactNode;
  if (choices) {
    input = (
      <select
        {...common}
        ref={field.ref}
        className={selectClass}
        value={text}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        <option value="">Choose…</option>
        {question.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  } else if (question.type === 'LONG_TEXT') {
    input = (
      <Textarea
        {...common}
        ref={field.ref}
        value={text}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    );
  } else {
    const inputProps: Pick<
      React.InputHTMLAttributes<HTMLInputElement>,
      'type' | 'autoComplete' | 'inputMode'
    > = question.type === 'EMAIL'
      ? { type: 'email', autoComplete: 'email' }
      : question.type === 'PHONE'
        ? { type: 'tel', autoComplete: 'tel' }
        : question.type === 'NUMBER'
          ? { inputMode: 'decimal' }
          : {};
    input = (
      <Input
        {...common}
        type={inputProps.type ?? 'text'}
        {...(inputProps.autoComplete ? { autoComplete: inputProps.autoComplete } : {})}
        {...(inputProps.inputMode ? { inputMode: inputProps.inputMode } : {})}
        ref={field.ref}
        value={text}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    );
  }

  return (
    <div className={cn('space-y-1.5')}>
      <Label htmlFor={id}>
        {question.label}
        {optional}
      </Label>
      {input}
      {help}
      {errorText}
    </div>
  );
}
