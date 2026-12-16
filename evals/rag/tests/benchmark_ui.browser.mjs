// Run with COA_PLAYWRIGHT_CORE=/path/to/playwright-core (no dev-browser).
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.COA_PLAYWRIGHT_CORE || "playwright-core",
);
const root = new URL("../../../", import.meta.url);
const qualitySelection = JSON.parse(
  await readFile(
    new URL("evals/shared/selections/rag-quality-12-20261120.json", root),
    "utf8",
  ),
).cases;
let server, browser, base;
const dataset = "demo-12-20261118";
const questions = Array.from({ length: 18 }, (_, i) => ({
  id:
    i === 0
      ? "P01"
      : i === 1
        ? "T02"
        : i === 2
          ? "T05"
          : i === 17
            ? "IND26-01"
            : i < 13
              ? "RAG26-" + String(i - 2).padStart(2, "0")
              : "CASE-" + i,
  case_id:
    i === 0
      ? "P01"
      : i === 1
        ? "T02"
        : i === 2
          ? "T05"
          : i === 17
            ? "IND26-01"
            : i < 13
              ? "RAG26-" + String(i - 2).padStart(2, "0")
              : "CASE-" + i,
  dataset: i === 17 ? "regression-12-20261118" : dataset,
  question:
    i === 0
      ? "Waar en wanneer kan ik tuinieren?"
      : i === 1
        ? "Welke activiteit kan binnen op dinsdag?"
        : i === 17
          ? "Welke twee activiteiten passen bij alle voorwaarden?"
          : "Vraag " + (i + 1) + "?",
  title:
    i === 0
      ? "Waar en wanneer kan ik tuinieren?"
      : i === 1
        ? "Welke activiteit kan binnen op dinsdag?"
        : i === 17
          ? "Welke twee activiteiten passen bij alle voorwaarden?"
          : "Vraag " + (i + 1) + "?",
  supported_modes: ["rag", "assistant"],
}));
const methods = [
  { id: "bm25", label: "Keyword search" },
  { id: "dense", label: "Semantic search" },
  { id: "hybrid_rrf", label: "Rank fusion" },
];
const configurations = [
  {
    id: "bm25-3",
    label: "Keyword search · k3",
    configuration: { method: "bm25", profile: "documents_sections", top_k: 3 },
  },
  {
    id: "dense-3",
    label: "Semantic search · k3",
    configuration: { method: "dense", profile: "documents_sections", top_k: 3 },
  },
  {
    id: "hybrid-6",
    label: "Rank fusion · k6",
    configuration: {
      method: "hybrid_rrf",
      profile: "documents_sections",
      top_k: 6,
    },
  },
  {
    id: "activities",
    label: "Activities · k3",
    configuration: {
      method: "bm25",
      profile: "documents_activities",
      top_k: 3,
    },
  },
  {
    id: "expand",
    label: "Expansion · k3",
    configuration: {
      method: "dense",
      profile: "documents_sections",
      top_k: 3,
      context_mode: "activity_expand",
    },
  },
];
const catalog = {
  schema_version: 1,
  can_run: true,
  questions,
  methods,
  profiles: [
    { id: "documents_sections", label: "Bestanden · secties" },
    { id: "documents_activities", label: "Files · activities" },
  ],
  embedding_models: [],
  current_demo_retrieval_policy: "guided-rag-v5",
  limits: { max_repeats: 3 },
  default_repeats: 2,
};
const expected = {
  source_id: "ACT-TUIN-001",
  id: "S2",
  section_id: "S2",
  source_title: "Tuinieren",
  heading: "Tijd",
  text: 'Dinsdag van 10.00 tot 12.00 uur. <img src=x onerror="window.injected=true">',
};
function runFor(input, id = "run-one") {
  if (input.scope === "all") {
    const runs = questions.map(({ dataset, case_id }) => runFor({ dataset, case_id, repeats: input.repeats }, id));
    const total = runs.reduce((count, run) => count + run.progress.total, 0);
    return {
      ...runs[0], question: undefined,
      status: "running",
      plan: { ...runs[0].plan, scope: "all", questions, totals: { executions: total }, can_start: true },
      groups: [...new Map(runs.flatMap(run => run.groups).map(group => [group.id, group])).values()],
      progress: { completed: 0, total },
      result: { rows: [], sources: {} },
    };
  }
  const question = questions.find(
    (item) => item.dataset === input.dataset && item.case_id === input.case_id,
  );
  const group = {
    id: "quality:" + input.dataset,
    suite: "quality",
    dataset: input.dataset,
    label: "Source retrieval",
    family: "retrieval",
    kind: "local",
    case_count: 1,
    configuration_count: configurations.length,
    execution_count: configurations.length * input.repeats,
    configurations,
    status: "completed",
    completed: configurations.length * input.repeats,
  };
  const rows = configurations.flatMap((config, index) =>
    Array.from({ length: input.repeats }, (_, i) => ({
      id: config.id + ":" + i,
      group_id: group.id,
      suite: "quality",
      dataset: input.dataset,
      case_id: input.case_id,
      question: question.question,
      configuration_id: config.id,
      repeat: i + 1,
      status: index === 0 ? "failed" : "passed",
      source_complete: index !== 0,
      configuration: config.configuration,
      actual_retrieval: {
        activities: index === 0 ? (i === 0 ? 1 : 2) : 3,
        sections: index === 0 ? (i === 0 ? 3 : 5) : 8,
        unit: "activities",
        applicable: true,
      },
      required_source_coverage: {
        found: index === 0 ? (i === 0 ? 3 : 5) : 8,
        total: 8,
        unit: "sections",
        found_refs: index !== 0 || i === 1 ? [expected] : [],
        missing_refs: index === 0 && i === 0 ? [expected] : [],
        documents: { found: 1, total: 2 },
      },
      metrics: {
        covered_goals: 5,
        target_goals: 10,
        source_quality_applicable: true,
      },
      goals: [
        {
          id: "time",
          description: "Tijd",
          covered: index !== 0 || i === 1,
          alternatives: [[{ ...expected, found: index !== 0 || i === 1 }]],
        },
      ],
      calls: [
        {
          index: 1,
          query: question.question,
          hits: index !== 0 || i === 1 ? ["expected"] : [],
        },
      ],
      retrieval_ms: 4.609042,
      latency_eligible: index !== 0,
    })),
  );
  return {
    id,
    question,
    mode: input.mode || "rag",
    created_at: "2026-11-19T10:00:00Z",
    status: "completed",
    plan: {
      question,
      mode: input.mode || "rag",
      selection: {
        datasets: [input.dataset],
        case_ids: [input.case_id],
        repeats: input.repeats,
      },
      groups: [group],
      totals: { local: rows.length, model: 0, executions: rows.length },
      can_start: true,
    },
    progress: { completed: rows.length, total: rows.length },
    groups: [group],
    result: { rows, sources: { expected } },
  };
}
before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    const assets = {
      "/benchmark/": "static/site/benchmark.html",
      "/resultaten/": "evals/rag/site/results.html",
      "/assets/eval-runner.js": "evals/rag/site/eval-runner.js",
      "/assets/eval-runner.css": "evals/rag/site/eval-runner.css",
    };
    const file =
      assets[path] ||
      (path.startsWith("/assets/") ? "static/site/" + path.slice(8) : null);
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    try {
      res.setHeader(
        "Content-Type",
        file.endsWith(".js")
          ? "text/javascript"
          : file.endsWith(".css")
            ? "text/css"
            : "text/html",
      );
      res.end(await readFile(new URL(file, root)));
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    executablePath:
      process.env.COA_CHROME ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
  });
});
after(async () => {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
});
async function fixture({
  pagePath = "/benchmark/",
  saved = false,
  mobile = false,
  savedAll = false,
  uncertain = false,
  running = false,
  repeats = 2,
  partial = false,
  timed = false,
  nativeCapture = false,
} = {}) {
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 375, height: 812 }
      : { width: 1440, height: 1000 },
  });
  page.setDefaultTimeout(6000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => (window.copiedHandoff = text) },
    }),
  );
  const starts = [],
    mutations = [],
    created = new Map();
  let current = saved
      ? runFor({ dataset, case_id: "P01", mode: "rag", repeats })
      : null,
    firstLost = uncertain,
    cancelled = false;
  if (savedAll) {
    current = runFor({ scope: "all", repeats });
    const guided = {
      id: "guided",
      label: "Guided search",
      configuration: {
        retrieval_policy: "guided-rag-v5",
        method: "hybrid_weighted",
        profile: "documents_sections",
        top_k: 3,
        selection: "activity_expansion",
        apply_filters: false,
      },
    };
    current.groups = current.groups.map((group) => ({
      ...group,
      configurations: [...group.configurations, guided],
    }));
    current.plan.groups = current.groups;
    current.result.rows = questions.flatMap(({ dataset, case_id }) => {
      const { result } = runFor({ dataset, case_id, repeats });
      return [...result.rows, ...result.rows
        .filter((row) => row.configuration_id === "dense-3")
        .map((row) => ({
          ...row,
          configuration_id: "guided",
          configuration: guided.configuration,
          required_source_coverage: {
            ...row.required_source_coverage,
            found: case_id === "IND26-01" && row.repeat === 2 ? 7 : 8,
          },
        }))];
    });
    current.status = "completed";
    current.progress = { completed: current.result.rows.length, total: current.result.rows.length };
  }
  if (current && running) current.status = "running";
  if (current && nativeCapture) {
    current.status = "running";
    current.progress.completed = 0;
    current.groups[0].status = "running";
    current.groups[0].completed = 0;
    current.result.rows = [];
  }
  if (current && timed) {
    current.result.rows[0].rag_timing = {
      scope: "prepared_index_query",
      query_total_ms: 100,
      ranking_ms: 4.609042,
      query_embedding_ms: 20,
      query_embedding_cache_hit: false,
    };
    current.result.rows[0].rag_preparation = {
      preparation_id: "shared-profile",
      profile_preparation_ms: 5000,
      model_load_ms: 2000,
      document_embedding_ms: 4000,
    };
  }
  if (current && partial) {
    current.status = "failed";
    current.progress.completed = 7;
    current.result.rows = current.result.rows.slice(0, 7);
    const attempt = {
      group_id: current.groups[0].id,
      configuration_id: "expand",
      repeat: 1,
      case_id: "P01",
      dataset,
      status: "error",
      attempted: true,
      reason: "Het lokale zoekmodel kon niet worden gecompileerd (I/O-fout).",
      actual_retrieval: { activities: null, sections: null, applicable: null },
    };
    current.result.attempt_errors = [
      attempt,
      { ...attempt, configuration_id: "bm25-3" },
    ];
  }
  await page.route("**/api/benchmarks/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (request.method() !== "GET") mutations.push(path);
    if (path.endsWith("/catalog")) return route.fulfill({ json: catalog });
    if (path.endsWith("/questions/plan"))
      return route.fulfill({ json: runFor(request.postDataJSON()).plan });
    if (path.endsWith("/questions/start")) {
      const input = request.postDataJSON();
      starts.push(input);
      if (!created.has(input.request_id))
        created.set(input.request_id, runFor(input));
      current = created.get(input.request_id);
      if (running) current.status = "running";
      if (firstLost) {
        firstLost = false;
        return route.abort("failed");
      }
      return route.fulfill({ status: 202, json: current });
    }
    if (path.endsWith("/runs"))
      return route.fulfill({ json: { runs: current ? [current] : [] } });
    if (path.endsWith("/discussion"))
      return route.fulfill({
        json: {
          report_path: "/tmp/benchmark.md",
          prompt: "Lees /tmp/benchmark.md",
          command: "codex --cd '/tmp/project' 'Lees /tmp/benchmark.md'",
        },
      });
    if (path.endsWith("/runs/run-one")) {
      if (request.method() === "DELETE") {
        cancelled = true;
        current = { ...current, status: "cancelled" };
      }
      return route.fulfill({ json: current });
    }
    return route.fulfill({ status: 404, json: { error: "Unknown" } });
  });
  const evals = [
    ...qualitySelection.map((item) => ({
      ...questions.find(
        (question) =>
          question.case_id === item.case_id &&
          question.dataset === item.dataset_id,
      ),
      id: item.id,
    })),
    { ...questions[2], id: "two-activities" },
  ].map((question) => ({
    ...question,
    expected_goals: [
      { id: "time", description: "Tijd", alternatives: [[expected]] },
    ],
  }));
  await page.route("**/api/evals/rag/catalog", (route) =>
    route.fulfill({
      json: {
        schema_version: 1,
        can_run: true,
        evals,
        methods: [...methods.slice(0, 2)].map((method) => ({
          ...method,
          uses_embeddings: method.id !== "bm25",
        })),
        embedding_models: [{ id: "minilm", label: "MiniLM", available: true }],
        default_method: "bm25",
        default_embedding_model: "minilm",
      },
    }),
  );
  await page.goto(base + pagePath);
  return {
    page,
    starts,
    mutations,
    created,
    get current() {
      return current;
    },
    get cancelled() {
      return cancelled;
    },
  };
}
test("direct benchmark selects one question by title, defaults to two repetitions and starts only on click", async () => {
  const flow = await fixture();
  const { page } = flow;
  try {
    await page.getByRole("button", { name: "New benchmark", exact: true }).waitFor();
    assert.deepEqual(flow.mutations, []);
    assert.equal(await page.locator("#benchmark-planner").isVisible(), false);
    await page.getByRole("button", { name: "New benchmark", exact: true }).click();
    await page.getByLabel("Question", { exact: true }).waitFor();
    assert.equal(
      await page.getByLabel("Question", { exact: true }).locator("option").count(),
      19,
    );
    assert.equal(
      await page.getByLabel("Repetitions", { exact: true }).inputValue(),
      "2",
    );
    assert.equal(flow.starts.length, 0);
    await page.getByLabel("Question", { exact: true }).selectOption("IND26-01");
    await page
      .getByRole("button", { name: "Start benchmark", exact: true })
      .click();
    await page.waitForURL("**/benchmark/?run=run-one");
    await page.locator(".benchmark-coverage").waitFor();
    assert.equal(flow.starts.length, 1);
    assert.equal(flow.starts[0].case_id, "IND26-01");
    assert.equal(flow.starts[0].repeats, 2);
    assert.equal(
      await page.getByLabel("Question", { exact: true }).inputValue(),
      "IND26-01",
    );
    await page.reload();
    await page.locator(".benchmark-coverage").waitFor();
    assert.equal(flow.starts.length, 1);
  } finally {
    await page.close();
  }
});
test("polling reveals ungraded native captures and their final result without a refresh or duplicate",async()=>{
  const flow=await fixture({saved:true,running:true,nativeCapture:true,repeats:1,pagePath:"/benchmark/?run=run-one"});
  const {page}=flow;
  try{
    await page.locator(".benchmark-coverage").waitFor();
    const original=runFor({dataset,case_id:"P01",mode:"rag",repeats:1}).result.rows[0];
    const partial={...original,status:"retrieved_ungraded",native_run_id:"native-capture-one",source_complete:null,
      actual_retrieval:{activities:0,sections:0,applicable:true},
      required_source_coverage:{...original.required_source_coverage,found:0},
      metrics:{covered_goals:null,target_goals:null,source_quality_applicable:null},
      goals:original.goals.map(goal=>({...goal,covered:null})),calls:[],assertions:[]};
    flow.current.result.rows.push(partial);
    await page.waitForFunction(()=>document.querySelector('tr[data-metric="execution"] td')?.textContent==="Awaiting evaluation");
    assert.equal(await page.locator('tr[data-metric="sources"] td').first().textContent(),"0/8");
    assert.equal(await page.locator('tr[data-metric="activities"] td').first().textContent(),"0");
    assert.equal(flow.current.progress.completed,0,"captured source evidence is not a completed grading count");
    flow.current.result.rows[0]={...original,status:"passed",native_run_id:"native-capture-one",source_complete:true,required_source_coverage:{...original.required_source_coverage,found:8}};
    await page.waitForFunction(()=>document.querySelector('tr[data-metric="execution"] td')?.textContent==="Completed");
    assert.equal(await page.locator('tr[data-metric="sources"] td').first().textContent(),"8/8");
    assert.equal(flow.current.result.rows.length,1);
    assert.equal(flow.starts.length,0);
  }finally{await page.close();}
});
test("Evals opens saved Benchmarks without submitting work", async () => {
  const flow = await fixture({ pagePath: "/resultaten/", saved: true });
  const { page } = flow;
  try {
    await page.locator(".search-eval-card").first().waitFor();
    assert.equal(await page.locator(".eval-benchmark").count(), 0);
    await page.getByRole("link", { name: "Benchmark", exact: true }).click();
    await page.locator(".benchmark-coverage").waitFor();
    assert.equal(await page.locator("#benchmark-planner").isVisible(), false);
    assert.deepEqual(flow.mutations, []);
    assert.equal(flow.starts.length, 0);
  } finally { await page.close(); }
});

test("Run all displays the batch size and starts one deliberate retrieval run", async () => {
  const flow = await fixture({ saved: true });
  const { page } = flow;
  try {
    await page.locator(".benchmark-coverage").waitFor();
    assert.deepEqual(flow.mutations, []);
    assert.equal(await page.getByRole("button", { name: "Run all benchmarks", exact: true }).count(), 0);
    await page.getByRole("button", { name: "New benchmark", exact: true }).click();
    await page.getByLabel("Question", { exact: true }).selectOption({ label: "All questions" });
    await page.locator("#plan-status").getByText(/18 questions.*180 executions/).waitFor();
    assert.equal(flow.starts.length, 0);
    assert.equal(await page.getByLabel("Mode", { exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "Start benchmark", exact: true }).click();
    await page.waitForURL("**/benchmark/?run=run-one");
    await page.locator(".benchmark-coverage").waitFor();
    assert.equal(flow.starts.length, 1);
    assert.deepEqual({ ...flow.starts[0], request_id: "id" }, { scope: "all", repeats: 2, request_id: "id" });
    assert.equal(await page.locator("#history-question option").count(), 18);
    await page.locator("#history-question").selectOption("regression-12-20261118:IND26-01");
    assert.equal(await page.locator("#run-question").textContent(), questions[17].title);
    await page.reload();
    await page.locator(".benchmark-coverage").waitFor();
    assert.equal(flow.starts.length, 1);
  } finally { await page.close(); }
});
test("saved whole-suite results show the leaders and let keyboard users open a question the demo missed", async () => {
  const { page, starts } = await fixture({ savedAll: true, mobile: true });
  try {
    await page.locator(".benchmark-coverage").waitFor();
    const leaderboard = page.getByRole("table", { name: "Source retrieval leaderboard" });
    assert.equal(await leaderboard.count(), 1);
    const leaders = leaderboard.getByRole("row").filter({ hasText: "Tied for best" });
    assert.equal(await leaders.count(), 4);
    assert.match(await leaders.first().textContent(), /18\/18 · 100%/);
    const baseline = leaderboard.getByRole("row").filter({ hasText: "Current demo search" });
    assert.match(await baseline.textContent(), /17\/18 · 94%/);
    await baseline.getByRole("button", { name: "Guided search", exact: true }).press("Enter");
    const missed = baseline.locator("xpath=following-sibling::tr[1]").getByRole("button", {
      name: questions[17].title, exact: true,
    });
    await missed.press("Enter");
    assert.equal(await page.locator("#run-question").textContent(), questions[17].title);
    const coverage = page.getByRole("tabpanel").locator(".benchmark-coverage");
    assert.equal(await coverage.locator("thead").first().getByRole("columnheader", { name: "Guided search", exact: true }).count(), 1);
    assert.equal(await coverage.locator('[data-metric="method"]').getByRole("cell", { name: "Guided search", exact: true }).count(), 1);
    assert.equal(await coverage.locator('[data-metric="filters"]').getByRole("cell", { name: "From the question when applicable", exact: true }).count(), 1);
    assert.equal(await page.getByRole("tab", { name: "Run 2", exact: true }).getAttribute("aria-selected"), "true");
    assert.equal(await page.evaluate(() => document.activeElement.id), "run-question");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.reload();
    await leaderboard.waitFor();
    assert.equal(starts.length, 0);
  } finally { await page.close(); }
});
test("comparison properties are rows and repetitions remain separate accessible tabs", async () => {
  const { page } = await fixture({
    saved: true,
    pagePath: "/benchmark/?run=run-one",
  });
  try {
    await page.locator(".benchmark-coverage").waitFor();
    assert.deepEqual(
      await page.locator(".benchmark-coverage>thead th").allTextContents(),
      [
        "Metric",
        "Variant 1",
        "Variant 2",
        "Variant 3",
        "Variant 4",
        "Variant 5",
      ],
    );
    assert.equal(
      await page
        .getByRole("tab", { name: "Run 1", exact: true })
        .getAttribute("aria-selected"),
      "true",
    );
    assert.equal(await page.getByRole("tabpanel").count(), 1);
    const source = page.locator('tr[data-metric="sources"]');
    assert.match(await source.innerText(), /3\/8/);
    assert.doesNotMatch(await source.innerText(), /5\/8/);
    assert.match(
      await page.locator('tr[data-metric="activities"]').innerText(),
      /Activities retrieved/,
    );
    assert.equal(
      await page
        .locator('tr[data-metric="activities"] td')
        .first()
        .textContent(),
      "1",
    );
    assert.match(
      await page.locator('tr[data-metric="method"]').innerText(),
      /Keyword search/,
    );
    assert.match(
      await page.locator('tr[data-metric="selection"]').innerText(),
      /3 source sections/,
    );
    assert.equal(
      await page.locator('tr[data-metric="searches"] td').nth(3).textContent(),
      "Source sections",
    );
    assert.equal(
      await page.locator('tr[data-metric="storage"] td').nth(3).textContent(),
      "Files · activities",
    );
    assert.equal(
      await page.locator('tr[data-metric="expansion"] td').nth(3).textContent(),
      "No",
    );
    assert.equal(
      await page.locator('tr[data-metric="expansion"] td').last().textContent(),
      "Yes",
    );
    await page.getByRole("tab", { name: "Run 2", exact: true }).click();
    assert.match(
      await page.locator('tr[data-metric="sources"]').innerText(),
      /5\/8/,
    );
    assert.doesNotMatch(
      await page.locator('tr[data-metric="sources"]').innerText(),
      /3\/8/,
    );
    assert.equal(
      await page
        .locator('tr[data-metric="activities"] td')
        .first()
        .textContent(),
      "2",
    );
    await page
      .getByRole("button", { name: /Run 2.*Variant 1.*5\/8/ })
      .click();
    assert.equal(
      await page
        .locator(".benchmark-evidence")
        .getByText(expected.text, { exact: true })
        .count(),
      1,
    );
    assert.match(
      await page.locator(".benchmark-evidence").innerText(),
      /Found/,
    );
    assert.equal(await page.evaluate(() => window.injected === true), false);
  } finally {
    await page.close();
  }
});
test("query time includes query embedding while shared preparation and historical ranking stay separate", async () => {
  const { page } = await fixture({
    saved: true,
    timed: true,
    pagePath: "/benchmark/?run=run-one",
  });
  try {
    await page.locator(".benchmark-coverage").waitFor();
    const timing = page.locator('tr[data-metric="timing"]');
    assert.equal(
      await timing.locator("th").textContent(),
      "Search time including query embedding (ms)",
    );
    assert.deepEqual(await timing.locator("td").allTextContents(), [
      "100",
      "Unknown",
      "Unknown",
      "Unknown",
      "Unknown",
    ]);
    assert.equal(
      await page
        .locator('tr[data-metric="preparation"] td')
        .first()
        .textContent(),
      "5,000",
    );
    await page
      .getByRole("button", { name: /Run 1.*Variant 1.*3\/8/ })
      .click();
    const detail = page.locator(".benchmark-evidence");
    assert.equal(
      await detail
        .getByRole("row", { name: /^Ranking time \(ms\)/ })
        .locator("td")
        .first()
        .textContent(),
      "4.609",
    );
    assert.equal(
      await detail
        .getByRole("row", { name: /^Query embedding \(ms\)/ })
        .locator("td")
        .first()
        .textContent(),
      "20",
    );
    assert.equal(
      await detail
        .getByRole("row", { name: /^Query embedding from cache/ })
        .locator("td")
        .first()
        .textContent(),
      "No",
    );
    assert.equal(
      await detail
        .getByRole("row", { name: /^Model loading \(shared, ms\)/ })
        .locator("td")
        .first()
        .textContent(),
      "2,000",
    );
    assert.doesNotMatch(await detail.innerText(), /Measured search time/);
    await page.getByRole("tab", { name: "Run 2", exact: true }).click();
    assert.equal(
      await page.locator('tr[data-metric="timing"] td').first().textContent(),
      "Unknown",
    );
    assert.equal(
      await page.locator('tr[data-metric="preparation"]').count(),
      0,
    );
  } finally {
    await page.close();
  }
});
test("configured third repetition supports arrow and home/end keyboard navigation without starting work", async () => {
  const flow = await fixture({
    saved: true,
    repeats: 3,
    pagePath: "/benchmark/?run=run-one",
  });
  const { page } = flow;
  try {
    const first = page.getByRole("tab", { name: "Run 1", exact: true });
    await first.focus();
    await page.keyboard.press("End");
    const third = page.getByRole("tab", { name: "Run 3", exact: true });
    assert.equal(await third.getAttribute("aria-selected"), "true");
    assert.equal(
      await third.evaluate((node) => document.activeElement === node),
      true,
    );
    assert.equal(
      await page.getByRole("tabpanel").getAttribute("aria-labelledby"),
      await third.getAttribute("id"),
    );
    await page.keyboard.press("Home");
    assert.equal(await first.getAttribute("aria-selected"), "true");
    assert.equal(flow.starts.length, 0);
  } finally {
    await page.close();
  }
});

test("a partial run distinguishes a proven failed attempt from never-executed variants", async () => {
  const { page } = await fixture({
    saved: true,
    partial: true,
    pagePath: "/benchmark/?run=run-one",
  });
  try {
    const status = page.locator('tr[data-metric="execution"]');
    await status.waitFor();
    assert.equal(
      await status.getByText("Execution error", { exact: true }).count(),
      1,
    );
    assert.equal(await status.locator("td").first().textContent(), "Completed");
    assert.equal(
      await page
        .locator('tr[data-metric="activities"] td')
        .last()
        .textContent(),
      "Unknown",
    );
    assert.equal(
      await page.locator('tr[data-metric="sources"] td').last().textContent(),
      "—",
    );
    await page.getByRole("tab", { name: "Run 2", exact: true }).click();
    assert.equal(
      await page
        .locator('tr[data-metric="execution"]')
        .getByText("Not run", { exact: true })
        .count(),
      2,
    );
    assert.equal(
      await page
        .locator('tr[data-metric="activities"] td')
        .last()
        .textContent(),
      "—",
    );
  } finally {
    await page.close();
  }
});
test("a lost start response retries the same request id instead of creating a second run", async () => {
  const flow = await fixture({ uncertain: true });
  const { page } = flow;
  try {
    await page.getByRole("button", { name: "New benchmark", exact: true }).click();
    await page
      .getByRole("button", { name: "Start benchmark", exact: true })
      .click();
    await page.locator("#plan-status.benchmark-error").waitFor();
    await page
      .getByRole("button", { name: "Start benchmark", exact: true })
      .click();
    await page.waitForURL("**/benchmark/?run=run-one");
    assert.equal(flow.starts.length, 2);
    assert.equal(flow.created.size, 1);
    assert.equal(flow.starts[0].request_id, flow.starts[1].request_id);
  } finally {
    await page.close();
  }
});
test("mobile keeps the page bounded while all variant columns can be panned", async () => {
  const { page } = await fixture({
    saved: true,
    mobile: true,
    pagePath: "/benchmark/?run=run-one",
  });
  try {
    await page.locator(".benchmark-coverage").waitFor();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    assert.equal(await page.locator(".benchmark-coverage thead th").count(), 6);
    assert.equal(
      await page
        .locator(".benchmark-table-scroll")
        .first()
        .evaluate((node) => node.scrollWidth > node.clientWidth),
      true,
    );
    await page.locator(".benchmark-coverage-value").first().click();
    const close = page.getByRole("button", {
      name: "Close source check",
      exact: true,
    });
    const bounds = await close.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 375);
    await page
      .locator(".benchmark-table-scroll")
      .first()
      .evaluate((node) => (node.scrollLeft = node.scrollWidth));
    const source = await page
      .locator(".benchmark-evidence-table tbody th[scope=row]")
      .first()
      .boundingBox();
    assert.ok(source.x >= 0 && source.x + source.width <= 375);
    for (const zoom of [1, 2]) {
      if (zoom === 2)
        await page.addStyleTag({ content: "html{font-size:200%}" });
      await page
        .locator(".benchmark-table-scroll")
        .first()
        .evaluate((node) => (node.scrollLeft = node.scrollWidth));
      const geometry = await page
        .locator(".benchmark-evidence-table")
        .first()
        .evaluate((table) => {
          const row = table.tBodies[0].rows[0],
            source = row.cells[0].getBoundingClientRect(),
            last = row.cells[row.cells.length - 1],
            range = document.createRange();
          range.selectNodeContents(last);
          const text = range.getBoundingClientRect();
          return {
            sourceRight: source.right,
            textLeft: text.left,
            textRight: text.right,
          };
        });
      assert.ok(
        geometry.textLeft >= geometry.sourceRight && geometry.textRight <= 375,
      );
    }
    const closeAfterPan = await close.boundingBox();
    assert.ok(
      closeAfterPan.x >= 0 && closeAfterPan.x + closeAfterPan.width <= 375,
    );
    await close.click();
    await page
      .getByRole("button", { name: "New benchmark", exact: true })
      .click();
    await page.getByLabel("Question", { exact: true }).focus();
    await page.keyboard.press("Tab");
    assert.equal(
      await page
        .getByLabel("Mode", { exact: true })
        .evaluate((node) => document.activeElement === node),
      true,
    );
  } finally {
    await page.close();
  }
});
test("stop and terminal handoff retain the selected question and never start another benchmark", async () => {
  const flow = await fixture({
    saved: true,
    running: true,
    pagePath: "/benchmark/?run=run-one",
  });
  const { page } = flow;
  try {
    await page
      .getByRole("button", { name: "Stop benchmark", exact: true })
      .click();
    await page
      .locator("#run-status")
      .getByText(/Cancelled/)
      .waitFor();
    assert.equal(flow.cancelled, true);
    await page
      .getByRole("button", { name: "Discuss in Codex", exact: true })
      .click();
    await page
      .getByText("Terminal command copied.", { exact: true })
      .waitFor();
    assert.match(
      await page.evaluate(() => window.copiedHandoff),
      /^codex --cd /,
    );
    assert.equal(flow.starts.length, 0);
  } finally {
    await page.close();
  }
});

test("the planner hides saved runs and can return to benchmark home while a run updates", async () => {
  const flow = await fixture({ saved: true, running: true, pagePath: "/benchmark/?run=run-one" });
  try {
    await flow.page.locator(".benchmark-coverage").waitFor();
    await flow.page.getByRole("button", { name: "New benchmark", exact: true }).click();
    assert.equal(await flow.page.locator("#benchmark-history").isVisible(), false);
    flow.current.status = "completed";
    await flow.page.waitForFunction(() =>
      document.querySelector("#benchmark-run").selectedOptions[0]?.textContent.endsWith("Completed"),
    );
    assert.equal(await flow.page.locator("#benchmark-planner").isVisible(), true);
    assert.equal(await flow.page.locator("#benchmark-results").isVisible(), false);
    assert.equal(await flow.page.locator("#benchmark-history").isVisible(), false);
    await flow.page.getByRole("link", { name: "Back to saved runs" }).press("Enter");
    await flow.page.waitForURL("**/benchmark/");
    await flow.page.locator("#benchmark-history").waitFor();
    await flow.page.locator(".benchmark-coverage").waitFor();
    assert.equal(await flow.page.locator("#benchmark-planner").isVisible(), false);
    assert.equal(flow.starts.length, 0);
  } finally { await flow.page.close(); }
});
