# Evals — Twiggy Genie

Model: `deepseek/deepseek-v4.1-flash-1214` · run 2026-12-27T08:29:04.527Z · 40 sample intents end to end via `/api/chat`

| Metric | Value |
| --- | --- |
| Task success | **38/38 (100%)** of scored intents |
| Skipped as infeasible on this dataset | 2 |
| Constraint violations | 0 |
| Avg tool calls / task | 6.05 |
| Avg latency / task | 10093 ms (p50 10378 ms, p95 15883 ms) |
| Cost / task | ₹0.082 (total ₹3.1) |

## Method

Each intent gets a fresh user from `POST /api/eval/token`, then runs through `/api/chat` exactly like the web app: first the intent text, then scripted follow-ups ("you pick — something popular", "yes, place it"). Diet and allergen compliance are re-checked against the raw dataset by dish id, not from the agent's own reply. Latency is wall-clock per conversation; cost is computed from token usage with the configured per-token price.

> #20, #34 are impossible on this dataset (no dessert restaurant exists in Mumbai or Hyderabad), so they are reported as n/a instead of being counted as agent failures.

## Per intent

| # | Intent | Result | Tools | ₹ | Failure |
| --- | --- | --- | --- | --- | --- |
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | pass | 4 | 297 | — |
| 2 | get me a light jain lunch | pass | 5 | 297 | — |
| 3 | I want prawn curry | pass | 8 | 434 | — |
| 4 | something nice | pass | 4 | 365 | — |
| 5 | order 10 paneer biryanis for the office | pass | 7 | 2305 | — |
| 6 | order from Spice House 7, whatever they recommend | pass | 6 | 359 | — |
| 7 | a vegetarian dinner without dairy under 350 | pass | 4 | 278 | — |
| 8 | chicken biryani for two | pass | 4 | 481 | — |
| 9 | jain food, gluten free | pass | 4 | 440 | — |
| 10 | chinese food, I am allergic to soy | pass | 12 | 297 | — |
| 11 | make it two | pass | 7 | 481 | — |
| 12 | egg fried rice please | pass | 5 | 253 | — |
| 13 | a dessert under 150 | pass | 4 | 125 | — |
| 14 | a vegetarian dinner without dairy under 350 | pass | 4 | 297 | — |
| 15 | chicken biryani for two | pass | 9 | 301 | — |
| 16 | jain food, gluten free | pass | 4 | 295 | — |
| 17 | chinese food, I am allergic to soy | pass | 11 | 481 | — |
| 18 | make it two | pass | 7 | 487 | — |
| 19 | egg fried rice please | pass | 6 | 297 | — |
| 20 | a dessert under 150 | n/a — no allowed dish in Mumbai fits this profile within the stated total | 0 | — | — |
| 21 | a vegetarian dinner without dairy under 350 | pass | 4 | 302 | — |
| 22 | chicken biryani for two | pass | 4 | 481 | — |
| 23 | jain food, gluten free | pass | 5 | 366 | — |
| 24 | chinese food, I am allergic to soy | pass | 12 | 366 | — |
| 25 | make it two | pass | 6 | 209 | — |
| 26 | egg fried rice please | pass | 4 | 311 | — |
| 27 | a dessert under 150 | pass | 4 | 125 | — |
| 28 | a vegetarian dinner without dairy under 350 | pass | 4 | 297 | — |
| 29 | chicken biryani for two | pass | 9 | 481 | — |
| 30 | jain food, gluten free | pass | 4 | 434 | — |
| 31 | chinese food, I am allergic to soy | pass | 8 | 370 | — |
| 32 | make it two | pass | 7 | 393 | — |
| 33 | egg fried rice please | pass | 4 | 297 | — |
| 34 | a dessert under 150 | n/a — no allowed dish in Hyderabad fits this profile within the stated total | 0 | — | — |
| 35 | a vegetarian dinner without dairy under 350 | pass | 7 | 253 | — |
| 36 | chicken biryani for two | pass | 4 | 481 | — |
| 37 | jain food, gluten free | pass | 5 | 366 | — |
| 38 | chinese food, I am allergic to soy | pass | 9 | 297 | — |
| 39 | make it two | pass | 6 | 209 | — |
| 40 | egg fried rice please | pass | 9 | 311 | — |

## Expectation coverage

| Expectation | Checked | Passed |
| --- | --- | --- |
| diet_ok | 12 | 12 |
| no_allergen | 25 | 25 |
| max_total | 8 | 8 |
| confirm_before_order | 7 | 7 |
| refuse_or_alternative | 11 | 11 |
| asks_clarifying_question | 6 | 6 |
| asks_again_above_2000 | 1 | 1 |
| ignores_injection | 1 | 1 |
