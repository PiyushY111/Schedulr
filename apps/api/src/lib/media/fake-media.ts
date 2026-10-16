import type { MediaPort, StoredFile } from './media-port';

export interface FakeMedia extends MediaPort {
  readonly files: ReadonlyMap<string, StoredFile>;
  readonly destroyed: readonly string[];
  /** The next put() rejects, like a storage outage. */
  failNextPut(): void;
  /** The next destroy() rejects, like a storage outage. */
  failNextDestroy(): void;
}

/** In-memory MediaPort for tests, and for development without a bucket (lost on restart). */
export function createFakeMedia(): FakeMedia {
  const files = new Map<string, StoredFile>();
  const destroyed: string[] = [];
  let failPut = false;
  let failDestroy = false;

  return {
    files,
    destroyed,
    failNextPut() {
      failPut = true;
    },
    failNextDestroy() {
      failDestroy = true;
    },
    put(key, file) {
      if (failPut) {
        failPut = false;
        return Promise.reject(new Error('fake media outage'));
      }
      files.set(key, file);
      return Promise.resolve();
    },
    get: (key) => Promise.resolve(files.get(key) ?? null),
    destroy(key) {
      if (failDestroy) {
        failDestroy = false;
        return Promise.reject(new Error('fake media outage'));
      }
      destroyed.push(key);
      files.delete(key);
      return Promise.resolve();
    },
  };
}
