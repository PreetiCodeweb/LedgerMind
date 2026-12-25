"use client";

import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, XAxis, YAxis } from "recharts";

const COLORS = ["#1f4d45", "#c46a45", "#d7b48a", "#7d9a86", "#8c4a32"];

export function Donut({
  data,
  center,
}: {
  data: { name: string; value: number }[];
  center?: string;
}) {
  return (
    <div className="relative h-48">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={data} dataKey="value" innerRadius={58} outerRadius={78} paddingAngle={2}>
            {data.map((entry, index) => (
              <Cell key={entry.name} fill={COLORS[index % COLORS.length]} />
            ))}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      {center && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center">
          <div>
            <div className="font-heading text-lg">{center}</div>
            <div className="text-[11px] text-[#6d6256]">Total Value</div>
          </div>
        </div>
      )}
    </div>
  );
}

export function RiskBars({ data }: { data: { label: string; count: number }[] }) {
  return (
    <div className="h-48">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <XAxis dataKey="label" tick={{ fontSize: 12 }} />
          <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
          <Bar dataKey="count" radius={[8, 8, 0, 0]}>
            {data.map((entry) => (
              <Cell key={entry.label} fill={entry.label === "High" ? "#c46a45" : entry.label === "Medium" ? "#d7b48a" : "#1f4d45"} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Spark({ up = true }: { up?: boolean }) {
  const points = up ? "2,18 10,14 18,16 26,9 34,11 42,4" : "2,6 10,9 18,8 26,13 34,12 42,17";
  return (
    <svg viewBox="0 0 44 22" className="h-8 w-16">
      <polyline fill="none" stroke={up ? "#1f4d45" : "#c46a45"} strokeWidth="1.8" points={points} />
    </svg>
  );
}

export function PriorityBadge({ value }: { value: string }) {
  const tone = value.startsWith("High") ? "High" : value.startsWith("Medium") ? "Medium" : "Low";
  const styles =
    tone === "High"
      ? "bg-[#f3d2c4] text-[#8c3b24]"
      : tone === "Medium"
        ? "bg-[#f3e3b8] text-[#8a5a12]"
        : "bg-[#d7eadc] text-[#1f4d45]";
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${styles}`}>{value}</span>;
}
