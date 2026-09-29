/**
 * Media storage behind a port, so tests and credential-less dev run without Cloudinary.
 * Phase 12 (OG images) and Phase 15 (branding) reuse it.
 */
export interface SignedUpload {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  publicId: string;
  allowedFormats: string;
  overwrite: false;
  /** Where the browser POSTs the file (straight to the provider, never through the API). */
  uploadUrl: string;
}

/** What the provider returned to the browser after storing the file. */
export interface UploadReceipt {
  publicId: string;
  version: number;
  signature: string;
}

export interface MediaResource {
  format: string;
  bytes: number;
  width: number;
  height: number;
}

export interface MediaPort {
  signUpload(params: { publicId: string; timestamp: number }): SignedUpload;
  /** True only if the provider signed this receipt: proves the file really was stored. */
  verifyUpload(receipt: UploadReceipt): boolean;
  /** Null when the provider has no such resource. */
  getResource(publicId: string): Promise<MediaResource | null>;
  destroy(publicId: string): Promise<void>;
  deliveryUrl(publicId: string, version: number): string | null;
}
