import type { WeeklyRule } from '@scheduler/shared';

import type {
  ScheduleRecord,
  ScheduleSummaryRecord,
  ScheduleWithRulesRecord,
} from './schedules.repository';

export interface ScheduleView {
  id: string;
  name: string;
  timeZone: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export const scheduleView = ({
  id,
  name,
  timeZone,
  isDefault,
  createdAt,
  updatedAt,
}: ScheduleRecord): ScheduleView => ({
  id,
  name,
  timeZone,
  isDefault,
  createdAt: createdAt.toISOString(),
  updatedAt: updatedAt.toISOString(),
});

export const scheduleSummaryView = (schedule: ScheduleSummaryRecord) => ({
  ...scheduleView(schedule),
  ruleCount: schedule.ruleCount,
  usedBy: schedule.usedBy,
});

export const scheduleDetailView = (schedule: ScheduleWithRulesRecord) => ({
  ...scheduleView(schedule),
  rules: schedule.rules.map(({ weekday, startMinute, endMinute }): WeeklyRule => ({
    weekday,
    startMinute,
    endMinute,
  })),
});
