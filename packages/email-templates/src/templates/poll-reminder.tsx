/** @jsxRuntime automatic */
import { Button, Heading, Layout, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatInstant } from '../format';
import { pollReminderSchema } from '../schemas';
import type { PollReminderData } from '../schemas';

/** Phase 11 M5: an invitee has not voted; voting closes in about a day. */
export function PollReminder(data: PollReminderData) {
  const deadline = formatInstant(data.deadline, data.timeZone);
  const intro = `Voting on “${data.pollTitle}” closes ${deadline}.`;
  return (
    <Layout preheader={intro}>
      <Heading>Which times work for you?</Heading>
      <Paragraph>Hi {data.name},</Paragraph>
      <Paragraph>
        {intro} {data.hostName} would like your answers before then.
      </Paragraph>
      <Button href={data.link}>Vote on times</Button>
      <Muted>This link is yours; it replaces the one in your invitation.</Muted>
    </Layout>
  );
}

PollReminder.PreviewProps = pollReminderSchema.parse(fixtures['poll.reminder']);

export default PollReminder;
