/** Signing in or using the sign-in failed. The message says what to do and holds no secrets. */
export class AuthError extends Error {
  override readonly name = "AuthError";
  /** Whether the same attempt may work later, as after a failure of the network. */
  readonly transient: boolean;

  /** Creates the error. */
  constructor(message: string, options?: { transient?: boolean }) {
    super(message);
    this.transient = options?.transient ?? false;
  }
}
