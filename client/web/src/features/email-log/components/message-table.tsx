import { Link } from 'react-router-dom';

import type { EmailMessageListItem } from '@scheduler/shared';
import { Badge } from '@scheduler/ui';

import { formatStamp } from '../lib/format.ts';
import type { Display } from '../lib/format.ts';
import { CATEGORY_LABELS, eventLabel, STATUS_LABELS, statusVariant } from '../lib/labels.ts';

interface MessageTableProps {
  messages: readonly EmailMessageListItem[];
  display: Display;
}

/** The message log: newest first, one row per email. */
export function MessageTable({ messages, display }: MessageTableProps) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table aria-label="Emails" className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              To
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Subject
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Kind
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Status
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Latest
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Created
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {messages.map((message) => (
            <tr key={message.id} className="align-top">
              <td className="max-w-48 break-all px-4 py-3">{message.to}</td>
              <td className="px-4 py-3">
                <Link
                  to={`/app/email/messages/${message.id}`}
                  className="font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {message.subject}
                </Link>
              </td>
              <td className="px-4 py-3">{CATEGORY_LABELS[message.category]}</td>
              <td className="px-4 py-3">
                <Badge variant={statusVariant(message.status)}>
                  {STATUS_LABELS[message.status]}
                </Badge>
              </td>
              <td className="px-4 py-3 text-muted-foreground">
                {/* The reply says more than repeating the status ("250 OK", the bounce reason). */}
                <span className="block max-w-64 truncate">
                  {message.lastEvent === null
                    ? '—'
                    : (message.lastEvent.summary ?? eventLabel(message.lastEvent.type))}
                </span>
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                <time dateTime={message.createdAt}>{formatStamp(message.createdAt, display)}</time>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
