# How prjsync works

`prjsync` compares the projects in Things 3 with the records of one table in NocoDB, and brings the two together. This page covers installing it, setting it up, its commands and settings, and what it can't do.

- [What a sync does](#what-a-sync-does)
- [Install](#install)
- [Set up a new machine](#set-up-a-new-machine)
- [The trial](#the-trial)
- [Two modes](#two-modes)
- [Commands](#commands)
- [Settings](#settings)
- [The decisions file](#the-decisions-file)
- [What is stored where](#what-is-stored-where)
- [Why source never reaches real data](#why-source-never-reaches-real-data)
- [Known limits](#known-limits)
- [Work on the code](#work-on-the-code)

## What a sync does

Each project in Things has one record in the table. The record holds the project's UUID, which is the ID that Things gives it. That is how the two find each other again after a rename.

| What        | Direction                                                              |
| ----------- | ---------------------------------------------------------------------- |
| Title, UUID | From Things to NocoDB                                                  |
| Area        | From Things to NocoDB                                                  |
| Status      | From NocoDB to Things, where it becomes a tag                          |
| Note        | Both ways. In NocoDB it is a text field, called the Goal on this page. |

- A project without a record is linked to the record with the same title, or gets a new one.
- An active record without a project gets a project in Things. One sync creates at most five. When there are more, it creates none and says so.
- When only one of the note and the Goal was edited, the edit goes to the other side. When both were edited, the two texts are merged, the note first, and the merge waits for someone to look at it.
- A record whose Status starts with `Completed`, `Canceled` or `On Hold` is closed. Its name and Goal stay as they are.
- A repeating project has one record for all its rounds. See [Repeating projects](#repeating-projects).

`prjsync` never guesses. When two titles are only similar, two projects have the same title, or a write fails, it leaves the project alone and lists it as an open issue. A sync asks nothing in the middle. The issues are settled afterwards, in one of [two modes](#two-modes).

### Repeating projects

Things makes a new project for every round of a repeating one. In the table they share one record, which goes with the latest round.

- **A new round begins:** a completed or canceled record goes back to `On Deck`, and any other Status stays. The note of the new round replaces the Goal, or is merged with it when you had edited the Goal.
- **A round is completed:** the record gets `Completed: <year>`, whatever its Status was. This happens once, so a card you move afterwards stays where you put it.
- **A round is canceled:** `prjsync` tells you and changes nothing.
- **The latest round is deleted:** the record goes back to the round before, with the Status it had, unless you moved the card.
- **You ignore a round:** all later rounds are ignored too. A line in the decisions file with the id of the repeating project itself does the same.

`prjsync` asks only when it can't know something, for example when two records have the title, or when a sync was stopped while it closed a record and the card has moved since.

## Install

You need a Mac with Apple silicon, and Things 3.26 or later with its AI connections turned on. `prjsync` reads and changes Things only through that connection.

```bash
curl -fsSL https://github.com/dewittn/project-sync-cli/releases/latest/download/install.sh | bash
```

This puts `prjsync` in `~/.local/bin`, in your own folder, so it needs no administrator password. It checks the SHA-256 of the download first, and replaces nothing when that is wrong. When `~/.local/bin` is not in your `PATH`, it prints the line to add. Run it again to update.

The program is not notarized, which means that Apple has not checked it. The SHA-256 shows that the download arrived undamaged. It does not show who made it. To avoid trusting the download, build the program from source:

```bash
git clone https://github.com/dewittn/project-sync-cli.git
cd project-sync-cli
bun install --frozen-lockfile
bun run check
bun run build:release
```

That needs Bun 1.5 and makes `dist/release/prjsync`, which uses real data.

## Set up a new machine

A new installation is in [trial](#the-trial). It writes only to a table named `Projects Testing` and changes nothing in Things until you turn the trial off.

1. Make a table named `Projects Testing` in NocoDB, for example a copy of your real one. It needs a text field for the title, a text field for the UUID, and a single-select field for the status with the option `Potential Projects`, which every new record starts at. Fields for the note and the area are optional.

2. Make an API token in NocoDB, then save the connection. `prjsync` asks for the address, the token, the name of the base and the ID of the table. The ID starts with `m`.

   ```bash
   prjsync config --set
   ```

3. Choose which field holds what. `--auto` knows the common names, such as `Project Name`, `Things UUID`, `Goal`, `Area` and `Status`. For other names use `prjsync map`, which asks.

   ```bash
   prjsync map --auto
   ```

4. Name a folder for your decisions. It has to exist.

   ```bash
   prjsync config --decisions-folder ~/Documents/prjsync
   ```

5. Check both connections. This only reads. The example is from a test setup, so it names a server on the same Mac and a fake Things.

   ```bash
   prjsync test
   ```

   ```
   Connected to http://127.0.0.1:18090
   Table "Projects Testing": 6 fields, 4 records
   The fake Things server: 9 open projects
   ```

6. Make a tag in Things for each status the table has, with the same name. Things refuses a tag that doesn't exist. A trial can't show that one is missing, because it sends no tags.

7. See what a sync would do, then do it.

   ```bash
   prjsync sync --dry-run
   prjsync sync
   ```

## The trial

While the trial is on, `prjsync` can't reach your real data:

- It asks the server for the name of the table before it writes, and stops unless that name is exactly `Projects Testing`.
- It changes nothing in Things. The summary, the replies to an agent and the report list what would have changed.
- It keeps its records in `~/.prjsync/trial/` and its decisions in `prjsync-trial-decisions.md`. Nothing in them is used once the trial is off. Issues of a trial are numbered `t1`, `t2` and so on, and real ones `i1`, `i2`.

The summary of a sync in a trial has a part like this, here with made-up projects:

```
Would have changed in Things, but the trial is on: 7
  "Soup | stew, and \"other\" broths": the tags, from none to "Potential Projects"
  "Fold a thousand paper cranes": the tags, from none to "Potential Projects"
  "Plan the kite festival": the tags, from none to "Potential Projects"
  "Learn to juggle": the tags, from none to "Potential Projects"
  "Map the old orchard": the tags, from "2) Stones", "Backlog" to "Potential Projects"
  "Build a cedar birdhouse": the note, to "Six boards and a tin roof. Six boards."
  "Design a paper lantern": a new project
```

The same changes are listed at every sync, because Things never gets them.

A trial also merges more often than a real sync. Things never gets the merged text, so the note and the Goal stay different. When you edit the note after a merge, the whole note is added to the Goal once more. A note that gets a line each week then appears in the Goal again and again. Outside a trial both sides hold the merged text, and only your edit is copied.

To move to the real table, name it and turn the trial off:

```bash
prjsync config --table-id <id of the real table> --trial off
prjsync sync --dry-run
```

`prjsync` says what that means and asks once. With the trial off it refuses the table `Projects Testing`, whose records would otherwise become projects in Things. `prjsync config --trial on` goes back. No other option and no variable can turn the trial off, and an agent can't do it. `prjsync config --reset` removes every setting, so a release is in trial again afterwards.

## Two modes

**For a person.** `prjsync sync` prints a summary. When something is left open, it asks whether to go through it now. `prjsync review` does the same later.

The review is a list of what is open. The arrows or a number move the pointer, and Return opens a question. Under its choices both sides are shown, and as you move from choice to choice, what that choice would change is marked: `-` for a value that is replaced, `+` for the new one. Nothing is written until you press Return on a choice. Each answer is saved when you give it. When a text doesn't fit, Space shows all of it, or Tab where you type. Esc goes back, and `q` ends the review with a summary of what was done.

**For an agent.** `prjsync sync --agent` replies with rules, the first open issue and the exact commands that can settle it. The agent runs one of them, a `prjsync resolve` command, and gets the next issue. When it isn't sure, it defers the issue with a question, and that question comes first in your next review. At the end it gets the report.

```
## Issue t1 (1 of 3): ambiguous_match
Things project: "Sort the seed box"
Area: Personal
2 open projects have this title, and one record matches.
Other open projects:
- "Sort the seed box"
Candidate records:
- 3 "Sort the seed box" · Potential Projects · area Personal · score 1 · the same title

## Run exactly one of these
prjsync resolve t1 --agent --link 3 --reason "<why>"
prjsync resolve t1 --agent --defer "<your question for the owner>"
```

An agent may use only `sync`, `resolve`, `report` and `status`, and can't name another table, address, token or home folder with an option. `PRJSYNC_AGENT=1` turns the mode on for every command.

The variables in [Settings](#settings) still count in this mode. Don't set `PRJSYNC_TABLE_ID`, `PRJSYNC_NOCODB_URL`, `PRJSYNC_NOCODB_TOKEN` or `PRJSYNC_HOME` where an agent runs, or it works with those instead of your saved settings.

## Commands

| Command            | What it does                                                          |
| ------------------ | --------------------------------------------------------------------- |
| `prjsync config`   | Shows or changes the settings                                         |
| `prjsync map`      | Chooses which Things property goes to which field                     |
| `prjsync test`     | Reads the table and Things once, to test both connections             |
| `prjsync status`   | Shows the settings and the last sync. `--detailed` also reads the table |
| `prjsync sync`     | Syncs. `--dry-run` only shows what it would do                        |
| `prjsync review`   | Goes through what is open, for a person                               |
| `prjsync resolve`  | Settles one open issue, for an agent or a script                      |
| `prjsync report`   | Shows what the latest session did and decided                         |

`prjsync <command> --help` lists the options of each. `sync --uuid <uuid>` syncs one project, and `sync --no-status-sync` leaves the tags in Things alone.

A command ends with the exit code 0, or 1 when it failed. The error says how many changes were made before that.

A sync in which single changes failed ends with 0 too, because the rest was done. The report lists them. This prints one line for each failed change that is still open, also when an agent has left it for you with a question:

```bash
prjsync report --json | jq -r '.report.sections[] | select(.heading == "Could not be written" or .heading == "Waiting for you") | .items[].text | select(contains("write_failed: "))'
```

Don't cut the output of `prjsync`, for example with `head`. The sync still finishes, but `prjsync` can't tell how much of its answer was read, and takes a cut one for read. An agent then misses its instructions. Only when nothing could be handed over is the result in `prjsync.log`.

## Settings

A value is taken from the first place that has it: an option of the command, a variable, then `~/.prjsync/config.json`.

| Setting                 | Save it with                                 | For one command    | Variable               |
| ----------------------- | -------------------------------------------- | ------------------ | ---------------------- |
| NocoDB address          | `config --nocodb-url <url>`                  | `--nocodb-url`     | `PRJSYNC_NOCODB_URL`   |
| NocoDB token            | `config --set`                               | `--nocodb-token`   | `PRJSYNC_NOCODB_TOKEN` |
| Table ID                | `config --table-id <id>`                     | `--table-id`       | `PRJSYNC_TABLE_ID`     |
| Home folder             | none                                         | `--home <folder>`  | `PRJSYNC_HOME`         |
| Base name, only shown   | `config --base-name <name>`                  | none               | none                   |
| Decisions folder        | `config --decisions-folder <folder>`         | none               | none                   |
| Trial, on in a release  | `config --trial on` or `--trial off`         | none               | none                   |
| Field mappings          | `map --add "<field>:<property>"`             | none               | none                   |
| `similarityThreshold`   | Edit `config.json`. 0.4 unless set           | none               | none                   |
| `maxNewThingsProjects`  | Edit `config.json`. 5 unless set             | none               | none                   |
| `newRoundStatus`        | Edit `config.json`. `On Deck` unless set     | none               | none                   |

`similarityThreshold` is how alike two titles have to be before `prjsync` asks about them, above 0 and up to 1. A mapping looks like `prjsync map --add "Goal:notes"`. The properties are `title`, `id`, `notes`, `area` and `status`.

`newRoundStatus` is the Status that a completed or canceled record gets when a new round of its repeating project begins. The table needs an option and Things a tag with that name. Without the option the record stays as it is, and `prjsync` asks you to add it.

## The decisions file

`prjsync-decisions.md` is in the decisions folder and holds what should be ignored or left for later. You can edit it, and `prjsync` adds lines when you or an agent settle an issue. It leaves every other line as it is.

```markdown
## Ignored projects

- Ab3dEfGhJkLmNoPqRsTuVw | A list, not a project

## Ignored records

- 27 | Kept for reference

## Deferred issues

## Reviewed merges
```

Each line is an ID, a `|` and a note. A line that starts with `>` is a comment. Any other line that means nothing stops the sync, so a typing mistake can't be missed.

## What is stored where

| Place                                     | What it holds                                                                            |
| ----------------------------------------- | ---------------------------------------------------------------------------------------- |
| `~/.prjsync/config.json`                  | The settings, with the token in plain text                                               |
| `~/.prjsync/journal.jsonl`                | Every change, with the old value, saved before the change is made                        |
| `~/.prjsync/merges.jsonl`                 | Both texts of every merge                                                                |
| `~/.prjsync/synced-texts.jsonl`           | The note and the Goal as they were after the last sync                                   |
| `~/.prjsync/runs.jsonl`, `issues.jsonl`, `issue-ids.jsonl` | What each run did, and the issues it left                               |
| `~/.prjsync/trial/`                       | The same records for the trial, from `journal.jsonl` to `issue-ids.jsonl`                |
| `~/.prjsync/prjsync.log`                  | Errors, warnings, and the result of a sync that nobody could read                        |
| `~/.prjsync/sync.lock`                    | Keeps two syncs from running at once                                                     |
| The decisions folder                      | `prjsync-decisions.md` and `prjsync-trial-decisions.md`                                  |

Only your user account can read the files in `~/.prjsync`. They hold notes and Goals in plain text. The records only grow, and there is no command to undo a sync. The journal has the old values if you need one back.

When a sync is stopped, by Ctrl-C or a crash, run it again. It reads the journal and finishes what was begun.

## Why source never reaches real data

The kind of program is fixed when it is built. Only a release build uses `~/.prjsync`, the real Things, and a NocoDB on another computer. Everything run from source, and an ordinary build, uses a folder in the checkout, a fake Things and a NocoDB on the same Mac. No option, variable or setting changes that, so a mistake during development can't reach your projects.

`prjsync status` shows which kind is running, in the line that starts with `Data:`.

## Known limits

- **Always sync a table from the same Mac.** What was synced last is remembered only there. A second Mac can overwrite an edit or make a project twice. It can also set the Status of a completed round once more, and this isn't always announced.
- **Two home folders can sync the same table at the same time.** The lock is in the home folder. Use one.
- **An edit that is taken back can be missed.** This happens when a text was written but `prjsync` was stopped before it learned that, and you then put exactly the old text back. The next sync takes your side for the unedited one.
- **It can't delete.** A project or record that is gone on one side stays on the other, and the summary names it.
- **It runs only on Macs with Apple silicon.**

## Work on the code

You need Bun 1.5. Nothing else has to be installed or running.

```bash
git clone https://github.com/dewittn/project-sync-cli.git
cd project-sync-cli
bun install
bun run check
bun run try:review
```

`bun run check` runs the type check, the linter and the tests. `bun run try:review` starts a review on made-up projects, in a folder that is deleted afterwards. It is the quickest way to see the tool, because it needs no Things and no NocoDB.

[`dev/README.md`](../dev/README.md) describes the test environment, and [`CLAUDE.md`](../CLAUDE.md) the rules for changes.
