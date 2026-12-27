# Security Policy

## Supported versions

Only the latest release gets fixes.

## What prjsync can reach

- **NocoDB**: one table on the server you name. It reads the table, and creates and changes records in it. It deletes nothing.
- **Things**: through the connection that Things 3.26 offers to other programs. It can find items, set the tags and the note of a project, and create a project. Every call is checked against that list before it is sent. It never opens the Things database.
- **Files**: its own folder, `~/.prjsync`, and one decisions file in a folder you choose.

It contacts nothing else, and sends no usage data.

A new installation is in trial. It then writes only to a table named `Projects Testing`, and changes nothing in Things, until you turn the trial off. See [the trial](docs/README.md#the-trial).

## The token

The NocoDB token is saved in plain text in `~/.prjsync/config.json`. `prjsync` makes the file readable by your user account only. It never prints the token or writes it to its log.

- Enter it with `prjsync config --set`. That keeps it out of your shell's history.
- In NocoDB, a token can do whatever its owner can. Use an account that reaches only what the sync needs.
- Backups of your home folder include the token and the journal. The journal holds the notes and Goals of your projects in plain text. Turn on FileVault, and don't share `~/.prjsync`.
- If the token may be known to someone else, delete it in NocoDB, make a new one, and save that with `prjsync config --set`.

Use an `https://` address for a server that isn't on your own network. `prjsync` also accepts `http://`, which sends the token unprotected.

## The download

The release is not notarized by Apple. `install.sh` compares the program with the SHA-256 in the same release, which finds a damaged download but not a release that someone else published. To rule that out, [build it from source](docs/README.md#install).

The release is built on GitHub from the tagged commit. The outside actions it uses are pinned to a commit. Bun downloads its Mac runtime from npm during the build, over HTTPS but without comparing a checksum. The tests need a Mac, so they run on the author's own before a release is published. GitHub does not run them, and nothing there shows that they passed.

## Report a vulnerability

Please don't open a public issue. Use [a private report](https://github.com/dewittn/project-sync-cli/security/advisories/new) on GitHub, and describe what you found and how to repeat it. If that page is not available, open an issue that says only that you have a security concern, without any details.

This is a personal project, so there is no fixed response time.
