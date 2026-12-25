import assert from "node:assert/strict";
import { test } from "node:test";

const base = process.env.LEDGERMIND_URL ?? "http://127.0.0.1:43129";

async function chat(sessionId, message) {
  const response = await fetch(`${base}/api/agent/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, message }),
  });
  const data = await response.json();
  assert.equal(response.status, 200, data.error || message);
  return data;
}

test("chatbot conversation suite against live desk records", async () => {
  const sessionId = `suite-${Date.now()}`;

  const t1 = await chat(sessionId, "Show me all clients with portfolios.");
  assert.match(t1.answer, /CLIENTS WITH PORTFOLIOS/);
  assert.match(t1.answer, /John Smith/);
  assert.match(t1.answer, /CLT-00124/);
  assert.ok(t1.toolsUsed.includes("list_clients_with_portfolios"));
  assert.doesNotMatch(t1.answer, /Which client's portfolio should I open/);

  const t2 = await chat(sessionId, "Tell me a few names.");
  assert.match(t2.answer, /John Smith|CLT-/);
  assert.doesNotMatch(t2.answer, /I can search clients, portfolios/);
  const fewRows = t2.answer.split("\n").filter((line) => line.startsWith("| ") && !line.includes("Client ID") && !line.includes("---"));
  assert.ok(fewRows.length > 0 && fewRows.length <= 5);

  const t3 = await chat(sessionId, "Show me John's portfolio.");
  assert.match(t3.answer, /John Smith/);
  assert.match(t3.answer, /PF-00124|John Smith Growth/);
  assert.match(t3.answer, /Tech Corp Ltd/);

  const t4 = await chat(sessionId, "What stocks does he own?");
  assert.match(t4.answer, /Tech Corp Ltd/);
  assert.match(t4.answer, /Health Plus Ltd/);
  assert.match(t4.answer, /Energy Co Ltd/);

  const t5 = await chat(sessionId, "Which sector has the highest exposure?");
  assert.match(t5.answer, /Technology/);
  assert.match(t5.answer, /John Smith/);

  const t6 = await chat(sessionId, "Show me clients with high risk.");
  assert.match(t6.answer, /HIGH-RISK CLIENTS|John Smith/);
  assert.match(t6.answer, /CLT-/);

  const t7 = await chat(sessionId, "Which of them have unresolved tickets?");
  assert.match(t7.answer, /TCK-|unresolved tickets/i);
  assert.match(t7.answer, /John Smith|CLT-00124|None of the previously/);

  const clients = await fetch(`${base}/api/clients`).then((response) => response.json());
  const other = clients.find((row) => row.id !== "CLT-00124");
  const t8 = await chat(sessionId, "Compare John and Sarah.");
  if (clients.some((row) => /sarah/i.test(row.name))) {
    assert.match(t8.answer, /CLIENT COMPARISON|John/);
  } else {
    assert.match(t8.answer, /No client matched|not found|Sarah/i);
    const realCompare = await chat(sessionId, `Compare John Smith and ${other.name}.`);
    assert.match(realCompare.answer, /CLIENT COMPARISON/);
    assert.match(realCompare.answer, /John Smith/);
    assert.match(realCompare.answer, new RegExp(other.name));
  }

  const t9 = await chat(sessionId, "Show me all clients again.");
  assert.match(t9.answer, /CLIENTS/);
  assert.match(t9.answer, /CLT-/);
  assert.ok(t9.toolsUsed.includes("search_clients"));

  const t10 = await chat(sessionId, "Show me a portfolio for a client who doesn't exist.");
  assert.match(t10.answer, /No matching client|not on file|cannot open a portfolio/i);
  assert.doesNotMatch(t10.answer, /Tech Corp Ltd/);
});

test("original failing conversation now lists portfolio clients and opens John", async () => {
  const sessionId = `fail-${Date.now()}`;
  const first = await chat(sessionId, "Show me the names whose portfolios are present.");
  assert.match(first.answer, /CLIENTS WITH PORTFOLIOS/);
  assert.match(first.answer, /John Smith/);
  const second = await chat(sessionId, "Tell me few names.");
  assert.match(second.answer, /CLIENTS WITH PORTFOLIOS|John Smith/);
  assert.doesNotMatch(second.answer, /I can search clients/);
  const third = await chat(sessionId, "John.");
  assert.match(third.answer, /PORTFOLIO|HOLDINGS/);
  assert.match(third.answer, /Tech Corp Ltd/);
});
