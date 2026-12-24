/** The commands about the ChatGPT account: `login`, `logout` and `models`. */
import type { createChatGpt } from "./auth/index.ts";

/** What the command line can do with the account. */
export const ACCOUNT_COMMANDS = ["login", "logout", "models"] as const;

/** One of {@link ACCOUNT_COMMANDS}. */
export type AccountCommand = (typeof ACCOUNT_COMMANDS)[number];

/** Where the commands write and how they open a browser. */
export interface Terminal {
  /** Writes one line. */
  print(line: string): void;
  /** Opens an address, if it can. */
  open(url: string): void;
}

/**
 * Runs one account command.
 *
 * @returns The exit code.
 * @throws `AuthError` when the account cannot do it.
 */
export async function runAccountCommand(
  command: AccountCommand,
  account: ReturnType<typeof createChatGpt>,
  terminal: Terminal,
): Promise<number> {
  const listModels = async () => {
    const models = await account.models();
    terminal.print(models.length > 0 ? "Models of your account:" : "Your account lists no model.");
    for (const { slug, name } of models) terminal.print(`  ${slug}  ${name}`);
  };

  if (command === "models") await listModels();
  else if (command === "logout") {
    const { signedIn, revoked } = await account.signOut();
    if (!signedIn) terminal.print("You were not signed in.");
    else if (revoked) terminal.print("Signed out.");
    else {
      terminal.print(
        "Signed out on this computer, but OpenAI did not confirm it. You can disconnect ACH in the ChatGPT settings.",
      );
    }
  } else {
    const { email, planGranted } = await account.signIn((url) => {
      terminal.print("Continue with ChatGPT in your browser. If it does not open, go to:");
      terminal.print(url);
      terminal.open(url);
    });
    terminal.print(`Signed in${email === undefined ? "" : ` as ${email}`}.`);
    if (!planGranted) {
      terminal.print(
        "ACH was not allowed to use your ChatGPT plan. Run `ach login chatgpt` again to allow it.",
      );
      return 1;
    }
    terminal.print(
      "You're using your ChatGPT plan. Manage it at https://chatgpt.com/settings/usage",
    );
    await listModels();
  }
  return 0;
}
