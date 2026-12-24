const EXIT = "exit:";
const answers = process.argv.slice(2);

for await (const line of console) {
  const { id } = JSON.parse(line) as { id?: number };
  if (id === undefined) continue;
  const answer = answers.shift();
  if (answer === undefined) continue;
  if (answer.startsWith(EXIT)) {
    console.error(answer.slice(EXIT.length));
    process.exit(1);
  }
  console.log(answer.replace('"id":0', `"id":${id}`));
}

export {};
