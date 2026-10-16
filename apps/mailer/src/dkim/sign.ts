import { createHash, createPrivateKey, sign } from 'node:crypto';

import { relaxedBody, relaxedHeader, selectSignedHeaders, splitMessage } from './canonicalize';

export interface DkimKey {
  /** d=: the From domain (DMARC alignment). */
  domain: string;
  /** s= */
  selector: string;
  /** PEM (PKCS#8). Lives in memory only; never logged. */
  privateKey: string;
  algorithm: 'rsa-sha256' | 'ed25519-sha256';
}

/**
 * h= (RFC 6376 §5.4). `from` twice oversigns it, so a second From added later breaks the
 * signature; headers absent from the message (reply-to, list-unsubscribe…) are listed too, so they
 * cannot be added later either. RFC 8058 needs both List-Unsubscribe headers covered.
 */
export const DKIM_SIGNED_HEADERS = [
  'from',
  'from',
  'to',
  'subject',
  'date',
  'message-id',
  'mime-version',
  'content-type',
  'reply-to',
  'list-unsubscribe',
  'list-unsubscribe-post',
  'feedback-id',
] as const;

export class DkimSignError extends Error {
  override readonly name = 'DkimSignError';
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest();
const MAX_LINE = 76;

/** Splits the base64 signature so no header line gets long (FWS inside b= is ignored). */
const foldBase64 = (value: string) =>
  value.match(new RegExp(`.{1,${String(MAX_LINE)}}`, 'g'))?.join('\r\n  ') ?? '';

function signatureFor(key: DkimKey, headers: string, bodyHash: string, signTime: Date): string {
  const tags = [
    'v=1',
    `a=${key.algorithm}`,
    'c=relaxed/relaxed',
    `d=${key.domain}`,
    `s=${key.selector}`,
    `t=${String(Math.floor(signTime.getTime() / 1000))}`,
    `h=${DKIM_SIGNED_HEADERS.join(':')}`,
    `bh=${bodyHash}`,
    'b=',
  ];
  // Folded at "; " only: relaxed canonicalization turns the fold back into one space.
  const unsigned = `DKIM-Signature: ${tags.join(';\r\n ')}`;
  const data = `${headers}${relaxedHeader(unsigned)}`;
  const privateKey = createPrivateKey(key.privateKey);
  const signature =
    key.algorithm === 'rsa-sha256'
      ? sign('sha256', Buffer.from(data), privateKey)
      : // RFC 8463: Ed25519 signs the SHA-256 hash of the data.
        sign(null, sha256(data), privateKey);
  return `${unsigned}\r\n  ${foldBase64(signature.toString('base64'))}\r\n`;
}

/**
 * Prepends one DKIM-Signature per key (relaxed/relaxed, no l= tag: a body-length limit would let
 * anyone append content). Call last: nothing may change the message afterwards.
 */
export function signMessage(raw: Buffer, keys: readonly DkimKey[], signTime: Date): Buffer {
  if (keys.length === 0) return raw;
  const message = raw.toString('latin1');
  const { headers, body } = splitMessage(message);
  const signedHeaders = selectSignedHeaders(headers, DKIM_SIGNED_HEADERS)
    .map((field) => `${relaxedHeader(field.raw)}\r\n`)
    .join('');
  const bodyHash = sha256(Buffer.from(relaxedBody(body), 'latin1')).toString('base64');
  try {
    const signatures = keys.map((key) => signatureFor(key, signedHeaders, bodyHash, signTime));
    return Buffer.concat([Buffer.from(signatures.join(''), 'latin1'), raw]);
  } catch (cause) {
    // Name the domains only: the cause (a crypto error) never contains key material, but keep it out of messages.
    throw new DkimSignError(`DKIM signing failed for ${keys.map((key) => key.domain).join(', ')}`, {
      cause,
    });
  }
}
