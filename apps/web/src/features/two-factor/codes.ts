/** Enough digits to send (separators aside); the API is the real check. */
export const looksLikeCode = (value: string) => value.replace(/[\s-]/g, '').length === 6;

/** A recovery code is ten letters and digits once separators are gone. */
export const looksLikeRecoveryCode = (value: string) => value.replace(/[\s-]/g, '').length === 10;
