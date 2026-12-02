# COA Assistent Project Guide

[Overview](#overview)

1. [Database](#database)
2. [Request Handling](#request-handling)
3. [Retrieval](#retrieval)
4. [Answers](#answers)
5. [Evals](#evals)
6. [Operations](#operations)

## Overview

COA Assistent is an independent prototype that helps staff explore suitable activities with residents. It answers questions about twelve fictional activities and shows the passages behind its suggestions. Staff and residents decide together whether to follow up.

![Architecture diagram showing activity texts going into the database and the language model using the search tool to answer with sources](diagrams/project-architecture.svg)

Before anyone asks a question, the app splits activity descriptions into passages and indexes them. When a question comes in, the language model asks the search tool for passages and uses them to write an answer with sources. [Diagram from How it works](https://coa-assistent.app/techniek/)

## Database

The demo's twelve fictional activities are stored as Dutch Markdown files under `fixtures/` and bundled into the app. Each file has a title, a unique ID, a source date and sections for topics such as schedule and location. The bicycle workshop file begins with the header below. Its schedule appears in section `S2`. [Full workshop file](../fixtures/bicycle-workshop.md) · [Bundled files](../src/corpus.rs#L64)

```markdown
# Fietsen opknappen
ID: ACT-FIETS-002
Brondatum: 2026-10-18

…

## S2 — Wanneer?
Iedere dinsdag van 14.00 tot 16.00 uur.
```

At startup the app turns each section into a searchable passage. A local model takes the activity title, the section heading and the text and converts them into 384 numbers called an *embedding*. The index lives in memory. It keeps two lists in matching order, one for the passages and one for the embeddings. Here is how the schedule and its embedding pair up, with the numbers abbreviated. [Source parser](../src/source.rs#L11) · [Index preparation](../src/lib.rs#L139)

```text
Source ID:   ACT-FIETS-002
Source date: 2026-10-18
Title:       Fietsen opknappen
Section ID:  S2
Heading:     Wanneer?
Text:        Iedere dinsdag van 14.00 tot 16.00 uur.
Embedding:   […] (384 numbers)
```

Markdown keeps the original descriptions readable. Indexing sections lets search return the schedule on its own. The embedding helps match queries by meaning, and the original text, IDs and date let the app cite the exact passage. [Index structure](../src/lib.rs#L125) · [Citation check](../src/codex.rs#L634)

## Request Handling

Imagine asking COA Assistent, “What time is bicycle repair on Tuesday, and can I join right away?” The browser sends the question and your chosen answer language to the app. The app creates a run and starts the work in the background. [Browser submission](../static/site/demo.js#L265) · [Server handler](../src/web.rs#L282)

The app sends your question to OpenAI Sol. It tells the model to answer in your chosen language, use the passages it finds and say when a detail is unknown. The model also gets a description of its one tool, `search_document`. The app requires the model's first response to ask that tool to search. [Answer instructions](../src/codex.rs#L1257) · [Model setup](../src/responses/rig_runtime.rs#L253) · [First-search rule](../src/responses/rig_runtime.rs#L191)

## Retrieval

1. **The model requests a search.** The app tells it to start with your original question. In its request, the model supplies a search query, the number of passages to start with and a short label the website can show, such as “Find bicycle repair times.” [First query instruction](../src/codex.rs#L1229) · [Tool definition](../src/responses/rig_runtime.rs#L158)
2. **The app selects passages.** Guided search makes an embedding for the query and compares it with the stored embeddings. This can help match an English question to a Dutch passage. It also scores matching words with a method called BM25. After putting both scores on the same scale, the app weights meaning at 70% and word matches at 30%. It starts with up to three passages and can add related sections from the same activities within a text limit. It can also use details it recognises, such as a day of the week, to select relevant evidence. [Guided search](../src/lib.rs#L253) · [Scoring](../src/retrieval/engine.rs#L183) · [Evidence selection](../src/retrieval/intake.rs#L1494)
3. **The model decides whether to search again.** The app sends back the original passages with their source IDs, dates and section IDs. The model sees each result alongside the question and earlier results. If it finds the schedule and still needs to check places, it could search again for “bicycle repair current availability.” It can stop searching once it has enough evidence, and the app allows at most four searches. [Tool result](../src/lib.rs#L311) · [Search loop](../src/responses/rig_runtime.rs#L180)

## Answers

After the last search, the model uses the passages it received to write its final reply. The app asks for answer text, citations and a list of details the model could not establish. For the bicycle repair question, the reply could say that the workshop runs Tuesday from 14:00 to 16:00 and current availability is unknown. The workshop source reports free places as of an earlier date. [Reply format](../src/codex.rs#L663) · [Workshop description](../fixtures/bicycle-workshop.md)

Before accepting the reply, the app checks its format and confirms that the searches used a consistent source set. It matches each citation's source ID, date and section to a passage actually returned during the run, then checks that the quote appears verbatim. This verifies where the quote came from. The reader still checks whether it supports the conclusion. [Validation](../src/codex.rs#L570) · [Rejected reply test](../src/responses.rs#L1386)

The server marks the run as completed or failed. The browser checks the run until it finishes, then shows the answer with its cited sources and search steps, or an error if the run failed. [Run status](../src/runs.rs#L222) · [Browser polling](../static/site/demo.js#L248) · [Browser display](../static/site/demo.js#L137)

## Evals

**Retrieval evals** ask whether search found the passages needed to answer a fixed question. The benchmark compares search configurations and shows which required passages each found or missed. The comparison uses passages that were actually retrieved. [Evaluation index](../evals/README.md) · [Benchmark](../evals/benchmark/README.md)

**Answer evals** check how the assistant uses that evidence. The project tests the website's answer flow and runs separate Codex experiments. For a fixed two-activity question, one regression test keeps the citations intact while changing the day, changing the time, or removing an activity. The test checks that the case's scorer rejects those changes. Saved scores and AI judgments are recorded separately from human ratings. [Regression test](../src/web/benchmark_rig.rs#L706) · [Complete-assistant evals](../evals/coa-assistent/README.md)

## Operations

Start with the **local preview** to read activities and saved results without generating new answers. The preview command removes inherited provider settings and disables `.env` loading. New model calls need the owner's explicit approval of a bounded allowance. Keep the approved spending state across restarts and releases. [Local setup](LOCAL_SETUP.md#preview-without-model-calls)

Use fictional information only. When generating an answer, the app sends the question and retrieved passages to OpenAI. Optional private traces record questions, model and search steps, and answers in SQLite for operator inspection. The trace viewer runs separately from the visitor site. [Privacy](privacy.md) · [Private traces](traces.md)

For a hosted release, verify the exact version, the public route, and the approved spending controls before sharing it. The release procedure also covers stopping the service and restoring a reviewed version while preserving spending state. [Release and rollback](public-deployment.md#verify-and-release-the-exact-version)
