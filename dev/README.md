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

| Command                                                               | What it does                                                                                                                                                           |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun --no-env-file dev/things/read-projects.ts`                       | Counts the real projects through the MCP server in Things 3.26 or later. It can call `FindItems` only. One full project goes to `dev-data/things-sample-project.json`. |
| `bun --no-env-file dev/things/write-fake-data.ts [file]`              | Writes the fake server's data, to `dev-data/fake-things.json` unless you name a file                                                                                   |
| `bun --no-env-file dev/things/fake-server.ts <data-file> [page-size]` | Runs the fake server over standard input and output. Changes are saved to the data file.                                                                               |

The fake server knows `FindItems`, with the filters `types`, `status`, `ids` and `cursor`, and `CreateOrUpdateItems`, which changes an existing project (`tags`, `add-tags`, `notes`, `append-notes`) or creates one (`title`, `notes`, `area-id`, `tags`, `when`). It refuses everything else.

In tests, `withFakeThings` in `things/test-support.ts` starts a server with its own copy of the data.

## Scenarios

`scenarios/scenarios.ts` holds every invented project and record. `SCENARIOS` have an expected result: `create project` means in Things, `create record` means in NocoDB. `THINGS_CASES` are projects without a record, for what the Things read has to handle. This repo is public, so don't put real projects in it.
