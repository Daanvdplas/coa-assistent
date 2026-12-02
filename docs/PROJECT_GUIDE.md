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

Before anyone asks a question, the app splits activity descriptions into passages and indexes them. When a question comes in, the language model asks the search tool for passages and uses them to write an answer with sources.

## Database

### Activity files

The demo has one Dutch Markdown file per activity under `fixtures/`. Each file follows the same structure. [Full park maintenance file](../fixtures/expanded-10-20261105/activity-007.md)

```text
Title
ID         A unique code for the activity
Brondatum  The date of the source description

S1  What you do
S2  When it takes place
S3  Where it takes place
S4  Language and help
S5  Costs and materials
S6  Availability
```

When we build the app, Rust copies the text of the twelve files into the app itself. To change the text in the hosted demo, we edit the file, rebuild and deploy the app. [Included activity files](../src/corpus.rs#L51)

### Search index

When the app starts, it builds a search index in memory. Each numbered section becomes one passage that the search tool can return on its own. The app keeps the original text and source details so it can show where an answer came from. It also makes an *embedding* for each passage. This is a list of 384 numbers made from the activity title, section heading and text. Comparing those numbers helps the tool find text with similar meaning. [Reading activity files](../src/source.rs#L11) · [Building the search index](../src/lib.rs#L139)

Here is the park maintenance schedule and its matching embedding, shown together with the numbers abbreviated.

```text
Source ID:   ACT-PARK-007
Source date: 2026-11-05
Title:       Parkonderhoud
Section ID:  S2
Heading:     Wanneer?
Text:        Iedere vrijdag van 10.00 tot 12.00 uur.
Embedding:   […] (384 numbers)
```

## Request Handling

Imagine asking COA Assistent, “What activities are outside and on Wednesday or Friday?” The browser sends your question to the app, which passes it to OpenAI Sol. [Browser submission](../static/site/demo.js#L265) · [Model setup](../src/responses/rig_runtime.rs#L253)

The app gives the model one tool, `search_document`, and requires it to use the tool first. It tells the model to start by searching your original question, use the passages it gets back and say when it cannot find an answer to part of the question. [Model instructions](../src/codex.rs#L1229) · [First-search rule](../src/responses/rig_runtime.rs#L191)

## Retrieval

### 1. The model asks the app to search

The model sends the tool the text to look for, how many passages to start with and a short label the website can show, such as “Find outdoor activities on Wednesday or Friday.” The app runs the search on its own server. [Search tool](../src/responses/rig_runtime.rs#L158) · [Local search](../src/web.rs#L578)

### 2. Guided search picks what to send back

| Step | What it does |
| --- | --- |
| **Score by meaning** | The tool makes an embedding for the search query and compares it with the stored embeddings. This helps an English query about outdoor activities find a Dutch passage that says “We werken buiten.” |
| **Score by words** | A method called BM25 gives a passage points for words it shares with the query. A query containing `parkonderhoud` can score a direct match on that word. |
| **Combine the scores** | The tool puts both scores on a 0 to 1 scale and combines them, with 70% weight on meaning and 30% on words. It starts with up to three top-scoring passages. |
| **Add related passages** | If a passage ranks highly, the tool can also include other sections from that activity. For example, it can send the schedule alongside the description. |
| **Select evidence for clear requirements** | If the model tries a search like “Which outdoor activities are on Wednesday or Friday?”, the tool can recognise that wording and check the day and setting against each activity. For park maintenance, it can pick the schedule that shows Friday and the location section that says the work is outside. The tool keeps passages whole and limits how much text it sends. |

[Guided search settings](../src/lib.rs#L281) · [Scoring and expansion](../src/retrieval/engine.rs#L183) · [Checking requirements](../src/retrieval/intake.rs#L1069) · [Selecting evidence](../src/retrieval/intake.rs#L1494)

### 3. The model decides whether to search again

The model sees the question and the passages gathered so far. The app tells it to make a focused search for details it still needs. For example, if it finds that park maintenance is outdoors and lacks the day, it could search for “Park maintenance schedule.” The model can also choose to answer. The app allows up to four searches, then turns the tool off. [What the tool returns](../src/lib.rs#L311) · [Model instructions](../src/codex.rs#L1229) · [Search limit](../src/responses/rig_runtime.rs#L180)

## Answers

The app asks the model to return three things when it finishes searching.

- **The answer.** Give a short reply using only the passages the search tool returned. For example, the model could say that park maintenance takes place outdoors on Fridays from 10:00 to 12:00.
- **Sources.** For each citation, give the activity's source ID, date and section ID, with a quote copied exactly. In the example, the schedule supports “Fridays from 10:00 to 12:00” and a separate passage supports “outdoors.”
- **Unknown details.** List any part of the question the passages could not answer. If the evidence misses Wednesday, the model should say it could not confirm any Wednesday options. It should only claim a complete list when it has evidence for one.

[Model instructions](../src/codex.rs#L1229) · [Reply format](../src/codex.rs#L663) · [Park maintenance source](../fixtures/expanded-10-20261105/activity-007.md#s2--wanneer)

The app checks that each citation points to a passage from the search and that the quote appears in that passage. You can read the quote to judge whether it supports the answer. The website then shows the answer, its sources and the searches that ran. If the answer fails the checks, the website shows an error. [Citation check](../src/codex.rs#L634) · [Displaying the result](../static/site/demo.js#L137)

## Evals

**Retrieval evals** ask whether search found the passages needed to answer a fixed question. The benchmark compares search configurations and shows which required passages each found or missed. The comparison uses passages that were actually retrieved. [Evaluation index](../evals/README.md) · [Benchmark](../evals/benchmark/README.md)

**Answer evals** check how the assistant uses that evidence. The project tests the website's answer flow and runs separate Codex experiments. For a fixed two-activity question, one regression test keeps the citations intact while changing the day, changing the time, or removing an activity. The test checks that the case's scorer rejects those changes. Saved scores and AI judgments are recorded separately from human ratings. [Regression test](../src/web/benchmark_rig.rs#L706) · [Complete-assistant evals](../evals/coa-assistent/README.md)

## Operations

Start with the **local preview** to read activities and saved results without generating new answers. The preview command removes inherited provider settings and disables `.env` loading. New model calls need the owner's explicit approval of a bounded allowance. Keep the approved spending state across restarts and releases. [Local setup](LOCAL_SETUP.md#preview-without-model-calls)

Use fictional information only. When generating an answer, the app sends the question and retrieved passages to OpenAI. Optional private traces record questions, model and search steps, and answers in SQLite for operator inspection. The trace viewer runs separately from the visitor site. [Privacy](privacy.md) · [Private traces](traces.md)

For a hosted release, verify the exact version, the public route, and the approved spending controls before sharing it. The release procedure also covers stopping the service and restoring a reviewed version while preserving spending state. [Release and rollback](public-deployment.md#verify-and-release-the-exact-version)
