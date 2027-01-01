// Runs both scripts as the action does, against a fake GitHub API.
// Uses SHIPCARD_DIR (a shipcard checkout with dist/) when set, otherwise installs from npm.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "shipcard-action-"));
const exec = promisify(execFile);
let comments = [];
let status = 200;
let server;

before(async () => {
  const scope = path.join(temp, "shipcard-cli/node_modules/@otterolie");
  fs.mkdirSync(scope, { recursive: true });
  if (process.env.SHIPCARD_DIR) fs.symlinkSync(path.resolve(process.env.SHIPCARD_DIR), path.join(scope, "shipcard"));
  else execFileSync("npm", ["install", "--prefix", path.join(temp, "shipcard-cli"), "--no-package-lock", "@otterolie/shipcard@0.16"]);

  server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, "http://x");
    let reply = {};
    if (status === 200) {
      if (req.method === "GET") {
        const page = Number(url.searchParams.get("page"));
        reply = comments.slice((page - 1) * 100, page * 100);
      } else if (req.method === "POST") {
        comments.push({ id: comments.length + 1, user: { type: "Bot" }, ...JSON.parse(raw) });
      } else {
        Object.assign(comments.find((c) => c.id === Number(url.pathname.split("/").pop())), JSON.parse(raw));
      }
    }
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(reply));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
});

after(() => {
  server?.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

beforeEach(() => {
  comments = [];
  status = 200;
});

async function script(name, env) {
  const files = { GITHUB_OUTPUT: path.join(temp, "output"), GITHUB_STEP_SUMMARY: path.join(temp, "summary") };
  for (const file of Object.values(files)) fs.writeFileSync(file, "");
  const run = await exec(process.execPath, [path.join(ROOT, "src", name)], {
    env: { ...process.env, RUNNER_TEMP: temp, GITHUB_WORKSPACE: ROOT, ...files, ...env },
  }).catch((err) => err);
  const outputs = Object.fromEntries(
    fs.readFileSync(files.GITHUB_OUTPUT, "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
  return { code: run.code ?? 0, stdout: run.stdout, outputs, summary: fs.readFileSync(files.GITHUB_STEP_SUMMARY, "utf8") };
}

const audit = (env) =>
  script("audit.mjs", { INPUT_OFFLINE: "true", INPUT_ANNOTATIONS: "true", INPUT_PREVIEW: "true", INPUT_SARIF: "true", ...env });

async function report(file, env = {}) {
  const event = path.join(temp, "event.json");
  fs.writeFileSync(event, JSON.stringify({ pull_request: { number: 7 } }));
  return script("report.mjs", {
    GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
    GITHUB_REPOSITORY: "o/r",
    GITHUB_TOKEN: "t",
    GITHUB_EVENT_PATH: event,
    INPUT_COMMENT: "true",
    REPORT_FILE: file,
    ...env,
  });
}

test("a broken site reports before failing", async () => {
  const run = await audit({ INPUT_TARGET: "test/fixtures/broken", INPUT_FAIL_ON: "fail" });
  assert.equal(run.code, 0);
  assert.equal(run.outputs.passed, "false");
  assert.match(run.stdout, /::error file=test\/fixtures\/broken\/index\.html,title=shipcard%3A missing-og-image::/);
  assert.match(fs.readFileSync(run.outputs["preview-file"], "utf8"), /^<!doctype html>/i);
  assert.equal(JSON.parse(fs.readFileSync(run.outputs["sarif-file"], "utf8")).version, "2.1.0");
});

test("without a gate a broken site passes", async () => {
  const run = await audit({ INPUT_TARGET: "test/fixtures/broken" });
  assert.equal(run.outputs.passed, "true");
});

test("a good site passes, from a working directory", async () => {
  const run = await audit({
    INPUT_TARGET: "good",
    INPUT_WORKING_DIRECTORY: "test/fixtures",
    INPUT_SITE_URL: "https://example.com",
    INPUT_FAIL_ON: "fail",
  });
  assert.equal(run.outputs.passed, "true");
  assert.ok(Number(run.outputs.score) >= 90, run.outputs.score);
});

test("a missing folder and a bad flag are errors", async () => {
  for (const env of [{ INPUT_TARGET: "nope" }, { INPUT_TARGET: "test/fixtures/good", INPUT_FAIL_ON: "sometimes" }]) {
    const run = await audit(env);
    assert.equal(run.code, 1);
    assert.match(run.stdout, /::error title=shipcard::/);
    assert.equal(run.outputs.passed, undefined);
  }
});

test("inputs are never run by a shell", async () => {
  const canary = path.join(temp, "canary");
  await audit({ INPUT_TARGET: `$(touch ${canary})`, INPUT_ARGS: `; touch ${canary}` });
  assert.equal(fs.existsSync(canary), false);
});

test("one comment is created, then updated", async () => {
  const { outputs } = await audit({ INPUT_TARGET: "test/fixtures/broken" });
  comments = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, user: { type: "User" }, body: "<!-- shipcard-report --> pasted" }));
  await report(outputs["report-file"], { PREVIEW_URL: "https://github.com/preview/1" });
  const second = await report(outputs["report-file"], { PREVIEW_URL: "https://github.com/preview/2" });
  assert.equal(comments.length, 101);
  assert.match(comments[100].body, /^<!-- shipcard-report -->\n## /);
  assert.match(comments[100].body, /\(https:\/\/github\.com\/preview\/2\)/);
  assert.match(second.summary, /shipcard: \d+\/100/);
});

test("different keys keep separate comments", async () => {
  const { outputs } = await audit({ INPUT_TARGET: "test/fixtures/broken" });
  for (const key of ["docs", "docs app", "", "docs"]) await report(outputs["report-file"], { INPUT_COMMENT_KEY: key });
  assert.equal(comments.length, 3);
});

test("a read-only token does not fail the job", async () => {
  const { outputs } = await audit({ INPUT_TARGET: "test/fixtures/broken" });
  status = 403;
  const run = await report(outputs["report-file"]);
  assert.equal(run.code, 0);
  assert.match(run.stdout, /::notice title=shipcard::Could not comment/);
  assert.match(run.summary, /shipcard: \d+\/100/);
});
