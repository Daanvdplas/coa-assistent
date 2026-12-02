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

```mermaid
flowchart LR
    Docs["Activity documents"] -.->|indexed at startup| Index["Local search index"]
    Browser["Browser"] -->|question| Server["Rust web app"]
    Server -->|answer and sources| Browser
    Server -->|question and retrieved passages| Model["OpenAI Sol"]
    Model -->|search requests and answer| Server
    Server -->|searches| Index
```

The website uses Rig, a Rust library that relays messages between OpenAI Sol and the local search tool. The command-line `ask` route uses Codex, which calls a separate local search process over a tool protocol called MCP. [Web setup](../src/web.rs#L564) · [Codex bridge](codex.md) · [Technical codebase guide](CODEBASE_GUIDE.md)

## Database

At startup the demo loads twelve bundled Dutch Markdown files. Each section becomes a searchable passage and keeps its original text, source ID and source date. The app turns the activity title, section heading and passage text into a list of numbers called an *embedding*. It uses these numbers to compare texts by meaning. The live search index stays in memory. SQLite is used separately for optional run traces and some evaluation configurations. [Source parser](../src/source.rs#L11) · [Index preparation](../src/lib.rs#L139) · [Data storage](privacy.md#where-data-goes)

The bicycle repair workshop has one passage for its schedule and another for availability. Both matter when someone asks, “What time is bicycle repair on Tuesday, and can I join right away?” [Workshop description](../fixtures/bicycle-workshop.md)

## Request Handling

The browser sends the question and selected answer language to `/api/runs` using its session. The server checks its request limits, creates a pending run and starts the work in the background. The browser checks that run until it gets an answer or an error. [Browser submission](../static/site/demo.js#L265) · [Server handler](../src/web.rs#L282)

## Retrieval

The model must ask the app to search before answering. It can ask again for a missing detail, with up to four searches per question. The twelve-activity demo uses Guided search. It combines word matches with meaning matches and can bring in related passages from the same activity, such as the workshop's schedule and availability. The app sends the returned passages to OpenAI. [Search policy](../src/responses/rig_runtime.rs#L191) · [Guided search](../src/lib.rs#L253)

## Answers

An answer based on those workshop passages could say that bicycle repair runs Tuesday from 14:00 to 16:00 and current availability is unknown. Before showing an answer, the app checks that each citation names the correct source, date and section and quotes text from a passage actually returned by search. This verifies where the quote came from. The reader still checks whether the conclusion follows. [Citation check](../src/codex.rs#L634) · [Citation rejection test](../src/codex.rs#L2658)

## Evals

**Retrieval evals** ask whether search found the passages needed to answer a fixed question. The benchmark compares search configurations and shows which required passages each found or missed. The comparison uses passages that were actually retrieved. [Evaluation index](../evals/README.md) · [Benchmark](../evals/benchmark/README.md)

**Answer evals** check how the assistant uses that evidence. The project tests the website's answer flow and runs separate Codex experiments. For a fixed two-activity question, one regression test keeps the citations intact while changing the day, changing the time, or removing an activity. The test checks that the case's scorer rejects those changes. Saved scores and AI judgments are recorded separately from human ratings. [Regression test](../src/web/benchmark_rig.rs#L706) · [Complete-assistant evals](../evals/coa-assistent/README.md)

## Operations

Start with the **local preview** to read activities and saved results without generating new answers. The preview command removes inherited provider settings and disables `.env` loading. New model calls need the owner's explicit approval of a bounded allowance. Keep the approved spending state across restarts and releases. [Local setup](LOCAL_SETUP.md#preview-without-model-calls)

Use fictional information only. When generating an answer, the app sends the question and retrieved passages to OpenAI. Optional private traces record questions, model and search steps, and answers in SQLite for operator inspection. The trace viewer runs separately from the visitor site. [Privacy](privacy.md) · [Private traces](traces.md)

For a hosted release, verify the exact version, the public route, and the approved spending controls before sharing it. The release procedure also covers stopping the service and restoring a reviewed version while preserving spending state. [Release and rollback](public-deployment.md#verify-and-release-the-exact-version)
