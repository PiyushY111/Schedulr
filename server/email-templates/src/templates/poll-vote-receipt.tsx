/** @jsxRuntime automatic */
import { Button, Heading, Layout, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatInstant } from '../format';
import { pollVoteReceiptSchema } from '../schemas';
import type { PollVoteReceiptData } from '../schemas';

/** Phase 11 M4: the voter's answers were saved; the link changes them until the deadline. */
export function PollVoteReceipt(data: PollVoteReceiptData) {
  const deadline = formatInstant(data.deadline, data.timeZone);
  const intro = `Your answers for “${data.pollTitle}” are saved.`;
  return (
    <Layout preheader={intro}>
      <Heading>Thanks for voting</Heading>
      <Paragraph>Hi {data.name},</Paragraph>
      <Paragraph>
        {intro} {data.hostName} picks a time after voting closes ({deadline}), and you will hear
        which one.
      </Paragraph>
      <Button href={data.link}>Change my answers</Button>
      <Muted>Keep this email: the link is the only way to change your answers.</Muted>
    </Layout>
  );
}

PollVoteReceipt.PreviewProps = pollVoteReceiptSchema.parse(fixtures['poll.vote-receipt']);

export default PollVoteReceipt;
