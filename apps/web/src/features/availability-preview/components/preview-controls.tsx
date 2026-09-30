import { ChevronLeft, ChevronRight } from 'lucide-react';

import type { EventTypeView } from '@scheduler/shared';
import { Button, Label, NativeSelect } from '@scheduler/ui';

import { TimeZonePicker } from '../../../components/time-zone-picker/index.ts';

interface PreviewControlsProps {
  eventTypes: readonly EventTypeView[];
  eventType: EventTypeView;
  duration: number;
  zone: string;
  weekLabel: string;
  onEventType: (id: string) => void;
  onDuration: (minutes: number) => void;
  onZone: (zone: string) => void;
  onWeek: (step: -1 | 0 | 1) => void;
}

export function PreviewControls(props: PreviewControlsProps) {
  const { eventTypes, eventType, duration, zone, weekLabel } = props;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="preview-event">Event type</Label>
          <NativeSelect
            id="preview-event"
            value={eventType.id}
            onChange={(event) => {
              props.onEventType(event.target.value);
            }}
          >
            {eventTypes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
                {item.active ? '' : ' (off)'}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="preview-duration">Duration</Label>
          <NativeSelect
            id="preview-duration"
            value={String(duration)}
            onChange={(event) => {
              props.onDuration(Number(event.target.value));
            }}
          >
            {eventType.durations.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes} min
              </option>
            ))}
          </NativeSelect>
        </div>
        <TimeZonePicker id="preview-zone" label="Time zone" value={zone} onChange={props.onZone} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Previous week"
          onClick={() => {
            props.onWeek(-1);
          }}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            props.onWeek(0);
          }}
        >
          This week
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Next week"
          onClick={() => {
            props.onWeek(1);
          }}
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
        <p className="text-sm font-medium" aria-live="polite">
          {weekLabel}
        </p>
      </div>
    </div>
  );
}
