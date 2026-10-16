/**
 * File storage behind a port: an S3-compatible bucket in production, in memory for tests and for
 * development without a bucket. Keys are full object keys; the bucket stays private.
 */
export interface StoredFile {
  body: Uint8Array;
  contentType: string;
}

export interface MediaPort {
  put(key: string, file: StoredFile): Promise<void>;
  /** Null when there is no such object. */
  get(key: string): Promise<StoredFile | null>;
  /** Resolves when the object is gone, including when it never existed. */
  destroy(key: string): Promise<void>;
}
