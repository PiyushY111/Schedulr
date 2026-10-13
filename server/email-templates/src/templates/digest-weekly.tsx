/** @jsxRuntime automatic */
import { Section, Text } from '@react-email/components';

import { Button, Heading, Layout, Muted, Paragraph } from '../components';
import { DigestMeetingList } from '../components/DigestMeetingList';
import { colors } from '../components/theme';
import { fixtures } from '../fixtures';
import { describeDuration, formatLocalDate } from '../format';
import { digestWeeklySchema } from '../schemas';
import type { DigestWeeklyData } from '../schemas';

const rowStyle = { fontSize: '15px', lineHeight: '24px', margin: 0 };

/** Phase 10 M5: how last week went, and what the coming week holds. */
export function DigestWeekly(data: DigestWeeklyData) {
  const { lastWeek } = data;
  const rows: [string, string][] = [
    ['Meetings', String(lastWeek.meetings)],
    ['Cancellations', String(lastWeek.cancellations)],
    ['Reschedules', String(lastWeek.reschedules)],
    ['No-shows', String(lastWeek.noShows)],
    [
      'Meeting time',
      lastWeek.meetingMinutes === 0 ? '0' : describeDuration(lastWeek.meetingMinutes),
    ],
  ];
  return (
    <Layout preheader={`The week of ${formatLocalDate(data.weekStart, data.locale)} in numbers`}>
      <Heading>Your week</Heading>
      <Paragraph>Hi {data.name},</Paragraph>
      <Paragraph>{`Last week (from ${formatLocalDate(data.weekStart, data.locale)}):`}</Paragraph>
      <Section>
        {rows.map(([label, value]) => (
          <Text key={label} className="email-text" style={{ ...rowStyle, color: colors.text }}>
            {label}: <strong>{value}</strong>
          </Text>
        ))}
      </Section>
      <Paragraph>Coming up:</Paragraph>
      {data.nextWeek.length === 0 ? (
        <Paragraph>Nothing booked for the coming week yet.</Paragraph>
      ) : (
        <DigestMeetingList meetings={data.nextWeek} options={data} showDate />
      )}
      <Button href={data.bookingsUrl}>Open bookings</Button>
      <Muted>
        Times are in {data.recipientTimeZone}. Change when this email arrives, or turn it off, in{' '}
        your notification settings: {data.preferencesUrl}
      </Muted>
    </Layout>
  );
}

DigestWeekly.PreviewProps = digestWeeklySchema.parse(fixtures['digest.weekly']);

export default DigestWeekly;
