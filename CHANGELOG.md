# Changelog

## [0.7.0](https://github.com/antgarmed/agentic-chess-harness/compare/v0.6.0...v0.7.0) (2026-12-28)


### Features

* give models query tools about the position ([#106](https://github.com/antgarmed/agentic-chess-harness/issues/106)) ([d06fe1c](https://github.com/antgarmed/agentic-chess-harness/commit/d06fe1c7967e58c7dec2250eaa232b5bfa622cf2))
* publish macOS binaries for Apple silicon and Intel ([#97](https://github.com/antgarmed/agentic-chess-harness/issues/97)) ([8cf1471](https://github.com/antgarmed/agentic-chess-harness/commit/8cf147167c4af0d998503c4c4d076befc1fb6f86))

## [0.6.0](https://github.com/antgarmed/agentic-chess-harness/compare/v0.5.0...v0.6.0) (2026-12-28)


### Features

* let a model player teach or follow a custom goal ([#95](https://github.com/antgarmed/agentic-chess-harness/issues/95)) ([b129720](https://github.com/antgarmed/agentic-chess-harness/commit/b129720c010bcd1be9efd1c93270b399bba2b1a6))
* **tui:** move pieces with the mouse ([#89](https://github.com/antgarmed/agentic-chess-harness/issues/89)) ([2004729](https://github.com/antgarmed/agentic-chess-harness/commit/200472984523550f4265ff09fab197592b363866))


### Bug Fixes

* **tui:** tell the rook from the queen on the big board ([#94](https://github.com/antgarmed/agentic-chess-harness/issues/94)) ([33adf44](https://github.com/antgarmed/agentic-chess-harness/commit/33adf440b51cf7cb9b30605ab62710247ac2d762))

## [0.5.0](https://github.com/antgarmed/agentic-chess-harness/compare/v0.4.0...v0.5.0) (2026-12-27)


### Features

* print how to resume the game on exit ([#87](https://github.com/antgarmed/agentic-chess-harness/issues/87)) ([d5b8982](https://github.com/antgarmed/agentic-chess-harness/commit/d5b8982ed2656f9a2f02863a4ea943af13333c10))
* resume a saved game with --resume ([#86](https://github.com/antgarmed/agentic-chess-harness/issues/86)) ([9701124](https://github.com/antgarmed/agentic-chess-harness/commit/97011240610ac531114c7536e313ebc0c2d221e2))
* **tui:** ask twice before quitting with Ctrl+C ([#83](https://github.com/antgarmed/agentic-chess-harness/issues/83)) ([89e0d86](https://github.com/antgarmed/agentic-chess-harness/commit/89e0d86926defd1a975c3bc193dd8b1f2bdd580d))

## [0.4.0](https://github.com/antgarmed/agentic-chess-harness/compare/v0.3.0...v0.4.0) (2026-12-26)


### Features

* chat with the model during a game ([#76](https://github.com/antgarmed/agentic-chess-harness/issues/76)) ([c484fca](https://github.com/antgarmed/agentic-chess-harness/commit/c484fca6941d067891d68ac3c37a644cfa2c1011))
* choose the opponent and the side from the command line ([#84](https://github.com/antgarmed/agentic-chess-harness/issues/84)) ([07977a3](https://github.com/antgarmed/agentic-chess-harness/commit/07977a3559f49f06a77bdcb27b5b6ceefeb0653d))
* **llm:** let each model player have its own goal ([#67](https://github.com/antgarmed/agentic-chess-harness/issues/67)) ([c9c351d](https://github.com/antgarmed/agentic-chess-harness/commit/c9c351de97b82bf93c92a96f95554e8a67304b03))
* **llm:** optionally list the legal moves after a rejection ([#71](https://github.com/antgarmed/agentic-chess-harness/issues/71)) ([f757446](https://github.com/antgarmed/agentic-chess-harness/commit/f75744666bdaf03374753ab5088039f653ac9710))
* **tui:** scroll the game panel, mark a loss and enlarge the transcript board ([#74](https://github.com/antgarmed/agentic-chess-harness/issues/74)) ([d077ebf](https://github.com/antgarmed/agentic-chess-harness/commit/d077ebf420a053bdb84eff0d88bf43c3710b6b3c))
* **tui:** show the whole conversation beside the big board ([#78](https://github.com/antgarmed/agentic-chess-harness/issues/78)) ([987d6e4](https://github.com/antgarmed/agentic-chess-harness/commit/987d6e46388c1a560e304ce80a153a0ccdf61e77))

## [0.3.0](https://github.com/antgarmed/agentic-chess-harness/compare/v0.2.0...v0.3.0) (2026-12-25)


### Features

* **config:** set preserve_reasoning per player ([#63](https://github.com/antgarmed/agentic-chess-harness/issues/63)) ([640753d](https://github.com/antgarmed/agentic-chess-harness/commit/640753d958938d8b04f8d84bc08441db73d8d0ce))
* show reasoning tokens apart in the terminal UI ([#57](https://github.com/antgarmed/agentic-chess-harness/issues/57)) ([bcbaab5](https://github.com/antgarmed/agentic-chess-harness/commit/bcbaab5e561953b3fde7abbc50deb4ecf4f91201))
* **tui:** copy the game as PGN or FEN ([#56](https://github.com/antgarmed/agentic-chess-harness/issues/56)) ([80a2f3b](https://github.com/antgarmed/agentic-chess-harness/commit/80a2f3bac387135c0759337aa44abb28026ca030))
* **tui:** polish the match center and its labels ([#61](https://github.com/antgarmed/agentic-chess-harness/issues/61)) ([7f29e4c](https://github.com/antgarmed/agentic-chess-harness/commit/7f29e4c93ddc31474a8d2c79e0a7112394c6923e))
* **tui:** show a big board with drawn pieces, with Ctrl+T to change view ([#48](https://github.com/antgarmed/agentic-chess-harness/issues/48)) ([c8397ba](https://github.com/antgarmed/agentic-chess-harness/commit/c8397ba1476d8fdb39edce9d10df9e6139a73767))
* **tui:** tell the game turn by turn and offer the commands ([#46](https://github.com/antgarmed/agentic-chess-harness/issues/46)) ([15e603f](https://github.com/antgarmed/agentic-chess-harness/commit/15e603f38fc667959a797e27a857b328af67f88c))
* **tui:** watch two models in a match center ([#50](https://github.com/antgarmed/agentic-chess-harness/issues/50)) ([8469ed3](https://github.com/antgarmed/agentic-chess-harness/commit/8469ed3d11adf1cb74cb9257dcec3f60e3b65777))


### Bug Fixes

* **auth:** let only one process remove an abandoned lock ([#42](https://github.com/antgarmed/agentic-chess-harness/issues/42)) ([b87392c](https://github.com/antgarmed/agentic-chess-harness/commit/b87392c72eb1c0f3cc8abb68c9984252a3646928))
* **core:** document that retry works while paused ([#45](https://github.com/antgarmed/agentic-chess-harness/issues/45)) ([ff8034f](https://github.com/antgarmed/agentic-chess-harness/commit/ff8034ff595e2216088053358358f934a450b241))
* **core:** keep move numbers apart in the PGN ([#65](https://github.com/antgarmed/agentic-chess-harness/issues/65)) ([ea94e96](https://github.com/antgarmed/agentic-chess-harness/commit/ea94e969ed73f95d5e7fce5b9689fd7b4f386d76))
* **tui:** show nobody thinking once a game between two models has paused ([#60](https://github.com/antgarmed/agentic-chess-harness/issues/60)) ([3d9d731](https://github.com/antgarmed/agentic-chess-harness/commit/3d9d7315950fab25d7eb7a931b53073d7498de75))

## [0.2.0](https://github.com/antgarmed/agentic-chess-harness/compare/v0.1.0...v0.2.0) (2026-12-25)


### Features

* play on a ChatGPT plan ([#25](https://github.com/antgarmed/agentic-chess-harness/issues/25)) ([8c40bd8](https://github.com/antgarmed/agentic-chess-harness/commit/8c40bd888033e8ad18527c4b7f1f03a96b5c716c))
* retry failed model requests automatically ([#21](https://github.com/antgarmed/agentic-chess-harness/issues/21)) ([95ba845](https://github.com/antgarmed/agentic-chess-harness/commit/95ba8452defd74254908a874011ca11d5e259b0a))
* sign in with ChatGPT and list its models ([#24](https://github.com/antgarmed/agentic-chess-harness/issues/24)) ([3b0d0ab](https://github.com/antgarmed/agentic-chess-harness/commit/3b0d0abfad3daa8bdc5422c399e1132f0536feea))
* watch two models play each other ([#23](https://github.com/antgarmed/agentic-chess-harness/issues/23)) ([ea734c1](https://github.com/antgarmed/agentic-chess-harness/commit/ea734c178b6142cf803357e231f6441be21b6753))


### Bug Fixes

* **tui:** trim line breaks around model comments ([#26](https://github.com/antgarmed/agentic-chess-harness/issues/26)) ([d0fe2bd](https://github.com/antgarmed/agentic-chess-harness/commit/d0fe2bd56822ecb723a1026d351cf780b613aa11))

## 0.1.0 (2026-12-24)


### Features

* add the game core ([#6](https://github.com/antgarmed/agentic-chess-harness/issues/6)) ([d147235](https://github.com/antgarmed/agentic-chess-harness/commit/d147235d8e3dcad133dfe267fbec3f0e0010d532))
* add the model provider, LLM player and configuration ([#8](https://github.com/antgarmed/agentic-chess-harness/issues/8)) ([c5b7142](https://github.com/antgarmed/agentic-chess-harness/commit/c5b714202faf9bd34009e03293dc3643e53c1127))
* add the terminal interface and the ach command ([#9](https://github.com/antgarmed/agentic-chess-harness/issues/9)) ([fb6cad9](https://github.com/antgarmed/agentic-chess-harness/commit/fb6cad936fb0982437ca2b1b2a4d91f1d27b7c0c))
* explain refused moves to the user and the model ([#11](https://github.com/antgarmed/agentic-chess-harness/issues/11)) ([5f5ba24](https://github.com/antgarmed/agentic-chess-harness/commit/5f5ba2430d9e92adad0497c944d22abfc16ccfa6))
* keep reasoning only within its turn by default ([#16](https://github.com/antgarmed/agentic-chess-harness/issues/16)) ([758f415](https://github.com/antgarmed/agentic-chess-harness/commit/758f41594758a75c76ce1b360f5f0b733cbcfd51))
* save each game as a JSON Lines file ([#12](https://github.com/antgarmed/agentic-chess-harness/issues/12)) ([1b48f42](https://github.com/antgarmed/agentic-chess-harness/commit/1b48f42d237b434bd46accfce27b9495ef0b38d1))
* set how much the model reasons with reasoning_effort ([#17](https://github.com/antgarmed/agentic-chess-harness/issues/17)) ([a933221](https://github.com/antgarmed/agentic-chess-harness/commit/a933221a6b47feabfe2d2beac87fbd6a28a8f5e1))
* show whether the model is still silent or answering ([#13](https://github.com/antgarmed/agentic-chess-harness/issues/13)) ([94e1b4a](https://github.com/antgarmed/agentic-chess-harness/commit/94e1b4acff19c5f3450b7713d735d42686713475))
* talk to models through the AI SDK provider packages ([#10](https://github.com/antgarmed/agentic-chess-harness/issues/10)) ([ac223ac](https://github.com/antgarmed/agentic-chess-harness/commit/ac223ac0b77f562a8b77ac962016d90349466a7f))
* tell the model its turn is over after its move ([#14](https://github.com/antgarmed/agentic-chess-harness/issues/14)) ([7d4cd53](https://github.com/antgarmed/agentic-chess-harness/commit/7d4cd532c79df14fc3d5126c5428ac76ff394bca))
