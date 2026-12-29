import { AUTH_CONSTANTS } from '../../src/modules/auth/constants/auth.constants';

// Reach the authentication guard without an auth cookie or bearer token.
// Without the double-submit pair, CSRF rejects the write before the guard runs.
const csrf = 'a'.repeat(64);
export const anonymousWriteHeaders = {
  Cookie: `${AUTH_CONSTANTS.CSRF_COOKIE_NAME}=${csrf}`,
  [AUTH_CONSTANTS.CSRF_HEADER_NAME]: csrf,
};
