# Chatbot Workflow

This is the path from a submitted assistant message to the rendered answer.

## Sequence

```mermaid
sequenceDiagram
  participant User
  participant UI as Assistant page
  participant API as POST /api/agent/chat
  participant Agent as answerQuestion
  participant Intent as classifyIntent
  participant Tools as runTool
  participant DB as Desk services
  User->>UI: Submit message
  UI->>API: sessionId and message
  API->>Agent: answerQuestion
  Agent->>Intent: Classify with memory flag
  Intent-->>Agent: Intent and follow-up flags
  Agent->>Tools: Selected tool calls
  Tools->>DB: SQL or note queries
  DB-->>Tools: Records
  Tools-->>Agent: Structured result and citations
  Agent->>DB: Save conversation_state
  Agent-->>API: answer, citations, draft, toolsUsed
  API->>DB: Append chat transcript
  API-->>UI: JSON reply
  UI-->>User: Answer, citations, confirm if draft
```

## Example: clients with portfolios

1. User: `Show me the names whose portfolios are present.`
2. Intent: `LIST_CLIENTS_WITH_PORTFOLIOS`
3. Tool: `list_clients_with_portfolios`
4. Query: join `clients` to `portfolios`, count portfolios, sum value
5. Answer: a table of client names and IDs
6. Memory: `entity_kind = clients_with_portfolios` and the returned client IDs

## Example: follow-up names

1. User: `Tell me few names.`
2. Intent: `FOLLOW_UP_QUESTION`, resolved against the previous portfolio-list result
3. Answer: up to five names from the stored result set

## Example: named follow-up

1. User: `John.`
2. The planner treats the bare name as a follow-up when memory exists
3. `resolveClientQuery("John")` matches John Smith `CLT-00124`
4. Because the previous context was portfolios, the agent opens that client's portfolio and holdings

## Example: missing client

1. User asks for a portfolio of a client that is not on file
2. The agent returns that no matching client exists
3. It does not invent holdings and does not reuse the previous client

## Write example

1. User asks to create a ticket
2. The agent drafts the ticket and returns `draft`
3. The UI waits for Confirm Action
4. Confirm writes the ticket, scores priority with the ticket model, and records an audit event
