import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

const repository = "Daanvdplas/coa-assistent";
const branch = "refs/heads/qa/coa-live-20-20261202-01";
const workflow = ".github/workflows/coa-live-20-20261202.yml";
const site = "https://coa-assistent.app";
const expectedIndex = "c58ea2337bd35b4154197c7b5b456dadae4a618b48ef4cbd67e07b5cae98dec1";

type Scenario = { language: "en" | "nl"; questions: [string, string] };
type Row = { question: string; language: string; status: string; elapsed_ms?: number; result?: object; retry_after?: string };

function digest(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

async function request(path: string, method = "GET", data?: object, session?: string) {
  const headers: Record<string, string> = {};
  if (data) headers["Content-Type"] = "application/json";
  if (session) headers["X-Test-Session"] = session;
  return fetch(site + path, {
    method,
    headers,
    body: data ? JSON.stringify(data) : undefined,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
}

async function verifyLive() {
  const [page, source] = await Promise.all([request("/"), request("/api/source")]);
  if (!page.ok || !source.ok || digest(await page.text()) !== expectedIndex) {
    throw new Error("unexpected_live_release");
  }
  const health = await source.json();
  const config = health.model_configuration;
  if (health.runtime_ready !== true || health.guided_retrieval_available !== true || health.sources?.length !== 12 ||
      config?.spend_control !== "monthly_budget" || config.prompt_version !== "responses-activity-v6" ||
      config.offline_mock !== false || config.max_provider_requests !== 5 ||
      config.max_input_tokens_per_request !== 300_000 || config.max_output_tokens_per_request !== 4096) {
    throw new Error("unexpected_live_configuration");
  }
}

async function normalSession() {
  const response = await request("/api/session", "POST", {});
  if (!response.ok) throw new Error("session_http_" + response.status);
  const { session_id: session } = await response.json();
  if (typeof session !== "string" || !/^[0-9a-f]{32,128}$/.test(session)) throw new Error("bad_session");
  return session;
}

async function submit(question: string, language: string, session: string): Promise<Row> {
  const row: Row = { question, language, status: "unconfirmed" };
  const started = Date.now();
  const response = await request("/api/runs", "POST", { question, answer_language: language, top_k: 3 }, session);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const code = typeof body.code === "string" && /^[a-z_]+$/.test(body.code) ? body.code : "unknown";
    row.status = "submit_" + response.status + "_" + code;
    row.retry_after = response.headers.get("Retry-After") || undefined;
    return row;
  }

  const pending = await response.json();
  const id = pending.id;
  if (typeof id !== "string" || !/^r-[0-9]+-[0-9]+$/.test(id)) throw new Error("bad_run_id");
  const deadline = started + 135_000;
  while (Date.now() < deadline) {
    const poll = await request("/api/runs/" + id, "GET", undefined, session);
    if (!poll.ok) throw new Error("poll_http_" + poll.status);
    const run = await poll.json();
    if (run.status === "pending") {
      await pause(1_500);
      continue;
    }
    if (run.status !== "completed" && run.status !== "failed") throw new Error("bad_run_status");
    row.status = run.status;
    row.elapsed_ms = Date.now() - started;
    if (run.status === "failed") {
      row.result = { error: run.error || "answer_failed" };
    } else {
      const result = run.result;
      row.result = {
        answer: result?.answer,
        provider_requests: result?.provider_requests,
        tool_calls: result?.tool_calls?.map(call => ({
          query: call.query,
          search_goal: call.search_goal,
          status: call.status,
          result: { hits: call.result?.hits?.map(hit => ({ section: hit.section })) || [] },
        })),
      };
    }
    return row;
  }
  throw new Error("poll_timeout");
}

async function main() {
  const env = process.env;
  const slot = Number(env.COA_QA_SLOT);
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_REPOSITORY_ID !== "1425707184" ||
      env.GITHUB_REF !== branch || env.GITHUB_WORKFLOW_REF !== repository + "/" + workflow + "@" + branch ||
      env.GITHUB_EVENT_NAME !== "push" || env.GITHUB_RUN_NUMBER !== "1" || env.GITHUB_RUN_ATTEMPT !== "1" ||
      env.GITHUB_WORKFLOW_SHA !== env.GITHUB_SHA || !Number.isInteger(slot) || slot < 1 || slot > 10 ||
      !env.GITHUB_EVENT_PATH || !env.RUNNER_TEMP || !/^[a-f0-9]{64}$/.test(expectedIndex)) {
    throw new Error("unarmed");
  }
  const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, "utf8"));
  if (event.repository?.id !== 1425707184 || event.repository.private !== false ||
      event.ref !== branch || event.after !== env.GITHUB_SHA || event.created !== true ||
      event.deleted !== false || event.forced !== false) throw new Error("unapproved_event");

  const scenarios: Scenario[] = JSON.parse(await readFile("ops/live-qa-20261202.json", "utf8"));
  if (scenarios.length !== 10 || scenarios.some(s => !["en", "nl"].includes(s.language) ||
      s.questions.length !== 2 || s.questions.some(q => typeof q !== "string" || q.length < 10 || q.length > 300)) ||
      new Set(scenarios.flatMap(s => s.questions)).size !== 20) throw new Error("unapproved_questions");

  const output = join(env.RUNNER_TEMP, "coa-qa");
  await mkdir(output, { mode: 0o700 });
  const resultPath = join(output, "slot-" + slot + ".json");
  const rows: Row[] = [];
  const scenario = scenarios[slot - 1];
  try {
    await pause(((slot - 1) % 5) * 5_000);
    await verifyLive();
    const session = await normalSession();
    for (const question of scenario.questions) {
      await verifyLive();
      const row = await submit(question, scenario.language, session);
      rows.push(row);
      console.log(JSON.stringify({ slot, question_number: rows.length, status: row.status, elapsed_ms: row.elapsed_ms }));
      if (row.status !== "completed" && row.status !== "failed") break;
      if (rows.length === 1) await pause(5_500);
    }
  } catch (error) {
    const category = error instanceof Error && /^[a-z0-9_]+$/.test(error.message) ? error.message : "request_failed";
    console.log(JSON.stringify({ slot, status: category, recorded_runs: rows.length }));
    process.exitCode = 1;
  }
  await writeFile(resultPath, JSON.stringify({ slot, rows }) + "\n", { mode: 0o600, flag: "wx" });
  if (rows.length !== 2 || rows.some(row => row.status !== "completed")) process.exitCode = 1;
}

main().catch(() => {
  console.error("QA runner stopped before submitting questions");
  process.exitCode = 1;
});
