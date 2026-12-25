"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { DeskShell, PageState } from "@/components/desk/shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, inr, pct } from "@/lib/format";
import type { Portfolio } from "@/lib/types";
import { toast } from "sonner";

export default function PortfoliosPage() {
  const [rows, setRows] = useState<Portfolio[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clientId, setClientId] = useState("CLT-00124");
  const [name, setName] = useState("");

  async function load() {
    setRows(await api<Portfolio[]>("/api/portfolios"));
  }

  useEffect(() => {
    let cancelled = false;
    api<Portfolio[]>("/api/portfolios")
      .then((next) => {
        if (!cancelled) setRows(next);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <DeskShell>
      <h1 className="font-heading text-3xl">Portfolios</h1>
      <p className="mb-4 text-[#6d6256]">Holdings and illustrative book values. These are not live market prices.</p>
      <div className="mb-4 desk-card flex flex-wrap gap-2 p-4">
        <Input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Client ID" className="w-40" />
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Portfolio name" className="w-56" />
        <Button
          onClick={async () => {
            if (!clientId.trim() || !name.trim()) {
              toast.error("Client ID and portfolio name are required.");
              return;
            }
            try {
              await api("/api/portfolios", { method: "POST", body: JSON.stringify({ clientId, name, value: 0, quarterReturn: 0 }) });
              toast.success("Portfolio created");
              setName("");
              await load();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not create portfolio");
            }
          }}
        >
          Create portfolio
        </Button>
      </div>
      <PageState loading={!rows && !error} error={error} empty={rows?.length === 0}>
        <div className="desk-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-[#6d6256]">
              <tr><th className="p-3">Portfolio</th><th className="p-3">Client</th><th className="p-3">Value</th><th className="p-3">Quarter</th></tr>
            </thead>
            <tbody>
              {rows?.map((row) => (
                <tr key={row.id} className="border-t border-[#efe6d8]">
                  <td className="p-3"><Link href={`/portfolios/${row.id}`} className="font-medium hover:underline">{row.name}</Link><div className="text-xs text-[#6d6256]">{row.id}</div></td>
                  <td className="p-3"><Link href={`/clients/${row.client_id}`}>{row.client_name}</Link></td>
                  <td className="p-3">{inr(Number(row.value))}</td>
                  <td className="p-3">{pct(Number(row.quarter_return), 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PageState>
    </DeskShell>
  );
}
