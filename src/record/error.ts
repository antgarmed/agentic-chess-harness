/** A saved game cannot be resumed. The message says why, and is fit to show to the user. */
export class ResumeError extends Error {
  override readonly name = "ResumeError";
}
