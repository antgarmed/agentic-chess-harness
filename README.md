# Agentic Chess Harness (ACH)

A harness for LLMs to play chess without a chess engine choosing their moves. The harness keeps
the game state, enforces the rules and gives the model its context and tools. The model alone
picks the moves.

**Status:** early setup. There is no playable game yet.

## Requirements

[Bun](https://bun.com) 1.5.0 (pinned in `.bun-version`).

## Development

```sh
bun install
bun run start       # run the CLI
bun test            # tests
bun fmt             # format every file (`bun fmt --check` only reports)
bun lint            # lint, type-aware rules included (`bun lint --fix` fixes what it can)
bun run typecheck   # strict type check with `bun check`
bun run build       # AOT-compiled executable in dist/
```

`bun compile` (`--aot`) is experimental in Bun 1.5 and only builds for the platform it runs on.

### AOT check for the TUI

`spikes/aot-tui` is a throwaway program that checks that chess.js and OpenTUI work in a compiled
executable.

```sh
bun run spike:tui          # try it from source
bun run spike:tui:build    # build dist/spike-aot and dist/spike-jit
```

Run either executable in a terminal, type a move such as `e4`, press Enter, and press Esc to quit.
With `--check` it runs headless and prints `ok`.

## Security

CI scans dependencies and files with [Trivy](https://trivy.dev) on every pull request, on `main` and
once a week, and fails on high or critical findings. To run the same scan locally:

```sh
trivy fs --scanners vuln,secret --severity HIGH,CRITICAL --include-dev-deps --exit-code 1 .
```

## Contributing

Code, documentation, commit messages and pull requests are written in English.

Everything exported, and its public methods and properties, has a [TSDoc](https://tsdoc.org) comment.
`bun lint` fails when one is missing on a declaration or method. It can't check properties, so
review those by hand.
Write what the signature cannot say: the contract, the invariants, what throws, how cancellation
behaves and why something is not done the obvious way. Don't repeat types or names, so no
`{type}` annotations.

Pull requests are squash merged, so the pull request title becomes the commit on `main`. The title
must follow [Conventional Commits](https://www.conventionalcommits.org), and CI checks it. Keep each
pull request small and about one thing.

Don't include links to AI coding sessions in commits or pull requests. CI fails if it finds one.

## License

[Apache 2.0](LICENSE)
