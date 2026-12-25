# prjsync

A command-line tool that keeps the projects in Things 3 and a NocoDB table in sync, so the task list you work from and the board you use for the big picture never drift apart.

## Overview

Things 3 is a task manager for the Mac. NocoDB turns a database into a spreadsheet or a Kanban board. `prjsync` keeps one record in a NocoDB table for each project in Things.

Titles and areas go from Things to the table. The status goes from the table to Things, where it becomes a tag. Notes go both ways, and when both sides were edited the two texts are merged.

A sync never asks anything in the middle, and it never guesses. Anything it can't decide is listed at the end, for a person to work through in the terminal, or for an AI agent that answers with the commands `prjsync` prints for it. Before each change, the old value is written to a journal.

## Why I Built This

I created this CLI to help with my personal productivity workflow.

I manage my projects and tasks in Things, but I also like to keep a Kanban board of those projects in NocoDB, for a better overview of what I'm working on. The problem is that the two applications are never in sync. Updating the data by hand isn't terribly hard, but I wanted to try to automate the process.

I started this CLI on September 17, 2025, as my first exploration into AI-assisted coding, and I built that first version with Deno. The whole thing was coded by Claude Code, but I came up with the design and the functionality.

That first version was a manual step in my weekly review, and it stopped at every project it couldn't match to ask me what to do. In late 2026 I had it rebuilt from scratch with Bun, with a different goal: a local AI model could run it once a week and leave me only the questions it can't settle.

## Quick Start

**Prerequisites**

- A Mac with Apple silicon
- Things 3.26 or later, with its AI connections turned on
- A NocoDB server, with a table for your projects and an API token

**Installation**

```bash
curl -fsSL https://github.com/dewittn/project-sync-cli/releases/latest/download/install.sh | bash
```

This installs to `~/.local/bin` and needs no administrator password. A new installation is in trial: it writes only to a table named `Projects Testing`, and changes nothing in Things until you turn the trial off. [Set up a new machine](docs/README.md#set-up-a-new-machine) has the next steps.

**Try it without Things or NocoDB**

With [Bun](https://bun.sh) 1.5 you can go through a review on made-up projects, in a folder that is deleted afterwards:

```bash
git clone https://github.com/dewittn/project-sync-cli.git
cd project-sync-cli
bun install
bun run try:review
```

## Documentation

- [How prjsync works](docs/README.md): installing, commands, settings, the trial, what is stored where and the known limits
- [Security](SECURITY.md): what the tool can reach, and how it treats the token
- [Test environment](dev/README.md): for work on the code

## AI Usage

Claude, Anthropic's AI model, wrote the code, the tests, and the documentation in both versions, working in Claude Code. I decided what the tool does and how it behaves.

## License

MIT
