import { sql } from "./db";
import { scoreClientRisk, scoreTicketPriority } from "./ml";
import { cacheDel, upsertNote } from "./stores";

const FIRST = [
  "Aarav", "Meera", "Kabir", "Ananya", "Rohan", "Priya", "Vikram", "Ishaan",
  "Sana", "Dev", "Nisha", "Arjun", "Tara", "Kiran", "Leela", "Omar", "Elena",
  "Marcus", "Sofia", "Noah", "Amelia", "Liam", "Grace", "Hugo", "Ines",
];
const LAST = [
  "Shah", "Iyer", "Kapoor", "Nair", "Patel", "Das", "Mehta", "Rao", "Khan",
  "Fernandes", "Costa", "Adler", "Berg", "Okoye", "Sato", "Moreau", "Silva",
];
const CITIES = ["Mumbai", "Bengaluru", "Delhi", "Chennai", "Pune", "Hyderabad", "Singapore", "London"];
const SECTORS = ["Technology", "Healthcare", "Energy", "Financials", "Consumer"];
const ASSETS: Record<string, string[]> = {
  Technology: ["Tech Corp Ltd", "Northstar Software", "Orbit Semiconductors"],
  Healthcare: ["Health Plus Ltd", "Apex Diagnostics", "Lumen Pharma"],
  Energy: ["Energy Co Ltd", "Harbor Power", "Sable Renewables"],
  Financials: ["Harbor Bank", "Peak Credit", "River Insurance"],
  Consumer: ["Cedar Retail", "Mira Foods", "Atlas Apparel"],
};

function hoursAgo(hours: number) {
  return new Date(Date.now() - hours * 3600_000).toISOString();
}

const seedState = globalThis as unknown as { seedPromise?: Promise<void>; rescored?: boolean };

export async function ensureSeed() {
  const existing = await sql<{ count: string }>("select count(*)::text as count from clients");
  if (Number(existing[0]?.count ?? 0) > 0) {
    if (!seedState.rescored) {
      await rescoreDesk();
      seedState.rescored = true;
    }
    return;
  }
  if (!seedState.seedPromise) {
    seedState.seedPromise = runSeed().finally(() => {
      seedState.seedPromise = undefined;
    });
  }
  await seedState.seedPromise;
}

async function rescoreDesk() {
  const clients = await sql<{ id: string; concentration: number; drawdown: number; note_flags: number }>(
    "select id, concentration, drawdown, note_flags from clients",
  );
  for (const client of clients) {
    const open = await sql<{ count: string }>(
      "select count(*)::text as count from tickets where client_id = $1 and status = 'Open'",
      [client.id],
    );
    const scored = scoreClientRisk({
      concentration: Number(client.concentration),
      ticketVolume: Number(open[0]?.count ?? 0),
      drawdown: Number(client.drawdown),
      noteFlags: Number(client.note_flags),
    });
    await sql("update clients set risk_score = $2, risk_label = $3 where id = $1", [client.id, scored.score, scored.label]);
  }
  await cacheDel("overview", "risk");
}

async function runSeed() {
  const existing = await sql<{ count: string }>("select count(*)::text as count from clients");
  if (Number(existing[0]?.count ?? 0) > 0) return;
  await sql("delete from audit_logs");
  await sql("delete from tickets");
  await sql("delete from holdings");
  await sql("delete from portfolios");
  await sql("delete from research_notes");
  await sql("delete from clients");
  await sql("delete from desk_users");

  await sql(
    `insert into desk_users (id, name, email, role) values
     ('USR-001','Alex Morgan','alex@ledgermind.example','analyst'),
     ('USR-002','Priya Nair','priya@ledgermind.example','lead'),
     ('USR-003','Sam Okonkwo','sam@ledgermind.example','admin')`,
  );

  const featured = [
    {
      id: "CLT-00124",
      name: "John Smith",
      email: "j.smith@finance.com",
      tier: "Premium",
      city: "Mumbai",
      phone: "+91 98200 11024",
      concentration: 0.7,
      drawdown: 0.12,
      noteFlags: 2,
      value: 2_500_000,
      quarter: 0.072,
      holdings: [
        ["Tech Corp Ltd", "Technology", 1_250_000, 0.5],
        ["Health Plus Ltd", "Healthcare", 750_000, 0.3],
        ["Energy Co Ltd", "Energy", 500_000, 0.2],
      ],
    },
    {
      id: "CLT-00001",
      name: "Client A",
      email: "client.a@finance.com",
      tier: "Premium",
      city: "Delhi",
      phone: "+91 98100 10001",
      concentration: 0.62,
      drawdown: 0.09,
      noteFlags: 1,
      value: 4_200_000,
      quarter: -0.031,
      holdings: [
        ["Orbit Semiconductors", "Technology", 2_604_000, 0.62],
        ["Apex Diagnostics", "Healthcare", 1_050_000, 0.25],
        ["Harbor Bank", "Financials", 546_000, 0.13],
      ],
    },
    {
      id: "CLT-00002",
      name: "Client B",
      email: "client.b@finance.com",
      tier: "Standard",
      city: "Bengaluru",
      phone: "+91 98450 10002",
      concentration: 0.41,
      drawdown: 0.04,
      noteFlags: 1,
      value: 1_850_000,
      quarter: 0.018,
      holdings: [
        ["Northstar Software", "Technology", 758_500, 0.41],
        ["Lumen Pharma", "Healthcare", 647_500, 0.35],
        ["Sable Renewables", "Energy", 444_000, 0.24],
      ],
    },
    {
      id: "CLT-00003",
      name: "Client C",
      email: "client.c@finance.com",
      tier: "Standard",
      city: "Pune",
      phone: "+91 98810 10003",
      concentration: 0.28,
      drawdown: 0.01,
      noteFlags: 0,
      value: 960_000,
      quarter: 0.011,
      holdings: [
        ["Cedar Retail", "Consumer", 268_800, 0.28],
        ["Harbor Power", "Energy", 345_600, 0.36],
        ["River Insurance", "Financials", 345_600, 0.36],
      ],
    },
  ] as const;

  const clients: {
    id: string;
    name: string;
    email: string;
    tier: string;
    city: string;
    phone: string;
    concentration: number;
    drawdown: number;
    noteFlags: number;
    value: number;
    quarter: number;
    holdings: [string, string, number, number][];
  }[] = featured.map((item) => ({
    ...item,
    holdings: item.holdings.map((row) => [...row] as [string, string, number, number]),
  }));

  const reserved = new Set(clients.map((client) => client.id));
  let n = 4;
  while (clients.length < 128) {
    n += 1;
    const id = `CLT-${String(n).padStart(5, "0")}`;
    if (reserved.has(id)) continue;
    const name = `${FIRST[(n * 3) % FIRST.length]} ${LAST[(n * 7) % LAST.length]}`;
    const concentration = 0.22 + ((n * 17) % 55) / 100;
    const drawdown = ((n * 13) % 18) / 100;
    const noteFlags = n % 9 === 0 ? 2 : n % 5 === 0 ? 1 : 0;
    const value = 400_000 + ((n * 97_000) % 6_500_000);
    const tech = 0.2 + ((n * 11) % 40) / 100;
    const health = 0.15 + ((n * 7) % 25) / 100;
    const energy = Math.max(0.08, 1 - tech - health);
    const scale = tech + health + energy;
    clients.push({
      id,
      name,
      email: `${name.toLowerCase().replace(" ", ".")}@finance.com`,
      tier: n % 6 === 0 ? "Premium" : "Standard",
      city: CITIES[n % CITIES.length],
      phone: `+91 98${String(10000000 + n).slice(0, 8)}`,
      concentration,
      drawdown,
      noteFlags,
      value,
      quarter: (((n * 19) % 24) - 8) / 100,
      holdings: [
        [ASSETS.Technology[n % 3], "Technology", value * (tech / scale), tech / scale],
        [ASSETS.Healthcare[n % 3], "Healthcare", value * (health / scale), health / scale],
        [ASSETS.Energy[n % 3], "Energy", value * (energy / scale), energy / scale],
      ],
    });
  }

  let portfolioCount = 0;
  for (const client of clients) {
    const ticketVolume = client.id === "CLT-00124" ? 3 : client.id === "CLT-00001" ? 2 : client.id.endsWith("4") ? 1 : 0;
    const risk = scoreClientRisk({
      concentration: client.concentration,
      ticketVolume,
      drawdown: client.drawdown,
      noteFlags: client.noteFlags,
    });
    await sql(
      `insert into clients (id, name, email, tier, status, phone, city, risk_score, risk_label, concentration, drawdown, note_flags)
       values ($1,$2,$3,$4,'Active',$5,$6,$7,$8,$9,$10,$11)`,
      [
        client.id,
        client.name,
        client.email,
        client.tier,
        client.phone,
        client.city,
        risk.score,
        risk.label,
        client.concentration,
        client.drawdown,
        client.noteFlags,
      ],
    );
    if (portfolioCount >= 96) continue;
    portfolioCount += 1;
    const portfolioId = `PF-${client.id.slice(4)}`;
    await sql(
      `insert into portfolios (id, client_id, name, value, quarter_return)
       values ($1,$2,$3,$4,$5)`,
      [portfolioId, client.id, `${client.name} Growth`, Math.round(client.value), client.quarter],
    );
    client.holdings.forEach((holding, index) => {
      void index;
    });
    for (const [index, holding] of client.holdings.entries()) {
      await sql(
        `insert into holdings (id, portfolio_id, asset, sector, value, allocation)
         values ($1,$2,$3,$4,$5,$6)`,
        [
          `H-${portfolioId}-${index + 1}`,
          portfolioId,
          holding[0],
          holding[1],
          Math.round(holding[2]),
          Number(holding[3].toFixed(4)),
        ],
      );
    }
  }

  const tickets: [string, string, string, string, string, number][] = [
    ["TCK-104", "CLT-00001", "Portfolio review required", "Concentration in Technology is above the house range. Please review rebalancing before the next committee.", "Portfolio review", 2],
    ["TCK-108", "CLT-00002", "Research follow-up", "Client asked for a follow-up on the healthcare allocation note from last week.", "Research", 3],
    ["TCK-112", "CLT-00003", "Account information update", "Update the registered phone number and confirm the correspondence address.", "Account", 5],
    ["TCK-120", "CLT-00124", "High concentration warning", "Seventy percent of the book sits in Technology. Drawdown and note flags need a risk review.", "Risk", 6],
    ["TCK-131", "CLT-00124", "Margin and drawdown check", "Recent drawdown is elevated. Confirm whether the client wants a defensive overlay.", "Risk", 18],
    ["TCK-144", "CLT-00008", "Missing statement", "Quarterly statement was not delivered. Client is waiting on the PDF.", "Operations", 30],
  ];

  const extraTitles = [
    ["KYC refresh", "Complete the annual KYC refresh before the SLA expires.", "Compliance"],
    ["Dividend query", "Client asked why the last dividend credit is missing from the statement.", "Operations"],
    ["Rebalance request", "Request to reduce Energy exposure after the sector review.", "Portfolio review"],
    ["Tax lot question", "Clarify the cost basis on the healthcare lot sold last month.", "Research"],
  ];

  const openClients = clients.filter((client) => !["CLT-00001", "CLT-00002", "CLT-00003", "CLT-00124"].includes(client.id));
  for (let i = 0; i < 12; i += 1) {
    const client = openClients[i];
    const template = extraTitles[i % extraTitles.length];
    tickets.push([
      `TCK-${200 + i}`,
      client.id,
      template[0],
      template[1],
      template[2],
      8 + i * 2,
    ]);
  }

  for (const ticket of tickets) {
    const clientRows = await sql<{ risk_score: number }>(
      "select risk_score from clients where id = $1",
      [ticket[1]],
    );
    const scored = scoreTicketPriority({
      title: ticket[2],
      body: ticket[3],
      category: ticket[4],
      clientRisk: Number(clientRows[0]?.risk_score ?? 0),
      ageHours: Number(ticket[5]),
    });
    await sql(
      `insert into tickets (id, client_id, title, body, category, status, priority, sla_hours, created_at, updated_at)
       values ($1,$2,$3,$4,$5,'Open',$6,$7,$8,$8)`,
      [
        ticket[0],
        ticket[1],
        ticket[2],
        ticket[3],
        ticket[4],
        scored.priority,
        scored.priority === "High" ? 4 : scored.priority === "Medium" ? 12 : 24,
        hoursAgo(Number(ticket[5])),
      ],
    );
  }

  const now = new Date().toISOString();
  const notes = [
    {
      id: "NOTE-014",
      client_id: "CLT-00124",
      title: "Technology concentration flag",
      body: "John Smith's book is 50% Tech Corp Ltd and the concentration model flags 70% of risk in Technology. Recommend a review of the 20-40% house range.",
      tags: ["technology", "concentration"],
      author: "Alex Morgan",
      flags: ["concentration", "review"],
    },
    {
      id: "NOTE-008",
      client_id: "CLT-00002",
      title: "Healthcare follow-up",
      body: "Client B wants a research follow-up on Health Plus and Lumen Pharma after last week's sector note.",
      tags: ["healthcare", "follow-up"],
      author: "Alex Morgan",
      flags: ["follow-up"],
    },
    {
      id: "NOTE-003",
      client_id: "CLT-00001",
      title: "Committee review brief",
      body: "Client A needs a portfolio review before the investment committee. Ticket TCK-104 is the tracking item.",
      tags: ["committee", "review"],
      author: "Priya Nair",
      flags: ["review"],
    },
  ];
  for (const note of notes) {
    await upsertNote({ ...note, created_at: now, updated_at: now });
  }

  await sql(
    `update clients set concentration = 0.70 where id = 'CLT-00124'`,
  );
  const featuredTickets = await sql<{ id: string; title: string; body: string; category: string; client_id: string }>(
    "select id, title, body, category, client_id from tickets where id in ('TCK-104','TCK-108','TCK-112')",
  );
  for (const ticket of featuredTickets) {
    const client = await sql<{ risk_score: number }>("select risk_score from clients where id = $1", [ticket.client_id]);
    const scored = scoreTicketPriority({
      title: ticket.title,
      body: ticket.body,
      category: ticket.category,
      clientRisk: Number(client[0]?.risk_score ?? 0.3),
      ageHours: 2,
    });
    await sql("update tickets set priority = $2, sla_hours = $3 where id = $1", [
      ticket.id,
      scored.priority,
      scored.priority === "High" ? 4 : scored.priority === "Medium" ? 12 : 24,
    ]);
  }
  const scoredClients = await sql<{ id: string; concentration: number; drawdown: number; note_flags: number }>(
    "select id, concentration, drawdown, note_flags from clients",
  );
  for (const client of scoredClients) {
    const open = await sql<{ count: string }>(
      "select count(*)::text as count from tickets where client_id = $1 and status = 'Open'",
      [client.id],
    );
    const scored = scoreClientRisk({
      concentration: Number(client.concentration),
      ticketVolume: Number(open[0]?.count ?? 0),
      drawdown: Number(client.drawdown),
      noteFlags: Number(client.note_flags),
    });
    await sql("update clients set risk_score = $2, risk_label = $3 where id = $1", [
      client.id,
      scored.score,
      scored.label,
    ]);
  }
  await sql(
    `insert into audit_logs (id, actor, role, action, entity, entity_id, detail, source)
     values
     ('AUD-001','Alex Morgan','analyst','seed','desk','system','Loaded the sample research desk.','desk'),
     ('AUD-002','Priya Nair','lead','review','ticket','TCK-104','Queued portfolio review for Client A.','desk')`,
  );
}

export const SECTORS_EXPORT = SECTORS;
