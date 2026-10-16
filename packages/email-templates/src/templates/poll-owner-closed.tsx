/** @jsxRuntime automatic */
import { Button, Heading, Layout, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { pollOwnerClosedSchema } from '../schemas';
import type { PollOwnerClosedData } from '../schemas';

/** Phase 11 M5, to the owner: voting closed; pick the time. */
export function PollOwnerClosed(data: PollOwnerClosedData) {
  return (
    <Layout preheader={`Voting on “${data.pollTitle}” has closed.`}>
      <Heading>Voting has closed</Heading>
      <Paragraph>Hi {data.name},</Paragraph>
      <Paragraph>
        Voting on “{data.pollTitle}” has closed. {data.summary}
      </Paragraph>
      <Button href={data.link}>Choose the time</Button>
      <Muted>
        Held times were freed. You can still choose any time that has not started yet; everyone who
        voted hears about it.
      </Muted>
    </Layout>
  );
}

PollOwnerClosed.PreviewProps = pollOwnerClosedSchema.parse(fixtures['poll.owner-closed']);

export default PollOwnerClosed;
