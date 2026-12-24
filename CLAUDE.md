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

Only a release build reaches `~/.prjsync`, a NocoDB that is not on this Mac, or
the real Things. Source, tests and an ordinary build use `dev-data/test-home/`
and the fake Things server. No flag, variable or config value changes that, and
no change may add one. A test may run a release build, but only a command that
does not open Things, so not `test`.

- `src/release.ts` decides which kind of program is running.
- `src/home/` is the only place that opens files. It refuses the real folder.
- `src/nocodb/nocodb.ts` is the only place that uses the network. It refuses
  other hosts.
- `src/things/server.ts` is the only place that starts a program. It starts the
  fake server unless this is a release build.
- The linter allows only the members of `process` and `import.meta` on its list.
  Others start programs or load code. Only `src/home/` may also use `process.on`,
  `off`, `exit`, and `kill` with the signal 0, for the lock of a run.
- The linter refuses `fetch`, `Bun`, other modules and the usual ways around an
  import elsewhere in `src/`. That catches honest mistakes, not code written to
  get past it, so read every change with this in mind.

The model test in `dev/model-test/` sends cases with real projects to a model.
`model-client.ts` is its only network code. It refuses any address but
`127.0.0.1` and `localhost`, ignores proxies and follows no redirect. Its key
follows the rule for the token: never shown, never saved. Don't start the test
against the real model unless the owner asks.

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

## Things

All access goes through the MCP server in Things 3.26. The Things database file
is never opened. `src/things/allowed-calls.ts` checks every call before it is
sent: `FindItems`, and `CreateOrUpdateItems` for the tags or the notes of one
project, or for one new project. All changes go through `#change` in
`src/things/project-writer.ts`.

- An answer leaves out fields that are false or empty, so a renamed field looks
  like an empty one. The read stops when no project at all has a title,
  notes, tags or an area. One project without a title gets an empty one.
- A write returns a failure instead of throwing it, so one failure doesn't stop
  the others. The failure holds `written`, as for NocoDB. Each write is confirmed
  by reading the project back.
- A new project is sent with an id of our own, and `assignedIDs` in the answer
  gives the real one. The order of an answer means nothing. An id that was there
  before the creation is never returned.
- When Things lists other changed items in `effects`, the result names them in
  `alsoChanged`. Every caller has to look at it.
- `dev/things/check-writes.ts` tries the writes on the real Things. Only the owner
  may allow that. See `dev/README.md`.
- When you break `src/things/server.ts` on purpose to test it, change the path of
  the real program first. The tests would write to the real Things otherwise.

## Planning

`makePlan` in `src/planning/make-plan.ts` decides what a sync should change. It
gets everything as data and returns a plan as plain data. A test refuses the
clock, the network, files and field names in that folder: only the mapping names
fields.

- Applying a plan and planning again must give nothing. The tests check this on
  generated inputs, so run them after any change to a rule.
- Titles are matched as they will be after the run. A record about to be renamed
  counts under its new name, or the next run would decide differently.
- A run may stop after any single write. Planning again must then end where the
  complete run ends, so a rule may not depend on what an earlier write of the
  same run changed. A similar title counts only between a project and a record
  that both have no partner. The same title always counts, and so do the same
  letters with other spaces, signs or accents. Those are never linked without a
  person.
- When several records carry one project's UUID, each candidate's `clears` lists
  the records that lose it when that candidate is chosen. The planner clears
  nothing itself.
- `src/planning/similarity.ts` scores titles. Numbers that differ make two
  projects. A question too many is cheap and a duplicate is not, so the
  threshold is 0.4. The table of cases in its test shows what falls where.
- Two settings are only in `config.json`: `similarityThreshold` (0.4) and
  `maxNewThingsProjects` (5).

## Layout

- `src/main.ts`: reads the arguments and starts a command
- `src/session.ts`: what every command goes through to get settings and the table
- `src/commands/`: `config`, `map`, `status`, `test`
- `src/settings/`: the config file, and flag, variable, file, default in that order
- `src/nocodb/`: the client
- `src/planning/`: decides what a sync should change
- `src/things/`: the Things adapter. `things.ts` is what other code uses
- `src/agent/`: an issue as the agent sees it, in Markdown and JSON, the commands
  it may answer with, and the rules in `rules.md`, which the owner edits
- `src/output/`: result, progress, warnings, errors and `prjsync.log`
- `src/prompts/`: questions in the terminal
- `dev/`: the local NocoDB, the fake NocoDB, the fake Things server, the
  scenarios and the model test. See `dev/README.md`.

## Rules

- No comments in code. The linter checks this.
- No outside packages. `@types/bun` is the only development dependency.
- Tests write only inside `withScratchDir`.
- This repo is public. Real projects, people and addresses stay in `dev-data/`.
