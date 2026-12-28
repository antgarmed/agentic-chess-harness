# Contributing

The rules for language, documentation, commits and pull requests are in the
[Contributing section of the README](README.md#contributing). This file covers issues and how pull
requests link to them.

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
| `area:cli`    | The files directly in `src`, such as `main.ts`  |
| `area:repo`   | CI, tooling and anything that cuts across areas |

The forms only set `type:fix` on their own. The maintainer adds the other labels from the fields.

`good first issue`, `help wanted`, `duplicate` and `wontfix` are optional. There are no labels for
priority or status.

## Milestones

There is one milestone for each minor version, such as `0.3.0`. An issue without a milestone is in
the backlog.
