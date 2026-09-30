/**
 * The one request that goes from the browser straight to media storage (Cloudinary), outside
 * the API client. Kept in its own module: jsdom cannot send multipart bodies, so tests mock it.
 */
export class StorageError extends Error {}

export interface StoredUpload {
  public_id: string;
  version: number;
  signature: string;
}

/** XHR rather than fetch: it reports upload progress. */
export function postToStorage(
  url: string,
  form: FormData,
  onProgress: (percent: number) => void,
): Promise<StoredUpload> {
  return new Promise<StoredUpload>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', url);
    request.responseType = 'json';
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    });
    request.addEventListener('load', () => {
      if (request.status >= 200 && request.status < 300) resolve(request.response as StoredUpload);
      else reject(new StorageError('The upload failed. Please try again.'));
    });
    request.addEventListener('error', () => {
      reject(new StorageError('The upload failed. Check your connection and try again.'));
    });
    request.send(form);
  });
}
