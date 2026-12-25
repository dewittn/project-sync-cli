import {
  leaveUnclearCreation,
  withEveryIssueCli,
} from "../cli/every-issue-cli.ts";

const INTRO = `This is a review on made-up data, in a folder that is deleted afterwards.
It touches neither your Things nor any NocoDB. The area "Nowhere" can't be
added here, so leave that one for now.
`;

process.stdout.write(INTRO);
await withEveryIssueCli(async (cli) => {
  await leaveUnclearCreation(cli);
  await cli.run(["sync"]);
  cli.nocodb.gate = async () => {};
  const child = Bun.spawn([...cli.source, "review"], {
    env: { ...process.env, HOME: cli.userHome },
    cwd: cli.dir,
    stdio: ["inherit", "inherit", "inherit"],
  });
  await child.exited;
});
process.exit();
