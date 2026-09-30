/** The id `FieldMessage` gives the error (or else the hint) under the control with `id`. */
export const describedBy = (id: string, error?: string, hint?: string): string | undefined =>
  error ? `${id}-error` : hint ? `${id}-hint` : undefined;
