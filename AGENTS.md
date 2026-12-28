# AGENTS.md

Instructions for coding agents working on Agentic Chess Harness. [README.md](README.md) describes
the project. [CONTRIBUTING.md](CONTRIBUTING.md) holds the rules for language, documentation,
commits and pull requests, and they apply to agents too. Read it first.

## Commands

Use Bun, in the version pinned in `.bun-version`. Don't use npm, pnpm or yarn.

```sh
bun install
```

Run it before anything else. Without the installed types, `bun lint` reports many false
`no-unsafe-*` warnings.

Before pushing, run the same checks as CI:

```sh
bun fmt --check               # `bun fmt` fixes it
bun lint --max-warnings 0
bun run typecheck
bun test
bun run build
```

Don't add `fmt` or `lint` scripts to `package.json`: they would replace Bun's built-in commands.

## Product rules

- The harness keeps the game state and enforces the rules. The model alone picks the moves.
- An engine can be a player, never an aid: nothing it says beyond its move reaches anyone.
- Never help a player choose a move with an engine, an evaluation, a ranking of moves or a
  tablebase.
- Never replace an illegal or missing move with one the player did not choose.
- Keep credentials out of configuration exports, traces, logs and the repository.
- A model that plays gets only the tools the harness defines: no shell, filesystem or web access.

## Architecture

Pragmatic SOLID. The core doesn't depend on the user interface or the model provider.

- `src/core` holds the rules, the match and the player contract. It imports only its own files and
  `chess.js`, and uses no Bun API. `tests/core/boundaries.test.ts` checks this.
- `src/llm` holds the provider port, its adapters and the model player, `src/config` the settings
  file, `src/auth` the ChatGPT sign-in, `src/record` the game files, `src/uci` the chess engines
  that play through UCI, and `src/tui` the terminal
  interface. The files directly in `src` wire them, and
  `src/main.ts` only starts the program.
- Dependencies point towards the core, never out of it. `auth` imports no other folder, `llm` only
  `core`, `uci` only `core`, `config` and `record` only `core`, `llm` and `uci`, and `tui` only `core`
  and `llm`. `tests/core/boundaries.test.ts`
  checks this too, and a new folder needs its rule there.
- chess.js types don't leave the core.
- Outside the core, only `src/llm/demo.ts` imports chess.js: the offline stand-in of `--mock` needs a
  legal move to play.
- Don't add an interface or abstraction for a feature that doesn't exist yet.

## Tests

Tests use `bun test` and live in `tests/`. They run offline: never call a real model provider or
need an API key. Add or update tests with every change in behaviour.

Fix bugs test first: write a test that fails because of the bug, run it to see it fail, then fix it.

## Issues

Follow [CONTRIBUTING.md](CONTRIBUTING.md) for the structure, labels and milestone of an issue.

## Commits and pull requests

Every pull request has an associated issue, linked in its description as
[CONTRIBUTING.md](CONTRIBUTING.md#pull-requests) says.

If you credit an AI agent, use only a `Co-Authored-By` commit trailer.

release-please owns the version in `package.json`, `.release-please-manifest.json` and
`CHANGELOG.md`. Don't edit them by hand.
