# Contributing

Code, documentation, commit messages, issues and pull requests are written in English. The commands
to build, test and check the code are in the [README](README.md#development).

## Code documentation

Everything exported, and its public methods and properties, has a [TSDoc](https://tsdoc.org) comment.
`bun lint` fails when one is missing on a function, class, interface, type or method of a class or
interface. It can't check constants or properties, so review those by hand.
Write what the signature cannot say: the contract, the invariants, what throws, how cancellation
behaves and why something is not done the obvious way. Don't repeat types or names, so no
`{type}` annotations.

## Commits

Pull requests are squash merged, so the pull request title becomes the commit on `main`. The title
must follow [Conventional Commits](https://www.conventionalcommits.org), and CI checks it. Keep each
pull request small and about one thing.

Don't include links to AI coding sessions in commits or pull requests. CI fails on Claude ones.

## Pull requests

Every pull request has an associated issue. Open the issue first if there is none, and write
`Closes #N` in the pull request description, so merging closes it. When one issue takes several pull
requests, write `Part of #N` in all but the last one.

The release pull requests that release-please opens and the updates that Dependabot opens are the only
exceptions.

## Writing an issue

Use the Bug or Task form. The title is one plain sentence, with no `fix:` or `feat:` prefix, because
the type is a label. Each issue must make sense on its own to someone new to the project.

An issue created through the API skips the forms. Use their fields as `###` headings and set the
labels and the milestone yourself.

## Labels

Every issue has:

- Exactly one type, the same as in [Conventional Commits](https://www.conventionalcommits.org):
  `type:feat`, `type:fix`, `type:refactor`, `type:test`, `type:docs`, `type:ci` or `type:chore`.
- One or more areas:

| Label         | Covers                                          |
| ------------- | ----------------------------------------------- |
| `area:core`   | `src/core`                                      |
| `area:llm`    | `src/llm`                                       |
| `area:config` | `src/config`                                    |
| `area:auth`   | `src/auth`                                      |
| `area:record` | `src/record`                                    |
| `area:tui`    | `src/tui`                                       |
| `area:uci`    | `src/uci`                                       |
| `area:cli`    | The files directly in `src`, such as `main.ts`  |
| `area:repo`   | CI, tooling and anything that cuts across areas |

The forms only set `type:fix` on their own. The maintainer adds the other labels from the fields.

`good first issue`, `help wanted`, `duplicate` and `wontfix` are optional. There are no labels for
priority or status.

## Milestones

There is one milestone for each minor version, such as `0.3.0`. An issue without a milestone is in
the backlog.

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

## Security scan

CI scans dependencies and files with [Trivy](https://trivy.dev) on every pull request, on `main` and
once a week, and fails on high or critical findings. To run the same scan locally:

```sh
trivy fs --scanners vuln,secret --severity HIGH,CRITICAL --include-dev-deps --exit-code 1 .
```
