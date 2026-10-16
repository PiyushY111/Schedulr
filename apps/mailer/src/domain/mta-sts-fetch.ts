import type { ClientRequest, IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { RequestOptions } from 'node:https';

import { MtaStsFetchError } from '@scheduler/email-engine';

/** RFC 8461 §3.3: policies are tiny; anything bigger is not a policy. */
export const MTA_STS_MAX_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 5_000;
const POLICY_PATH = '/.well-known/mta-sts.txt';

type RequestFn = (
  options: RequestOptions,
  callback: (res: IncomingMessage) => void,
) => ClientRequest;

export interface MtaStsFetcherOptions {
  /** https.request in production (strict TLS: certificate must be valid for mta-sts.<domain>). */
  request?: RequestFn;
  port?: number;
  timeoutMs?: number;
  /** Tests point every host at a local server. */
  lookup?: RequestOptions['lookup'];
}

/**
 * Phase 10 M9: GET https://mta-sts.<domain>/.well-known/mta-sts.txt the way a sending MTA would
 * (RFC 8461 §3.3): no redirects, 200 only, a size cap and a timeout. Errors are MtaStsFetchError
 * with a reason the domain check shows as is.
 */
export function createMtaStsFetcher(options: MtaStsFetcherOptions = {}) {
  const send: RequestFn = options.request ?? httpsRequest;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return (domain: string): Promise<string> =>
    new Promise<string>((resolve, reject) => {
      const host = `mta-sts.${domain}`;
      const fail = (reason: string) => {
        reject(new MtaStsFetchError(reason));
      };
      const req = send(
        {
          host,
          servername: host,
          path: POLICY_PATH,
          method: 'GET',
          rejectUnauthorized: true,
          timeout: timeoutMs,
          headers: { accept: 'text/plain' },
          ...(options.port === undefined ? {} : { port: options.port }),
          ...(options.lookup === undefined ? {} : { lookup: options.lookup }),
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            res.resume();
            fail(`redirect refused (${String(status)})`);
            return;
          }
          if (status !== 200) {
            res.resume();
            fail(`HTTP ${String(status)}`);
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MTA_STS_MAX_BYTES) {
              req.destroy();
              fail('policy is larger than 64 KB');
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            resolve(Buffer.concat(chunks).toString('utf8'));
          });
          res.on('error', (error) => {
            fail(error.message);
          });
        },
      );
      req.on('timeout', () => {
        req.destroy();
        fail(`timed out after ${String(timeoutMs)} ms`);
      });
      req.on('error', (error: Error & { code?: string }) => {
        fail(error.code ?? error.message);
      });
      req.end();
    });
}
