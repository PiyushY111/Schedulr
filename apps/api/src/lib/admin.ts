/**
 * Multi-user (2026-10-16): who is the operator. Flagged in the database (accounts from before
 * multi-user), or a verified address listed in ADMIN_EMAILS. Never an unverified one: on a fresh
 * deploy a stranger could otherwise sign up first with the operator's address.
 */
export const isAdminAccount = (
  account: { isAdmin: boolean; email: string; emailVerified: boolean },
  adminEmails: readonly string[],
): boolean =>
  account.isAdmin || (account.emailVerified && adminEmails.includes(account.email.toLowerCase()));
