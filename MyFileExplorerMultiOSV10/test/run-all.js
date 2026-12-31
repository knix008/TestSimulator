// npm test [-- --only rust|pages|desktop]. Suites do not depend on each other and run at the
// same time; each is printed in one piece when it is done.
import { printGroup, printSummary } from "./reporter.js";

const SUITES = [
  { name: "rust", about: "files, index, search, settings, placement", load: () => import("./suites/rust.js") },
  { name: "pages", about: "words, icons, menus, formats, source rules", load: () => import("./suites/pages.js") },
  { name: "desktop", about: "the real program, driven through its windows", load: () => import("./suites/desktop.js") },
];

const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
if (only && !SUITES.some((suite) => suite.name === only)) throw new Error(`No suite named ${only}`);

async function run({ name, about, load }) {
  const began = Date.now();
  const tests = [];
  const add = async (title, work) => {
    const start = Date.now();
    const test = { name: title, state: "pass" };
    tests.push(test);
    try {
      const skipped = await work();
      if (typeof skipped === "string") Object.assign(test, { state: "skip", note: skipped });
    } catch (error) {
      Object.assign(test, { state: "fail", error: error?.message ?? error });
    }
    test.ms = Date.now() - start;
  };
  try {
    await (await load()).default({ test: add, tests });
  } catch (error) {
    tests.push({ name: `The ${name} suite could not run`, state: "fail", error: error?.stack ?? error });
  }
  const group = { name, about, tests, ms: Date.now() - began };
  printGroup(group);
  return group;
}

const began = Date.now();
const groups = await Promise.all(SUITES.filter((suite) => !only || suite.name === only).map(run));
process.exitCode = printSummary(groups, Date.now() - began) ? 1 : 0;
