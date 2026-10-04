import { E2E } from '../env.ts';

interface MessageSummary {
  ID: string;
  Subject: string;
  To: { Address: string }[];
}

/**
 * Mailpit's HTTP API (the dev SMTP catcher): what the worker actually sent. The mailbox may be
 * the developer's own, so nothing is deleted; tests look for their unique addresses instead.
 */
export async function messagesTo(address: string): Promise<MessageSummary[]> {
  const query = encodeURIComponent(`to:${address}`);
  const res = await fetch(`${E2E.mailpitUrl}/api/v1/search?query=${query}`);
  const body = (await res.json()) as { messages: MessageSummary[] };
  return body.messages;
}

export async function textOf(id: string): Promise<string> {
  const res = await fetch(`${E2E.mailpitUrl}/api/v1/message/${id}`);
  const body = (await res.json()) as { Text: string; HTML: string };
  return `${body.Text}\n${body.HTML}`;
}

/** Text of the newest message to `address` whose body mentions `needle` (or undefined). */
export async function findMessage(address: string, needle: string): Promise<string | undefined> {
  for (const message of await messagesTo(address)) {
    const text = await textOf(message.ID);
    if (text.includes(needle)) return text;
  }
  return undefined;
}

interface MessagePart {
  PartID: string;
  FileName: string;
  ContentType: string;
}

export interface Invite {
  messageId: string;
  subject: string;
  method: string;
  uid: string;
  sequence: number;
}

const icsProperty = (ics: string, name: string) =>
  new RegExp(`^${name}[:;](?:[^:\\r\\n]*:)?(.*)$`, 'm').exec(ics)?.[1]?.trim() ?? '';

/** The .ics of every message to `address` that carries one (Mailpit decodes the part). */
export async function invitesTo(address: string): Promise<Invite[]> {
  const invites: Invite[] = [];
  for (const message of await messagesTo(address)) {
    const res = await fetch(`${E2E.mailpitUrl}/api/v1/message/${message.ID}`);
    const body = (await res.json()) as { Attachments: MessagePart[]; Inline: MessagePart[] };
    const part = [...body.Attachments, ...body.Inline].find(
      (item) => item.ContentType.includes('calendar') || item.FileName.endsWith('.ics'),
    );
    if (part === undefined) continue;
    const ics = await (
      await fetch(`${E2E.mailpitUrl}/api/v1/message/${message.ID}/part/${part.PartID}`)
    ).text();
    invites.push({
      messageId: message.ID,
      subject: message.Subject,
      method: icsProperty(ics, 'METHOD'),
      uid: icsProperty(ics, 'UID'),
      sequence: Number(icsProperty(ics, 'SEQUENCE') || '0'),
    });
  }
  return invites;
}
