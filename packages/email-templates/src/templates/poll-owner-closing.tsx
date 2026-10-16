/** @jsxRuntime automatic */
import { Button, Heading, Layout, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatInstant } from '../format';
import { pollOwnerClosingSchema } from '../schemas';
import type { PollOwnerClosingData } from '../schemas';

/** Phase 11 M5, to the owner: voting closes tomorrow. */
export function PollOwnerClosing(data: PollOwnerClosingData) {
  const deadline = formatInstant(data.deadline, data.timeZone);
  return (
    <Layout preheader={`Voting on “${data.pollTitle}” closes ${deadline}.`}>
      <Heading>Your poll closes tomorrow</Heading>
      <Paragraph>Hi {data.name},</Paragraph>
      <Paragraph>
        Voting on “{data.pollTitle}” closes {deadline}. So far: {data.summary}
      </Paragraph>
      <Paragraph>We reminded everyone you invited who has not voted yet.</Paragraph>
      <Button href={data.link}>See the results</Button>
    </Layout>
  );
}

PollOwnerClosing.PreviewProps = pollOwnerClosingSchema.parse(fixtures['poll.owner-closing']);

export default PollOwnerClosing;
