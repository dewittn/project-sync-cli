# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with
code in this repository.

## Project Overview

prjsync - A Bun and TypeScript CLI that will synchronize projects from Things 3
(macOS task manager) to a NocoDB table. It is being rebuilt: there is no `sync`
command yet, and `README.md`, `docs/` and the release workflow still describe
the old Deno version.

## The gate

`bun run check` runs the type check, the linter and the tests. Run it after
every change. It needs Bun 1.5 and `bun install`, and nothing else: no
container, token or export file.

## Commands

| Command                 | What it does                                                          |
| ----------------------- | --------------------------------------------------------------------- |
| `bun run check`         | The gate                                                              |
| `bun run typecheck`     | Only the type check                                                   |
| `bun run lint`          | Only the linter                                                       |
| `bun run test`          | Only the tests                                                        |
| `bun run test:mirror`   | The NocoDB client's tests against the local NocoDB (`dev/README.md`)  |
| `bun run test:rebuild`  | The rebuild's tests. Rebuilds the local NocoDB twice, in 80 seconds   |
| `bun run fmt`           | Formats `src/`, `dev/` and `lint/`                                    |
| `bun run start test`    | Runs `prjsync test` from source. Any command and options can follow   |
| `bun run build`         | Makes `dist/prjsync`, which uses test data only                       |
| `bun run build:release` | Makes `dist/release/prjsync`, which uses REAL data. Never run it here |

`bun check` without `run` also starts the whole gate.

## Test data and real data

Only a release build reaches `~/.prjsync` or a NocoDB that is not on this Mac.
Source, tests and an ordinary build use `dev-data/test-home/`. No flag, variable
or config value changes that, and no change may add one.

- `src/release.ts` decides which kind of program is running.
- `src/home/` is the only place that opens files. It refuses the real folder.
- `src/nocodb/nocodb.ts` is the only place that uses the network. It refuses
  other hosts.
- The linter refuses `fetch`, `Bun`, other modules and the usual ways around an
  import elsewhere in `src/`. That catches honest mistakes, not code written to
  get past it, so read every change with this in mind.

## The token

The server can echo the token, so its messages never reach the screen or the
log. Errors hold the request, the status and the names of our own fields. Three
kinds of server text may be shown: an error code, a record's key, and the names
in the table's definition. Each is refused when it shares four characters in a
row with the token. An answer that repeats the whole token is not used at all.

The address, the base name and the table ID are refused when they share eight
characters in a row with the token, because `status` and the log show them.

`Token.reveal()` is for the request header and the config file only.

## Writes

Every failed write says whether it happened: `written` in the error and the log
is `no`, `maybe` or `yes`. Never repeat a create on `maybe` or `yes` without
looking for the record first. An error without `written` is a mistake in
prjsync: treat it as `maybe`.

## Layout

- `src/main.ts`: reads the arguments and starts a command
- `src/session.ts`: what every command goes through to get settings and the table
- `src/commands/`: `config`, `map`, `status`, `test`
- `src/settings/`: the config file, and flag, variable, file, default in that order
- `src/nocodb/`: the client
- `src/output/`: result, progress, warnings, errors and `prjsync.log`
- `src/prompts/`: questions in the terminal
- `dev/`: the local NocoDB, the fake NocoDB, the fake Things server and the
  scenarios. See `dev/README.md`.

## Rules

- No comments in code. The linter checks this.
- No outside packages. `@types/bun` is the only development dependency.
- Tests write only inside `withScratchDir`.
- This repo is public. Real projects, people and addresses stay in `dev-data/`.
