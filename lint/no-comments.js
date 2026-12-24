const sectionBorder = /^\s*\*{3,}\s*$/;
const directive =
  /^\s*(eslint-|bun-lint-|oxlint-|global |globals |@ts-|@jsx|@vite-|@vitest-|@jest-|[#@]__|webpack|v8 ignore|c8 ignore|istanbul ignore|\/\s*<)/;

const isBorder = (comment) => sectionBorder.test(comment.value);
const isDirective = (comment) => directive.test(comment.value);

function isTypeOnlyJSDoc(comment) {
  if (comment.type !== "Block" || !comment.value.startsWith("*")) return false;
  const lines = comment.value
    .split("\n")
    .map((line) => line.replace(/^\s*\*+\s?/, "").trim());
  return lines.find((line) => line !== "")?.startsWith("@") ?? false;
}

function standsAlone(comment, sourceCode) {
  const before = sourceCode.getTokenBefore(comment, { includeComments: true });
  return !before || before.loc.end.line < comment.loc.start.line;
}

function consecutiveRuns(comments) {
  const runs = [];
  for (const comment of comments) {
    const run = runs.at(-1);
    if (run && run.at(-1).loc.end.line + 1 === comment.loc.start.line)
      run.push(comment);
    else runs.push([comment]);
  }
  return runs;
}

function outsideSectionMarkers(run) {
  const first = run.findIndex(isBorder);
  const last = run.findLastIndex(isBorder);
  if (first === last) return run;
  return run.filter((_, index) => index < first || index > last);
}

const noComments = {
  meta: {
    type: "suggestion",
    schema: [],
    messages: {
      comment:
        "No comments: rename or extract until the code says it, and put what names can't carry in the project's docs. " +
        "Section markers, JSDoc blocks that hold only type tags, and tool directives are allowed.",
    },
  },
  create(context) {
    const { sourceCode } = context;
    return {
      Program() {
        const comments = sourceCode
          .getAllComments()
          .filter((comment) => ["Line", "Block"].includes(comment.type))
          .filter(
            (comment) => !isDirective(comment) && !isTypeOnlyJSDoc(comment),
          );
        const isMarkerCandidate = (comment) =>
          comment.type === "Line" && standsAlone(comment, sourceCode);
        const flagged = [
          ...comments.filter((comment) => !isMarkerCandidate(comment)),
          ...consecutiveRuns(comments.filter(isMarkerCandidate)).flatMap(
            outsideSectionMarkers,
          ),
        ];
        for (const comment of flagged)
          context.report({ loc: comment.loc, messageId: "comment" });
      },
    };
  },
};

export default {
  meta: { name: "house" },
  rules: { "no-comments": noComments },
};
