import { answerChoice, startAnswer } from "../agent/answer.ts";
import { CHOICE_OPTIONS } from "../agent/check-choice.ts";
import type { Command } from "./command.ts";
import { isSecretFor, runLocked } from "./locked-run.ts";
import { sendReply } from "./send-reply.ts";

const WORDS_OUTSIDE =
  "There are words outside the quotes. Copy the command as it is printed.";
const HELP = `Usage: prjsync resolve <issue> <choice> [options]

Settles one open issue and shows the next one. The issue and the choices it
allows are in the output of \`prjsync sync --agent\` and of this command.

  --link <record>    Link the project to this record
  --create           Create a record for the project
  --set-status       Set the Status that the issue proposes
  --keep             Keep a merged text as it is
  --text <text>      Replace a merged text on both sides
  --retry            Try a failed change again
  --ignore           Never sync this project
  --defer <question> Leave the issue for later, with a question
  --reason <why>     Needed with --link, --create and --set-status
  --json             Reply with JSON`;

export const resolveCommand: Command = {
  summary: "Settle one open issue",
  help: HELP,
  options: CHOICE_OPTIONS,
  readsOwnArguments: true,
  async run(session, values, { positionals, problem }) {
    const settings = await session.loadSettings();
    const [issueId, ...extra] = positionals;
    await runLocked(session, settings, {
      mustEditDecisions: true,
      start: startAnswer,
      work: (parts, run) =>
        answerChoice(
          parts,
          run,
          {
            issueId,
            by: session.mode.isAgent ? "agent" : "person",
            isSecret: isSecretFor(settings),
            values,
            problem: problem ?? (extra.length ? WORDS_OUTSIDE : null),
          },
          (reply) => sendReply(session, settings, reply),
        ),
    });
  },
};
