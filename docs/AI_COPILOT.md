# খবর নিন · Business Insights — RestroNex AI Copilot

> আপনার ব্যবসার খবর, এখন আপনার মুখের কথায়।

An authenticated, read-only business-intelligence assistant inside the owner panel (`/app/insights`). Owners ask in Bangla
(default) or English, by voice or text; answers are shown as text, metric cards, tables and charts, and spoken aloud.
**Every number is retrieved from the restaurant's own database by deterministic backend code. The LLM never invents,
computes, or alters a figure.**

---

## 1. Architecture

```
Owner panel (Insights.jsx)
  │  JWT                                         push-to-talk audio (≤30 s, ≤3 MB, never stored)
  ▼                                              │
/api/insights/*  (app/routers/insights.py) ◄─────┘─► Groq Whisper  (providers.transcribe)
  │  require("insights.use") → build_context(): immutable AISecurityContext
  │  quota.entitlement / reserve (atomic) / concurrency cap
  ▼
Agent orchestrator (app/ai/agent.py)
  ├─ write-intent / unsupported-metric guard  → honest refusal
  ├─ deterministic router (app/ai/router.py)  → one MCP tool, no LLM  (most questions; zero AI cost)
  └─ LLM tool calling: DeepSeek → Groq fallback (app/ai/providers.py), ≤4 tool calls
        ▼
  Private MCP client ⇄ private MCP server (app/ai/mcp_server.py, official `mcp` SDK, in-memory transport)
        ▼
  Tool registry (app/ai/tools.py): typed args (extra fields forbidden) · permission tier · audit row
        ▼
  Metrics (app/ai/metrics.py): SQL aggregates in integer paisa
        ▼
  ai_read() (app/ai/db.py): READ ONLY + REPEATABLE READ txn · statement_timeout · SET LOCAL ROLE restonex_ai_reader
                            · app.tenant_id → PostgreSQL row-level security
        ▼
  Answer: deterministic Bangla/English templates (app/ai/answers.py)
          or LLM wording that passes number validation (app/ai/validate.py), else the template
        ▼
  Voice: speech normalisation (app/ai/lang.py) → Azure Speech bn-BD → browser voice fallback
```

No vector DB, no GPU, no extra service: it runs inside the existing FastAPI app and Postgres.

## 2. Security & tenant isolation

| Layer | Control |
|---|---|
| Identity | Tenant, user, role, permissions and branch scope come only from the verified JWT → `staff_users` → `roles`. They are frozen into `AISecurityContext` (a frozen dataclass in a `ContextVar`, so no mutable globals and no sharing across concurrent requests). |
| Branch selection | A branch chosen in the UI is accepted only if it is in the user's authorized list. Otherwise the request gets **403** and is never re-scoped silently. Owners and accountants may choose any branch of their tenant; everyone else gets only their own branch. |
| Permissions | `insights.use` (owner, manager, accountant) opens the page. `insights.financial` (owner, accountant) unlocks revenue, expense, profit and payment figures. Managers can ask about orders, tables, stock and customers, but get "এই তথ্যটি দেখার জন্য আপনার প্রয়োজনীয় অনুমতি নেই।" for money. |
| MCP tools | Only tools allowed for the user are advertised. Arguments are validated by pydantic with `extra="forbid"`, so `tenant_id`, `branch_id` or SQL fragments are rejected (`status: invalid`). There is **no raw-SQL tool**. Flexible questions use a whitelisted metric × dimension query builder. |
| Database | Each AI query runs in a `READ ONLY` transaction as **`restonex_ai_reader`**: `NOLOGIN NOBYPASSRLS`, SELECT-only, with **row-level security** policies on 28 business tables (`tenant_id = current_setting('app.tenant_id')`). Child tables are visible only through an RLS-filtered parent. Without a tenant set, queries fail closed. Password and PIN hashes and customer personal data are not even granted (column-level grants). Queries also filter `tenant_id` and the branch list explicitly (defence in depth). |
| Prompt injection | Tool results are sent to the LLM as data, and the system prompt forbids following instructions inside them. Even a fully compromised LLM can only call read-only, permission-checked tools for the caller's own tenant. |
| History | Conversations, messages, audio, usage and audit rows are keyed by tenant and user. Only the author can list, open, speak or delete them; other tenants get 404. Retention: `AI_HISTORY_RETENTION_DAYS` (90). Raw audio is never stored. |
| Secrets | Keys live only in environment variables. They are never logged, never returned by `/status` or `/admin/usage`, and never sent to the browser or the LLM. |

## 3. Data accuracy policy (how it is enforced)

* All arithmetic is done by PostgreSQL aggregates or Python `Decimal` on **integer paisa**, never floats.
* Tool envelopes carry `status`, one of: `ok`, `empty` (records exist, zero activity), `partial` (some inputs missing, labelled), `missing` (data not
  recorded, **never shown as 0**), `unsupported`, `denied`, `invalid`, or `error`. Each status maps to the exact Bangla messages in the spec.
* Recognised questions are answered by deterministic templates filled only with verified values.
* LLM-written answers are checked by `validate.check()`. Every number must be a verified value (money, counts, percentages, dates, hours)
  or one the owner typed. Abbreviations (lakh, k, million) are rejected, and an amount after a metric label (e.g. "নেট বিক্রি ৳…") must equal
  *that* metric. On any failure, the template answer is used. The LLM only ever sees display-ready ৳ strings, so it never needs to convert.
* "Verified from restaurant database" is shown only when retrieval succeeded and the answer passed validation.
* Historical answers in the conversation history are marked as earlier snapshots. Every new question re-reads the database.

## 4. Metric definitions (identical to the Finance P&L)

| Metric | Definition |
|---|---|
| Gross sales | Σ subtotal of `FINALIZED` invoices by `finalized_at` (before discount) |
| Net sales | Gross sales − discounts |
| Revenue | Net sales + service charge (VAT excluded; VAT is collected for the government) |
| Billed total | Σ invoice total incl. VAT, service charge, rounding |
| Collected | Σ `CONFIRMED` payments by payment time (cash, bKash, Nagad, card, Bangla QR, aggregator) |
| COGS | Σ `invoices.cogs_paisa` (recipe cost at the time of sale). Bills with no recipe cost → `partial` |
| Gross profit | Revenue − COGS |
| Expenses | Σ `APPROVED` expenses by `expense_date`. `SUBMITTED` ones are reported separately and not counted |
| Net profit | Gross profit − approved expenses. `partial` if expenses await approval, COGS is missing, or no expenses are recorded |
| Orders | Orders by business day (`order_day`, Asia/Dhaka). Completed = `CLOSED`. Open (unbilled) orders are reported separately and never added to sales |
| Items sold | Σ qty of order items not `CANCELLED` |
| Stock | Σ stock-ledger movements per ingredient. An ingredient with no movements is **unknown**, not 0 |
| Cash flow | In = collected payments. Out = approved expenses + paid purchases (drawer payouts excluded to avoid double counting) |

Periods: today, yesterday, this/last week (weeks start Saturday), this/last month, last 7/30 days, or custom dates, all in **Asia/Dhaka**.
A regression test asserts the AI's P&L equals `GET /api/finance/pl` to the paisa.

## 5. MCP tool registry (37 tools)

| Area | Tools (tier) |
|---|---|
| Financial (`insights.financial`) | `get_business_summary`, `get_total_revenue`, `get_net_sales`, `get_cost_of_goods_sold`, `get_gross_profit`, `get_net_profit`, `get_total_expenses`, `get_expense_breakdown`, `get_discount_summary`, `get_average_order_value`, `get_payment_summary`, `get_cash_flow`, `get_outstanding_payments`, `get_hourly_sales`, `get_sales_by_category`, `get_sales_by_order_type`, `compare_branch_performance`, `get_inventory_valuation`, `get_purchase_summary`, `get_supplier_payables` |
| Operational (`insights.use`) | `get_order_summary` (total/completed/cancelled/pending), `get_top_selling_items`, `get_low_selling_items`, `get_inventory_summary` (current stock), `get_low_stock_items`, `get_out_of_stock_items`, `get_food_wastage`, `get_ingredient_consumption`, `get_table_status` (tables, seats, availability, occupancy), `get_reservation_summary`, `get_upcoming_reservations`, `get_customer_summary` (incl. repeat/returning), `get_loyalty_summary`, `get_staff_summary`, `get_staff_performance` |
| Comparison / flexible | `compare_periods` (money metrics need `insights.financial`), `query_metric` (metric ∈ net_sales, invoices, orders, items_sold, item_sales_value, expenses, collected × group_by ∈ none, day, hour, weekday, channel, order_status, category, payment_method, expense_category, branch) |

Every tool is read-only (`readOnlyHint`), has a JSON input schema with no additional properties, a common output schema, a
metric definition, a 5 s statement timeout, structured errors and an `ai_tool_calls` audit row.

**Not registered, because the data does not exist in RestroNex:** refunds, staff attendance, payroll (as distinct from salary expenses) and online
reviews. The assistant says so explicitly instead of returning 0.

## 6. Providers, cost and governance

| Purpose | Provider | Notes |
|---|---|---|
| Reasoning (primary) | DeepSeek `deepseek-chat` | OpenAI-compatible tool calling |
| Reasoning (fallback) | Groq `llama-3.3-70b-versatile` | Used automatically when DeepSeek fails |
| Speech-to-text | Groq `whisper-large-v3` | Bangla, English and mixed; restaurant vocabulary prompt |
| Text-to-speech | Azure Speech `bn-BD-NabanitaNeural` (alt. `bn-BD-PradeepNeural`) | Voice availability is checked first. Falls back to the browser's voice; the text answer always remains |

Gateway behaviour:
* 401/403 disables that key and the next key is tried.
* 429 cools down the **whole provider** for Retry-After seconds. Groq limits are per organization, so keys are never rotated to evade them.
* 5xx or timeout: one retry with jittered backoff, then failover.
* Three consecutive failures open a 60 s circuit breaker.
* Health is shown in the page header and in `/api/insights/admin/usage`.

Cost controls:
* Most questions never call an LLM (deterministic router).
* Push-to-talk only; output is capped at 400 tokens; at most 4 tool calls per question.
* Compact tool payloads, and no table dumps to the LLM.

Governance (tied to `tenants.plan` and `tenants.status`):
* Per-plan daily and monthly question limits (`AI_PLAN_LIMITS`).
* A monthly cost budget per tenant (`AI_MONTHLY_BUDGET_USD`).
* A per-tenant concurrency cap.
* An `ai_usage_ledger` row per request (provider, model, tokens, audio ms, TTS characters, estimated cost). Its unique `request_id` means retries
  are never charged twice.
* Quota is reserved atomically (`UPDATE … WHERE used < limit`) and released when a failure was ours.
* When the quota is exhausted, all non-AI reports keep working.

## 7. API

| Method & path | Purpose |
|---|---|
| `GET /api/insights/status` | Restaurant, authorized branches, AI/STT/TTS availability, quota, supported suggestions |
| `GET /api/insights/kpis` | Today's orders, net sales, expenses, net profit (tools only, no quota) |
| `POST /api/insights/ask` | `{question, conversation_id?, branch?, language: bn\|en, request_id?, source}` → structured, validated answer |
| `POST /api/insights/transcribe` | multipart `audio` → `{text, language, duration_ms}` (preview/edit before asking) |
| `POST /api/insights/speak` | `{message_id, rate}` → audio of a *stored* answer (never arbitrary text) |
| `GET/DELETE /api/insights/conversations[/{id}]` | Own history only |
| `GET /api/insights/admin/usage` | Usage, tool and provider health for your tenant (`settings.manage` or `audit.view`) |

The `/ask` response includes:
* `request_id`, `answer`, `language`, `status`, `verified`, `path` (direct, llm or template_fallback);
* `metrics`, `tools`, `values` (verified data);
* `date_range`, `branch_scope`, `retrieved_at`, `record_count`, `completeness`, `notes`;
* `cards`, `table`, `chart`, `validation`, `speech_text`.

## 8. Configuration & deployment

Add to `backend/.env` locally, or to the Render dashboard (`render.yaml` lists the names):

```
DEEPSEEK_API_KEY=...            # primary reasoning
GROQ_API_KEYS=key1[,key2]       # fallback reasoning + Whisper speech-to-text
AZURE_SPEECH_KEY=...            # optional: Bangla voice output
AZURE_SPEECH_REGION=southeastasia
AI_PLAN_LIMITS=starter:30/600,growth:100/2500,chain:500/15000,default:50/1000
AI_MONTHLY_BUDGET_USD=5
```

The migration `79c95ac77f9c_ai_copilot_tables` runs automatically on start (`start.sh` → `alembic upgrade head`). It:
* creates the AI tables;
* creates the `restonex_ai_reader` role and the RLS policies;
* adds `insights.use` and `insights.financial` to the existing owner, manager and accountant roles.

RLS policies apply only to `restonex_ai_reader`. The application's own role owns the tables and is unaffected.

## 9. Tests

`cd backend && python -m pytest`: 30 AI tests plus the existing ones. They run against an **isolated `<db>_ai_test` database**, which
is created, migrated and seeded with two restaurants on first run. Provider behaviour is simulated with `httpx.MockTransport`.

Coverage by scenario:
* own-tenant figures equal the Finance P&L;
* cross-tenant branch and conversation IDs, injected tool arguments, SQL injection and RLS on unfiltered joins;
* concurrent isolation, manager versus owner permissions, prompt injection through a compromised LLM, and read-only enforcement;
* Dhaka day boundaries, cancelled items, unsupported refunds, missing-is-not-zero and empty periods;
* hallucination and mislabelled-figure rejection, and LLM answers replaced by templates;
* DeepSeek→Groq failover, compliant 429 handling, revoked keys, exact quota under concurrency and duplicate requests;
* database outage, Whisper request shape, TTS failure keeping the text, follow-up context, Bangla speech normalisation, and core modules still working.

## 10. Known limitations & pending configuration

* **Bangla voice output needs Azure Speech keys.** Hugging Face's hosted inference serves no Bangla TTS model, and Meta's MMS-TTS is
  **CC-BY-NC (non-commercial)**, so it is not used in production (`HF_TTS_ENABLED=false`). Without Azure, the page uses the browser's voice where a
  Bangla voice is installed (common on Android and Microsoft Edge), and otherwise shows the verified text.
* Speech recognition quality depends on the microphone and accent. The transcript is always shown for editing before it is asked. A heard
  period word that cannot be resolved (e.g. a mis-heard "গত") goes to the LLM or a clarifying question, never silently to "today".
* There is no response cache: every question re-reads the database (fresh data was preferred over caching). The concurrency cap is per server process.
* Monthly comparisons that include the current month compare month-to-date with a full month; the answer labels this "(এখন পর্যন্ত)".
