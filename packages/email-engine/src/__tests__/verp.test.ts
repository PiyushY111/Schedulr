import { describe, expect, it } from 'vitest';

import { decodeVerp, encodeVerp } from '../verp';

const SECRET = 'v'.repeat(32);
const ID = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const DOMAIN = 'bounce.example.com';

describe('VERP', () => {
  it('encodes b+<uuid>-<hmac10>@domain and decodes back', () => {
    const address = encodeVerp(ID, DOMAIN, SECRET);

    expect(address).toMatch(
      /^b\+0b8f3c3e7a524f6e9a1d2f6c1d5e8a90-[a-z2-7]{10}@bounce\.example\.com$/,
    );
    expect(decodeVerp(address, DOMAIN, SECRET)).toBe(ID);
  });

  it('survives MTAs that upper-case the address', () => {
    expect(decodeVerp(encodeVerp(ID, DOMAIN, SECRET).toUpperCase(), DOMAIN, SECRET)).toBe(ID);
  });

  it('rejects a tampered hmac, another message id or another secret', () => {
    const address = encodeVerp(ID, DOMAIN, SECRET);
    const other = '1b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

    const hmac = address.slice(address.indexOf('-') + 1, address.indexOf('@'));
    const flipped = `${hmac.slice(0, -1)}${hmac.endsWith('a') ? 'b' : 'a'}`;
    expect(decodeVerp(address.replace(hmac, flipped), DOMAIN, SECRET)).toBeNull();
    expect(decodeVerp(address.replace('0b8f', '1b8f'), DOMAIN, SECRET)).toBeNull();
    expect(decodeVerp(encodeVerp(other, DOMAIN, 'x'.repeat(32)), DOMAIN, SECRET)).toBeNull();
  });

  it('rejects the wrong domain, a missing b+ and garbage', () => {
    const address = encodeVerp(ID, DOMAIN, SECRET);

    expect(decodeVerp(address.replace(DOMAIN, 'evil.test'), DOMAIN, SECRET)).toBeNull();
    expect(decodeVerp(address.replace('b+', ''), DOMAIN, SECRET)).toBeNull();
    expect(decodeVerp('postmaster@bounce.example.com', DOMAIN, SECRET)).toBeNull();
    expect(decodeVerp('no-at-sign', DOMAIN, SECRET)).toBeNull();
  });
});
