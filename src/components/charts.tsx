"use client";

import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button, Card, CardTitle } from "./ui";

type Point = { day: string } & Record<string, number | string>;
interface Series {
  key: string;
  label: string;
}

const COLORS = ["var(--series-1)", "var(--series-2)"];
const short = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

const Key = ({ color }: { color: string }) => <span className="inline-block size-2.5 rounded-sm" style={{ background: color }} />;

function Tip({ active, payload, label, series }: { active?: boolean; payload?: readonly { payload?: Point }[]; label?: string | number; series: Series[] }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2 text-sm shadow-xl">
      <p className="mb-1 text-xs text-muted">{short(String(label))}</p>
      {series.map((s, i) => <p key={s.key} className="flex items-center gap-2"><Key color={COLORS[i]} /><strong className="tabular-nums">{point[s.key]}</strong> {s.label}</p>)}
    </div>
  );
}

/** Two counts per day over two weeks, as lines or columns, with the same numbers available as a table. */
export function DailyChart({ title, hint, data, series, kind }: { title: string; hint: string; data: Point[]; series: [Series, Series]; kind: "area" | "bar" }) {
  const [table, setTable] = useState(false);
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke="var(--line)" />
      <XAxis dataKey="day" tickFormatter={short} tick={{ fill: "var(--muted)", fontSize: 12 }} tickLine={false} axisLine={{ stroke: "var(--line)" }} minTickGap={24} />
      <YAxis allowDecimals={false} width={32} tick={{ fill: "var(--muted)", fontSize: 12 }} tickLine={false} axisLine={false} />
    </>
  );
  const margin = { top: 8, right: 8, bottom: 0, left: 0 };
  return (
    <Card>
      <CardTitle title={title} hint={hint}>
        <Button variant="ghost" size="sm" aria-pressed={table} onClick={() => setTable(!table)}>{table ? "Show chart" : "Show table"}</Button>
      </CardTitle>
      <p className="mb-3 flex gap-4 text-xs text-muted">
        {series.map((s, i) => <span key={s.key} className="flex items-center gap-1.5"><Key color={COLORS[i]} />{s.label}</span>)}
      </p>
      {table ? (
        <div className="h-60 overflow-y-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-muted"><th className="py-1 font-medium">Day</th>{series.map((s) => <th key={s.key} className="py-1 text-right font-medium">{s.label}</th>)}</tr></thead>
            <tbody>{data.map((d) => <tr key={d.day} className="border-t border-line"><td className="py-1">{short(d.day)}</td>{series.map((s) => <td key={s.key} className="py-1 text-right tabular-nums">{d[s.key]}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="h-60">
          <ResponsiveContainer width="100%" height="100%">
            {kind === "area" ? (
              <AreaChart data={data} margin={margin}>
                {axes}
                <Tooltip content={(p) => <Tip active={p.active} payload={p.payload} label={p.label} series={series} />} cursor={{ stroke: "var(--muted)" }} />
                {series.map((s, i) => (
                  <Area key={s.key} dataKey={s.key} type="linear" stroke={COLORS[i]} strokeWidth={2} fill={COLORS[i]} fillOpacity={0.1}
                    dot={false} activeDot={{ r: 5, fill: COLORS[i], stroke: "var(--surface)", strokeWidth: 2 }} />
                ))}
              </AreaChart>
            ) : (
              <BarChart data={data} margin={margin} barGap={2} barCategoryGap="28%">
                {axes}
                <Tooltip content={(p) => <Tip active={p.active} payload={p.payload} label={p.label} series={series} />} cursor={{ fill: "var(--raised)" }} />
                {series.map((s, i) => <Bar key={s.key} dataKey={s.key} fill={COLORS[i]} maxBarSize={24} radius={[4, 4, 0, 0]} />)}
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}
