/** @jsxRuntime automatic */
import { Button, Heading, Layout, Muted, Paragraph } from '../components';
import { DigestMeetingList } from '../components/DigestMeetingList';
import { fixtures } from '../fixtures';
import { formatLocalDate } from '../format';
import { digestAgendaSchema } from '../schemas';
import type { DigestAgendaData } from '../schemas';

const bookings = (count: number) => (count === 1 ? '1 booking' : `${String(count)} bookings`);

/** What needs a look besides the meetings; empty lines are left out. */
function notices(data: DigestAgendaData): string[] {
  return [
    data.needsAttention === 0
      ? null
      : `${bookings(data.needsAttention)} ${data.needsAttention === 1 ? 'needs' : 'need'} your attention (changed in Google Calendar).`,
    data.emailIssues === 0
      ? null
      : `${bookings(data.emailIssues)} ${data.emailIssues === 1 ? 'has' : 'have'} an email delivery problem.`,
    data.pendingApprovals === 0
      ? null
      : `${bookings(data.pendingApprovals)} ${data.pendingApprovals === 1 ? 'is' : 'are'} waiting for your approval.`,
  ].filter((line) => line !== null);
}

/** Phase 10 M5: the owner's meetings today (their zone) and what needs a look. */
export function DigestAgenda(data: DigestAgendaData) {
  const day = formatLocalDate(data.date, data.locale);
  const toCheck = notices(data);
  return (
    <Layout preheader={`Your meetings for ${day}`}>
      <Heading>{`Your agenda for ${day}`}</Heading>
      <Paragraph>Hi {data.name},</Paragraph>
      {data.meetings.length === 0 ? (
        <Paragraph>No meetings today.</Paragraph>
      ) : (
        <DigestMeetingList meetings={data.meetings} options={data} showDate={false} />
      )}
      {toCheck.map((line) => (
        <Paragraph key={line}>{line}</Paragraph>
      ))}
      <Button href={data.bookingsUrl}>Open bookings</Button>
      <Muted>
        Times are in {data.recipientTimeZone}. Change when this email arrives, or turn it off, in{' '}
        your notification settings: {data.preferencesUrl}
      </Muted>
    </Layout>
  );
}

DigestAgenda.PreviewProps = digestAgendaSchema.parse(fixtures['digest.agenda']);

export default DigestAgenda;
