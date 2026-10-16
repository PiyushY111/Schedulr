/** @jsxRuntime automatic */
import { Button, Heading, Layout, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatInstant } from '../format';
import { pollInviteSchema } from '../schemas';
import type { PollInviteData } from '../schemas';

/** Phase 11 M4: the owner invited this person to a group-time poll (personal link). */
export function PollInvite(data: PollInviteData) {
  const deadline = formatInstant(data.deadline, data.timeZone);
  const intro = `${data.hostName} wants to find a time for “${data.pollTitle}”.`;
  return (
    <Layout preheader={intro}>
      <Heading>{`Which times work for you?`}</Heading>
      <Paragraph>Hi {data.name},</Paragraph>
      <Paragraph>{intro} Mark the times that suit you: yes, if needed, or no.</Paragraph>
      <Button href={data.link}>Vote on times</Button>
      <Paragraph>Voting closes {deadline}.</Paragraph>
      <Muted>This link is yours: it records your answers and lets you change them later.</Muted>
    </Layout>
  );
}

PollInvite.PreviewProps = pollInviteSchema.parse(fixtures['poll.invite']);

export default PollInvite;
