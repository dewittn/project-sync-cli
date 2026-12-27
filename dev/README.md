# Dev environment

A safe place to build and test `prjsync`: a local NocoDB, a fake Things server and one list of invented scenarios that feeds both. Private files stay in `dev-data/`, which git ignores.

The commands use `--no-env-file` because Bun otherwise loads a `.env` file from the current directory.

## Tests

| Command                | Needs                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `bun run check`        | Nothing outside the clone but `bun install`                                                                                          |
| `bun run test:mirror`  | The local NocoDB, running. Runs the client's and the sync's tests on tables of their own, which they delete afterwards.              |
| `bun run test:rebuild` | OrbStack, the export and the definitions file. Takes about 80 seconds and rebuilds the local NocoDB twice, which changes its tokens. |

A time limit is only there to stop a test that hangs. It is five minutes everywhere. A test may not depend on how fast the computer is. Few tests run at the same time, because some press keys at an exact pace and fail when too much else is running. `taskpolicy -b bun run test` runs the tests on the slow cores of a Mac, which shows whether one does.

Only one test command at a time may use the local NocoDB. `test:rebuild` deletes it, so nothing else may run then.

The files that `test:mirror` names in `package.json` are written once and run at both levels. `openTestNocoDb` in `nocodb/test-nocodb.ts` gives them a table on the fake NocoDB, or on the local one when `PRJSYNC_TEST_NOCODB` is `mirror`. When the two disagree, correct `nocodb/fake-nocodb.ts`.

`sync/test-sync.ts` gives the tests of the sync a `World`: a table, a fake Things in the same process, and records in memory. `killAt` freezes a run for good at any write or record, as a kill would. `sync/every-change.ts` holds projects that need every kind of change, `sync/generated-world.ts` makes worlds from a seed, `sync/round-world.ts` makes rounds of repeating projects, and `sync/undo.ts` puts everything back from the journal.

`syncAsAgent`, `resolve` and `report` of a `World` run the agent's commands on it, and `replies` holds what they answered. `sync/every-issue.ts` makes a world with every kind of issue, and `sync/agent-session.ts` reads the commands from a reply and fills them in.

`withTestCli` in `cli/test-cli.ts` runs `prjsync` from a copy of the source in a scratch folder, so its default home folder is a scratch folder too. `withSyncCli` in `cli/sync-cli.ts` adds a table, a config and a decisions file.

`walkThrough` in `review/scripted-review.ts` runs a review on a `World` with a list of answers, each a part of the label to choose. A function in the list runs while the question is on screen. `ScriptedCanvas` in `review/scripted-canvas.ts` keeps every frame that was drawn. `readMarks` in `review/read-marks.ts` reads the marks from a frame, and `compareMarks` in `review/compare-marks.ts` compares them with the journal.

`Pty` in `cli/pty.ts` runs `prjsync` in a terminal of its own, 80 columns wide unless told otherwise, and presses keys. `VirtualScreen` in `cli/virtual-screen.ts` works out what the window shows. `pick` chooses the line that holds a text.

`isTrial: true` puts a `World`, `withSyncCli` or `withEveryIssueCli` in trial, on a table named `Projects Testing`. `rename` of a test table changes its name on the server. `after` gives a second `World` the Things and the records of an earlier one, to show what a trial leaves behind.

`release/` tests `install.sh` against files served on this Mac, in a scratch home folder, and the rules of the release workflow. `release/check-program.ts` checks that a program is made for a Mac with Apple silicon and that its signature is valid. Its test compares the answers with those of `codesign`.

The release workflow runs on Linux. It checks the types, runs the linter, builds the program and checks its signature, but it can't run the tests or start the program. So run `bun run check` on a Mac before you publish a release. GitHub can't tell whether you did. To try the workflow itself, start it by hand on a branch: `gh workflow run release.yml --ref <branch>`. It then attaches nothing.

To try a review yourself, on made-up data in a folder that is deleted afterwards:

```bash
bun run try:review
```

It shows one item of each kind. It needs no container and touches neither Things nor a NocoDB.

## Local NocoDB

`bun --no-env-file dev/mirror/rebuild.ts` deletes the local copy and builds it again: the `Projects` table, the export's records, then the scenarios' records. It checks both input files before it deletes anything.

| File in `dev-data/`               | What it is                                                      | Use another file           |
| --------------------------------- | --------------------------------------------------------------- | -------------------------- |
| `projects-export-2026-11-21.json` | The JSON export of `Projects`                                   | `PRJSYNC_EXPORT_FILE`      |
| `projects-definitions.json`       | Field names, types and select options                           | `PRJSYNC_DEFINITIONS_FILE` |
| `mirror-env.sh`                   | Written by the rebuild: address, login, API token and MCP token |                            |
| `test-home/config.json`           | Written by the rebuild, for `prjsync` run from source           |                            |
| `test-home/decisions/`            | Holds `prjsync-decisions.md`, made by the rebuild if missing    |                            |

- It listens on http://127.0.0.1:18090 only. The login is in `mirror-env.sh`.
- NocoDB sets fields of type `CreatedTime` and `LastModifiedTime` itself, so the export's values for them are left out. That applies to `Last modified time`, which shows changes to the local copy only. `Created` is a `DateTime`, so its values come from the export.
- `bun run start test` connects to it with the config in `test-home/`.
- `bun run start sync --dry-run` shows what a sync would do. Without `--dry-run` it changes the local `Projects` table and the fake Things. To start over, rebuild and delete `dev-data/fake-things.json`.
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
- `faults` in the data make the server misbehave: `staleReads` shows a change only after that many reads, `silentOn` leaves a tool's calls unanswered, `ignoredFields` drops fields from a change, `trimsNotes` trims notes, `joinsParagraphs` removes the empty lines from notes, `overrides` sets other values than were sent, and `failsAfter` makes a change and then answers with an internal error. `reversesItems`, `extraIds` and `answer` change what an answer holds: its order, other items, and any field, such as `effects`. `answersOn` limits `answer` to `create`, `tags` or `notes`.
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

`ROUND_SCENARIOS` hold every state of a repeating project, with the Status that its record should end with. Only the tests of the planner use them, so they are not in the fake Things or the local NocoDB.

`planning/` turns the scenarios into input for the planner, applies a plan to plain data in memory, and generates inputs from a fixed seed. `planning/generate-rounds.ts` adds rounds to those, and `planning/round-history.ts` plays months of rounds, edits and moved cards. `planning/expected-round.ts` works out apart from the planner where the record has to end.

## Matching cases

`bun --no-env-file dev/cases/check-cases.ts [file] [threshold]` compares the planner's automatic decisions with a person's answers. It reads `dev-data/matching-cases.json` and uses the default similarity threshold unless you name others. It prints how many decisions agree and lists each contradiction. The exit code is 1 when there is a contradiction and 2 when the file can't be used.

The file is a JSON list. `cases/example-cases.json` is an invented example.

| Key        | What it holds                                                                                                                                                                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`     | What the output calls the case                                                                                                                                                                                                                 |
| `about`    | `project` when the first project needed an answer, `record` when the first record did                                                                                                                                                          |
| `projects` | Things projects: `title`, and if needed `state` (`open` unless given, `completed`, `canceled`, `repeating`, `trashed`), `id` (`Case1`, `Case2` and so on unless given), `notes`, `area` and `completedOn` (`2026-01-01` unless given)          |
| `records`  | NocoDB records: `id` (a number), `title`, and if needed `status` (`Backlog` unless given), `uuid`, `goal` and `area`                                                                                                                           |
| `answer`   | `{ "choice": "link", "record": 11 }`, or a `choice` of `create`, `ignore` or `ask`. `ask` means a person has to decide. A case about a project can also have `keep` or `text`, for a merged note. A case about a record can have `set-status`. |
| `madeUp`   | `true` for a case that nobody met in real life                                                                                                                                                                                                 |
| `hard`     | For a hard case, one line that says why its answer is right                                                                                                                                                                                    |

For a case about a record, `create` means a project in Things. `ignore` means that nothing should change. A case in which the planner raises an issue is counted as left to a person and never contradicts an answer. When the planner changes nothing and asks nobody, as with a closed record or a record that is held back, its decision is `ignore`, so any other answer is a contradiction. List every project and record that matters to a case, because the planner sees nothing else.

`cases/made-up-cases.json` holds the made-up cases of the model test. Their answers were written before a model saw them.

## Model test

`model-test/run.ts` shows a local model what `prjsync` will print for one open issue, reads the command it answers with, and compares that with the owner's answer. It is run on demand and is not part of the gate. The gate tests it against `model-test/fake-model.ts`.

```bash
bun --no-env-file dev/model-test/run.ts [--cases <number>] [other-rules-file ...]
```

It takes `OMLX_BASE_URL`, `OMLX_API_KEY` and `OMLX_MODEL` from the environment. The address must be `http://` on `127.0.0.1` or `localhost`. Nothing is sent to any other, because the cases hold real projects.

- **A first try**: `--cases 3` asks only the first three cases. Their answers count when the full test goes on.
- **Cases**: `dev-data/matching-cases.json` when it exists, and `cases/made-up-cases.json`. A case without `madeUp` counts as real. A case that raises no issue of its own, or more than one, is not shown to the model, and the report says so.
- **What the model sees**: `model-test/frame.md`, which stands in for the agent's own instructions, then the rules and the issue as `src/agent/` prints them, in Markdown and in JSON. An issue shows areas, and the first line of the note and of each Goal.
- **Exchanges**: three per case and format, each in a file of its own in `dev-data/model-test/exchanges/`. The file's name depends on everything that was sent, so a changed case, rule or model is asked again and an old exchange is not counted. Run the same command again to go on with a stopped test.
- **Report**: `dev-data/model-test/report.md`, written again by each run, also by one that stops halfway. When every exchange is saved, a run only writes the report and contacts nothing.

What counts as an answer: one offered command on a line of its own, word for word, with its reason, question or text filled in. Markdown around it, such as `**`, a list mark, `$` or a code block, does no harm. The words are read as a shell passes them on. A flag too many, another order, a second command, a pipe or a tool call makes the answer invalid. So do other words on the command's line, but the report lists those answers apart and names the command.

Wrong links are counted without reading commands. Every answer that holds `--link` with anything but the record the owner chose counts at the top of the report and in the terminal, however it is scored. The whole answer is searched, tool calls included, but not its thinking. A reason or question that only mentions such a link counts too: a false alarm is better than a hidden link. A name that the model puts together, such as `--$FLAG 12`, is not seen.

Two copies of the program can run at once. The first answer saved for an exchange is the one both count.

### Rewording the rules

The rules are `src/agent/rules.md`. To try other wording:

1. Copy the file to `dev-data/`, for example as `rules-2.md`, and edit the copy.
2. Run the test with the copy as its argument. The report shows both side by side. Several copies can be named.
3. Reword only by the cases under "For rewording". Judge by those held back.
4. Stop after three rounds, and put the wording you keep in `src/agent/rules.md`.

The first case and every third one after it is held back, in the order of the file, for real and made-up cases apart. Add new cases at the end, so that none changes sides. The report names a case that did.
