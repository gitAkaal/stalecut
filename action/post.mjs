// Posts the report as the pull request's one Stalecut comment, or updates the one already there.
// Env: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL, PR_NUMBER. Usage: node post.mjs COMMENT_FILE
// A failure is a warning, never a failed check: the job summary has the same report.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { MARKER } from "./report.mjs";

/** The id of the comment this action wrote earlier: one by the token's own account that starts with the marker. */
export const findOwn = (comments, login) => comments.find((c) => c.user?.login === login && c.body?.startsWith(MARKER))?.id;

async function main() {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_API_URL: api = "https://api.github.com", PR_NUMBER: pr, BOT_LOGIN: login = "github-actions[bot]" } = process.env;
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? "") || !/^\d+$/.test(pr ?? "") || !api.startsWith("https://")) throw new Error("missing or malformed token, repository, API URL or PR number");
  const call = async (path, init = {}) => {
    const res = await fetch(`${api}/repos/${repo}/issues${path}`, { ...init, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
    if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path}: HTTP ${res.status}`);
    return res.json();
  };
  const write = (method, path, body) => call(path, { method, body: JSON.stringify({ body }) });
  const body = readFileSync(process.argv[2], "utf8");
  let own;
  for (let page = 1; own === undefined; page++) {
    const batch = await call(`/${pr}/comments?per_page=100&page=${page}`);
    own = findOwn(batch, login);
    if (batch.length < 100) break;
  }
  await (own === undefined ? write("POST", `/${pr}/comments`, body) : write("PATCH", `/comments/${own}`, body));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => console.log(`::warning::Stalecut could not post the comment (${String(error.message).replace(/[\r\n]+/g, " ")}). The report is in the job summary.`));
}
