/** @jsxRuntime automatic */
import { Link, Section, Text } from '@react-email/components';

import { formatMeetingParts } from '../format';
import type { MeetingTimeOptions } from '../format';
import type { DigestMeeting } from '../schemas';

import { colors } from './theme';

const lineStyle = { fontSize: '15px', lineHeight: '22px', margin: '0 0 2px' };
const detailStyle = { color: colors.muted, fontSize: '13px', lineHeight: '20px', margin: 0 };

export interface DigestMeetingListProps {
  meetings: readonly DigestMeeting[];
  options: MeetingTimeOptions & { recipientTimeZone: string };
  /** Weekly lists span days: each line starts with its date. */
  showDate: boolean;
}

/** Digest meetings, one block each: when, what with whom, where (with a Join link). */
export function DigestMeetingList({ meetings, options, showDate }: DigestMeetingListProps) {
  return (
    <Section style={{ margin: '8px 0 16px' }}>
      {meetings.map((meeting) => {
        const { date, time } = formatMeetingParts(
          meeting.startUtc,
          meeting.endUtc,
          options.recipientTimeZone,
          options,
        );
        const where = meeting.location;
        return (
          <Section key={`${meeting.startUtc}-${meeting.bookingUrl}`} style={{ margin: '0 0 12px' }}>
            <Text className="email-text" style={{ ...lineStyle, color: colors.text }}>
              <strong>{showDate ? `${date} · ${time}` : time}</strong>
              {' — '}
              <Link href={meeting.bookingUrl} style={{ color: colors.text }}>
                {`${meeting.eventTitle} with ${meeting.inviteeName}`}
              </Link>
            </Text>
            {where === null ? null : (
              <Text className="email-muted" style={detailStyle}>
                {where.url === null ? (
                  where.text
                ) : (
                  <>
                    {where.text === where.url ? 'Video call' : where.text}:{' '}
                    <Link href={where.url} style={{ color: colors.muted }}>
                      {where.url}
                    </Link>
                  </>
                )}
              </Text>
            )}
          </Section>
        );
      })}
    </Section>
  );
}
