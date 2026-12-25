import {
  type CliRenderer,
  createClipboard,
  createHostClipboard,
  createRendererClipboardAdapter,
} from "@opentui/core";

/**
 * Where a copied text went. `terminal` means the terminal was asked to take it, which it does not
 * confirm.
 */
export type CopyResult = "copied" | "terminal" | "failed";

/** Puts a text in the user's clipboard. */
export type CopyText = (text: string) => Promise<CopyResult>;

/**
 * The clipboard of the computer ACH runs on or, over SSH or without one, the terminal's through
 * OSC 52. It is released when `renderer` is destroyed.
 */
export function systemClipboard(renderer: CliRenderer): CopyText {
  let clipboard: ReturnType<typeof createClipboard> | undefined;
  renderer.once("destroy", () => void clipboard?.dispose().catch(() => {}));
  return async (text) => {
    // Created on the first copy, so a game without one never touches the system.
    clipboard ??= createClipboard({
      host: createHostClipboard(),
      terminal: createRendererClipboardAdapter(renderer),
    });
    const { host, terminal } = await clipboard.writeText(text, { destination: "best-available" });
    if (host.status === "written") return "copied";
    return terminal.status === "attempted" ? "terminal" : "failed";
  };
}
