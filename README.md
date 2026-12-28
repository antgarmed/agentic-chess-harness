# Agentic Chess Harness (ACH)

A harness for LLMs to play chess without a chess engine choosing their moves. The harness keeps
the game state, enforces the rules and gives the model its context and tools. The model alone
picks the moves.

**Status:** early. In the terminal, you play against a model or a chess engine, or you watch two of
them play.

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

You can also move with the mouse: click a piece, which turns its square light blue, and then its
destination. Clicking another of your pieces picks that one, and clicking the same piece or a square
it cannot reach drops it, at no cost. For a promotion, click the new piece among the four offered on
the board. You can pick a piece while the model thinks, to move it once it has, and you can move as
soon as it has, while it is still writing about its move.

When a game ends, the screen shows the rejected attempts of the model and the tokens it used, if
the server reports them. The reasoning tokens are shown apart, as a part of the output ones.

### The screen

The transcript tells the game turn by turn, with each `play_move` call and each [query](#query-tools). What the screen adds depends
on the size of the terminal:

| Terminal       | Against a model                                | Watching two models                                 |
| -------------- | ---------------------------------------------- | --------------------------------------------------- |
| 72x24 or more  | borders, and figures beside the board          | borders, and figures beside the board               |
| 80x24 or more  |                                                | a match center: a card per side, board and comments |
| 96x28 or more  | a big board with the latest moves and the chat |                                                     |
| 106x38 or more |                                                | the match center draws its pieces                   |

Ctrl+T changes between the transcript and the big board or match center. Beside the transcript, the
pieces are drawn from 136 columns on, if the terminal is tall enough. PageUp and PageDown scroll the
transcript or the chat, and what two models say also scrolls with the mouse wheel.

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
# What the model is told it plays for, see `goal` below. Without it, it is told nothing.
# goal = "win"

[providers.local]
type = "openai-compatible"
base_url = "http://localhost:11434/v1"
# Name of the environment variable that holds the key, if the server needs one.
# api_key_env = "OPENAI_API_KEY"
# Longest silence from the server: before an answer starts and while it arrives.
# timeout_seconds = 120
# How long the model's reasoning is sent back to it: "turn", "game" or "off", see below.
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

`[defaults]` and each [player](#players) also take `reasoning_effort`, `goal`, `preserve_reasoning`
and `legal_moves_on_rejection`. In a `[defaults]` or player section, the last two win over the value
of the provider or of `[game.feedback]`, so two players can differ only in them. Saved games record
all of them.

`preserve_reasoning` says how long the reasoning of the model is sent back to it. With `"turn"`, the
default, it goes back while its turn lasts, rejected attempts included. With `"game"` it goes back
for the whole game, which costs more on every request, and with `"off"` never. Some models need it
to use tools. Use `"off"` if the server rejects `reasoning_content`. With the `openai` provider,
`"game"` also asks OpenAI to use the reasoning of earlier turns. Saved games keep the reasoning in
full with any value.

`legal_moves_on_rejection`, on by default, adds every legal move of the position, in alphabetical
order and without `+` or `#`, to what a model is told when its move is rejected or missing. It does
not rank or evaluate them: the model still chooses. The screen marks those rejections with `legal moves sent`. Turn it
off to see how well a model knows the rules by itself.

`goal` says what the model plays for. It adds to the system prompt:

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
`goal` nothing is added.

`reasoning_effort` is sent as it is to `openai-compatible` and `openai` providers, and as the
thinking level to `google`, which takes `"minimal"`, `"low"`, `"medium"`, `"high"` or `"xhigh"`.
Models accept only some levels and the server rejects the rest: Gemma 4 takes `"minimal"` and
`"high"`, and Gemini 2.5 takes none.

The API key never goes in the file: `api_key_env` names the environment variable that has it.
`google` requires it and needs no `base_url`. For Gemma models, Google's SDK sends the system prompt
at the start of the first user message.

### Waiting and errors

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

### Query tools

Besides `play_move`, a model can be given tools to ask about the position before it moves. They are
off by default:

| Tool              | What the model gets                                                            |
| ----------------- | ------------------------------------------------------------------------------ |
| `get_legal_moves` | The legal moves, or those of the piece on a `square`                           |
| `get_attackers`   | The pieces of both colors that attack a `square`, pinned ones marked           |
| `simulate_moves`  | The position after a line of up to 10 `moves`, and whether it is check or over |

They only apply the rules: nothing is evaluated or ranked, and the real game does not change.
Turn them on with a list:

```toml
[game]
tools = ["get_legal_moves", "get_attackers", "simulate_moves"]

[game.rules]
# Queries a turn allows, 10 by default.
max_tool_queries_per_turn = 10
```

A `tools` list in `[defaults]` or in a player replaces the one of `[game]`, and `tools = []` turns
them off for it, so that the same model can play with and without them. The model is not told how
many queries it has: each one over the limit is refused and counts as an illegal attempt. Every query
is another request to the model, and its answer stays in the conversation.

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

Here `local` and `google` are the providers of the configuration above, with `[providers.google]`
uncommented.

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

## Chess engines

A player can be a chess engine that speaks UCI, such as [Stockfish](https://stockfishchess.org).
ACH includes none: install it yourself.

```toml
[players.stockfish]
type = "uci"             # "llm" by default, a model
command = "stockfish"    # on your PATH, or a full path such as 'C:\engines\stockfish.exe'
# args = []
move_time_ms = 1000      # or depth, or nodes: only one

[players.stockfish.options]
UCI_LimitStrength = true
UCI_Elo = 1500
```

```sh
ach --black stockfish                   # you against the engine
ach --white qwen --black stockfish      # a model against it
```

The limit of each move is one of `move_time_ms`, `depth` or `nodes`, and 1000 ms when none is given.
`nodes` does not depend on how fast your computer is, so it is the one to compare results with.

`options` are sent to the engine as they are. One it does not have, or a value out of its range, is
an error at start. Several strengths are several players. In Stockfish, `UCI_Elo` only counts with
`UCI_LimitStrength` and starts at 1320, a figure calibrated for much longer games than one second
per move; to play weaker than that, lower `Skill Level` (0 to 20) and `nodes` instead.

The engine is only your opponent, or a model's: nothing it says besides its move, such as its
evaluation, is shown or reaches a model. You cannot write to it. An engine that crashes, gives no
answer for `timeout_seconds` (60 by default) or answers with an illegal move pauses the game, never
loses it; `/retry` starts it again. `max_moves` applies to any game you only watch.

Saved games keep the name of the engine, its limit and its options, but not `command`, `args` or
the options that take text, which can hold paths of your computer. `--resume` takes those from your
configuration.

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
written as the game goes. The file is created with the first accepted move or the first request to a model. It holds the settings (no
credentials), every message sent to the model, its answers with the reasoning that the server
returns, errors (for an unusable or cut off answer, only the error message), moves, rejected attempts
with what was sent, and the result. Nothing is deleted automatically.

The lines about requests, answers and errors of a model carry its `color`, and a named player is
saved with its name.

Each line has a `type` and a `time`: `game_started` (with the format version, `v`), `model_request`
(only the messages that are new), `model_response`, `model_error`, `move_played`, `move_rejected`, `tool_call`,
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

## Limitations

- Sides and players are chosen at start; restart to change them.
- There is no PGN export to a file yet.
- The whole conversation is sent on every request, so local servers need a context large enough
  for a full game (Ollama's default may be too small).
- Threefold repetition and the fifty-move rule end the game at once, without a claim.

## Development

```sh
bun install         # first, also for the linter
bun test            # tests
bun fmt             # format every file (`bun fmt --check` only reports)
bun lint            # lint, type-aware rules included (`bun lint --fix` fixes what it can)
bun run typecheck   # strict type check with `bun check`
```

`bun run build` uses `bun compile --aot`, which is experimental in Bun 1.5 and only builds for the
platform it runs on.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) has the rules for issues, code, commits and pull requests, and
how releases are made. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[Apache 2.0](LICENSE)
