# Dev environment

A safe place to build and test `prjsync`: a local NocoDB, a fake Things server and one list of invented scenarios that feeds both. Private files stay in `dev-data/`, which git ignores.

The commands use `--no-env-file` because Bun otherwise loads a `.env` file from the current directory.

## Tests

| Command                | Needs                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `bun run check`        | Nothing outside the clone but `bun install`                                                                                          |
| `bun run test:mirror`  | The local NocoDB, running. Runs the client's tests on tables of its own, which it deletes afterwards.                                |
| `bun run test:rebuild` | OrbStack, the export and the definitions file. Takes about 80 seconds and rebuilds the local NocoDB twice, which changes its tokens. |

Only one process at a time may use the local NocoDB for tests.

`src/nocodb/table.test.ts` and `nocodb/behaviour.test.ts` are written once and run at both levels. `openTestNocoDb` in `nocodb/test-nocodb.ts` gives them a table on the fake NocoDB, or on the local one when `PRJSYNC_TEST_NOCODB` is `mirror`. When the two disagree, correct `nocodb/fake-nocodb.ts`.

`withTestCli` in `cli/test-cli.ts` runs `prjsync` from a copy of the source in a scratch folder, so its default home folder is a scratch folder too.

## Local NocoDB

`bun --no-env-file dev/mirror/rebuild.ts` deletes the local copy and builds it again: the `Projects` table, the export's records, then the scenarios' records. It checks both input files before it deletes anything.

| File in `dev-data/`               | What it is                                                      | Use another file           |
| --------------------------------- | --------------------------------------------------------------- | -------------------------- |
| `projects-export-2026-11-21.json` | The JSON export of `Projects`                                   | `PRJSYNC_EXPORT_FILE`      |
| `projects-definitions.json`       | Field names, types and select options                           | `PRJSYNC_DEFINITIONS_FILE` |
| `mirror-env.sh`                   | Written by the rebuild: address, login, API token and MCP token |                            |
| `test-home/config.json`           | Written by the rebuild, for `prjsync` run from source           |                            |

- It listens on http://127.0.0.1:18090 only. The login is in `mirror-env.sh`.
- NocoDB sets fields of type `CreatedTime` and `LastModifiedTime` itself, so the export's values for them are left out. That applies to `Last modified time`, which shows changes to the local copy only. `Created` is a `DateTime`, so its values come from the export.
- `bun run start test` connects to it with the config in `test-home/`.
- To stop it: `docker --context orbstack compose --file dev/mirror/compose.yaml stop`. Use `up --detach` in place of `stop` to start it again.

## NocoDB's MCP server

`.mcp.json` connects this project to the local copy as `nocodb-local`. Its id and token change with every rebuild, so load them before you start Claude Code, and start it again after a rebuild:

```bash
source dev-data/mirror-env.sh
claude
```

## Table definitions

`bun --no-env-file dev/production/read-definitions.ts [file]` reads the definitions of one table and saves them in the format the rebuild uses, in `dev-data/projects-definitions.json` unless you name a file. It needs `PRJSYNC_READ_URL`, `PRJSYNC_READ_TOKEN` and `PRJSYNC_READ_TABLE_ID`.

It can't write to a server. Its only network call is in `production/get-table.ts`, which always sends a GET without a body to the table definition's address. It refuses every redirect, ignores proxy settings, and sends the token over `https://` only, except to this Mac. The result is saved with a call that writes to this disk only, so an `s3://` target fails.

A test guards this against honest mistakes in later edits. It fails when the script or a file it imports uses a module or global that isn't on its short lists, or when the one `fetch` call changes shape. It doesn't stop code written to get around it, so read every change to these files.

## Things

Anything run from source uses the fake Things server. Its data is in `dev-data/fake-things.json`. Without that file it starts with the scenarios' projects, and it writes the file at the first change. Delete the file to start over.

| Command                                                                               | What it does                                                                           |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `bun run start test`                                                                  | Counts the open projects in the fake Things, after it tests the local NocoDB           |
| `bun --no-env-file dev/things/write-fake-data.ts [file]`                              | Writes the scenarios' projects to `dev-data/fake-things.json`, or to the file you name |
| `bun --no-env-file dev/things/fake-server.ts <data-file> [page-size] [received-file]` | Runs the fake server by hand. It adds every line it gets to the received file.         |

The fake server knows `FindItems`, with the filters `types`, `status`, `ids` and `cursor`, and `CreateOrUpdateItems`, which changes an existing project (`tags`, `add-tags`, `notes`, `append-notes`) or creates one (`title`, `notes`, `area-id`, `tags`, `when`). It refuses everything else.

In tests:

- `withFakeThings` in `things/test-support.ts` gives the adapter on a server with its own copy of the data, and shows which calls the server received.
- `faults` in the data make the server misbehave: `staleReads` shows a change only after that many reads, `silentOn` leaves a tool's calls unanswered, `ignoredFields` drops fields from a change, `trimsNotes` trims notes, `overrides` sets other values than were sent, and `failsAfter` makes a change and then answers with an internal error. `reversesItems`, `extraIds` and `answer` change what an answer holds: its order, other items, and any field, such as `effects`. `answersOn` limits `answer` to `create`, `tags` or `notes`.
- `withFakeServer` gives a session that skips the check of allowed calls, to test the fake server itself. A release build always checks.
- `things/scripted-server.ts` gives fixed answers, for everything a broken server can do.

### Check of the real writes

`things/check-writes.ts` creates one project with the title you give, in Someday, changes its status tag twice, writes a long note, and prints how each text came back and how long each change took to show. It needs the tags `Backlog`, `On Deck` and `2) Stones`, and stops when a project with the title exists. It changes no other project, and stops after a creation it can't confirm. `prjsync` can't delete, so delete the project in Things afterwards.

```bash
bun --no-env-file dev/things/check-writes.ts "<title>" [area]
```

That uses the fake server. The next one changes the REAL Things, so the owner has to agree first:

```bash
bun run build:things-check
dist/release/check-things-writes "<title>" [area]
```

## Scenarios

`scenarios/scenarios.ts` holds every invented project and record. `SCENARIOS` have an expected result: `create project` means in Things, `create record` means in NocoDB. `THINGS_CASES` are projects without a record, for what the Things read has to handle. This repo is public, so don't put real projects in it.

A scenario's `alsoRaises` names the kinds of issue that come with its result. The exact match raises `notes_merged`, because its note and Goal hold different text that was never synced.

`planning/` turns the scenarios into input for the planner, applies a plan to plain data in memory, and generates inputs from a fixed seed.

## Matching cases

`bun --no-env-file dev/cases/check-cases.ts [file] [threshold]` compares the planner's automatic decisions with a person's answers. It reads `dev-data/matching-cases.json` and uses the default similarity threshold unless you name others. It prints how many decisions agree and lists each contradiction. The exit code is 1 when there is a contradiction and 2 when the file can't be used.

The file is a JSON list. `cases/example-cases.json` is an invented example.

| Key        | What it holds                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`     | What the output calls the case                                                                                                                                            |
| `about`    | `project` when the first project needed an answer, `record` when the first record did                                                                                     |
| `projects` | Things projects: `title`, and if needed `state` (`open` unless given, `completed`, `canceled`, `repeating`, `trashed`) and `id` (`Case1`, `Case2` and so on unless given) |
| `records`  | NocoDB records: `id` (a number), `title`, and if needed `status` (`Backlog` unless given) and `uuid`                                                                      |
| `answer`   | `{ "choice": "link", "record": 11 }`, or a `choice` of `create`, `ignore` or `ask`. `ask` means a person has to decide.                                                   |

For a case about a record, `create` means a project in Things. `ignore` means that nothing should change. A case in which the planner raises an issue is counted as left to a person and never contradicts an answer. When the planner changes nothing and asks nobody, as with a closed record or a record that is held back, its decision is `ignore`, so any other answer is a contradiction. List every project and record that matters to a case, because the planner sees nothing else.
