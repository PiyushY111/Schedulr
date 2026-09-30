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
