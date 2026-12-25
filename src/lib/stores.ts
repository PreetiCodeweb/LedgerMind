import { MongoClient, type Collection, type Document } from "mongodb";
import { createClient, type RedisClientType } from "redis";
import { sql } from "./db";

type MemoryDoc = Document & { id: string };

const memory = globalThis as unknown as {
  mongo?: MongoClient | null;
  redis?: RedisClientType | null;
  redisTried?: boolean;
  mongoTried?: boolean;
  memCache?: Map<string, { value: string; expires: number }>;
  memNotes?: MemoryDoc[];
  memChats?: MemoryDoc[];
  storeStatus?: StoreStatus;
};

export type StoreStatus = {
  postgres: "Connected" | "Fallback";
  mongodb: "Connected" | "Fallback";
  redis: "Connected" | "Fallback";
  sampleData: boolean;
};

function memCache() {
  memory.memCache ??= new Map();
  return memory.memCache;
}

export async function getMongo(): Promise<MongoClient | null> {
  if (memory.mongoTried) return memory.mongo ?? null;
  memory.mongoTried = true;
  const url = process.env.MONGO_URL?.trim() || "mongodb://127.0.0.1:27017";
  try {
    const client = new MongoClient(url, { serverSelectionTimeoutMS: 800 });
    await client.connect();
    memory.mongo = client;
    return client;
  } catch {
    memory.mongo = null;
    return null;
  }
}

export async function getRedis(): Promise<RedisClientType | null> {
  if (memory.redisTried) return memory.redis ?? null;
  memory.redisTried = true;
  const url = process.env.REDIS_URL?.trim() || "redis://127.0.0.1:6379";
  try {
    const client = createClient({ url, socket: { connectTimeout: 800 } });
    client.on("error", () => undefined);
    await client.connect();
    memory.redis = client as RedisClientType;
    return memory.redis;
  } catch {
    memory.redis = null;
    return null;
  }
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const redis = await getRedis();
  if (redis) {
    const raw = await redis.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  }
  const hit = memCache().get(key);
  if (!hit || hit.expires < Date.now()) {
    memCache().delete(key);
    return null;
  }
  return JSON.parse(hit.value) as T;
}

export async function cacheSet(key: string, value: unknown, ttlSec = 60) {
  const raw = JSON.stringify(value);
  const redis = await getRedis();
  if (redis) {
    await redis.set(key, raw, { EX: ttlSec });
    return;
  }
  memCache().set(key, { value: raw, expires: Date.now() + ttlSec * 1000 });
}

export async function cacheDel(...keys: string[]) {
  const redis = await getRedis();
  if (redis && keys.length) {
    await redis.del(keys);
  }
  for (const key of keys) memCache().delete(key);
}

export async function cacheInvalidatePrefix(prefix: string) {
  const redis = await getRedis();
  if (redis) {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(keys);
  }
  for (const key of [...memCache().keys()]) {
    if (key.startsWith(prefix)) memCache().delete(key);
  }
}

async function notesCollection(): Promise<Collection<Document> | null> {
  const mongo = await getMongo();
  return mongo ? mongo.db("ledgermind").collection("notes") : null;
}

async function chatsCollection(): Promise<Collection<Document> | null> {
  const mongo = await getMongo();
  return mongo ? mongo.db("ledgermind").collection("chats") : null;
}

export type NoteRecord = {
  id: string;
  client_id: string | null;
  portfolio_id?: string | null;
  title: string;
  body: string;
  tags: string[];
  author: string;
  flags: string[];
  created_at: string;
  updated_at: string;
};

export async function listNotes(
  query?: string,
  clientId?: string,
  filters?: { portfolioId?: string; from?: string; to?: string },
) {
  const col = await notesCollection();
  if (col) {
    const filter: Document = {};
    if (clientId) filter.client_id = clientId;
    if (filters?.portfolioId) filter.portfolio_id = filters.portfolioId;
    if (query) {
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = [
        { title: { $regex: escaped, $options: "i" } },
        { body: { $regex: escaped, $options: "i" } },
      ];
    }
    if (filters?.from || filters?.to) {
      filter.created_at = {
        ...(filters.from ? { $gte: filters.from } : {}),
        ...(filters.to ? { $lte: `${filters.to}T23:59:59.999Z` } : {}),
      };
    }
    const rows = await col.find(filter).sort({ updated_at: -1 }).toArray();
    if (rows.length) return rows.map(normalizeNote);
  }
  const rows = await sql<NoteRecord>(
    `select id, client_id, portfolio_id, title, body, tags, author, flags, created_at::text, updated_at::text
     from research_notes
     where ($1::text is null or client_id = $1)
       and ($2::text is null or title ilike '%' || $2 || '%' or body ilike '%' || $2 || '%')
       and ($3::text is null or portfolio_id = $3)
       and ($4::text is null or created_at >= $4::timestamptz)
       and ($5::text is null or created_at < ($5::date + interval '1 day'))
     order by updated_at desc`,
    [clientId ?? null, query ?? null, filters?.portfolioId ?? null, filters?.from ?? null, filters?.to ?? null],
  );
  return rows;
}

export async function getNote(id: string) {
  const col = await notesCollection();
  if (col) {
    const row = await col.findOne({ id });
    if (row) return normalizeNote(row);
  }
  const rows = await sql<NoteRecord>(
    `select id, client_id, portfolio_id, title, body, tags, author, flags, created_at::text, updated_at::text
     from research_notes where id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function upsertNote(note: NoteRecord) {
  const col = await notesCollection();
  if (col) {
    await col.updateOne({ id: note.id }, { $set: note }, { upsert: true });
  }
  await sql(
    `insert into research_notes (id, client_id, portfolio_id, title, body, tags, author, flags, created_at, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     on conflict (id) do update set
       client_id = excluded.client_id,
       portfolio_id = excluded.portfolio_id,
       title = excluded.title,
       body = excluded.body,
       tags = excluded.tags,
       author = excluded.author,
       flags = excluded.flags,
       updated_at = excluded.updated_at`,
    [
      note.id,
      note.client_id,
      note.portfolio_id ?? null,
      note.title,
      note.body,
      note.tags,
      note.author,
      note.flags,
      note.created_at,
      note.updated_at,
    ],
  );
  await cacheInvalidatePrefix("notes:");
  await cacheDel("overview");
}

export async function deleteNote(id: string) {
  const col = await notesCollection();
  if (col) await col.deleteOne({ id });
  await sql("delete from research_notes where id = $1", [id]);
  await cacheInvalidatePrefix("notes:");
}

export async function appendChat(entry: {
  id: string;
  session_id: string;
  role: string;
  content: string;
  citations: unknown;
}) {
  const col = await chatsCollection();
  if (col) await col.insertOne({ ...entry, created_at: new Date().toISOString() });
  await sql(
    `insert into chat_transcripts (id, session_id, role, content, citations)
     values ($1,$2,$3,$4,$5::jsonb)`,
    [
      entry.id,
      entry.session_id,
      entry.role,
      entry.content,
      JSON.stringify(entry.citations ?? []),
    ],
  );
}

export async function listChat(sessionId: string) {
  const redis = await getRedis();
  if (redis) {
    const raw = await redis.lRange(`chat:${sessionId}`, 0, -1);
    if (raw.length) return raw.map((item) => JSON.parse(item));
  }
  return sql(
    `select id, session_id, role, content, citations, created_at::text
     from chat_transcripts where session_id = $1 order by created_at asc`,
    [sessionId],
  );
}

export async function rememberChat(sessionId: string, message: unknown) {
  const redis = await getRedis();
  if (redis) {
    await redis.rPush(`chat:${sessionId}`, JSON.stringify(message));
    await redis.lTrim(`chat:${sessionId}`, -20, -1);
    await redis.expire(`chat:${sessionId}`, 60 * 60 * 8);
  }
}

export async function storeStatus(): Promise<StoreStatus> {
  const mongo = await getMongo();
  const redis = await getRedis();
  let postgres: StoreStatus["postgres"] = "Fallback";
  try {
    await sql("select 1 as ok");
    postgres = process.env.DATABASE_URL || !publishedFallback() ? "Connected" : "Fallback";
    if (!process.env.DATABASE_URL && !publishedFallback()) {
      postgres = "Connected";
    }
  } catch {
    postgres = "Fallback";
  }
  const status: StoreStatus = {
    postgres,
    mongodb: mongo ? "Connected" : "Fallback",
    redis: redis ? "Connected" : "Fallback",
    sampleData: true,
  };
  memory.storeStatus = status;
  return status;
}

function publishedFallback() {
  return (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";
}

function normalizeNote(row: Document): NoteRecord {
  return {
    id: String(row.id),
    client_id: row.client_id ? String(row.client_id) : null,
    portfolio_id: row.portfolio_id ? String(row.portfolio_id) : null,
    title: String(row.title ?? ""),
    body: String(row.body ?? ""),
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    author: String(row.author ?? "Analyst"),
    flags: Array.isArray(row.flags) ? row.flags.map(String) : [],
    created_at: String(row.created_at ?? new Date().toISOString()),
    updated_at: String(row.updated_at ?? new Date().toISOString()),
  };
}
