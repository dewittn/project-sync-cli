# CLAUDE.md

Guidance for Claude Code (claude.ai/code) in this repository.

## Project Overview

prjsync - A Bun and TypeScript CLI that synchronizes projects between Things 3
(macOS task manager) and a NocoDB table. `docs/README.md` describes how it
works for the people who use it. Keep it right when a command or setting changes.

## The gate

`bun run check` runs `typecheck`, `lint` and `test`. Run it after
every change. It needs Bun 1.5 and `bun install`, and nothing else: no
container, token or export file.

## Commands

| Command                 | What it does                                                          |
| ----------------------- | --------------------------------------------------------------------- |
| `bun run check`         | The gate                                                              |
| `bun run test:mirror`   | The client's and the sync's tests on the local NocoDB (`dev/README.md`) |
| `bun run test:rebuild`  | The rebuild's tests. Rebuilds the local NocoDB twice, in 80 seconds   |
| `bun run try:review`    | A review on made-up data, for a person at a terminal                  |
| `bun run fmt`           | Formats `src/`, `dev/` and `lint/`                                    |
| `bun run start test`    | Runs `prjsync test` from source. Any command and options can follow   |
| `bun run build`         | Makes `dist/prjsync`, which uses test data only                       |
| `bun run build:release` | Makes `dist/release/prjsync`, which uses REAL data. Never run it here |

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
  fake server unless this is a release build. The server has a process group of
  its own, or Ctrl-C would end it in the middle of a change.
- The linter allows only the members of `process` and `import.meta` on its list.
  Others start programs or load code. Only `src/home/` may also use `process.on`,
  `off`, `exit`, and `kill` with the signal 0, for the lock of a run.
- The linter refuses `fetch`, `Bun`, other modules and the usual ways around an
  import elsewhere in `src/`. That catches honest mistakes, not code written to
  get past it, so read every change with this in mind.

The model test in `dev/model-test/` sends cases with real projects to a model on
this Mac only. Its key is never shown or saved. Don't start it against the real
model unless the owner asks.

## The trial

A release is in trial until `prjsync config --trial off`. `Settings.isTrial`
decides it, and no flag or variable may change it for one run.

- `checkTable` in `src/trial.ts` stops a run on a table that isn't named
  `Projects Testing`, and `Table.#write` checks again before the first write. The
  name comes from the server, never from the config.
- `ProjectWriter.#change` refuses every change to Things, but none should get that
  far. `allowedTasks` in `src/sync/tasks.ts` moves the steps for Things to
  `leftOut`. Every new way to make a task has to go through it.
- A step left out is neither done nor failed. The journal has it as `left out`,
  which only the report reads. The pair then remembers the note as the last text
  of both sides, so the next trial lists it again instead of merging again.
- Records are in `trial/`, decisions in `prjsync-trial-decisions.md`, and issue
  ids start with `t`. Nothing of a trial may be read outside it.
- No text may say that Things was changed or will be. The two `trial.test.ts`
  check all of this.

## A release

Run the gate on a Mac first, on the commit that gets the tag. The workflow doesn't
run the tests, and nothing on GitHub shows whether somebody did.

Publishing a GitHub release runs `.github/workflows/release.yml`. Its tag is `v`
and the version in `package.json`. The workflow builds the program for the Mac on
Linux, because GitHub's Macs are often not available. It can't start the program,
so `dev/release/check-program.ts` checks the signature: macOS kills a program
without a valid one. Run the workflow by hand on `main` before you publish. It
then attaches nothing.

`dev/release/` tests the workflow's rules and `install.sh`. Pin an outside action
to a full commit hash, with its version in the step's name.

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

Every change to Things goes through `#change` in `src/things/project-writer.ts`,
every change to NocoDB through `#write` in `src/nocodb/table.ts`. A test counts
them.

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

- A round has `repeating-id`. The read needs its `creation-date` too, and stops
  when either has the wrong type.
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

## Repeating projects

Things makes a new project, a round, for each repeat. `src/planning/rounds.ts`
knows the rounds by `repeating-id`, never by title, and all of them share one
record. It belongs to the latest round that is not in the Trash, open or closed.
`round-changes.ts` decides what that round does to it, in one write.

- A record that carries the UUID of any round carries the latest one's. Compare
  with `Rounds.keyOf` or `sameProjectIn`, not by the UUIDs.
- The end of a round is written once for each completion, which is known by the
  round and its `closedAt`. The change in `journal.jsonl` holds `round` before the
  write, and a `round` line keeps what a sync saw without writing. The line
  about an end says that it may be a repeat only when nothing is remembered about
  the round, or an unclear end. A card that moved is no reason: that is normal.
- A write without a clear answer proves nothing. With the old Status the end is
  written again. With one that is neither old nor new, `findEnd` says `unknown` and
  the question for a completed project is raised.
- `Rounds.goBack` undoes the journal's changes for a record whose round is gone,
  until it reaches a round that exists. It stops giving back the Status at the
  first change whose Status the record no longer had.
- A Goal is replaced only when a round of the same repeating project had the
  record, that round is in this read with a note, and the Goal is that note or what
  the last sync left on both sides. Otherwise the two are merged as usual.
- `foreseeLink` tells a question what a link would change. It uses `decideRound`,
  so the question and the write can't differ.
- The agent can't ignore a completed round: that would ignore all later ones.
- A merge question ends for good when its record leaves that round.
- Correcting the missing option writes the whole new round, not the Status alone.
- When a record moves, older texts remembered for it and that project don't count.
- An ignored round widens the ignore list to all its rounds, in `readRounds`.
  Rounds that are gone from Things are known from the journal.
- Without a round in Things no key, line or text about rounds may appear.
- `newRoundStatus` is only in `config.json`.
- After a change here, `any-rounds.test.ts` in both folders,
  `round-histories.test.ts`, `round-ends.test.ts` and `killed-round.test.ts`
  matter most.

## A sync

`src/sync/engine.ts` reads both sides, finishes what an earlier run left,
makes the plan and carries it out project by project. It decides nothing about
matching. These rules keep it safe to kill and to repeat:

- `journal.jsonl` has the old values on disk before a change is sent, and the id
  of a new record or project as soon as it is known.
- Both texts of a merge are in `merges.jsonl` before its first write.
- `src/sync/recovery.ts` links what was created and finishes half a merge before
  the plan is made.
- After a creation in Things without a clear answer, every project created since
  that no record carries and the journal doesn't know may be the one. The run
  lists them, and links and creates nothing for them. It never compares contents.
  The planner may link the one with exactly the record's title, but only when no
  other project is in doubt: the owner may have renamed ours and made another
  with its old title. A UUID in the record settles it. So does ignoring the
  record or the projects, which is only right when none of them is ours.
- A record is read again before it is changed. If a mapped field differs from
  what was planned, nothing is written.
- The run remembers the note and the Goal of a pair apart, each as it was read
  back. If that isn't known, the pair keeps its older memory. Never remember a
  text that was only sent: the next run would copy a damaged text back.
- Ctrl-C lets the project in progress finish, and a second one ends the program.
  Whatever stops a run, the message says how many changes were made.
- Every failed write goes to `prjsync.log` in `carry-out.ts`, never with what the
  server said. What a sync or a choice did is shown with `Report.outcome`, which
  logs it when the output is closed.
- `sync.lock` is locked by macOS while a run lives, so a killed run frees it.
- A record that can't be written (full disk) stops the whole run.

The limits in `docs/README.md` are known and accepted, and so are two more:

- An edit of the decisions file in the instant before a new choice doesn't stop it.
- A sync that is killed loses its list of other items that Things changed.

All records are lines of JSON that are only added to, in the home folder. In the
decisions file a line that means nothing stops the run, except one that starts
with `>`, and so does a file without a section. Outside a release build its folder
must be inside the test home folder.

After a change to `src/sync/`, `interrupted-run.test.ts` and
`any-projects.test.ts` matter most: they stop a run at every write and every
record, and compare the end with a complete run.

## Agent mode

`--agent` or `PRJSYNC_AGENT=1` turns it on. The user is then a small local model
that nobody watches. `sync` replies with the rules and the first open issue,
`resolve` settles one issue and shows the next, `report` prints the facts.
Without agent mode, `resolve` and `report` serve the owner, and the journal says
that a person chose.

- Only the commands in `AGENT_COMMANDS` in `src/commands/arguments.ts` run. A new
  command is refused until someone adds it there.
- A printed command holds `--agent`, so the journal names the right chooser even
  when the mode was turned on with the flag. The model test shows the same text.
- `resolve` never writes on its own. `src/sync/choice-work.ts` turns a choice into
  tasks for `carryOutAll`, which a sync uses too. `finishChoice` in
  `src/sync/finish-choice.ts` also finishes a choice that an earlier command left,
  before anything else happens.
- Both sides are read again for every `resolve`. `issue-ids.jsonl` holds a hash of
  each fact that was last shown. If one differs, nothing changes and the issue is
  shown again. An issue is marked as shown only after it was printed.
- An id such as `i7` stays with its issue until a full listing no longer has it,
  and is never given out again.
- A choice is in `journal.jsonl` before it is carried out, with the old values of
  every record it touches, who chose and why. That is enough to put it back.
- After one failed try the agent can only defer that issue. A retry whose issue is
  still open is a failed try.
- A retry changes only the project and the record that its issue names, or one that
  prjsync made for them. `src/sync/retry.ts` decides that.
- What the owner writes in the decisions file after a choice was saved comes first.
  `src/sync/owner-lines.ts` compares the two. The choice is dropped, unless it was
  carried out already, and the owner's line stays.
- When NocoDB can't be read after a write with no clear answer, the choice stays
  unfinished, and the next command finishes it.
- What came of a choice is put into words only in `src/agent/describe-choice.ts`.
  Replies, the report and the line of a stopped command all use it. It says what
  the journal and a new read show, and what is not known.
- Only the journal shows what a choice did, never the data alone. A change that was
  confirmed is `written`. One that was sent, never confirmed and is there now is
  `found`: nobody knows who made it. One that was never sent is the owner's, so the
  choice is dropped and no record goes on the ignore list for it.
- The report covers a session: the latest sync, and the syncs before it that began
  less than twelve hours apart.
- A refused choice exits with zero and starts with "Nothing was changed", unless
  an earlier choice was finished first. Then the reply starts with that one. A
  command that couldn't run is one line on stderr, with a non-zero exit code.
- No reply, reason, question or text may hold eight characters in a row of the
  token. `sendReply` checks every reply once more.
- `src/sync/decisions-edit.ts` changes the decisions file. It adds and removes
  only prjsync's own lines and checks the new text before it is saved. Every
  other character stays, line endings included. prjsync never runs git.
- The JSON form of a reply is the reply itself, and the Markdown is made from it.
  So a new fact goes into the reply, never only into the Markdown.

After a change here, `killed-choice.test.ts` and `any-commands.test.ts` matter
most. The first stops every kind of choice at every point. The second sends
invented commands and checks that only what an issue named can change.

## A review

`prjsync review` is the owner's way into the open issues, and `sync` offers it
once, after its work. `src/review/review.ts` is the session without a terminal:
it holds the queue as it was last read and gives each answer to `settleIssue`,
the code of `resolve`. It writes nothing itself. `run-review.ts` shows the list
and saves the answers, and `ask.ts` asks one question. Both draw on a `Canvas`,
and `src/prompts/terminal.ts` is the real one.

- What the screen marks as new or lost is what is written. `preview.ts` takes the
  marks from `review.check`, the same check an answer goes through, and never
  works them out itself. `any-answers.test.ts` compares the marks with the journal
  for random questions, so run it after every change to a preview or a choice.

- The lock is taken for one answer at a time, never while a question is on
  screen. `settleIssue` compares the facts of the item as it was drawn with what
  is there now. When they differ, nothing is done and the item is shown again.
- What the owner may do and the agent may not is in `OwnerChoice`: a record that
  wasn't offered, the project of an uncertain creation, `none of them`, ignoring
  a record. `src/sync/owner-pick.ts` checks a searched record by the planner's
  rule: a project that is open or repeats keeps its record.
- All wording is in `src/review/wording.ts`, except the outcome of an answer,
  which only `src/agent/describe-choice.ts` words. "Issue", "candidate" and
  "resolve" never appear on screen. A test checks that.
- The terminal is in raw mode and on its second screen for the whole review. The
  summary is printed on the ordinary one at the end. An answer in progress is
  finished first, however many signals come: the shell and the terminal each
  send one when a window is closed. After SIGKILL the terminal stays as it was in
  the review until `reset` is run.
- Only a key that is pressed answers. A Return counts when it arrives alone, or
  in one piece with nothing but a number of the list, as over a slow connection.
  Every other piece with a line break is a paste. Keys that came before the
  question was drawn are dropped. In `return-gate.ts` a Return counts only when no
  other Return came in the 700 ms before it, so one long press does one thing. From
  700 to 2500 ms it waits 150 ms, to see whether a slow repeat follows. A stop
  delivers a Return that waits, so that answer is still carried out.
  While a Return is ignored, the last line says so.
- After an answer, `changedBy` in `review.ts` takes what was changed from the
  journal, and the screen names what wasn't marked before. `howMuchIsSeen` in
  `draw.ts` says what the window had room for. A text that is replaced and was cut
  is asked about once more. When more was cut, everything is named afterwards, and
  the summary at the end repeats it. Whatever is cut ends in `…`, with a key that
  shows the whole. In the table the signs of the hidden lines follow it.
- `line-diff.ts` compares indentation and empty lines too, because a sync writes
  them. An empty line has no mark of its own next to a line with the same mark.
- `draw.ts` and `draw-table.ts` turn a question into rows and decide nothing. Every
  mark has a sign as well as a colour: `-`, `+`, `≠`, `❯`, `✓`. Without colour the
  first two are `-│` and `+│`, or they would look like items of a list. The colours
  are the terminal's own, never white or black, so a light background works too.
- A text that a link has just merged is the next item. Other merges come last.
- On screen a failed request is told without its method and address, by
  `withoutRequest`. The journal, the log and the agent's reply keep them.
- The summary of a plain `sync` gives one line of at most 80 columns to each
  project that needs a look, last before the question, so a long list never
  pushes the question off the screen.
- Text from the data goes through `toSafeText`, so it can't move the cursor.
- After a change to `src/review/` or `src/sync/settle.ts`, `killed-review.test.ts`
  and `any-answers.test.ts` matter most. The first kills and stops every kind of
  answer at every write and every record.

## Layout

- `src/main.ts`: reads the arguments and starts a command
- `src/session.ts`: what every command goes through to get settings and the table
- `src/commands/`: one file for each command
- `src/trial.ts`: the trial's table, and what is said about it
- `src/sync/`: carries the plan out, and keeps the records of every run
- `src/settings/`: the config file, and flag, variable, file, default in that order
- `src/nocodb/`: the client
- `src/planning/`: decides what a sync should change
- `src/things/`: the Things adapter. `things.ts` is what other code uses
- `src/agent/`: the replies, the check of a choice, the report, and the rules in
  `rules.md`, which the owner edits
- `src/review/`: the owner's list of what is open, the questions, their preview,
  the search and the wording
- `src/output/`: what is printed and logged
- `src/prompts/`: the terminal, its keys and menus
- `dev/`: the test environment. See `dev/README.md`.

## Rules

- No comments in code. The linter checks this.
- No outside packages. `@types/bun` is the only development dependency.
- Tests write only inside `withScratchDir`.
- This repo is public. Real projects, people and addresses stay in `dev-data/`.
