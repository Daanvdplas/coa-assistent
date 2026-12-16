'use strict';
(async () => {
  const byId = id => document.getElementById(id);
  const list = byId('search-eval-list');
  if (!list) return;
  const benchmarkNav = byId('eval-benchmark-nav');
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined && text !== null) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const cards = [];
  let catalog;
  let active = null;
  let sessionId = null;
  const localOnly = 'Run search tests from a local copy.';
  const canRun = () => catalog?.can_run === true;
  const methodFor = id => catalog.methods.find(item => item.id === id);
  const modelName = id => catalog.embedding_models.find(item => item.id === id)?.label || id;
  async function request(url, options) {
    if (!['GET', 'HEAD'].includes((options?.method || 'GET').toUpperCase()) && !canRun()) throw new Error(localOnly);
    const response = await fetch(url, { cache: 'no-store', ...options });
    let payload;
    try { payload = await response.json(); } catch { throw new Error('The server returned an unreadable response.'); }
    if (!response.ok) throw new Error(typeof payload.error?.message === 'string' ? payload.error.message : typeof payload.error === 'string' ? payload.error : 'The search test is unavailable. Try again later.');
    return payload;
  }
  function state(card, text, type = '') {
    card.status.textContent = text;
    card.status.dataset.status = type;
  }
  function controls() {
    benchmarkNav.hidden = !canRun();
    for (const card of cards) {
      const usesEmbeddings = methodFor(card.method.value)?.uses_embeddings === true;
      card.method.disabled = Boolean(active);
      card.model.disabled = Boolean(active) || !usesEmbeddings;
      card.start.disabled = !canRun() || Boolean(active) || (usesEmbeddings && !catalog.embedding_models.some(model => model.available));
      card.stop.disabled = !canRun() || card.cancelling === true;
      card.modelLabel.textContent = usesEmbeddings ? 'Embedding model' : 'Embedding model (unused)';
    }
  }
  function sourceLabel(ref) {
    return [ref.source_title || ref.source_id, ref.heading || ref.section_id || ref.id].filter(Boolean).join(' · ');
  }
  const referenceKey=ref=>ref.source_id+':'+(ref.section_id || ref.id);
  function clearPresentation(card) {
    card.results.replaceChildren();
    renderExpectations(card);
    state(card,'');
  }
  function selectionChanged(card) {
    if (active)return;
    const choice={method:card.method.value,embedding_model:card.model.value};
    if (choice.method!==card.choice.method || choice.embedding_model!==card.choice.embedding_model) clearPresentation(card);
    card.choice=choice;
    controls();
  }
  function renderExpectations(card, retrieved = new Map(), goalScore) {
    const goals = node('ul', null, 'eval-goals');
    const shown = new Set();
    for (const goal of card.evaluation.expected_goals || []) {
      const item = node('li');
      const content = node('div', null, 'eval-goal-content');
      const alternatives = goal.alternatives || [];
      const references = new Set();
      for (const [index, option] of alternatives.entries()) {
        if (index) content.append(node('p', 'or', 'eval-source-or'));
        for (const ref of option) {
          const key = referenceKey(ref);
          references.add(key);
          card.references.set(key, ref);
          const alreadyShown = shown.has(key);
          if (alreadyShown && alternatives.length === 1) continue;
          shown.add(key);
          const source = node('div', null, 'eval-source');
          const heading = node('h4', sourceLabel(ref), 'eval-goal-source');
          const passage = retrieved.get(key);
          if (passage) {
            const summary = passage.querySelector('summary');
            const link = node('a', sourceLabel(ref));
            link.href = '#' + summary.id;
            link.addEventListener('click', event => {
              event.preventDefault();
              passage.open = true;
              summary.focus();
            });
            heading.replaceChildren(link);
          }
          source.append(heading);
          if (!passage && !alreadyShown) source.append(node('blockquote', ref.text, 'eval-goal-fragment'));
          content.append(source);
        }
      }
      card.goalReferences.set(goal.id, references);
      if (content.children.length) {
        item.append(content);
        goals.append(item);
      }
    }
    card.expectations.replaceChildren(node('summary', 'Expected source passages'));
    if (goalScore) card.expectations.append(goalScore);
    card.expectations.append(goals);
    card.expectations.hidden = !goals.children.length && !goalScore;
  }
  function renderResult(card, run) {
    if (!run.result || !Array.isArray(run.result.rows) || run.result.rows.length!==1 || !run.result.sources) throw new Error('This run has no verifiable source results.');
    const row=run.result.rows[0];
    card.results.replaceChildren();
    if (row.status==='error') {
      failed(card,row.reason || 'The local source check could not finish.');
      return;
    }
    const coverage = row.required_source_coverage;
    const known = coverage?.unit === 'sections' && Number.isInteger(coverage.found) &&
      Number.isInteger(coverage.total) && coverage.found >= 0 && coverage.found <= coverage.total;
    const applicable = known && coverage.applicable !== false && coverage.total > 0 &&
      row.metrics?.source_quality_applicable === true && typeof row.source_complete === 'boolean';
    const matched=new Set();
    if (applicable) {
      const goals=new Map((row.goals || []).map(goal=>[goal.id,goal]));
      if (goals.size!==card.goalReferences.size) throw new Error('The source check does not match the expected passages.');
      for (const [id,references] of card.goalReferences) {
        const goal=goals.get(id);
        if (typeof goal?.covered!=='boolean') throw new Error('The source check is missing a required source status.');
        for (const option of goal.alternatives || []) for (const ref of option) {
          const key=referenceKey(ref);
          if (ref.found===true && references.has(key)) matched.add(key);
        }
      }
    }
    const retrieved = new Map(), seen = new Set();
    const hits = node('ol', null, 'eval-hits');
    for (const call of row.calls || []) {
      for (const key of call.hits || []) {
        const source = run.result.sources[key];
        if (!source) throw new Error('A retrieved passage is missing from the result.');
        if (seen.has(key)) continue;
        seen.add(key);
        const identity = referenceKey(source);
        const item = node('li');
        item.dataset.sourceId = source.source_id;
        item.dataset.sectionId = source.id;
        const details = node('details');
        const summary = node('summary');
        summary.id = card.details.id + '-passage-' + seen.size;
        summary.append(node('span', sourceLabel(source), 'eval-hit-title'));
        const expected = card.references.get(identity);
        if (expected && ['source_id', 'source_title', 'source_date', 'heading', 'text'].every(field => source[field] === expected[field])) {
          retrieved.set(identity, details);
          if (matched.has(identity)) {
            item.classList.add('eval-expected-hit');
            const marker = node('span', null, 'eval-expected-mark');
            const check = node('span', '✓');
            check.setAttribute('aria-hidden', 'true');
            marker.append(check, ' ', node('span', 'Expected'));
            summary.append(marker);
          }
        }
        details.append(summary, node('blockquote', source.text, 'source-text'));
        item.append(details);
        hits.append(item);
      }
    }
    const score = node('p', coverage?.applicable === false || coverage?.total === 0 ? 'N/A' :
      known ? coverage.found + '/' + coverage.total + ' source sections found' : 'Source sections: unknown', 'eval-score');
    score.setAttribute('role', 'status');
    card.results.append(score);
    if (hits.children.length) card.results.append(node('h3', 'Retrieved passages'), hits);
    else card.results.append(node('p', 'No source passages found.'));
    const goalScore = applicable && (coverage.found !== row.metrics.covered_goals || coverage.total !== row.metrics.target_goals)
      ? node('p', row.metrics.covered_goals + '/' + row.metrics.target_goals + ' evidence goals met', 'eval-goal-score')
      : null;
    renderExpectations(card, retrieved, goalScore);
  }
  function failed(card, message) {
    clearPresentation(card);
    state(card,'Execution error: '+message,'error');
    card.results.replaceChildren();
  }
  function release(card) {
    clearTimeout(card.timer);card.runId=null;card.stop.hidden=true;card.cancelling=false;
    active = null; card.results.setAttribute('aria-busy', 'false'); controls();
  }
  async function poll(card, runId, selection) {
    if (active!==card || card.runId!==runId || card.cancelling)return;
    clearTimeout(card.timer);
    let terminal = false;
    try {
      const run = await request('/api/evals/rag/runs/' + encodeURIComponent(runId), {headers:{'x-session-id':sessionId}});
      if (active!==card || card.runId!==runId || card.cancelling)return;
      terminal = ['completed','failed','cancelled'].includes(run.status);
      if (run.run_id !== runId || run.eval_id !== card.evaluation.id) throw new Error('The returned run does not belong to this test.');
      if (run.status === 'completed') {
        if (run.method !== selection.method || (methodFor(run.method)?.uses_embeddings && run.embedding_model !== selection.embedding_model)) throw new Error('The run used different search settings from those selected.');
        if (methodFor(run.method)?.uses_embeddings) {
          const spec=catalog.embedding_models.find(model=>model.id===selection.embedding_model);
          const actual=run.embedding_identity;
          if (!spec?.repository || typeof actual?.model!=='string' || !actual.model.startsWith(spec.repository+'@') || !/^[0-9a-f]{40}$/.test(actual.model.slice(spec.repository.length+1)) || actual.dimensions!==spec.dimensions) throw new Error('The embedding model used does not match this run.');
        } else if (run.embedding_identity!==null || run.embedding_model!==null) throw new Error('Keyword search reported an unexpected embedding model.');
        card.status.textContent='';renderResult(card, run);release(card);return;
      }
      if (run.status === 'cancelled') {
        state(card,'Cancelled');card.results.replaceChildren();release(card);return;
      }
      if (run.status === 'failed') {
        failed(card, run.error?.message || 'The local search test failed to run.'); release(card); return;
      }
      if (!['preparing', 'running'].includes(run.status)) throw new Error('The server returned an unknown run status.');
      card.status.textContent = run.status === 'preparing' ? methodFor(selection.method)?.uses_embeddings ? 'Preparing ' + modelName(selection.embedding_model) + ' and the search index…' : 'Preparing the search index…' : 'Retrieving and checking source passages…';
      if (Number.isInteger(run.progress?.completed) && Number.isInteger(run.progress?.total) && run.progress.total > 0) card.status.textContent += ` ${run.progress.completed} of ${run.progress.total} complete.`;
      card.timer=setTimeout(() => poll(card, runId, selection), 750);
    } catch (error) {
      if (terminal) { failed(card, error.message); release(card); return; }
      state(card, 'Unknown status');
      card.status.textContent = error.message + ' The search test may still be running. Refresh its status.';
      const retry = node('button', 'Refresh status'); retry.type = 'button';
      retry.addEventListener('click', () => { retry.remove(); poll(card, runId, selection); }, { once: true });
      card.results.replaceChildren(retry);
    }
  }
  async function start(card) {
    if (!canRun() || active) return;
    const selection = { eval_id: card.evaluation.id, method: card.method.value, embedding_model: card.model.value };
    clearPresentation(card);active = card; controls(); state(card, 'Running'); card.status.textContent = 'Starting search test…'; card.results.replaceChildren(); card.results.setAttribute('aria-busy', 'true');
    try {
      if (!sessionId) {
        const session = await request('/api/session', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({seen_question_ids:[]})});
        if (typeof session.session_id !== 'string' || !session.session_id) throw new Error('Could not start a local session.');
        sessionId = session.session_id;
      }
      const run = await request('/api/evals/rag/runs', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-id':sessionId }, body: JSON.stringify(selection) });
      if (typeof run.run_id !== 'string' || run.eval_id !== card.evaluation.id) throw new Error('The server did not return a valid run.');
      card.runId=run.run_id;card.selection=selection;card.stop.hidden=false;card.stop.disabled=!canRun();
      await poll(card, run.run_id, selection);
    } catch (error) { failed(card, error.message); release(card); }
  }
  async function stop(card) {
    if (!canRun() || active!==card || !card.runId || card.cancelling)return;
    card.cancelling=true;card.stop.disabled=true;clearTimeout(card.timer);card.status.textContent='Stopping search test…';
    try {
      await request('/api/evals/rag/runs/'+encodeURIComponent(card.runId),{method:'DELETE',headers:{'x-session-id':sessionId}});
      card.cancelling=false;await poll(card,card.runId,card.selection);
    } catch(error) {
      card.cancelling=false;card.stop.disabled=!canRun();card.status.textContent=error.message+' Check whether the test is still running.';
      card.timer=setTimeout(()=>poll(card,card.runId,card.selection),750);
    }
  }
  function selectorField(label, select, helpName, options, introduction) {
    const field = node('div');
    const heading = node('div', null, 'eval-field-heading');
    const button = node('button', null, 'eval-info');
    button.type = 'button';
    button.setAttribute('aria-label', helpName);
    button.setAttribute('aria-expanded', 'false');
    const icon = node('span', 'i');
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);
    const help = node('div', null, 'eval-field-help');
    help.id = select.id + '-help';
    help.hidden = true;
    button.setAttribute('aria-controls', help.id);
    button.addEventListener('click', () => {
      help.hidden = !help.hidden;
      button.setAttribute('aria-expanded', String(!help.hidden));
    });
    button.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !help.hidden) {
        event.preventDefault();
        event.stopPropagation();
        button.click();
      }
    });
    if (introduction) help.append(node('p', introduction));
    const descriptions = node('dl');
    for (const [name, description] of options) {
      descriptions.append(node('dt', name), node('dd', description));
    }
    help.append(descriptions);
    heading.append(label, button);
    field.append(heading, select, help);
    return field;
  }
  function makeCard(evaluation) {
    const details = node('details', null, 'search-eval-card'); details.id = 'eval-' + evaluation.id;
    const summary = node('summary'); const title = node('span', evaluation.question, 'eval-card-title'); summary.append(title);
    const body = node('div', null, 'eval-card-body');
    const card = { details, evaluation, goalReferences: new Map(), references: new Map() };
    card.expectations = node('details', null, 'eval-expectations');
    renderExpectations(card);
    const form = node('div', null, 'eval-controls');
    const methodId = details.id + '-method'; const modelId = details.id + '-embedding';
    card.method = node('select'); card.method.id = methodId;
    const availableMethods = Array.isArray(evaluation.methods) ? catalog.methods.filter(method => evaluation.methods.includes(method.id)) : catalog.methods;
    availableMethods.forEach(method => { const option = node('option', method.label); option.value = method.id; card.method.append(option); });
    card.method.value = availableMethods.some(method => method.id === catalog.default_method) ? catalog.default_method : availableMethods[0]?.id;
    card.model = node('select'); card.model.id = modelId;
    catalog.embedding_models.forEach(model => { const option = node('option', model.label + (model.available ? '' : ' · unavailable')); option.value = model.id; option.disabled = !model.available; card.model.append(option); });
    card.model.value = catalog.embedding_models.some(model => model.id === catalog.default_embedding_model && model.available) ? catalog.default_embedding_model : catalog.embedding_models.find(model => model.available)?.id || '';
    const methodLabel = node('label', 'Search method'); methodLabel.htmlFor = methodId;
    card.modelLabel = node('label', 'Embedding model'); card.modelLabel.htmlFor = modelId;
    form.append(
      selectorField(methodLabel, card.method, 'About search methods', [
        ['Keyword search (BM25)', 'Ranks passages using matching words. It uses no embedding model.'],
        ['Semantic search', 'Ranks passages by how closely their embeddings match the question’s embedding.'],
        ['Rank fusion', 'Combines the positions of passages in the keyword and semantic rankings.'],
        ['Weighted hybrid', 'Combines the normalized keyword and semantic scores using configured weights.'],
      ]),
      selectorField(card.modelLabel, card.model, 'About embedding models', [
        ['MiniLM multilingual', 'Uses the same input format for questions and passages.'],
        ['E5 Small multilingual', 'Marks inputs as questions or passages before encoding.'],
      ], 'Both models turn text into vectors for semantic matching and run locally in these tests.'),
    );
    card.choice={method:card.method.value,embedding_model:card.model.value};
    card.method.addEventListener('change',()=>selectionChanged(card));
    card.model.addEventListener('change',()=>selectionChanged(card));
    card.start = node('button', 'Start test', 'eval-start'); card.start.type = 'button'; card.start.disabled = true; card.start.addEventListener('click', () => start(card));
    card.stop=node('button','Stop test','eval-stop');card.stop.type='button';card.stop.hidden=true;card.stop.disabled=true;card.stop.addEventListener('click',()=>stop(card));
    const buttons=node('div',null,'eval-run-buttons');buttons.append(card.start,card.stop);
    card.status = node('p', '', 'eval-status'); card.status.setAttribute('role', 'status');
    card.results = node('section', null, 'eval-results'); card.results.setAttribute('aria-label', 'Result for ' + evaluation.question);
    body.append(form, buttons, card.status, card.results, card.expectations); details.append(summary, body); cards.push(card); return details;
  }
  async function load() {
    if (catalog) { catalog.can_run = false; controls(); }
    byId('eval-catalog-retry').hidden = true;
    byId('eval-catalog-status').textContent = 'Loading search tests…';
    try {
      const loaded = await request('/api/evals/rag/catalog');
      if (loaded.schema_version !== 1 || !Array.isArray(loaded.evals) || !loaded.evals.length || !Array.isArray(loaded.methods) || !loaded.methods.length || !Array.isArray(loaded.embedding_models) || !loaded.embedding_models.length) throw new Error('Search tests are currently unavailable.');
      catalog = loaded;
      cards.length = 0; list.replaceChildren(...catalog.evals.map(makeCard)); controls();
      byId('eval-catalog-status').textContent = canRun() ? '' : localOnly;
    } catch (error) { byId('eval-catalog-status').textContent = error.message; byId('eval-catalog-retry').hidden = false; }
  }
  let archiveLoaded=false;
  byId('saved-evaluations')?.addEventListener('toggle',event=>{
    if (!event.target.open || archiveLoaded)return;
    archiveLoaded=true;
    for (const src of ['/assets/results.js?v=20261203-english','/assets/promptfoo-results.js?v=20261203-english']) {
      const script=document.createElement('script');script.src=src;script.async=false;document.head.append(script);
    }
  });
  byId('eval-catalog-retry').addEventListener('click', load);
  await load();
})();
