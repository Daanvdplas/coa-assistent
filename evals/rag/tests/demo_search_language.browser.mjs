// Run with COA_PLAYWRIGHT_CORE=/path/to/playwright-core and COA_CHROME=/path/to/chrome.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after, before } from "node:test";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.COA_PLAYWRIGHT_CORE || "playwright-core");
const site = new URL("../../../static/", import.meta.url);

const parkSchedule = "Iedere vrijdag van 10.00 tot 12.00 uur.";
const parkQuote = "vrijdag van 10.00 tot 12.00";
const englishSchedule = "Every Friday from 10:00 to 12:00.";
const searchResult = {
  hits: [{
    section: {
      id: "S2", source_id: "ACT-PARK-007", source_date: "2026-11-05",
      heading: "Wanneer?", text: parkSchedule,
    },
  }],
};
const parkSection = searchResult.hits[0].section;
const park = {
  id: parkSection.source_id, title: "Parkonderhoud", date: parkSection.source_date, sections: [parkSection],
};
const parkTranslation = {
  date: park.date, title: "Park maintenance", sections: { S2: englishSchedule },
};

let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.COA_CHROME, headless: true });
});
after(async () => { await browser?.close(); });

async function openDemo(t, language, goals, { sources = [], translations, citations, ...browserOptions } = {}) {
  const page = await browser.newPage(browserOptions);
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  if (language === "nl") {
    await page.addInitScript(() => localStorage.setItem("coa-demo-language", "nl"));
  }
  await page.route("**/*", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ path: new URL("index.html", site).pathname });
    if (path === "/assets/activities.en.json") {
      return translations ? route.fulfill({ json: translations }) : route.fulfill({ status: 404 });
    }
    if (path.startsWith("/assets/")) {
      return route.fulfill({ path: new URL(path.replace("/assets/", "site/"), site).pathname });
    }
    if (path === "/api/source") return route.fulfill({ json: { sources, runtime_ready: true } });
    if (path === "/api/session") {
      return route.fulfill({ json: { session_id: "local-test", summary: { runs: [] } } });
    }
    if (path === "/api/runs") {
      return route.fulfill({
        json: {
          id: "r-1-1", status: "completed", context: { answer_language: language },
          result: {
            answer: {
              text: language === "en" ? "Park maintenance takes place on Fridays." : "Parkonderhoud is op vrijdag.",
              citations,
            },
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
  await page.waitForFunction(() => !document.querySelector('#form button[type="submit"]').disabled);
  return page;
}

async function answerQuestion(t, language, goals, fixture) {
  const page = await openDemo(t, language, goals, fixture);
  await page.locator("#question").fill("What outdoor activities can I do on a Wednesday or Friday?");
  await page.locator('#form button[type="submit"]').click();
  await page.locator("#tool-details").waitFor();
  return page;
}

test("the activities are displayed above the question", async t => {
  const sources = Array.from({ length: 12 }, (_, i) => ({ ...park, id: `ACT-${i + 1}` }));
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const mobile = viewport.width < 650;
    const page = await openDemo(t, "en", [], { sources, viewport, isMobile: mobile, hasTouch: mobile });
    const order = await page.locator(".demo-main").evaluate(main => {
      const activities = main.querySelector("#source").getBoundingClientRect();
      const question = main.querySelector("#form").getBoundingClientRect();
      return activities.bottom <= question.top;
    });
    assert.ok(order, `Activities should appear before the question at ${viewport.width}px`);
    assert.equal(await page.getByRole("heading", { name: "Activities", exact: true }).count(), 1);
    assert.equal(await page.locator("#source-sections button").count(), 12);
    assert.equal(await page.locator("#form").evaluate(form => form.nextElementSibling.nextElementSibling.id), "result");
    const question = page.getByRole("textbox", { name: "Ask the COA assistant a question" });
    assert.equal(await page.locator("#question-privacy").count(), 0);
    assert.equal(await question.getAttribute("aria-describedby"), null);
  }
});

test("English source translations retain the exact Dutch evidence in every source surface", async t => {
  const page = await answerQuestion(t, "en", ["Find outdoor activities", "Check the schedule"], {
    sources: [park],
    translations: { [park.id]: parkTranslation },
    citations: [{ source_id: park.id, source_date: park.date, section_id: parkSection.id, quote: parkQuote }],
  });
  const cited = page.locator("#citations article");
  await cited.getByText(englishSchedule, { exact: true }).waitFor();
  const citedOriginal = cited.locator("blockquote");
  assert.equal(await citedOriginal.isVisible(), false);
  await cited.getByText("Show original Dutch", { exact: true }).focus();
  await page.keyboard.press("Enter");
  await citedOriginal.waitFor();
  assert.equal(await citedOriginal.getAttribute("lang"), "nl");
  assert.equal(await citedOriginal.textContent(), parkSchedule);
  assert.equal(await citedOriginal.locator("mark").textContent(), parkQuote);

  await page.getByText("Check the schedule", { exact: true }).click();
  const searchHit = page.locator("#tools article");
  await searchHit.getByText(englishSchedule, { exact: true }).waitFor();
  await searchHit.getByText("Show original Dutch", { exact: true }).click();
  assert.equal(await searchHit.locator("blockquote").textContent(), parkSchedule);
  assert.equal(await searchHit.locator("mark").textContent(), parkQuote);

  await page.getByRole("button", { name: "Park maintenance" }).click();
  const reader = page.locator("#activity-document");
  await reader.getByText(englishSchedule, { exact: true }).waitFor();
  await reader.getByText("Show original Dutch", { exact: true }).click();
  await reader.getByText(parkSchedule, { exact: true }).waitFor();

  await page.locator("#language-trigger").click();
  await page.getByRole("button", { name: "Nederlands" }).click();
  await reader.getByText(parkSchedule, { exact: true }).waitFor();
  assert.equal(await reader.getByText(englishSchedule, { exact: true }).count(), 0);
  await citedOriginal.waitFor();
  assert.equal(await citedOriginal.textContent(), parkQuote);
});

test("an English translation from another source date is never displayed", async t => {
  const page = await openDemo(t, "en", [], {
    sources: [park], translations: { [park.id]: { ...parkTranslation, date: "2026-10-28" } },
  });
  await page.getByRole("button", { name: "Park maintenance" }).click();
  const reader = page.locator("#activity-document");
  await reader.getByText(parkSchedule, { exact: true }).waitFor();
  assert.equal(await reader.getByText(englishSchedule, { exact: true }).count(), 0);
});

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
