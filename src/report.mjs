// Writes the job summary and keeps one updating comment on the pull request.
import fs from "node:fs";

const env = process.env;
const MARKER = "<!-- shipcard-report -->";
const key = (env.INPUT_COMMENT_KEY ?? "").replace(/[^A-Za-z0-9_-]+/g, "-");
const marker = key ? `<!-- shipcard-report:${key} -->` : MARKER;

let body = fs.readFileSync(env.REPORT_FILE, "utf8").replace(MARKER, marker).trimEnd();
if (env.PREVIEW_URL) body += `\n\n[Open the card previews](${env.PREVIEW_URL})`;
body += "\n";

fs.appendFileSync(env.GITHUB_STEP_SUMMARY, body);

const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
const number = event.pull_request?.number;
if (env.INPUT_COMMENT === "true" && number) {
  try {
    await upsertComment(number);
  } catch (err) {
    // Pull requests from forks get a read-only token. The job summary still has the report.
    console.log(`::notice title=shipcard::Could not comment on the pull request (${err.message}). The report is in the job summary. Commenting needs "permissions: pull-requests: write" and does not work on pull requests from forks.`);
  }
}

async function upsertComment(pr) {
  const comments = `/repos/${env.GITHUB_REPOSITORY}/issues/${pr}/comments`;
  for (let page = 1; ; page++) {
    const batch = await api("GET", `${comments}?per_page=100&page=${page}`);
    // Only our own comment: a person could paste the marker into theirs.
    const mine = batch.find((c) => c.user?.type === "Bot" && c.body?.startsWith(marker));
    if (mine) return api("PATCH", `/repos/${env.GITHUB_REPOSITORY}/issues/comments/${mine.id}`, { body });
    if (batch.length < 100) return api("POST", comments, { body });
  }
}

async function api(method, route, payload) {
  const res = await fetch(`${env.GITHUB_API_URL}${route}`, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "content-type": "application/json",
      "user-agent": "shipcard-action",
    },
    body: payload && JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return res.json();
}
