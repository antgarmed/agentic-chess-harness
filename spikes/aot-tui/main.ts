/**
 * Throwaway check that chess.js and OpenTUI survive `bun compile`.
 * It is not the game UI. Delete it once the real TUI covers the same ground.
 *
 * Run it to try keyboard input in a real terminal, or pass `--check` for a headless run.
 */
import { type CliRenderer, createCliRenderer, TextRenderable } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { Chess } from "chess.js";

function mount(renderer: CliRenderer): void {
  const chess = new Chess();
  let input = "";
  let message = "Type a move in SAN (e4, Nf3) and press Enter. Esc quits.";

  // `renderer.root.ctx` is the renderer itself, already typed as `RenderContext`. Passing `renderer`
  // fails under `exactOptionalPropertyTypes` because of a mismatch in OpenTUI 0.9.19 typings.
  const view = new TextRenderable(renderer.root.ctx, { id: "view", content: "" });
  renderer.root.add(view);

  const draw = (): void => {
    view.content = `${chess.ascii()}\n\n${message}\n> ${input}`;
  };

  renderer.keyInput.on("keypress", (key) => {
    if (key.name === "escape") {
      renderer.destroy();
      return;
    }
    if (key.name === "return") {
      try {
        message = `Played ${chess.move(input).san}`;
      } catch {
        message = `Illegal move: ${input}`;
      }
      input = "";
    } else if (key.name === "backspace") {
      input = input.slice(0, -1);
    } else if (key.sequence.length === 1) {
      input += key.sequence;
    }
    draw();
  });

  draw();
}

async function check(): Promise<void> {
  const setup = await createTestRenderer({ width: 80, height: 24 });
  mount(setup.renderer);
  await setup.mockInput.pressKeys(["e", "4", "\r"]);
  await setup.renderOnce();
  const frame = setup.captureCharFrame();
  await setup.dispose();

  if (!frame.includes("Played e4")) {
    throw new Error(`Unexpected frame:\n${frame}`);
  }
  console.log("ok");
}

if (process.argv.includes("--check")) {
  await check();
} else {
  mount(await createCliRenderer({ exitOnCtrlC: true }));
}
