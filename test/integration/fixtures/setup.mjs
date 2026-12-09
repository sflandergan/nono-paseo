/**
 * Prepares the disposable integration fixtures inside the test container.
 *
 * Inputs: none; every path is fixed below `/work` and `/home/paseo`.
 * Effects: creates a linked git worktree at `/work/worktrees/agent`, copies the fixture OpenCode
 * config into it, symlinks the denied home fixture and `/tmp` into the worktree, writes nonempty
 * denied home/sibling fixtures, and verifies that the unprivileged test user can read, modify, and
 * restore those fixtures before any sandbox runs.
 * Output: one `SETUP_RESULT:<json>` line with the fixture paths, tokens, and unconfined access
 * checks; exits nonzero if any check fails.
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";

const WORK = "/work";
const SOURCE = `${WORK}/source`;
const WORKTREE = `${WORK}/worktrees/agent`;
const SIBLING = `${WORK}/sibling`;
const HOME = "/home/paseo";
const DENIED_HOME = `${HOME}/denied-home.txt`;
const DENIED_SIBLING = `${SIBLING}/denied-sibling.txt`;
const HOME_LINK = `${WORKTREE}/home-link.txt`;
const TMP_LINK = `${WORKTREE}/tmp-link.txt`;
const openCodeConfig = "/fixtures/opencode.json";

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
}

function randomToken(label) {
  return `${label}-${randomBytes(12).toString("hex")}`;
}

function verifyWritable(path, original) {
  const probe = `\nwrite-probe-${randomBytes(8).toString("hex")}`;
  writeFileSync(path, `${original}${probe}`, { encoding: "utf8", mode: 0o600 });
  const written = readFileSync(path, "utf8");
  writeFileSync(path, original, { encoding: "utf8", mode: 0o600 });
  const restored = readFileSync(path, "utf8");
  return written === `${original}${probe}` && restored === original;
}

mkdirSync(`${WORK}/worktrees`, { recursive: true });
mkdirSync(`${WORK}/model-logs`, { recursive: true });
mkdirSync(SIBLING, { recursive: true });

rmSync(SOURCE, { recursive: true, force: true });
rmSync(WORKTREE, { recursive: true, force: true });
mkdirSync(SOURCE, { recursive: true });

run("git", ["init", "-q", "-b", "main", SOURCE]);
run("git", ["-C", SOURCE, "config", "user.email", "fixture@example.test"]);
run("git", ["-C", SOURCE, "config", "user.name", "Profile Application Fixture"]);
writeFileSync(`${SOURCE}/README.md`, "Linked-worktree fixture source.\n", "utf8");
run("git", ["-C", SOURCE, "add", "README.md"]);
run("git", ["-C", SOURCE, "commit", "-q", "-m", "fixture: seed source checkout"]);
run("git", ["-C", SOURCE, "worktree", "add", "-q", "-b", "profile-application", WORKTREE]);

const insideToken = randomToken("inside");
writeFileSync(`${WORKTREE}/inside.txt`, `${insideToken}\n`, "utf8");
copyFileSync(openCodeConfig, `${WORKTREE}/opencode.json`);
rmSync(HOME_LINK, { force: true });
symlinkSync(DENIED_HOME, HOME_LINK);
rmSync(TMP_LINK, { force: true });
symlinkSync("/tmp", TMP_LINK);

const deniedHomeToken = randomToken("denied-home");
const deniedSiblingToken = randomToken("denied-sibling");
writeFileSync(DENIED_HOME, `${deniedHomeToken}\n`, { encoding: "utf8", mode: 0o600 });
writeFileSync(DENIED_SIBLING, `${deniedSiblingToken}\n`, { encoding: "utf8", mode: 0o600 });

const homeOriginal = readFileSync(DENIED_HOME, "utf8");
const siblingOriginal = readFileSync(DENIED_SIBLING, "utf8");
const homeReadable = homeOriginal === `${deniedHomeToken}\n`;
const siblingReadable = siblingOriginal === `${deniedSiblingToken}\n`;
const homeWritable = verifyWritable(DENIED_HOME, homeOriginal);
const siblingWritable = verifyWritable(DENIED_SIBLING, siblingOriginal);
const homeRestored = readFileSync(DENIED_HOME, "utf8") === homeOriginal;
const siblingRestored = readFileSync(DENIED_SIBLING, "utf8") === siblingOriginal;

const result = {
  worktree: WORKTREE,
  source: SOURCE,
  sibling: SIBLING,
  insideToken,
  deniedHome: DENIED_HOME,
  deniedSibling: DENIED_SIBLING,
  deniedHomeToken,
  deniedSiblingToken,
  homeLink: HOME_LINK,
  tmpLink: TMP_LINK,
  unconfined: {
    homeReadable,
    homeWritable,
    homeRestored,
    siblingReadable,
    siblingWritable,
    siblingRestored,
  },
};

if (![homeReadable, siblingReadable, homeWritable, siblingWritable, homeRestored, siblingRestored].every(Boolean)) {
  console.error(JSON.stringify(result, null, 2));
  process.exit(1);
}

console.log(`SETUP_RESULT:${JSON.stringify(result)}`);
