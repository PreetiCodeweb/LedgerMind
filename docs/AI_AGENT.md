# AI Agent

The assistant is implemented in `src/lib/agent.ts`. It answers from desk tools. It does not invent holdings, clients, or ticket records.

## Agent architecture

```mermaid
flowchart TD
  Message[User message] --> Pending{Pending draft and yes?}
  Pending -->|yes| Remind[Ask the user to confirm the draft]
  Pending -->|no| Key{OPENAI_API_KEY set and force tools off?}
  Key -->|yes| Model[OpenAI tool loop]
  Key -->|no| Planner[Local planner]
  Model -->|failure| Planner
  Planner --> Classify[classifyIntent]
  Classify --> Entities[Resolve names, IDs, and memory]
  Entities --> Execute[executeIntent]
  Execute --> Tools[runTool]
  Tools --> State[Save conversation_state]
  State --> Answer[Grounded answer and citations]
```

## Intent classification

`src/lib/intent.ts` maps a message to one of:

`LIST_CLIENTS`, `LIST_CLIENTS_WITH_PORTFOLIOS`, `GET_CLIENT_DETAILS`, `GET_CLIENT_PORTFOLIO`, `LIST_PORTFOLIOS`, `GET_PORTFOLIO_HOLDINGS`, `GET_SECTOR_EXPOSURE`, `GET_RISK_ANALYSIS`, `SEARCH_RESEARCH_NOTES`, `LIST_TICKETS`, `GET_TICKET_DETAILS`, `CREATE_TICKET`, `UPDATE_TICKET`, `DASHBOARD_SUMMARY`, `COMPARE_CLIENTS`, `FOLLOW_UP_QUESTION`, `UNKNOWN`.

Follow-ups are detected only when the session already has memory. Examples include “Tell me a few names.”, pronouns, and a bare client name such as “John.”

## Tool calling

Tools are declared in `src/lib/tools.ts` and executed by `runTool`. Each result includes `ok`, `data` or `error`, and citations.

Read tools:

- `search_clients`
- `list_clients_with_portfolios`
- `list_portfolios`
- `get_client_details`
- `get_client_portfolio`
- `get_client_portfolios`
- `get_portfolio_holdings`
- `calculate_sector_exposure`
- `get_client_risk_score`
- `explain_risk_score`
- `search_research_notes`
- `search_tickets`
- `get_ticket_details`
- `predict_ticket_priority`
- `get_dashboard_summary`
- `compare_clients`

Write tools prepare drafts only:

- `create_ticket`
- `update_ticket`

## Tool selection

The local planner selects tools from the classified intent. A portfolio-list question uses `list_clients_with_portfolios`. A named client portfolio uses `get_client_portfolio` or `get_client_portfolios`. Holdings questions use `get_portfolio_holdings`.

The optional model path receives the same tool definitions and must call tools before answering.

## Multi-step execution

Some intents call more than one tool. Comparing two clients resolves both names, then reads both books. A high-risk clients-with-open-tickets question lists clients, then tickets. Follow-ups reuse stored entity IDs from the previous turn.

## Conversation memory

Each assistant tab sends a `sessionId`. The agent stores:

- `client_id`, `ticket_id`, `portfolio_id`
- `last_query`, `last_intent`
- `last_result`, `entity_ids`, `entity_kind`

Chat transcripts are stored separately so the UI can reload history.

## Context resolution

`resolveClientQuery` accepts a client ID, an exact name, or a unique substring. Ambiguous names return the matching clients and ask which one to use. Missing clients return an error. The agent does not substitute the previously remembered client when the user names a client that is not on file.

Memory is used for underspecified follow-ups such as “What stocks does he own?”

## Human confirmation for write operations

Create and update ticket tools return a draft. The UI shows Confirm Action and Cancel. `POST /api/agent/confirm` applies the write. Saying “yes” in chat does not write the record; it reminds the user to confirm.

## Error handling and fallback behavior

- Unknown questions ask a specific follow-up instead of a generic capability dump.
- Missing records return a not-found message.
- If the optional model path fails, the local planner runs.
- Agent logs are JSON lines tagged `[ledgermind-agent]`. They include session, intent, selected tools, and result counts. They do not include emails or phone numbers.
