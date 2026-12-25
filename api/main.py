from __future__ import annotations

import json
import os
import uuid
from datetime import datetime, timezone
from typing import Any

import psycopg2
import psycopg2.extras
import redis
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from pymongo import MongoClient

app = FastAPI(title="LedgerMind API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

PG_DSN = os.getenv("DATABASE_URL", "postgresql://ledgermind:ledgermind@127.0.0.1:5432/ledgermind")
MONGO_URL = os.getenv("MONGO_URL", "mongodb://127.0.0.1:27017")
REDIS_URL = os.getenv("REDIS_URL", "redis://127.0.0.1:6379")


def pg():
    return psycopg2.connect(PG_DSN)


def mongo():
    try:
        client = MongoClient(MONGO_URL, serverSelectionTimeoutMS=800)
        client.admin.command("ping")
        return client
    except Exception:
        return None


def rds():
    try:
        client = redis.Redis.from_url(REDIS_URL, socket_connect_timeout=0.8)
        client.ping()
        return client
    except Exception:
        return None


def role_of(x_role: str | None) -> str:
    return x_role if x_role in {"analyst", "lead", "admin"} else "analyst"


class ClientIn(BaseModel):
    name: str
    email: str
    tier: str = "Standard"
    phone: str | None = None
    city: str | None = None


class TicketIn(BaseModel):
    client_id: str
    title: str
    body: str = ""
    category: str = "Operations"


@app.get("/health")
def health():
    stores = {"postgres": "Fallback", "mongodb": "Fallback", "redis": "Fallback"}
    try:
        with pg() as conn, conn.cursor() as cur:
            cur.execute("select 1")
        stores["postgres"] = "Connected"
    except Exception:
        pass
    if mongo():
        stores["mongodb"] = "Connected"
    if rds():
        stores["redis"] = "Connected"
    return {"ok": True, "stores": stores}


@app.get("/clients")
def list_clients():
    with pg() as conn, conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
        cur.execute("select * from clients order by risk_score desc, name")
        return cur.fetchall()


@app.post("/clients")
def create_client(body: ClientIn, x_role: str | None = Header(default="analyst")):
    client_id = f"CLT-{uuid.uuid4().hex[:5].upper()}"
    with pg() as conn, conn.cursor() as cur:
        cur.execute(
            "insert into clients (id, name, email, tier, phone, city) values (%s,%s,%s,%s,%s,%s)",
            (client_id, body.name, body.email, body.tier, body.phone, body.city),
        )
        cur.execute(
            "insert into audit_logs (id, actor, role, action, entity, entity_id, detail, source) values (%s,%s,%s,%s,%s,%s,%s,%s)",
            (f"AUD-{uuid.uuid4().hex[:8]}", "FastAPI", role_of(x_role), "create", "client", client_id, body.name, "api"),
        )
        conn.commit()
    cache = rds()
    if cache:
        cache.delete("overview")
    return {"id": client_id}


@app.get("/overview")
def overview():
    cache = rds()
    if cache:
        hit = cache.get("fastapi:overview")
        if hit:
            payload = json.loads(hit)
            payload["cached"] = True
            return payload
    with pg() as conn, conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
        cur.execute("select count(*) as n from clients")
        clients = cur.fetchone()["n"]
        cur.execute("select count(*) as n from portfolios")
        portfolios = cur.fetchone()["n"]
        cur.execute("select count(*) as n from tickets where status = 'Open'")
        tickets = cur.fetchone()["n"]
        cur.execute("select count(*) as n from clients where risk_label = 'High'")
        high = cur.fetchone()["n"]
    payload = {
        "kpis": {"clients": clients, "portfolios": portfolios, "openTickets": tickets, "highRisk": high},
        "cached": False,
    }
    if cache:
        cache.setex("fastapi:overview", 45, json.dumps(payload))
    return payload


@app.post("/tickets")
def create_ticket(body: TicketIn, x_role: str | None = Header(default="analyst")):
    ticket_id = f"TCK-{uuid.uuid4().hex[:4].upper()}"
    with pg() as conn, conn.cursor() as cur:
        cur.execute(
            "insert into tickets (id, client_id, title, body, category, status, priority) values (%s,%s,%s,%s,%s,'Open','Medium')",
            (ticket_id, body.client_id, body.title, body.body, body.category),
        )
        conn.commit()
    cache = rds()
    if cache:
        cache.delete("overview")
        cache.delete("fastapi:overview")
    return {"id": ticket_id, "role": role_of(x_role)}


@app.get("/notes")
def list_notes():
    client = mongo()
    if client:
        return list(client.ledgermind.notes.find({}, {"_id": 0}))
    with pg() as conn, conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
        cur.execute("select * from research_notes order by updated_at desc")
        return cur.fetchall()


@app.get("/audit")
def audit(x_role: str | None = Header(default="analyst")):
    if role_of(x_role) == "analyst":
        raise HTTPException(403, "Audit logs are limited to leads and admins.")
    with pg() as conn, conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
        cur.execute("select * from audit_logs order by created_at desc limit 80")
        return cur.fetchall()
