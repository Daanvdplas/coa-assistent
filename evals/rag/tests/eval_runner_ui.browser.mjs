// Run with COA_PLAYWRIGHT_CORE=/path/to/playwright-core (no dev-browser).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.COA_PLAYWRIGHT_CORE || 'playwright-core');
const root = fileURLToPath(new URL('../../../', import.meta.url));
const assets = {
  '/resultaten/': 'evals/rag/site/results.html',
  '/benchmark/': 'static/site/benchmark.html',
  '/assets/site.css': 'static/site/site.css',
  '/assets/eval-runner.js': 'evals/rag/site/eval-runner.js',
  '/assets/eval-runner.css': 'evals/rag/site/eval-runner.css',
  '/assets/promptfoo-results.js': 'evals/rag/site/promptfoo-results.js',
  '/assets/results.js': 'evals/rag/site/results.js',
  '/assets/results.json': 'evals/rag/site/results.json',
};
let server, browser, base;
before(async () => {
  server = createServer(async (request, response) => {
    try {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      const path = assets[pathname];
      if (!path) { response.writeHead(404).end(); return; }
      response.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : path.endsWith('.json') ? 'application/json' : 'text/html');
      response.end(await readFile(root + path));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: process.env.COA_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
});
after(async () => { await browser?.close(); await new Promise(resolve => server.close(resolve)); });
const source = (id, text) => ({ source_id: 'ACT-TUIN-001', id, source_title: 'Tuinieren', heading: id === 'S2' ? 'Tijd' : 'Locatie', source_date: '2026-10-20', text });
const sources = { time: source('S2', 'Iedere dinsdag van 10.00 tot 12.00 uur.'), location: source('S3', 'Buurttuin De Linde. <script>window.sourceInjected=true</script>') };
const expectedSource = item => ({ ...item, section_id: item.id });
const goals = [
  { id: 'time', description: 'Wanneer de activiteit plaatsvindt', alternatives: [[expectedSource(sources.time)]] },
  { id: 'location', description: 'Waar de activiteit plaatsvindt', alternatives: [[expectedSource(sources.location)]] },
];
const catalog = {
  can_run: true,
  schema_version: 1,
  evals: ['garden-time-location', 'indoor-tuesday', 'two-activities'].map(id => ({ id, title: id === 'garden-time-location' ? 'Tijd en plaats' : id === 'indoor-tuesday' ? 'Een passende activiteit' : 'Meerdere bronstukken', question: `Vaste vraag ${id}?`, expected_goals: goals })),
  methods: [{ id: 'dense', label: 'Semantic search', uses_embeddings: true }, { id: 'bm25', label: 'Keyword search', uses_embeddings: false }],
  embedding_models: [{ id: 'model-a', label: 'MiniLM A', repository:'fixture/model-a', dimensions:384, available: true }, { id: 'model-b', label: 'MiniLM B', repository:'fixture/model-b', dimensions:384, available: true }],
  default_method: 'dense', default_embedding_model: 'model-a', sources,
};
function completed(body, status = 'failed') {
  return { run_id: 'run-one', eval_id: body.eval_id, status: 'completed', method: body.method, embedding_model: body.embedding_model, embedding_identity: {model: 'fixture/'+body.embedding_model+'@'+'a'.repeat(40), dimensions: 384}, result: {
    sources: {...sources}, rows: [{ id: 'result-one', case_id: body.eval_id, question: `Vaste vraag ${body.eval_id}?`, status, source_complete: status === 'passed', required_source_coverage:{found:status==='passed'?2:1,total:2,unit:'sections',applicable:true}, goals: goals.map((goal, index) => ({...goal, covered: index === 0 || status === 'passed', alternatives: goal.alternatives.map(option => option.map(ref => ({source_id: ref.source_id, section_id: ref.section_id, found: index === 0 || status === 'passed'})))})), configuration: { method: body.method, embedding_model: body.embedding_model, top_k: 3 }, metrics: { covered_goals: status === 'passed' ? 2 : 1, target_goals: 2, source_quality_applicable: true }, calls: [{ index: 1, query: `Vaste vraag ${body.eval_id}?`, hits: status === 'passed' ? ['time', 'location'] : ['time'] }], reason: 'Bronkwaliteit op vaste bronverwachtingen.' }],
  } };
}
async function fixture(options = {}) {
  const page = await browser.newPage({ viewport: options.mobile ? { width: 375, height: 812 } : { width: 1280, height: 900 }, hasTouch: Boolean(options.mobile) });
  page.setDefaultTimeout(5000);
  const starts = []; const headers = []; const mutations = []; let polls = 0; let sessions = 0; let cancelled = false;
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) mutations.push(request.method() + ' ' + new URL(request.url()).pathname);
  });
  await page.route('**/api/session', route => { sessions++; return route.fulfill({json:{session_id:'test-session'}}); });
  await page.route('**/api/evals/rag', route => route.fulfill({ json: { schema_version: 1, source: 'promptfoo', sources: {}, evaluations: [] } }));
  await page.route('**/api/evals/rag/catalog', route => route.fulfill({ json: typeof options.catalog === 'function' ? options.catalog() : options.catalog || catalog }));
  await page.route('**/api/evals/rag/runs', async route => {
    headers.push(route.request().headers()['x-session-id']);
    const body = route.request().postDataJSON(); starts.push(body);
    await route.fulfill({ status: 202, json: { run_id: 'run-one', eval_id: body.eval_id, status: 'running', progress: { completed: 0, total: 1 } } });
  });
  await page.route('**/api/evals/rag/runs/run-one', async route => {
    headers.push(route.request().headers()['x-session-id']);
    if (route.request().method()==='DELETE') {cancelled=true;await route.fulfill({json:{run_id:'run-one',eval_id:starts.at(-1).eval_id,status:'cancelled'}});return;}
    polls++;
    if (cancelled) {await route.fulfill({json:{run_id:'run-one',eval_id:starts.at(-1).eval_id,status:'cancelled'}});return;}
    if (options.longRunning) {await route.fulfill({json:{run_id:'run-one',eval_id:starts.at(-1).eval_id,status:'preparing'}});return;}
    await route.fulfill({ json: options.result ? options.result(starts.at(-1)) : completed(starts.at(-1)) });
  });
  await page.goto(base + '/resultaten/');
  return { page, starts, headers, mutations, get cancelled() {return cancelled;}, get sessions() { return sessions; }, get polls() { return polls; } };
}
test('public or missing execution permission stays read-only while historical results remain readable', async () => {
  const missing = {...catalog}; delete missing.can_run;
  for (const payload of [{...catalog, can_run: false}, missing, {...catalog, can_run: 'true'}]) {
    const flow = await fixture({catalog: payload});
    try {
      const {page} = flow;
      const card = page.locator('#eval-garden-time-location'); await card.waitFor(); await card.locator('summary').first().click();
      await page.locator('#eval-catalog-status').getByText('Run search tests from a local copy.', {exact: true}).waitFor();
      assert.equal(await page.getByRole('link', {name: 'Benchmark', exact: true}).count(), 0);
      assert.equal(await card.getByRole('button', {name: /Benchmark/}).count(), 0);
      assert.equal(await card.locator('.eval-start').isDisabled(), true);
      assert.equal(await card.locator('.eval-stop').isDisabled(), true);
      await card.getByRole('combobox', {name:'Search method', exact:true}).selectOption('bm25');
      assert.equal(await card.locator('.eval-start').isDisabled(), true);
      for (const button of await card.locator('.eval-start,.eval-stop').all()) {
        await button.evaluate(button => { button.disabled = false; button.dispatchEvent(new MouseEvent('click', {bubbles: true})); });
      }
      await page.locator('#saved-evaluations>summary').click();
      await page.locator('#historical-comparison>summary').click();
      await page.locator('#results-app').waitFor({state: 'visible'});
      assert.ok(await page.locator('#model-summary>tr').count() > 0);
      assert.equal(flow.sessions, 0); assert.equal(flow.starts.length, 0); assert.equal(flow.cancelled, false);
      assert.deepEqual(flow.mutations, []);
    } finally { await flow.page.close(); }
  }
});
test('a stale stop handler cannot cancel after execution permission is withdrawn', async () => {
  let allowed = true;
  const flow = await fixture({catalog: () => ({...catalog, can_run: allowed}), longRunning: true});
  try {
    const {page} = flow;
    const card = page.locator('#eval-garden-time-location'); await card.waitFor(); await card.locator('summary').first().click();
    await card.locator('.eval-start').click(); await card.locator('.eval-stop').waitFor({state: 'visible'});
    const staleStop = await card.locator('.eval-stop').elementHandle();
    allowed = false;
    await page.locator('#eval-catalog-retry').evaluate(button => button.dispatchEvent(new MouseEvent('click', {bubbles: true})));
    await page.locator('#eval-catalog-status').getByText('Run search tests from a local copy.', {exact: true}).waitFor();
    await staleStop.evaluate(button => { button.disabled = false; button.dispatchEvent(new MouseEvent('click', {bubbles: true})); });
    assert.equal(flow.cancelled, false);
    assert.deepEqual(flow.mutations, ['POST /api/session', 'POST /api/evals/rag/runs']);
  } finally { await flow.page.close(); }
});
test('Benchmark navigation stays hidden without catalog approval', async () => {
  const page = await browser.newPage({javaScriptEnabled: false});
  try {
    await page.goto(base + '/resultaten/');
    assert.equal(await page.getByRole('link', {name: 'Benchmark', exact: true}).count(), 0);
  } finally { await page.close(); }
});
test('three collapsed tests only run on click and retain results after reopening', async () => {
  const flow = await fixture(); const { page, starts } = flow;
  try {
    await page.waitForSelector('.search-eval-card');
    assert.equal(await page.locator('.search-eval-card').count(), 3);
    assert.equal(await page.locator('.search-eval-card[open]').count(), 0);
    assert.equal(starts.length, 0); assert.equal(flow.sessions,0);
    const card = page.locator('#eval-garden-time-location');
    await card.locator('summary').first().click();
    assert.match(await card.innerText(), /Vaste vraag garden-time-location/);
    assert.equal(await card.locator('.eval-card-title').textContent(),'Vaste vraag garden-time-location?');
    assert.equal(await card.locator('.eval-question').count(),0);
    assert.deepEqual(await card.locator('.eval-goal-source').allTextContents(),['Tuinieren · Tijd','Tuinieren · Locatie']);
    const expectations = card.locator('.eval-expectations');
    assert.equal(await expectations.locator('blockquote').first().isVisible(), false);
    await expectations.locator('summary').click();
    assert.equal(await expectations.locator('blockquote').first().isVisible(), true);
    assert.equal(await expectations.locator('blockquote').first().textContent(), sources.time.text);
    await card.getByRole('combobox', {name:'Embedding model', exact:true}).selectOption('model-b');
    await card.getByRole('button', { name: 'Start test', exact: true }).click();
    await card.locator('.eval-score').getByText('1/2 source sections found',{exact:true}).waitFor();
    assert.ok(flow.headers.length>=2);assert.ok(flow.headers.every(header=>header==='test-session'));
    assert.deepEqual(starts, [{ eval_id: 'garden-time-location', method: 'dense', embedding_model: 'model-b' }]);
    assert.equal(await card.locator('.eval-goal-state,.eval-card-state').count(),0);
    assert.equal(await card.locator('.eval-hits .eval-expected-hit').count(), 1);
    assert.equal(await card.locator('.eval-results>:first-child').getAttribute('class'), 'eval-score');
    assert.equal(await card.locator('.eval-goals').count(),1);
    assert.equal(await card.getByText('Wanneer de activiteit plaatsvindt',{exact:true}).count(),0);
    assert.equal(await expectations.getByText(sources.time.text, {exact:true}).count(), 0);
    const passage = card.locator('.eval-hits li').first();
    assert.equal(await passage.locator('blockquote').isVisible(), false);
    await expectations.getByRole('link', {name: 'Tuinieren · Tijd', exact:true}).click();
    assert.equal(await passage.locator('blockquote').isVisible(), true);
    assert.equal(await passage.locator('summary').evaluate(node => node === document.activeElement), true);
    assert.equal(await card.getByText(sources.time.text, {exact:true}).count(), 1);
    assert.equal(await card.locator('.eval-goal-results,.eval-used-configuration,.eval-provenance,.source-date').count(),0);
    assert.equal(await card.locator('.eval-status').textContent(),'');
    await card.locator('summary').first().click(); await card.locator('summary').first().click();
    assert.equal(starts.length, 1);
    assert.equal(await card.locator('.eval-score').textContent(),'1/2 source sections found');
    assert.equal(await page.evaluate(() => window.sourceInjected === true), false);
  } finally { await page.close(); }
});
test('quality catalog renders eleven canonical quality questions and T05 without duplicate cards or starting work', async () => {
  const quality = Array.from({length:11},(_,index)=>({...catalog.evals[0],id:'quality-'+index,question:'Kwaliteitsvraag '+(index+1)+'?',case_id:index===10?'IND26-01':'RAG26-'+String(index+1).padStart(2,'0'),dataset:index===10?'regression-12-20261118':'demo-12-20261118'}));
  const visible=[...quality,catalog.evals[2]];
  const flow = await fixture({catalog:{...catalog,evals:visible}});
  try {
    await flow.page.waitForFunction(()=>document.querySelectorAll('.search-eval-card').length===12);
    assert.deepEqual(await flow.page.locator('.eval-card-title').allTextContents(),visible.map(item=>item.question));
    assert.equal(await flow.page.locator('.search-eval-card[open]').count(),0);
    assert.equal(await flow.page.getByRole('button', {name: /Benchmark/}).count(),0);
    const benchmarkNav = flow.page.getByRole('link', {name: 'Benchmark', exact: true});
    assert.equal(await benchmarkNav.getAttribute('href'), '/benchmark/');
    await flow.page.getByRole('link', {name: 'Evals', exact: true}).focus();
    await flow.page.keyboard.press('Tab');
    assert.equal(await benchmarkNav.evaluate(link => link === document.activeElement), true);
    assert.equal(await flow.page.getByRole('region',{name:'Search tests',exact:true}).count(),1);
    assert.deepEqual(flow.mutations,[]);
    const card=flow.page.locator('#eval-quality-10');await card.locator('summary').first().click();
    assert.deepEqual(await card.locator('.eval-expectations blockquote').allTextContents(),[sources.time.text,sources.location.text]);
    await benchmarkNav.press('Enter');
    await flow.page.waitForURL('**/benchmark/');
    assert.deepEqual(flow.mutations, []);
  } finally {await flow.page.close();}
});
test('AND evidence shows each exact source once and results distinguish source coverage from bundled goal coverage',async()=>{
  const combined={id:'time-and-location',description:'Tijd en locatie samen.',alternatives:[[expectedSource(sources.time),expectedSource(sources.location)]]};
  const payload={...catalog,evals:catalog.evals.map((item,index)=>index?item:{...item,expected_goals:[combined]})};
  const flow=await fixture({catalog:payload,result(body){const run=completed(body);const row=run.result.rows[0];row.goals=[{...combined,covered:false,alternatives:[[{...expectedSource(sources.time),found:true},{...expectedSource(sources.location),found:false}]]}];row.required_source_coverage={found:1,total:2,unit:'sections',applicable:true};row.metrics.covered_goals=0;row.metrics.target_goals=1;return run;}});
  try {
    const card=flow.page.locator('#eval-garden-time-location');await card.waitFor();await card.locator('summary').first().click();
    assert.deepEqual(await card.locator('.eval-expectations blockquote').allTextContents(),[sources.time.text,sources.location.text]);
    await card.locator('.eval-start').click();await card.locator('.eval-score').getByText('1/2 source sections found',{exact:true}).waitFor();
    assert.equal(await card.locator('.eval-goal-score').textContent(),'0/1 evidence goals met');
    assert.equal(await card.getByText(sources.time.text,{exact:true}).count(),1);
    assert.equal(await card.getByText('Missing', {exact:true}).count(), 0);
    assert.equal(await card.locator('.eval-hits .eval-expected-hit').count(), 1);
  } finally {await flow.page.close();}
});
test('multiple evidence goals sharing one source quote display that source once without dropping scoring goals',async()=>{
  const shared={...goals[0],id:'same-source-second-fact'};
  const payload={...catalog,evals:catalog.evals.map((item,index)=>index?item:{...item,expected_goals:[...goals,shared]})};
  const flow=await fixture({catalog:payload,result(body){const run=completed(body);run.result.rows[0].goals.push({...shared,covered:false,alternatives:[[{source_id:sources.time.source_id,section_id:sources.time.id,found:false}]]});run.result.rows[0].metrics.target_goals=3;return run;}});
  try {
    const card=flow.page.locator('#eval-garden-time-location');await card.waitFor();await card.locator('summary').first().click();
    assert.equal(await card.locator('.eval-expectations').getByText(sources.time.text,{exact:true}).count(),1);
    assert.equal(await card.locator('.eval-expectations blockquote').count(),2);
    await card.locator('.eval-start').click();await card.locator('.eval-score').getByText('1/2 source sections found',{exact:true}).waitFor();
    assert.equal(await card.locator('.eval-goal-score').textContent(),'1/3 evidence goals met');
  } finally {await flow.page.close();}
});
test('word search marks the disabled embedding label; mobile retains every control', async () => {
  const { page, starts } = await fixture({ mobile: true });
  try {
    await page.waitForSelector('#eval-garden-time-location'); const card = page.locator('#eval-garden-time-location');
    await card.locator('summary').first().click();
    await card.getByRole('combobox', {name:'Search method', exact:true}).selectOption('bm25');
    assert.equal(await card.getByRole('combobox', {name:'Embedding model (unused)', exact:true}).isDisabled(), true);
    assert.equal(await card.getByLabel('Embedding model (unused)', {exact:true}).count(), 1);
    const methodHelp = card.getByRole('button', {name: 'About search methods'});
    await methodHelp.focus();
    await page.keyboard.press('Enter');
    assert.equal(await methodHelp.getAttribute('aria-expanded'), 'true');
    assert.equal(await card.getByText('Ranks passages using matching words.', {exact: false}).isVisible(), true);
    await page.keyboard.press('Escape');
    assert.equal(await methodHelp.getAttribute('aria-expanded'), 'false');
    assert.equal(await methodHelp.evaluate(button => button === document.activeElement), true);
    const embeddingHelp = card.getByRole('button', {name: 'About embedding models'});
    await embeddingHelp.tap();
    assert.equal(await embeddingHelp.getAttribute('aria-expanded'), 'true');
    assert.equal(await card.getByText('MiniLM multilingual', {exact:true}).isVisible(), true);
    assert.equal(await card.getByText('E5 Small multilingual', {exact:true}).isVisible(), true);
    assert.equal(starts.length, 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await card.getByRole('button', { name: 'Start test', exact: true }).isVisible(), true);
  } finally { await page.close(); }
});
test('targetless results remain unscored and execution errors never become source success', async () => {
  for (const executionError of [false, true]) {
    const { page } = await fixture({ result(body) {
      if (executionError) return { run_id: 'run-one', eval_id: body.eval_id, status: 'failed', error: 'The local search test failed to run.' };
      const result = completed(body); const row = result.result.rows[0];
      row.source_complete = null; row.required_source_coverage={found:null,total:null,unit:'sections',applicable:false}; row.metrics = { covered_goals: 0, target_goals: 0, source_quality_applicable: false }; row.goals = [];
      return result;
    } });
    try {
      await page.waitForSelector('#eval-garden-time-location'); const card = page.locator('#eval-garden-time-location'); await card.locator('summary').first().click();
      await card.getByRole('button', { name: 'Start test', exact: true }).click();
      await card.locator(executionError?'.eval-status':'.eval-score').getByText(executionError?/Execution error/:'N/A',{exact:!executionError}).waitFor();
      const text = await card.innerText();
      assert.match(text, executionError ? /Execution error/i : /N\/A/i);
      assert.equal(await card.locator('.eval-hits .eval-expected-hit').count(), 0);
      assert.doesNotMatch(await card.locator('.eval-results').innerText(), /Source set: complete/);
    } finally { await page.close(); }
  }
});

test('a missing or different actual embedding identity cannot produce a successful source result', async () => {
  for (const missing of [false,true]) {
    const flow=await fixture({result(body){const run=completed(body,'passed');run.embedding_identity=missing?null:{model:'fixture/model-a@'+'a'.repeat(40),dimensions:384};return run;}});
    try {
      const {page}=flow;await page.waitForSelector('#eval-garden-time-location');const card=page.locator('#eval-garden-time-location');await card.locator('summary').first().click();
      await card.getByRole('combobox', {name:'Embedding model', exact:true}).selectOption('model-b');await card.getByRole('button',{name:'Start test',exact:true}).click();
      await card.locator('.eval-status').getByText(/Execution error/).waitFor();
      assert.doesNotMatch(await card.locator('.eval-results').innerText(),/Source set: complete/);
    } finally {await flow.page.close();}
  }
});

test('stopping model preparation cancels only the current run and gives no source score', async () => {
  const flow=await fixture({longRunning:true});
  try {
    const {page}=flow;await page.waitForSelector('#eval-garden-time-location');const card=page.locator('#eval-garden-time-location');await card.locator('summary').first().click();
    await card.getByRole('button',{name:'Start test',exact:true}).click();await card.getByRole('button',{name:'Stop test',exact:true}).click();
    await card.locator('.eval-status').getByText('Cancelled',{exact:true}).waitFor();
    assert.equal(flow.cancelled,true);assert.equal(flow.starts.length,1);assert.doesNotMatch(await card.innerText(),/Execution error|Source set: complete/);
    assert.equal(await card.getByRole('button',{name:'Start test',exact:true}).isEnabled(),true);
  } finally {await flow.page.close();}
});

test('historical run catalogs stay outside the three-test flow until the archive is opened',async()=>{
 const flow=await fixture();
 try {
  const {page}=flow;await page.waitForSelector('.search-eval-card');
  assert.equal(await page.locator('script[src^="/assets/promptfoo-results.js"]').count(),0);
  await page.locator('#saved-evaluations>summary').click();
  await page.locator('#rag-eval-status').getByText(/No promptfoo runs/).waitFor();
  assert.equal(await page.locator('script[src^="/assets/promptfoo-results.js"]').count(),1);
  assert.equal(flow.starts.length,0);assert.equal(flow.sessions,0);
 } finally {await flow.page.close();}
});

test('only a real method or model change clears the old score without starting another test',async()=>{
 const flow=await fixture({result:body=>completed(body,'passed')});
 try {
  const {page}=flow;await page.waitForSelector('#eval-garden-time-location');const card=page.locator('#eval-garden-time-location');await card.locator('summary').first().click();
  await card.getByRole('button',{name:'Start test',exact:true}).click();await card.locator('.eval-score').getByText('2/2 source sections found',{exact:true}).waitFor();
  await card.getByLabel('Embedding model',{exact:true}).selectOption('model-a');
  assert.equal(await card.locator('.eval-score').textContent(),'2/2 source sections found');
  await card.getByLabel('Embedding model',{exact:true}).selectOption('model-b');
  assert.equal(await card.locator('.eval-status').textContent(),'');
  assert.equal(await card.locator('.eval-score').count(),0);
  assert.equal(await card.locator('.eval-results').textContent(),'');
  assert.equal(await card.locator('.eval-hits .eval-expected-hit').count(), 0);
  assert.equal(flow.starts.length,1);
 } finally {await flow.page.close();}
});

test('whole-goal coverage comes from the existing assessment, without mixing partial alternatives',async()=>{
 const flow=await fixture({result(body){const run=completed(body);const row=run.result.rows[0];row.goals[0].covered=false;row.goals[0].alternatives=[[{source_id:'ACT-TUIN-001',section_id:'S2',found:true},{source_id:'ACT-TUIN-001',section_id:'S3',found:false}],[{source_id:'ACT-TUIN-001',section_id:'S4',found:false},{source_id:'ACT-TUIN-001',section_id:'S5',found:true}]];row.metrics.covered_goals=0;return run;}});
 try {
  const {page}=flow;await page.waitForSelector('#eval-garden-time-location');const card=page.locator('#eval-garden-time-location');await card.locator('summary').first().click();
  await card.getByRole('button',{name:'Start test',exact:true}).click();await card.locator('.eval-score').waitFor();
  await card.locator('.eval-expectations>summary').click();
  await card.locator('.eval-goal-score').getByText('0/2 evidence goals met',{exact:true}).waitFor();
  assert.equal(await card.locator('.eval-goal-state').count(),0);
  assert.equal(await card.locator('.eval-hits .eval-expected-hit').count(),1);
  assert.equal(await card.locator('.eval-hits li').count(),1);
 } finally {await flow.page.close();}
});

test('combined and alternative evidence keeps one semantic expectation without pretending it is a quote',async()=>{
 const expected={...catalog,evals:catalog.evals.map(row=>row.id==='indoor-tuesday'?{...row,expected_goals:[
  {id:'time',description:'Synthetische verwachting met tijd en plaats.',alternatives:[[expectedSource(sources.time),expectedSource(sources.location)]]},
  {id:'location',description:'Synthetische verwachting met een alternatief.',alternatives:[[expectedSource(sources.time)],[expectedSource(sources.location)]]},
 ]}:row)};
 const flow=await fixture({catalog:expected});
 try {
  const card=flow.page.locator('#eval-indoor-tuesday');await card.waitFor();await card.locator('summary').first().click();
  assert.deepEqual(await card.locator('.eval-goal-source').allTextContents(),['Tuinieren · Tijd','Tuinieren · Locatie','Tuinieren · Tijd','Tuinieren · Locatie']);
  assert.deepEqual(await card.locator('.eval-goal-fragment').allTextContents(),[sources.time.text,sources.location.text]);
  assert.equal(await card.locator('.eval-source-or').textContent(),'or');
  assert.equal(await card.locator('.eval-expectations blockquote').count(),2);
  assert.equal(flow.starts.length,0);
 } finally {await flow.page.close();}
});

test('green marks require a found assessment reference and the exact expected source identity',async()=>{
 const flow=await fixture({result(body){
   const run=completed(body);
   run.result.sources.other={...sources.time,source_id:'ACT-OTHER',source_title:'Andere activiteit'};
   run.result.sources.previousTime={...sources.time,source_date:'2026-09-20',text:'Iedere dinsdag van 9.00 tot 11.00 uur.'};
   run.result.rows[0].calls[0].hits=['other','previousTime','time','time','location'];
   return run;
 }});
 try {
  const card=flow.page.locator('#eval-garden-time-location');await card.waitFor();await card.locator('summary').first().click();await card.getByRole('button',{name:'Start test',exact:true}).click();
  await card.locator('.eval-score').getByText('1/2 source sections found',{exact:true}).waitFor();
  assert.deepEqual(await card.locator('.eval-hits .eval-hit-title').allTextContents(),['Andere activiteit · Tijd','Tuinieren · Tijd','Tuinieren · Tijd','Tuinieren · Locatie']);
  assert.deepEqual(await card.locator('.eval-hits .eval-expected-hit .eval-hit-title').allTextContents(),['Tuinieren · Tijd']);
  assert.equal(await card.locator('.eval-hits li').nth(1).getByText('Expected', {exact:true}).count(),0);
  assert.equal(await card.locator('.eval-hits li').nth(2).getByText('Expected', {exact:true}).isVisible(),true);
  assert.equal(await card.getByRole('heading', {name:'Retrieved passages', exact:true}).isVisible(),true);
  assert.equal(await card.getByRole('heading', {name:'Other retrieved passages', exact:true}).count(),0);
  assert.equal(await card.locator('.eval-results>:first-child').textContent(),'1/2 source sections found');
 }finally{await flow.page.close();}
});

test('unverified source coverage leaves the returned rows neutral', async () => {
  const flow = await fixture({result(body) {
    const run = completed(body, 'passed');
    run.result.rows[0].required_source_coverage = {found:null,total:null,unit:'sections',applicable:null};
    return run;
  }});
  try {
    const card = flow.page.locator('#eval-garden-time-location');
    await card.locator('summary').first().click();
    await card.getByRole('button', {name: 'Start test', exact:true}).click();
    await card.locator('.eval-score').getByText('Source sections: unknown', {exact:true}).waitFor();
    assert.equal(await card.locator('.eval-hits li').count(), 2);
    assert.equal(await card.locator('.eval-hits .eval-expected-hit').count(), 0);
  } finally {await flow.page.close();}
});
