(() => {
  const el = (id) => document.getElementById(id);
  const { t, current: language, activity, heading } = window.CoaLanguage;
  let session = "", source = { sources: [] }, currentRun = null, busy = false, pollVersion = 0, status = null, selectedSource = null;
  let englishActivities = {};
  const errorKeys = {
    "Testsessie bestaat niet meer; start een nieuwe sessie.": "sessionExpired",
    "Testsessie bestaat niet meer.": "sessionExpired",
    "Start eerst een testsessie.": "sessionExpired",
    "Er draait al een vraag in deze sessie. Wacht tot die klaar is.": "runBusy",
    "Er worden al tien vragen verwerkt. Probeer het straks opnieuw.": "capacityFull",
    "De demo is druk. Probeer het straks opnieuw.": "capacityFull",
    "Please enter a question of 1 to 1000 characters.": "questionInvalid",
    "Lokale opslag niet beschikbaar; herstart de demo.": "storageUnavailable",
  };
  const errorCodes = {
    capacity: "capacityFull",
    rate_limit: "rateLimited",
    ip_rate_limit: "ipRateLimited",
    demo_rate_limit: "demoRateLimited",
    session_cooldown: "sessionCooldown",
    visitor_busy: "visitorBusy",
    session_limit: "sessionLimited",
  };
  function requestError(key, retryAt) { return Object.assign(new Error(key), { code: key, retryAt }); }
  function retryDeadline(response, data) {
    if (response.status !== 429) return;
    const header = response.headers.get("Retry-After") || "";
    const seconds = Number.isSafeInteger(data.retry_after_seconds) && data.retry_after_seconds > 0
      ? data.retry_after_seconds
      : /^\d+$/.test(header) ? Number(header) : 0;
    if (Number.isSafeInteger(seconds) && seconds > 0) return Date.now() + seconds * 1000;
  }
  async function api(path, body) {
    let response;
    try {
      response = await fetch(path, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", "X-Test-Session": session },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch { throw requestError("networkFailed"); }
    let data;
    try { data = await response.json(); } catch { throw requestError("requestFailed"); }
    if (!response.ok) {
      throw requestError(errorCodes[data.code] || errorKeys[data.error] || "requestFailed", retryDeadline(response, data));
    }
    return data;
  }
  function setBusy(value) {
    busy = value;
    document.querySelectorAll(".run-control").forEach(item => { item.disabled = value; });
  }
  function statusMessage({ key, reason, retryAt }) {
    if (key !== "ipRateLimited" && key !== "demoRateLimited") {
      return t(key, reason ? { reason: t(reason) } : {});
    }
    const seconds = Math.ceil((retryAt - Date.now()) / 1000);
    if (!(seconds > 0)) return t(key + "UnknownWait");
    const unit = seconds >= 60 ? "minute" : "second";
    const amount = unit === "minute" ? Math.ceil(seconds / 60) : seconds;
    const wait = new Intl.NumberFormat(language(), { style: "unit", unit, unitDisplay: "long" }).format(amount);
    return t(key, { wait });
  }
  function renderStatus() {
    const parts = [];
    if (source.model_configuration?.offline_mock) parts.push(t("offlineTest"));
    if (status) parts.push(statusMessage(status));
    el("status").textContent = parts.join(" ");
    el("status").className = status?.error ? "error" : "";
  }
  function message(key, error = false, { reason, retryAt } = {}) {
    status = key ? { key, error, reason, retryAt } : null;
    renderStatus();
  }
  function node(tag, text, className) {
    const item = document.createElement(tag);
    if (text !== undefined) item.textContent = text;
    if (className) item.className = className;
    return item;
  }
  function sourceTitle(id) {
    const doc = source.sources.find(doc => doc.id === id);
    return activity(id, doc?.title || id);
  }
  function failureKey(error) {
    if (error === "budget: De uitgavenlimiet van de demo is bereikt.") return "projectBudgetFailure";
    if (error?.startsWith("tool:")) return "toolFailure";
    if (error?.startsWith("output:")) return "outputFailure";
    return "runtimeFailure";
  }
  function quotedPassage(text, quotes) {
    const block = node("blockquote");
    block.lang = "nl";
    const ranges = quotes.map(quote => ({ start: text.indexOf(quote), end: text.indexOf(quote) + quote.length }))
      .filter(range => range.start >= 0).sort((a, b) => a.start - b.start);
    let cursor = 0;
    for (const range of ranges) {
      if (range.start < cursor) continue;
      block.append(document.createTextNode(text.slice(cursor, range.start)), node("mark", text.slice(range.start, range.end)));
      cursor = range.end;
    }
    block.append(document.createTextNode(text.slice(cursor)));
    return block;
  }
  function localizedPassage(sourceId, date, sectionId, original, disclosedOriginal = original) {
    if (language() !== "en" || !date) return original;
    const activityTranslation = englishActivities?.[sourceId];
    if (activityTranslation?.date !== date) return original;
    const text = activityTranslation.sections?.[sectionId];
    if (typeof text !== "string" || !text.trim()) return original;
    const translation = node("p", text, "translated-passage");
    translation.lang = "en";
    const disclosure = node("details", undefined, "original-source");
    disclosure.append(node("summary", t("showOriginalDutch")), ...disclosedOriginal);
    return [node("small", t("englishTranslation")), translation, disclosure];
  }
  function positionOpenInfo() {
    document.querySelectorAll(".info-trigger").forEach(button => {
      const info = el(button.getAttribute("popovertarget"));
      if (!info.matches(":popover-open")) return;
      const trigger = button.getBoundingClientRect();
      const panel = info.getBoundingClientRect();
      info.style.left = Math.max(16, Math.min(trigger.left, window.innerWidth - panel.width - 16)) + "px";
      info.style.top = Math.max(16, Math.min(trigger.bottom + 8, window.innerHeight - panel.height - 16)) + "px";
    });
  }
  document.querySelectorAll(".info-trigger").forEach(button => {
    const info = el(button.getAttribute("popovertarget"));
    info.addEventListener("toggle", () => {
      button.setAttribute("aria-expanded", String(info.matches(":popover-open")));
      positionOpenInfo();
    });
  });
  window.addEventListener("resize", positionOpenInfo);
  window.addEventListener("scroll", positionOpenInfo, { passive: true });
  function showRun(run) {
    currentRun = run;
    const answerLanguage = run.context?.answer_language || "nl";
    el("result").hidden = false;
    el("result-title").textContent = t(run.status === "failed" ? "failedTitle" : "answer");
    el("answer").textContent = run.status === "failed" ? t(failureKey(run.error)) : run.result?.answer?.text || t("pendingAnswer");
    el("answer").lang = run.result?.answer?.text ? answerLanguage : language();
    el("answer").classList.toggle("error", run.status === "failed");
    const citations = run.result?.answer?.citations || [];
    const calls = run.result?.tool_calls || [];
    const citedSections = new Map();
    for (const citation of citations) {
      const section = calls.flatMap(call => call.result?.hits || []).find(hit =>
        hit.section.source_id === citation.source_id && hit.section.source_date === citation.source_date &&
        hit.section.id === citation.section_id && citation.quote && hit.section.text.includes(citation.quote))?.section;
      if (!section) continue;
      const key = JSON.stringify([section.source_id, section.source_date, section.id]);
      if (!citedSections.has(key)) citedSections.set(key, { section, quotes: new Set() });
      citedSections.get(key).quotes.add(citation.quote);
    }
    el("citations").replaceChildren();
    for (const { section, quotes } of citedSections.values()) {
      const evidence = node("article", undefined, "retrieved cited-source");
      evidence.dataset.source = section.source_id;
      evidence.dataset.section = section.id;
      evidence.append(node("h3", sourceTitle(section.source_id) + " · " + heading(section.heading)));
      const original = Array.from(quotes, quote => quotedPassage(quote, []));
      const fullOriginal = quotedPassage(section.text, [...quotes]);
      evidence.append(...localizedPassage(section.source_id, section.source_date, section.id, original, [fullOriginal]));
      evidence.append(node("small", t("published", { date: section.source_date })));
      el("citations").append(evidence);
    }
    el("answer-sources").hidden = !citedSections.size;
    el("tools").replaceChildren();
    calls.forEach((call, index) => {
      const item = node("li", undefined, "search-action");
      const step = node("details", undefined, "search-step");
      const goal = answerLanguage === language() ? call.search_goal?.trim() : "";
      step.append(node("summary", goal || t("searchAction", { number: index + 1 }), "search-query"));
      (call.result?.hits || []).forEach(hit => {
        const { section } = hit;
        const evidence = node("article", undefined, "retrieved");
        evidence.dataset.source = section.source_id;
        evidence.dataset.section = section.id;
        const quotes = citations.filter(c => c.source_id === section.source_id && c.source_date === section.source_date && c.section_id === section.id).map(c => c.quote);
        const original = quotedPassage(section.text, quotes);
        evidence.append(
          node("h3", sourceTitle(section.source_id) + " · " + heading(section.heading)),
          ...localizedPassage(section.source_id, section.source_date, section.id, [original]),
          node("small", t("published", { date: section.source_date })),
        );
        step.append(evidence);
      });
      if (call.error || call.status === "failed") step.append(node("p", t("searchFailed"), "error"));
      else if (call.status !== "completed") step.append(node("p", t("searchPending"), "muted"));
      item.append(step);
      el("tools").append(item);
    });
    el("search-actions-heading").textContent = t("searchActionsCount", { count: calls.length });
    el("tool-details").hidden = !calls.length;
  }
  function closeSourceDocument() {
    const trigger = document.querySelector('.source-document[aria-expanded="true"]');
    selectedSource = null;
    renderSourceLabels();
    trigger?.focus();
  }
  function renderSourceDocument() {
    const reader = el("activity-document");
    const doc = source.sources.find(doc => doc.id === selectedSource);
    reader.hidden = !doc;
    reader.replaceChildren();
    if (!doc) return;
    const header = node("header", undefined, "activity-document-header");
    const description = node("div");
    const title = node("h3", sourceTitle(doc.id), "activity-document-title");
    title.id = "activity-document-title";
    description.append(title, node("small", t("published", { date: doc.date })));
    const close = node("button", t("closeDocument"), "source-close");
    close.type = "button";
    close.addEventListener("click", closeSourceDocument);
    header.append(description, close);
    const sections = node("div", undefined, "source-document-sections");
    doc.sections.forEach(section => {
      const item = node("section", undefined, "source-section");
      item.id = "source-" + doc.id + "-" + section.id;
      const text = node("p", section.text);
      text.lang = "nl";
      item.append(node("h4", heading(section.heading)), ...localizedPassage(doc.id, doc.date, section.id, [text]));
      sections.append(item);
    });
    reader.append(header, sections);
  }
  function renderSourceLabels() {
    document.querySelectorAll(".source-document").forEach(item => {
      item.textContent = sourceTitle(item.dataset.source);
      item.setAttribute("aria-expanded", String(item.dataset.source === selectedSource));
    });
    renderSourceDocument();
  }
  function renderLanguage() {
    el("question").placeholder = t("questionPlaceholder");
    el("result").setAttribute("aria-label", t("resultLabel"));
    document.querySelectorAll("[data-example]").forEach(button => { button.title = t(button.dataset.example); });
    document.querySelectorAll(".info-trigger").forEach(button => { button.setAttribute("aria-label", t(button.dataset.infoLabel)); });
    renderSourceLabels();
    renderStatus();
    if (currentRun) showRun(currentRun);
    positionOpenInfo();
  }
  window.addEventListener("languagechange", renderLanguage);
  async function watch(run) {
    const version = ++pollVersion;
    setBusy(true);
    showRun(run);
    message(null);
    try {
      while (run.status === "pending") {
        await new Promise(resolve => setTimeout(resolve, 750));
        run = await api("/api/runs/" + run.id);
        if (version !== pollVersion) return;
      }
      showRun(run);
      const retryableFailure = run.status === "failed" && failureKey(run.error) !== "projectBudgetFailure";
      message(retryableFailure ? "failedStatus" : null, retryableFailure);
    } catch (error) { message(error.code || "requestFailed", true, { retryAt: error.retryAt }); }
    finally { if (version === pollVersion) setBusy(false); }
  }
  async function begin() {
    if (busy) return;
    if (!source.runtime_ready) { message("runtimeUnavailable", true); return; }
    setBusy(true);
    message("starting");
    try {
      const run = await api("/api/runs", { question: el("question").value.trim(), top_k: 3, answer_language: language() });
      await watch(run);
    } catch (error) {
      setBusy(false);
      message(error.code || "requestFailed", true, { retryAt: error.retryAt });
    }
  }
  el("form").addEventListener("submit", event => { event.preventDefault(); begin(); });
  el("question").addEventListener("input", () => {
    document.querySelectorAll(".info-popover:popover-open").forEach(info => info.hidePopover());
    el("result").hidden = true;
    currentRun = null;
    message(null);
  });
  document.querySelectorAll("[data-example]").forEach(button => button.addEventListener("click", () => {
    if (busy) return;
    const question = el("question");
    question.value = t(button.dataset.example);
    question.dispatchEvent(new Event("input", { bubbles: true }));
    question.focus();
    question.setSelectionRange(0, 0);
    question.scrollTop = 0;
  }));
  async function createSession() {
    const data = await api("/api/session", { seen_question_ids: [] });
    session = data.session_id;
    try { sessionStorage.setItem("coa-test-session", session); } catch {}
    return data.summary;
  }
  renderLanguage();
  (async () => {
    setBusy(true);
    try {
      [source, englishActivities] = await Promise.all([
        api("/api/source"),
        fetch("/assets/activities.en.json").then(response => response.ok ? response.json() : {}).catch(() => ({})),
      ]);
      source.sources.forEach(doc => {
        const trigger = node("button", sourceTitle(doc.id), "source-document");
        trigger.type = "button";
        trigger.dataset.source = doc.id;
        trigger.setAttribute("aria-expanded", "false");
        trigger.setAttribute("aria-controls", "activity-document");
        trigger.addEventListener("click", () => {
          selectedSource = selectedSource === doc.id ? null : doc.id;
          renderSourceLabels();
          const reader = el("activity-document");
          const header = reader.querySelector("header");
          if (header && header.getBoundingClientRect().bottom > window.innerHeight) {
            reader.scrollIntoView({ block: "start" });
          }
        });
        el("source-sections").append(trigger);
      });
      try { session = sessionStorage.getItem("coa-test-session") || ""; } catch { session = ""; }
      let summary;
      try {
        if (!session) throw new Error();
        summary = await api("/api/session");
      } catch { summary = await createSession(); }
      setBusy(false);
      el("question").focus();
      const pending = summary.runs.find(run => run.status === "pending");
      if (pending) {
        el("question").value = pending.question;
        await watch(pending);
      } else if (!source.runtime_ready) message("runtimeUnavailable", true);
    } catch (error) {
      message("loadFailed", true, { reason: error.code || "requestFailed" });
      setBusy(false);
    }
  })();
})();
