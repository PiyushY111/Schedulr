/** @jsxRuntime automatic */
import { Heading, Layout, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { pollCancelledSchema } from '../schemas';
import type { PollCancelledData } from '../schemas';

/** Phase 11 M4: the owner cancelled the poll; no time will be chosen. */
export function PollCancelled(data: PollCancelledData) {
  const intro = `${data.hostName} cancelled the poll “${data.pollTitle}”.`;
  return (
    <Layout preheader={intro}>
      <Heading>Poll cancelled</Heading>
      <Paragraph>Hi {data.name},</Paragraph>
      <Paragraph>
        {intro} No meeting will be scheduled from it, and the voting link no longer works.
      </Paragraph>
      <Muted>You get this email because you were invited to, or voted on, this poll.</Muted>
    </Layout>
  );
}

PollCancelled.PreviewProps = pollCancelledSchema.parse(fixtures['poll.cancelled']);

export default PollCancelled;
