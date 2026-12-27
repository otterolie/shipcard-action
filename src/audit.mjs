// Runs the shipcard CLI once per output the action needs. Only the first run decides
// whether the job passes; the result is applied after the comment has been posted.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const input = (name) => (process.env[`INPUT_${name}`] ?? "").trim();
const temp = process.env.RUNNER_TEMP;
const cli = path.join(temp, "shipcard-cli/node_modules/@otterolie/shipcard/dist/cli/main.js");
const cwd = path.resolve(process.env.GITHUB_WORKSPACE ?? ".", input("WORKING_DIRECTORY") || ".");

function fail(message) {
  console.log(`::error title=shipcard::${message.replace(/%/g, "%25").replace(/\r?\n/g, "%0A")}`);
  process.exit(1);
}

if (Number(process.versions.node.split(".")[0]) < 22) {
  fail(`shipcard needs Node 22 or newer, and this job uses ${process.version}. Add actions/setup-node with node-version: 22 before this step.`);
}
if (!fs.existsSync(cwd)) fail(`working-directory "${input("WORKING_DIRECTORY")}" does not exist.`);

const key = input("COMMENT_KEY").replace(/[^A-Za-z0-9_-]+/g, "-");
const out = path.join(temp, "shipcard-report", key);
fs.mkdirSync(out, { recursive: true });
const files = {
  report: path.join(out, "report.md"),
  json: path.join(out, "report.json"),
  sarif: path.join(out, "shipcard.sarif"),
  // The file name is the artifact name, so it has to differ between keys.
  preview: path.join(out, key ? `shipcard-preview-${key}.html` : "shipcard-preview.html"),
};

const target = input("TARGET");
const base = [];
if (target) base.push(target);
if (input("OFFLINE") === "true" && !/^https?:\/\//i.test(target)) base.push("--offline");
if (input("SITE_URL")) base.push("--site-url", input("SITE_URL"));
if (input("BASELINE")) base.push("--baseline", input("BASELINE"));
if (input("FAIL_ON")) base.push("--fail-on", input("FAIL_ON"));
base.push(...input("ARGS").split(/\r?\n/).map((line) => line.trim()).filter(Boolean));

// Exit code 1 means a gate failed; anything else non-zero means shipcard could not run.
function run(...extra) {
  const result = spawnSync(process.execPath, [cli, ...base, ...extra], {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) fail(result.error.message);
  if (result.status !== 0 && result.status !== 1) {
    fail(result.stderr.trim() || result.stdout.trim() || `shipcard exited with code ${result.status}`);
  }
  return result;
}

const preview = input("PREVIEW") === "true" ? [`--preview=${files.preview}`, "--embed"] : [];
const main = run("--format", "markdown", "--output", files.report, ...preview);
run("--format", "json", "--output", files.json);
if (input("SARIF") === "true") run("--format", "sarif", "--output", files.sarif);
if (input("ANNOTATIONS") === "true") process.stdout.write(run("--format", "github").stdout);

const { summary } = JSON.parse(fs.readFileSync(files.json, "utf8"));
console.log(`shipcard: ${summary.score}/100 (${summary.passed} pass, ${summary.warnings} warn, ${summary.failed} fail)`);

fs.appendFileSync(
  process.env.GITHUB_OUTPUT,
  [
    `score=${summary.score}`,
    `passed=${main.status === 0}`,
    `report-file=${files.report}`,
    `preview-file=${files.preview}`,
    `sarif-file=${files.sarif}`,
    "",
  ].join("\n"),
);
