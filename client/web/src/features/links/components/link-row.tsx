import { Check, Copy } from 'lucide-react';
import * as React from 'react';
import { Link } from 'react-router-dom';

import type { SingleUseLinkView } from '@scheduler/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  toast,
} from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { detectBrowserZone, fromIsoUtc, localDateOf, parseZone } from '../../../lib/time.ts';
import { longDate } from '../../availability/lib/calendar.ts';
import { browserLocale } from '../../booking/lib/format.ts';
import { fetchLinkUrl, useDuplicateLink, useRevokeLink } from '../api/links.ts';

const COPIED_MS = 2_000;

/** A stored instant as the viewer's calendar date (`9 Oct 2026`-style, browser locale). */
const dateOf = (iso: string) =>
  longDate(localDateOf(fromIsoUtc(iso), parseZone(detectBrowserZone())), browserLocale());

/** The one-line summary under the label: dates the link allows and what happened to it. */
function details(link: SingleUseLinkView): string {
  const parts = [link.kind === 'ONE_OFF' ? `One-off: ${link.eventTitle}` : link.eventTitle];
  const windows = link.windows ?? [];
  const [first] = windows;
  if (first !== undefined)
    parts.push(
      windows.length === 1
        ? `on ${dateOf(first.startUtc)}`
        : `${String(windows.length)} windows from ${dateOf(first.startUtc)}`,
    );
  if (link.dateFrom !== null || link.dateTo !== null) {
    const from = link.dateFrom ?? 'today';
    parts.push(link.dateTo === null ? `from ${from}` : `${from} – ${link.dateTo}`);
  }
  if (link.state === 'used' && link.usedAt !== null) parts.push(`used ${dateOf(link.usedAt)}`);
  else if (link.state === 'revoked' && link.revokedAt !== null)
    parts.push(`revoked ${dateOf(link.revokedAt)}`);
  else if (link.expiresAt !== null)
    parts.push(`${link.state === 'expired' ? 'expired' : 'expires'} ${dateOf(link.expiresAt)}`);
  return parts.join(' · ');
}

/** Copies `url`; where the Clipboard API is refused, the toast carries the link instead. */
async function copyToClipboard(url: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    toast.info(`Copy this link: ${url}`, { duration: 15_000 });
    return false;
  }
}

/** One link in the manager: copy and revoke while active; "create another" once used (D3). */
export function LinkRow({ link }: { link: SingleUseLinkView }) {
  const name = link.label ?? link.eventTitle;
  const revoke = useRevokeLink();
  const duplicate = useDuplicateLink();
  const [confirming, setConfirming] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [copying, setCopying] = React.useState(false);

  React.useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => {
      setCopied(false);
    }, COPIED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  const copy = async () => {
    setCopying(true);
    try {
      const { url } = await fetchLinkUrl(link.id);
      if (await copyToClipboard(url)) setCopied(true);
    } catch (error) {
      toast.error(formErrorMessage(error));
    } finally {
      setCopying(false);
    }
  };

  const another = () => {
    duplicate.mutate(link.id, {
      onSuccess: (created) => {
        void copyToClipboard(created.url).then((copiedNow) => {
          if (copiedNow) toast.success('New link copied');
        });
      },
      onError: (error) => {
        toast.error(formErrorMessage(error));
      },
    });
  };

  return (
    <li className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-xs sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="truncate font-medium">{link.label ?? 'No label'}</p>
        <p className="text-sm text-muted-foreground">{details(link)}</p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {link.state === 'active' && (
          <>
            <Button
              variant="outline"
              size="sm"
              aria-label={`Copy link for ${name}`}
              disabled={copying}
              onClick={() => void copy()}
            >
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              <span aria-hidden="true">{copied ? 'Copied' : 'Copy'}</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Revoke link for ${name}`}
              onClick={() => {
                setConfirming(true);
              }}
            >
              <span aria-hidden="true">Revoke</span>
            </Button>
          </>
        )}
        {link.booking !== null && (
          <Button variant="outline" size="sm" asChild>
            <Link
              to={`/app/bookings?booking=${encodeURIComponent(link.booking.uid)}`}
              aria-label={`View booking for ${name}`}
            >
              View booking
            </Link>
          </Button>
        )}
        {link.state !== 'active' && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Create another link for ${name}`}
            disabled={duplicate.isPending}
            onClick={another}
          >
            <span aria-hidden="true">Create another</span>
          </Button>
        )}
        {link.state !== 'active' && <Badge variant="secondary">{link.state}</Badge>}
        <span className="sr-only" aria-live="polite">
          {copied ? 'Link copied' : ''}
        </span>
      </div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke this link?</AlertDialogTitle>
            <AlertDialogDescription>
              {`Nobody can book with the link for ${name} any more. This cannot be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                revoke.mutate(link.id, {
                  onSuccess: () => toast.success('Link revoked'),
                  onError: (error) => {
                    toast.error(formErrorMessage(error));
                  },
                });
              }}
            >
              Revoke link
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}
