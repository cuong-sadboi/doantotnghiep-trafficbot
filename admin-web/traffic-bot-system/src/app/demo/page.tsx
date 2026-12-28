'use client';

import Link from "next/link";
import { useState } from "react";
import { useLanguage } from "@/context/LanguageContext";
import { BarChart, Bar, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from "recharts";

// Documentation IP ranges only. A marker here illustrates a rule, never an ML prediction.
const samples = [
  { ip: "192.0.2.14", ua: "ExampleBot/1.0", path: "/offers", counts: [6, 8, 10, 12, 18, 22, 32, 24, 16, 10, 6, 2] },
  { ip: "198.51.100.11", ua: "Chrome/133", path: "/orders", counts: [2, 4, 3, 7, 5, 1, 1, 3, 7, 4, 2, 1] },
  { ip: "203.0.113.5", ua: "Safari/18", path: "/products", counts: [1, 3, 4, 3, 2, 1, 0, 0, 0, 1, 3, 4] },
  { ip: "192.0.2.29", ua: "ExampleCrawler", path: "/index", counts: [0, 0, 0, 0, 0, 1, 4, 7, 9, 12, 7, 6] },
  { ip: "203.0.113.24", ua: "Firefox/134", path: "/support", counts: [2, 1, 2, 2, 3, 5, 6, 7, 4, 1, 2, 4] },
].map(row => ({
  ...row, marked: /bot|crawl/i.test(row.ua), requests: row.counts.reduce((a,b) => a + b, 0),
})).sort((a,b) => b.requests - a.requests);

export default function Demo() {
  const vi = useLanguage().language === "vi";
  const [selected, setSelected] = useState("");
  const rows = samples.filter(row => !selected || row.ip === selected);
  const sum = (flagged: boolean, index?: number) => rows.reduce((n, row) =>
    n + (row.marked === flagged ? index === undefined ? row.requests : row.counts[index] : 0), 0);
  const marked = sum(true);
  const total = marked + sum(false);
  const data = samples[0].counts.map((_, i) => ({
    time: "09:" + String(i * 5).padStart(2, "0"), marked: sum(true, i), other: sum(false, i),
  }));
  const flaggedLabel = vi ? "Khớp quy tắc" : "Rule match";
  const otherLabel = vi ? "Còn lại" : "Other";
  return (
    <main className="mx-auto max-w-7xl space-y-6 px-5 py-10">
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="font-mono text-xs uppercase tracking-[.2em] text-primary">{vi ? "Demo · Dữ liệu mô phỏng" : "Demo · Simulated traffic"}</p>
          <h1 className="mt-3 text-4xl font-bold tracking-tight">{vi ? "Lưu lượng truy cập" : "Traffic overview"}</h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-on-surface-variant">
            {vi ? "Bản mẫu đánh dấu User-Agent chứa “bot” hoặc “crawl”. Đăng nhập để chạy Random Forest trên log của bạn."
              : "This demo flags user agents containing “bot” or “crawl”. Sign in to run Random Forest on your own logs."}
          </p>
        </div>
        <Link href="/analytics" className="rounded-lg bg-primary px-5 py-3 text-sm font-semibold text-on-primary">
          {vi ? "Phân tích log của bạn" : "Analyze your logs"} →
        </Link>
      </header>
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          [vi ? "Yêu cầu" : "Requests", total],
          [vi ? "Địa chỉ IP" : "IP addresses", rows.length],
          [flaggedLabel, marked],
          [vi ? "Tỷ lệ khớp" : "Match rate", (100 * marked / total).toFixed(1) + "%"],
        ].map(([label, value]) => <div key={label} className="rounded-xl border border-outline-variant/40 bg-surface-container-low p-5">
          <div className="text-sm text-on-surface-variant">{label}</div>
          <strong className="mt-3 block text-3xl tabular-nums">{value}</strong>
        </div>)}
      </section>
      <section className="rounded-2xl border border-outline-variant/40 bg-surface-container-low p-5">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{vi ? "Yêu cầu mỗi 5 phút" : "Requests per 5 minutes"}</h2>
          <select value={selected} aria-label="IP" onChange={e => setSelected(e.target.value)} className="rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm">
            <option value="">{vi ? "Tất cả IP" : "All IPs"}</option>
            {samples.map(row => <option key={row.ip} value={row.ip}>{row.ip}</option>)}
          </select>
        </div>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 700, height: 256 }}>
            <BarChart data={data}>
              <CartesianGrid vertical={false} stroke="var(--outline-variant)" strokeOpacity={0.35} />
              <XAxis dataKey="time" stroke="var(--outline)" fontSize={11} minTickGap={14} />
              <YAxis allowDecimals={false} width={30} stroke="var(--outline)" fontSize={11} />
              <Tooltip cursor={{ fill: "var(--surface-container-high)" }} contentStyle={{background:"var(--surface)", borderColor:"var(--outline-variant)"}} />
              <Legend />
              <Bar dataKey="other" name={otherLabel} stackId="traffic" fill="#5489ed" />
              <Bar dataKey="marked" name={flaggedLabel} stackId="traffic" fill="#e88345" radius={[4,4,0,0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <section className="overflow-x-auto rounded-2xl border border-outline-variant/40 bg-surface-container-low p-5">
        <table className="w-full min-w-[620px] text-left text-sm">
          <thead className="text-on-surface-variant">
            <tr><th>IP</th><th>User-Agent</th><th>{vi ? "Đường dẫn" : "Path"}</th><th>{vi ? "Yêu cầu" : "Requests"}</th><th>{vi ? "Phân loại" : "Classification"}</th></tr>
          </thead>
          <tbody>{samples.map(row => <tr key={row.ip} className="border-b border-outline-variant/25 last:border-0">
            <td className="py-4"><button aria-pressed={selected === row.ip} className="cursor-pointer font-mono text-primary hover:underline aria-pressed:underline" onClick={() => setSelected(row.ip === selected ? "" : row.ip)}>{row.ip}</button></td>
            <td>{row.ua}</td><td>{row.path}</td><td>{row.requests}</td><td>{row.marked ? flaggedLabel : otherLabel}</td>
          </tr>)}</tbody>
        </table>
      </section>
    </main>
  );
}
