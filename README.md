# Agentic Chess Harness (ACH)

A harness for LLMs to play chess without a chess engine choosing their moves. The harness keeps
the game state, enforces the rules and gives the model its context and tools. The model alone
picks the moves.

**Status:** early. In the terminal, you play against a model, or you watch two models play.

## Requirements

[Bun](https://bun.com) 1.5.0 (pinned in `.bun-version`). Releases have executables that don't need
it, for Linux (x64), Windows (x64) and macOS (`arm64` for Apple silicon, `x64` for Intel): unpack one
and run `ach`.

### macOS

The executables are not signed with an Apple developer certificate or notarized by Apple, so macOS
blocks one that was downloaded with a browser. Download `SHA256SUMS` from the same release, check the
archive, unpack it and remove the quarantine mark:

```sh
shasum -a 256 -c SHA256SUMS --ignore-missing
tar -xzf ach-*-macos-*.tar.gz
xattr -dr com.apple.quarantine ach-*-macos-*/
./ach-*-macos-*/ach --mock
```

Or try to run it once, then choose **Open Anyway** in System Settings > Privacy & Security, as
[Apple describes](https://support.apple.com/en-us/102445). Only do either with a download from this
repository.

## Play

```sh
bun install
bun run start --mock    # offline stand-in, no configuration
bun run start           # against the model in your configuration
bun run build           # AOT-compiled executable, dist/ach
```

Type a move in SAN or UCI (`e4`, `Nf3`, `g1f3`, `O-O`, `e8=Q`) and press Enter.

Against a model you can also write to it, in the same box and at any moment, also after the game.
What is written as a move is played, and so is a single word with a digit, as a mistyped move;
anything else is a message. The border of the box says what Enter will do. Messages and answers stay
in the conversation, so they are sent again, and billed, on every later request. The model answers
one message at a time, and after its turn if it is taking one. Commands:

| Command     | What it does                                |
| ----------- | ------------------------------------------- |
| `/new`      | start another game                          |
| `/resign`   | give up                                     |
| `/say`      | send text to the model, such as `/say e4`   |
| `/retry`    | ask the model again after a technical error |
| `/copy pgn` | copy the game as PGN, with its details      |
| `/copy fen` | copy the position as FEN                    |
| `/quit`     | leave (Ctrl+C twice works too)              |

Typing `/` lists the commands of the game: arrows choose one, Enter runs it and Esc closes the list.
PageUp and PageDown scroll the transcript, which tells the game turn by turn with each `play_move`
call. The borders and the figures beside the board need a terminal of 72x24 or more.

Against a model, a terminal of 96x28 or more shows a big board with drawn pieces, the latest moves and
the whole conversation with the model, and Ctrl+T changes between it and the transcript. PageUp and
PageDown scroll the conversation.

Two models are watched, from 80x24 on, in a match center with a card for each side, the board and
what they say, and Ctrl+T changes to the transcript too. From 106x38 on its pieces are drawn. What
they say scrolls with the mouse wheel or PgUp and PgDn. Beside the transcript, the pieces are drawn
from 136 columns on, if the board and the figures under it fit in height.

You can move as soon as the model has, while it is still writing about its move.

You can also move with the mouse: click a piece, which turns its square light blue, and
then its destination. Clicking another of your pieces picks that one, and clicking the same piece or
a square it cannot reach drops it, at no cost. For a promotion, click the new piece among the four
offered on the board.
A piece can be picked while the model thinks, to be moved once it has.

When a game ends, the screen shows the rejected attempts of the model and the tokens it used, if
the server reports them. The reasoning tokens are shown apart, as a part of the output ones.

## Players

Name the players in the configuration:

```toml
[players.qwen]
provider = "local"
model = "qwen3:8b"
# reasoning_effort = "low"

[players.gemma]
provider = "google"
model = "gemma-4-31b-it"
```

Then choose who takes each side with `--white` and `--black`. A side left out is yours, and `human`
names you:

| Command                                    | Who plays                                        |
| ------------------------------------------ | ------------------------------------------------ |
| `bun run start`                            | you, as White, against the model of `[defaults]` |
| `bun run start --black qwen`               | you, as White, against `qwen`                    |
| `bun run start --white qwen`               | you, as Black, against `qwen`                    |
| `bun run start --black human`              | you, as Black, against the model of `[defaults]` |
| `bun run start --white qwen --black gemma` | `qwen` against `gemma`, while you watch          |

With black, you see the board from your side and the model opens the game. `/new` keeps the sides.
No player can be called `human`.

## Two models

Each `provider` is a `[providers.<name>]` of the same file, and `[game]` applies to both players. A
game between two players does not need `[defaults]`. The
same player can take both sides. The game starts by itself; `/pause` stops it after the turn in
progress and `/resume` goes on. The models don't get each other's comments. A game that reaches
`max_moves` moves of each side (150 by default) ends without a result, which is not a draw.

## ChatGPT account

Models can play on your ChatGPT plan (Plus or Pro), without an API key. This uses OpenAI's
[Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source), in preview.

```sh
ach login chatgpt     # opens the browser, then lists the models
ach models chatgpt
ach logout chatgpt
```

Then configure them as any other provider:

```toml
[providers.openai]
type = "openai"
auth = "chatgpt"

[players.luna]
provider = "openai"
model = "gpt-6-luna"
reasoning_effort = "low"
```

The requests count against the limits of your plan, which on Plus are shared with other apps. When
the limit is reached the game pauses without retrying, and `/retry` goes on later.

From the sources, `ach` is `bun run start`. The browser must run on the same computer as ACH. The
tokens are kept in `~/.ach/auth.json`, which on Linux and macOS only your user can read. Delete that file to
change accounts.

## Saved games

Each game is saved in `~/.ach/games/`, one [JSON Lines](https://jsonlines.org) file per game,
written as the game goes. The file starts with the first accepted move. It holds the settings (no
credentials), every message sent to the model, its answers with the reasoning that the server
returns, errors (for an unusable or cut off answer, only the error message), moves, rejected attempts
with what was sent, and the result. Nothing is deleted automatically.

The lines about requests, answers and errors of a model carry its `color`, and a named player is
saved with its name.

Each line has a `type` and a `time`: `game_started` (with the format version, `v`), `model_request`
(only the messages that are new), `model_response`, `model_error`, `move_played`, `move_rejected`,
`chat` (what you wrote to a model), `comment`, `game_resumed` and `game_finished`. A file without `game_finished` is a game that was left unfinished.

If a file can't be written, the game goes on and the screen says so.

### Resuming a game

`ach --resume <id>` goes on with an unfinished game, where `<id>` is the name of its file without
`.jsonl`. Leaving an unfinished, saved game prints that command. The position, the conversation of each model, the attempts used in the turn and the token
counts come back, and the game goes on in the same file with a `game_resumed` line. The settings are
the ones the game was played with. Only the address of each provider, its key and its timeout are read
from your configuration, by the name of the provider. A model whose turn it is plays at once, except
between two models, where the game comes back paused until `/resume`.

While a game is open, a `.lock` file beside it keeps a second `ach` from resuming it.

## Configuration

Settings are read from `~/.ach/config.toml`. There are three provider types: `openai-compatible`,
for any server with the OpenAI Chat Completions API and tool calling, `google`, for the Gemini API of
Google AI Studio, and `openai`, for your [ChatGPT plan](#chatgpt-account). Unknown keys are errors (providers you don't use are not checked).

```toml
[defaults]
provider = "local"
model = "qwen3:8b"
# How much the model reasons, such as "low" or "high". Each model takes its own levels; without it,
# the server decides.
# reasoning_effort = "high"
# What the model is told it plays for: "play" or "win". Without it, it is told neither.
# goal = "win"

[providers.local]
type = "openai-compatible"
base_url = "http://localhost:11434/v1"
# Name of the environment variable that holds the key, if the server needs one.
# api_key_env = "OPENAI_API_KEY"
# Longest silence from the server: before an answer starts and while it arrives.
# timeout_seconds = 120
# How long the model's reasoning is sent back to it: "turn" (until its turn ends), "game" (the
# whole game, which costs more on every request) or "off". Some models need it to use tools.
# Use "off" if the server rejects reasoning_content.
# It can also be set in [defaults] or in one of the [players], which wins over this one.
# preserve_reasoning = "turn"

# Google AI Studio. Set provider = "google" above to use it.
# [providers.google]
# type = "google"
# api_key_env = "GEMINI_API_KEY"

[game.rules]
max_illegal_move_attempts_per_turn = 3
# Only for games between two models.
# max_moves = 150

[game.feedback]
# On a rejection, draw the board for the model and repeat its move, if one could be read.
# detailed_rejections = true
# On a rejection, list the legal moves to the model.
# legal_moves_on_rejection = true
```

`legal_moves_on_rejection`, on by default, adds every legal move of the position, in alphabetical
order, to what a model is told when its move is rejected or missing. It does not rank or evaluate
them: the model still chooses. The screen marks those rejections with `legal moves sent`. Turn it
off to see how well a model knows the rules by itself. It can also go in `[defaults]` or in a player, where it wins over
`[game.feedback]`, so two players can differ only in this. Saved games record it.

With `preserve_reasoning = "turn"`, the default, the reasoning goes back to the model while its turn
lasts, refused moves included, and is left out from the next turn on. Saved games keep it in full
with any value, and record the value each side played with.

`preserve_reasoning` can also go in `[defaults]` or in a player, next to `model`, where it wins over
the provider's. Two players can then share a provider and differ only in this. With the `openai`
provider, `"game"` also asks OpenAI to use the reasoning of earlier turns.

`goal`, in `[defaults]` or in a player, says what the model plays for. It adds to the system prompt:

| `goal`     | What the model is told                                                           |
| ---------- | -------------------------------------------------------------------------------- |
| `"play"`   | "Your goal is to play chess."                                                    |
| `"win"`    | "Your goal is to win the game."                                                  |
| `"tutor"`  | To teach: after each move, comment briefly on the move against it and on its own |
| `"custom"` | The sentence you write in `custom_goal`                                          |

```toml
[players.kamikaze]
provider = "local"
model = "qwen3:8b"
goal = "custom"
custom_goal = "Your goal is to attack the king, even if it costs you pieces."
```

A tutor teaches you, or the people watching between two models. It plays as well as it can, and
nothing checks what it explains. The rules of the game stay the same with any goal, and without
`goal` nothing is added. Saved games record it, and the text of `custom_goal`.

`reasoning_effort`, next to `model`, is sent as `reasoning_effort` to an `openai-compatible` server, and as the
thinking level to `google`, which takes `"minimal"`, `"low"`, `"medium"`, `"high"` or `"xhigh"`.
Models accept only some levels and the server rejects the rest: Gemma 4 takes `"minimal"` and
`"high"`, and Gemini 2.5 takes none.

The API key never goes in the file: `api_key_env` names the environment variable that has it.
`google` requires it and needs no `base_url`. For Gemma models, Google's SDK sends the system prompt
at the start of the first user message.

Answers are streamed. While the model has sent nothing, the status says
`Waiting for the model…`; from its first reasoning, text or tool call it says `Black is thinking…` (between two models, both
use the name of the player),
both with the seconds since the request. While an answer arrives, a `/` next to them turns into
`\` and back; a still one means that nothing is coming. A provider that hides the reasoning of its model keeps
saying it is waiting while the model thinks. `timeout_seconds` limits silence, not the whole answer,
so a slow model that keeps sending is not cut off.

A request that fails for a passing reason is sent again by itself, waiting 2, 4, 8 and up to 60
seconds. Rate limits, timeouts, network and server errors are retried for ten minutes, and unusable
answers three times. Wrong credentials and refused requests are not retried. When the retries run
out the game pauses, and `/retry` asks again.

The model loses the game after `max_illegal_move_attempts_per_turn` rejected attempts in one turn.
You have no limit. Technical errors (network, rate limits, credentials) never count: they pause
the game.

## Limitations

- Sides and players are chosen at start; restart to change them.
- There is no PGN export to a file yet.
- The model has one tool, `play_move`. It cannot query the board yet.
- The whole conversation is sent on every request, so local servers need a context large enough
  for a full game (Ollama's default may be too small).
- Threefold repetition and the fifty-move rule end the game at once, without a claim.
- `bun compile` (`--aot`) is experimental in Bun 1.5 and only builds for the platform it runs on.

## Development

```sh
bun test            # tests
bun fmt             # format every file (`bun fmt --check` only reports)
bun lint            # lint, type-aware rules included (`bun lint --fix` fixes what it can)
bun run typecheck   # strict type check with `bun check`
```

## Releases

[release-please](https://github.com/googleapis/release-please) keeps a pull request open with the
next version and `CHANGELOG.md`, both taken from the commit titles on `main`. Merging it publishes
the release, with the executables, their checksums and the sources of the LGPL code they contain.

A release is published as soon as the Linux and Windows executables are ready. The macOS ones are
added to it later, by the `Release macOS` workflow, because their runners can be slow to start. If
one is missing, that workflow opens an issue; run it again from the Actions tab with the tag of the
release.

While the version is `0.x`, `feat` and breaking changes raise the minor version and `fix` the patch.
Mark a breaking change with `!` in the pull request title (`feat!: ...`): squash commits have no
body to say it in.

To try the archive of your platform locally, run `bun run build` and then `bun run package`.

## Security

CI scans dependencies and files with [Trivy](https://trivy.dev) on every pull request, on `main` and
once a week, and fails on high or critical findings. To run the same scan locally:

```sh
trivy fs --scanners vuln,secret --severity HIGH,CRITICAL --include-dev-deps --exit-code 1 .
```

## Contributing

Code, documentation, commit messages, issues and pull requests are written in English. How to write
and label an issue is in [CONTRIBUTING.md](CONTRIBUTING.md).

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
