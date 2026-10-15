/** @jsxRuntime automatic */
import { Heading, Layout, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatMeetingTime } from '../format';
import { pollFinalizedSchema } from '../schemas';
import type { PollFinalizedData } from '../schemas';

/** Phase 11 M5: a voter who is not attending hears the chosen time. */
export function PollFinalized(data: PollFinalizedData) {
  const when = formatMeetingTime(data.startUtc, data.endUtc, data.timeZone);
  const intro = `${data.hostName} chose a time for “${data.pollTitle}”.`;
  return (
    <Layout preheader={intro}>
      <Heading>Time chosen</Heading>
      <Paragraph>Hi {data.name},</Paragraph>
      <Paragraph>{intro}</Paragraph>
      <Paragraph>{when}</Paragraph>
      <Paragraph>
        You are not on the invitation for this one. If you should be, reply to this email.
      </Paragraph>
      <Muted>Thanks for voting. The poll is now closed.</Muted>
    </Layout>
  );
}

PollFinalized.PreviewProps = pollFinalizedSchema.parse(fixtures['poll.finalized']);

export default PollFinalized;
