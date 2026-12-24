/** Signing in or using the sign-in failed. The message says what to do and holds no secrets. */
export class AuthError extends Error {
  override readonly name = "AuthError";
}
