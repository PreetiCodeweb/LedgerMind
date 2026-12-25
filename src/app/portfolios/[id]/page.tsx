"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { DeskShell, PageState } from "@/components/desk/shell";
import { Donut } from "@/components/desk/charts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, inr, pct } from "@/lib/format";
import type { Holding, Portfolio } from "@/lib/types";
import { toast } from "sonner";

export default function PortfolioDetailPage() {
  return (
    <Suspense fallback={<DeskShell><div className="desk-card p-8 text-sm">Loading portfolio…</div></DeskShell>}>
      <PortfolioDetail />
    </Suspense>
  );
}

function PortfolioDetail() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<{ portfolio: Portfolio; holdings: Holding[]; cached?: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asset, setAsset] = useState("");
  const [sector, setSector] = useState("Technology");
  const [value, setValue] = useState("");

  useEffect(() => {
    let cancelled = false;
    api<{ portfolio: Portfolio; holdings: Holding[]; cached?: boolean }>(`/api/portfolios/${params.id}`)
      .then((next) => {
        if (!cancelled) setData(next);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [params.id]);

  const total = data?.holdings.reduce((sum, row) => sum + Number(row.value), 0) ?? 0;
  const top = data?.holdings[0];

  return (
    <DeskShell>
      <PageState loading={!data && !error} error={error}>
        {data && (
          <div className="space-y-4">
            <h1 className="font-heading text-3xl">{data.portfolio.name}</h1>
            <p className="text-[#6d6256]">{data.portfolio.id} · {inr(total)} · illustrative book value, not live market prices</p>
            {top && Number(top.allocation) >= 0.55 && (
              <p className="rounded-xl bg-[#f3d2c4] px-3 py-2 text-sm text-[#8c3b24]">Concentration alert: {top.asset} is {pct(Number(top.allocation))} of this book.</p>
            )}
            <div className="desk-card flex flex-wrap gap-2 p-4">
              <Input value={asset} onChange={(e) => setAsset(e.target.value)} placeholder="Asset" className="w-40" />
              <Input value={sector} onChange={(e) => setSector(e.target.value)} placeholder="Sector" className="w-40" />
              <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Book value" className="w-32" />
              <Button
                onClick={async () => {
                  if (!asset.trim() || !Number.isFinite(Number(value))) {
                    toast.error("Asset and a numeric book value are required.");
                    return;
                  }
                  try {
                    setData(await api("/api/holdings", { method: "POST", body: JSON.stringify({ portfolioId: data.portfolio.id, asset, sector, value: Number(value) }) }));
                    toast.success("Holding added");
                    setAsset("");
                    setValue("");
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Could not add holding");
                  }
                }}
              >
                Add holding
              </Button>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <section className="desk-card overflow-x-auto p-5">
                <table className="w-full text-sm">
                  <thead className="text-left text-[#6d6256]"><tr><th>Asset</th><th>Sector</th><th>Value</th><th>Allocation</th><th></th></tr></thead>
                  <tbody>
                    {data.holdings.map((row) => (
                      <tr key={row.id} className="border-t border-[#efe6d8]">
                        <td className="py-2">{row.asset}</td>
                        <td>{row.sector}</td>
                        <td>{inr(Number(row.value))}</td>
                        <td>{pct(Number(row.allocation))}</td>
                        <td className="space-x-2 py-2 text-right">
                          <Button
                            variant="outline"
                            onClick={async () => {
                              const next = window.prompt("New book value", String(row.value));
                              if (next == null) return;
                              try {
                                setData(await api(`/api/holdings/${row.id}`, { method: "PATCH", body: JSON.stringify({ value: Number(next) }) }));
                                toast.success("Holding updated");
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : "Could not update holding");
                              }
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            variant="outline"
                            onClick={async () => {
                              if (!window.confirm(`Remove ${row.asset}?`)) return;
                              try {
                                setData(await api(`/api/holdings/${row.id}`, { method: "DELETE" }));
                                toast.success("Holding removed");
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : "Could not remove holding");
                              }
                            }}
                          >
                            Remove
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section className="desk-card p-5">
                <Donut data={data.holdings.map((row) => ({ name: row.asset, value: Number(row.value) }))} />
              </section>
            </div>
          </div>
        )}
      </PageState>
    </DeskShell>
  );
}
