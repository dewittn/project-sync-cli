import { withHousehold } from "./household.ts";

const INTRO = `This is a review on made-up data, in a folder that is deleted afterwards.
It touches neither your Things nor any NocoDB.
`;

process.stdout.write(INTRO);
await withHousehold(async (cli) => {
  const child = Bun.spawn([...cli.source, "review"], {
    env: { ...process.env, HOME: cli.userHome },
    cwd: cli.dir,
    stdio: ["inherit", "inherit", "inherit"],
  });
  await child.exited;
});
process.exit();
