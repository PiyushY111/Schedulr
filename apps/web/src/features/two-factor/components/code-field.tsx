import { TextField } from '../../../components/form-field.tsx';

interface CodeFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  label?: string;
}

/**
 * A six-digit authenticator code. Phones offer it from SMS-style autofill
 * (`one-time-code`); pasting "123 456" works (the API ignores spaces and dashes).
 */
export function CodeField({
  id,
  value,
  onChange,
  label = 'Code from your authenticator app',
}: CodeFieldProps) {
  return (
    <TextField
      id={id}
      label={label}
      inputMode="numeric"
      autoComplete="one-time-code"
      placeholder="123 456"
      maxLength={16}
      required
      value={value}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}
