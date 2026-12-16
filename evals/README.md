# Evaluations

The website's `/resultaten/` page shows eleven independently audited quality questions (RAG26-01–10 and the complete-list IND26-01 regression) plus T05. Each has a fixed question and required source-section plan, with real search-method and embedding selection. They use the current twelve documents, promptfoo and unchanged protected criteria; old P01/T02 routes and historical raw criteria remain compatible. Full matrices and model trials remain separate. Start with [RAG evaluations](rag/README.md).

The separate `/benchmark/` page opens saved results. **New benchmark** opens a question picker with seventeen development cases, the reviewed complete-list regression, and **All questions** for the current retrieval suite. Both single-question and full runs use two fresh repetitions by default. RAG and the current Rig assistant are separate modes; model use still requires explicit bounded authorization. Required source-section coverage is shown separately from fact goals and execution errors. It shares only **Evals | Benchmark** navigation with `/resultaten/`; the demo and explanation retain their own presentation. See the [benchmark procedure](benchmark/README.md).

All evaluation code, datasets, guides and saved results live here, grouped by what they measure:

- [RAG with promptfoo](rag/README.md): are the required sources found, with which strategy and how much search work? Its [provider/assertion guide](rag/promptfoo/README.md) and [procedure index](rag/README.md#procedures-and-metric-definitions) cover the retained protocols.
- [Complete COA assistant](coa-assistent/README.md): is the final answer correct, does it use sources faithfully and preserve unknowns? Its index links reproduction, dataset, held-out cases, metrics and report documentation.
- [Shared datasets](shared/README.md): fixed questions and protected expectations reused by both routes.

Model sessions and separate AI judgments use **Codex CLI**. Local retrieval and reassessment of saved traces require no answer model. The website separately uses the Responses API. Human calibration has not been performed; AI judgments remain provisional.

Product code and fictional activity sources remain in `src/` and `fixtures/`. Ordinary software tests remain in `tests/`; evaluation-specific TypeScript/report checks sit with their evaluation. Existing `eval`, `experiment` and `lab` CLI commands remain available.

## Run retrieval evals in the browser

Install the Node.js dependencies with `npm ci --ignore-scripts --no-audit --no-fund`. Then use the [credential-free local startup command](../docs/LOCAL_SETUP.md#preview-without-model-calls). Append `--features sqlite` to include SQLite benchmark variants.

- Open [Evals](http://127.0.0.1:8766/resultaten/), expand a question, select a search method and click **Start test**.
- Open [Benchmark](http://127.0.0.1:8766/benchmark/) and select a saved run to review its measurements. To run a comparison, choose **New benchmark**, select one question or **All questions**, review the plan and choose **Start benchmark**. The all-question leaderboard ranks settings by how many questions found all required source sections on every repetition. Select a setting to see the questions it missed and how they compare with Guided search when that baseline was measured. **Back to saved runs** returns to the history page.

Retrieval runs use local search and make no answer-model calls. The COA Assistent mode requires a configured runtime and explicit model-use authorization.

## Preserved history

Raw JSON/JSONL, frozen datasets and manifests retain their exact bytes. Historical paths and the sealed October archive identify provenance; they are not instructions to recreate old directories. Current procedures use the current paths. The October archive README is itself hashed and stays in its original language. Frozen [AUTHORING notes](shared/datasets/independent-20261103/AUTHORING.md) retain their original candidate wording; the additive freeze manifest records the later decision.

New local output belongs under ignored `rag/results/local/` or `coa-assistent/results/local/`. Use a new output file for every execution and the same budget ledger when resuming. Only explicitly authorized, bounded `--live` commands may start a model. Never reset a ledger to hide prior attempts.
