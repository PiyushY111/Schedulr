import * as React from 'react';

import { TextField } from './form-field.tsx';
import type { TextFieldProps } from './form-field.tsx';

/** A time zone text box with every IANA zone the browser knows as suggestions. */
export const ZoneField = React.forwardRef<HTMLInputElement, TextFieldProps>((props, ref) => {
  const zones = React.useMemo(() => Intl.supportedValuesOf('timeZone'), []);
  const listId = `${props.id}-zones`;
  return (
    <>
      <TextField {...props} ref={ref} list={listId} autoComplete="off" />
      <datalist id={listId}>
        {zones.map((zone) => (
          <option key={zone} value={zone} />
        ))}
      </datalist>
    </>
  );
});
ZoneField.displayName = 'ZoneField';
