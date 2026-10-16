import { z } from 'zod';

/** Phase 10 M6: "Resend" from the message log; `n` numbers the owner's resends of one message. */
export const resendMessageSchema = z.strictObject({
  messageId: z.uuid(),
  n: z.int().min(1).max(1000),
});
export type ResendMessagePayload = z.infer<typeof resendMessageSchema>;

/** Phase 10 M6: "Send test" — one template with sample data (the worker checks the key). */
export const testSendSchema = z.strictObject({
  template: z.string().min(1).max(100),
  to: z.email(),
});
export type TestSendPayload = z.infer<typeof testSendSchema>;
