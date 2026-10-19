import { requireRole } from './require-role';

/** 403 unless the signed-in account is an owner (co-hosts are refused). Mount after requireAuth. */
export const requireOwner = requireRole('OWNER');
