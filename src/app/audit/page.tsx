"use client";

import { useEffect, useState } from "react";
import { DeskShell, PageState } from "@/components/desk/shell";
import { api } from "@/lib/format";
import type { AuditLog } from "@/lib/types";

export default function AuditPage() {
  const [rows, setRows] = useState<AuditLog[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<AuditLog[]>("/api/audit").then(setRows).catch((err: Error) => setError(err.message));
  }, []);

  return (
    <DeskShell>
      <h1 className="font-heading text-3xl">Audit Logs</h1>
      <p className="mb-4 text-[#6d6256]">Who changed what, including confirmed agent writes. Switch to Ops lead or Admin to view.</p>
      <PageState loading={!rows && !error} error={error} empty={rows?.length === 0}>
        <div className="desk-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-[#6d6256]">
              <tr><th className="p-3">When</th><th className="p-3">Actor</th><th className="p-3">Action</th><th className="p-3">Source</th><th className="p-3">Detail</th></tr>
            </thead>
            <tbody>
              {rows?.map((row) => (
                <tr key={row.id} className="border-t border-[#efe6d8]">
                  <td className="p-3">{new Date(row.created_at).toLocaleString()}</td>
                  <td className="p-3">{row.actor} · {row.role}</td>
                  <td className="p-3">{row.action} {row.entity} {row.entity_id}</td>
                  <td className="p-3">{row.source}{row.source === "agent" ? " · confirmed" : ""}</td>
                  <td className="p-3">{row.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PageState>
    </DeskShell>
  );
}
