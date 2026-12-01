// Run with COA_PLAYWRIGHT_CORE=/path/to/playwright-core and COA_CHROME=/path/to/chrome.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after, before } from "node:test";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.COA_PLAYWRIGHT_CORE || "playwright-core");
const site = new URL("../../../static/", import.meta.url);

const parkSchedule = "Iedere vrijdag van 10.00 tot 12.00 uur.";
const searchResult = {
  hits: [{
    section: {
      id: "S2", source_id: "ACT-PARK-007", source_date: "2026-11-05",
      heading: "Wanneer?", text: parkSchedule,
    },
  }],
};

let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.COA_CHROME, headless: true });
});
after(async () => { await browser?.close(); });

async function answerQuestion(t, language, goals) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  if (language === "nl") {
    await page.addInitScript(() => localStorage.setItem("coa-demo-language", "nl"));
  }
  await page.route("**/*", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ path: new URL("index.html", site).pathname });
    if (path.startsWith("/assets/")) {
      return route.fulfill({ path: new URL(path.replace("/assets/", "site/"), site).pathname });
    }
    if (path === "/api/source") return route.fulfill({ json: { sources: [], runtime_ready: true } });
    if (path === "/api/session") {
      return route.fulfill({ json: { session_id: "local-test", summary: { runs: [] } } });
    }
    if (path === "/api/runs") {
      return route.fulfill({
        json: {
          id: "r-1-1", status: "completed", context: { answer_language: language },
          result: {
            answer: { text: language === "en" ? "Park maintenance takes place on Fridays." : "Parkonderhoud is op vrijdag." },
            tool_calls: [
              { query: "Outside, on Wednesday or Friday", search_goal: goals[0], status: "completed" },
              { query: "buiten woensdag vrijdag parkonderhoud", search_goal: goals[1], status: "completed", result: searchResult },
              { query: "parkonderhoud locatie", status: "completed" },
            ],
          },
        },
      });
    }
    return route.abort();
  });
  await page.goto("http://coa.test/");
  await page.locator("#question").fill("What outdoor activities can I do on a Wednesday or Friday?");
  await page.locator('#form button[type="submit"]').click();
  await page.locator("#tool-details").waitFor();
  return page;
}

test("English searches show their public goals and open the original source passage", async t => {
  const goals = ["Find outdoor activities on Wednesday or Friday", "Check the park maintenance schedule"];
  const page = await answerQuestion(t, "en", goals);
  const rows = page.locator("#tools summary");

  assert.deepEqual(await rows.allTextContents(), [...goals, "Search 3"]);
  await rows.nth(1).focus();
  await page.keyboard.press("Enter");
  await page.getByText(parkSchedule, { exact: true }).waitFor();
});

test("the desktop answer panel fits the text reading area", async t => {
  const page = await answerQuestion(t, "en", []);
  const unusedWidth = await page.locator(".answer-panel").evaluate(panel => {
    const style = getComputedStyle(panel);
    const contentWidth = panel.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return contentWidth - panel.querySelector("#answer").getBoundingClientRect().width;
  });
  assert.ok(unusedWidth < 2, `The panel extends ${unusedWidth}px past the text reading area`);
});

test("Dutch searches use Dutch labels and switching the interface uses localized fallback labels", async t => {
  const goals = ["Zoek buitenactiviteiten op woensdag of vrijdag", "Controleer het schema van parkonderhoud"];
  const page = await answerQuestion(t, "nl", goals);
  const rows = page.locator("#tools summary");

  assert.deepEqual(await rows.allTextContents(), [...goals, "Zoekactie 3"]);
  await page.locator("#language-trigger").click();
  await page.getByRole("button", { name: "English" }).click();
  assert.deepEqual(await rows.allTextContents(), ["Search 1", "Search 2", "Search 3"]);
  await page.locator("#language-trigger").click();
  await page.getByRole("button", { name: "Nederlands" }).click();
  assert.deepEqual(await rows.allTextContents(), [...goals, "Zoekactie 3"]);
});

test("the English guide begins with the visitor's question and keeps the Dutch guide available", async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route("**/*", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/techniek/") return route.fulfill({ path: new URL("site/technical.html", site).pathname });
    if (path.startsWith("/assets/")) {
      return route.fulfill({ path: new URL(path.replace("/assets/", "site/"), site).pathname });
    }
    return route.abort();
  });
  await page.goto("http://coa.test/techniek/");
  const article = page.getByRole("article");
  const opening = article.locator("p:visible").first();
  assert.equal(await opening.innerText(),
    "Imagine asking the COA assistant: “What outdoor activities can I do on a Wednesday or Friday?”");
  assert.equal(await opening.evaluate(element => element.previousElementSibling?.matches(".rag-architecture")), true);
  assert.deepEqual(await article.getByRole("heading").allInnerTexts(), [
    "How does the COA Assistant work?",
    "What’s in the database?",
    "How does embedding work?",
    "How does the search tool find passages?",
  ]);
  const diagram = article.getByRole("img", { name: "How does the COA assistant work?" });
  assert.match(await diagram.textContent(), /Retrieval/);
  assert.equal(await diagram.locator('[data-node="search"] text').textContent(), "Search tool");
  assert.equal(await diagram.locator('[data-node="model"] text').textContent(), "Language model");
  assert.match(await article.innerText(), /sends a search query to the search tool/);
  assert.match(await article.innerText(), /retrieval-augmented generation \(RAG\)/);
  assert.match(await article.innerText(), /Park maintenance/);
  assert.doesNotMatch(await article.innerText(), /parkonderhoud|woensdag/i);

  await page.locator("#language-trigger").click();
  await page.getByRole("button", { name: "Nederlands" }).click();
  assert.match(await article.innerText(), /De database voorbereiden/);
  assert.match(await article.innerText(), /Hoe gebruikt het brein \(LLM\) de RAG\?/);
});
