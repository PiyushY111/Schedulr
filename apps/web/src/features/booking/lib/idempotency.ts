/**
 * One Idempotency-Key per booking attempt: a retry of the same body (the network dropped, the
 * server hiccuped) reuses it, so the API answers with the booking it already made; a changed
 * body or a definite answer starts a new attempt.
 */
export class AttemptKey {
  private current: { key: string; body: string } | undefined;

  for(body: unknown): string {
    const serialized = JSON.stringify(body);
    if (this.current?.body !== serialized) {
      this.current = { key: crypto.randomUUID(), body: serialized };
    }
    return this.current.key;
  }

  /** The server gave a definite answer (success or a 4xx): the next submit is a new attempt. */
  settle(): void {
    this.current = undefined;
  }
}
