import { Copy, Download } from 'lucide-react';
import * as React from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@scheduler/ui';

import { env } from '../../../lib/env.ts';
import {
  buildSnippet,
  DEFAULT_EMBED_OPTIONS,
  previewUrl,
  qrUrl,
  withUtm,
} from '../lib/snippet-builder.ts';
import type { EmbedOptions, UtmFields } from '../lib/snippet-builder.ts';
import { useCopy } from '../lib/use-copy.ts';

import { EmbedOptionsForm } from './embed-options-form.tsx';

/** The event being shared: its title and public booking link. */
export interface ShareTarget {
  title: string;
  bookingUrl: string;
}

interface ShareEmbedPanelProps {
  target: ShareTarget | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const QR_DOWNLOAD_SIZE = 1024;
const UTM_FIELDS: { key: keyof UtmFields; label: string; placeholder: string }[] = [
  { key: 'source', label: 'Source', placeholder: 'newsletter' },
  { key: 'medium', label: 'Medium', placeholder: 'email' },
  { key: 'campaign', label: 'Campaign', placeholder: 'october' },
];

const absolute = (base: string) =>
  new URL(base, window.location.origin).toString().replace(/\/+$/, '');

/**
 * Phase 12 M5: one place to share an event — the link (with UTM tags), a QR code, an embed
 * snippet for the M3 script, and a live preview of the embedded page. Copy results are announced
 * through one polite live region.
 */
export function ShareEmbedPanel({ target, open, onOpenChange }: ShareEmbedPanelProps) {
  return (
    <Dialog open={open && target !== undefined} onOpenChange={onOpenChange}>
      {target !== undefined && (
        <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-2xl overflow-y-auto">
          <PanelBody target={target} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function PanelBody({ target }: { target: ShareTarget }) {
  const { title, bookingUrl } = target;
  const [utm, setUtm] = React.useState<UtmFields>({ source: '', medium: '', campaign: '' });
  const [options, setOptions] = React.useState<EmbedOptions>(DEFAULT_EMBED_OPTIONS);
  const { announcement, copy } = useCopy();
  const link = withUtm(bookingUrl, utm);
  const snippet = buildSnippet(bookingUrl, options);
  const api = absolute(env.VITE_API_URL);
  const embedOrigin = env.VITE_EMBED_ORIGIN ?? window.location.origin;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Share {title}</DialogTitle>
        <DialogDescription>
          Send the link, print the QR code, or put it on your site.
        </DialogDescription>
      </DialogHeader>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <Tabs defaultValue="link">
        <TabsList aria-label="Ways to share">
          <TabsTrigger value="link">Link</TabsTrigger>
          <TabsTrigger value="qr">QR code</TabsTrigger>
          <TabsTrigger value="embed">Embed</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
        </TabsList>

        <TabsContent value="link" className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="share-link">Booking link</Label>
            <div className="flex gap-2">
              <Input
                id="share-link"
                readOnly
                value={link}
                onFocus={(event) => {
                  event.currentTarget.select();
                }}
              />
              <Button type="button" onClick={() => void copy(link)}>
                <Copy className="h-4 w-4" aria-hidden="true" />
                Copy link
              </Button>
            </div>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              Tag the link (UTM, for your analytics tools)
            </legend>
            <div className="grid gap-3 sm:grid-cols-3">
              {UTM_FIELDS.map(({ key, label, placeholder }) => (
                <div key={key} className="space-y-1.5">
                  <Label htmlFor={`share-utm-${key}`}>{label}</Label>
                  <Input
                    id={`share-utm-${key}`}
                    placeholder={placeholder}
                    maxLength={100}
                    value={utm[key]}
                    onChange={(event) => {
                      setUtm({ ...utm, [key]: event.target.value });
                    }}
                  />
                </div>
              ))}
            </div>
          </fieldset>
        </TabsContent>

        <TabsContent value="qr" className="flex flex-col items-center gap-4">
          <img
            src={qrUrl(api, bookingUrl, 'svg')}
            alt={`QR code for ${title}`}
            width={224}
            height={224}
            className="rounded-lg border bg-white p-2"
          />
          <p className="text-center text-sm text-muted-foreground">
            Scanning it opens your booking page.
          </p>
          <div className="flex gap-2">
            <Button asChild variant="outline">
              <a href={qrUrl(api, bookingUrl, 'svg')} download>
                <Download className="h-4 w-4" aria-hidden="true" />
                Download SVG
              </a>
            </Button>
            <Button asChild variant="outline">
              <a href={qrUrl(api, bookingUrl, 'png', QR_DOWNLOAD_SIZE)} download>
                <Download className="h-4 w-4" aria-hidden="true" />
                Download PNG
              </a>
            </Button>
          </div>
        </TabsContent>

        <TabsContent value="embed" className="space-y-4">
          <EmbedOptionsForm value={options} onChange={setOptions} />
          <div className="space-y-1.5">
            <Label htmlFor="share-snippet">Embed code</Label>
            <textarea
              id="share-snippet"
              readOnly
              rows={8}
              value={snippet}
              className="w-full rounded-lg border border-input bg-muted/40 p-3 font-mono text-xs"
              onFocus={(event) => {
                event.currentTarget.select();
              }}
            />
          </div>
          <Button type="button" onClick={() => void copy(snippet)}>
            <Copy className="h-4 w-4" aria-hidden="true" />
            Copy code
          </Button>
        </TabsContent>

        <TabsContent value="preview">
          <iframe
            title={`Preview of the booking page for ${title}`}
            src={previewUrl(embedOrigin, bookingUrl, options, window.location.origin)}
            className="h-[28rem] w-full rounded-lg border"
          />
          <p className="mt-2 text-xs text-muted-foreground">
            The page as your embed shows it, with the theme and details you chose.
          </p>
        </TabsContent>
      </Tabs>
    </>
  );
}
