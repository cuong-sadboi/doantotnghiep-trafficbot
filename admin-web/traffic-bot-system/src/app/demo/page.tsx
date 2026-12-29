'use client';

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { authorizedFetch, getAccessToken } from "@/lib/auth-client";
import { usePathname } from "next/navigation";
import { useLanguage } from "@/context/LanguageContext";
import { LineChart, Line, PieChart, Pie, Cell, BarChart, Bar, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from "recharts";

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


type Session = { ip: string; visit_count: number; is_bot: boolean; confidence: number | null; ua?: string; path?: string };
type Analysis = {
  results: Session[];
  stats: {
    timeline: { time: string; ok: number; warning: number; error: number; bandwidth: number }[];
    statusCodes: Record<string, number>;
    totalBandwidth: number;
    avgResponseSize: number;
  };
};

function example(selected: string): Analysis {
  const rows = samples.filter(row => !selected || row.ip === selected);
  const timeline = samples[0].counts.map((_, index) => {
    let ok = 0, warning = 0, error = 0, bytes = 0;
    for (const row of rows) {
      const count = row.counts[index];
      const unavailable = Math.floor(count / 16);
      const rejected = Math.floor(count / (row.marked ? 4 : 9));
      const served = count - rejected - unavailable;
      ok += served;
      warning += rejected;
      error += unavailable;
      bytes += served * (row.marked ? 8192 : 36864) + (rejected + unavailable) * 512;
    }
    return { time: "09:" + String(index * 5).padStart(2, "0"), ok, warning, error, bandwidth: bytes / 1048576 };
  });
  const sum = (key: "ok" | "warning" | "error" | "bandwidth") => timeline.reduce((n, row) => n + row[key], 0);
  return {
    results: rows.map(r => ({ip: r.ip, ua: r.ua, path: r.path, is_bot: r.marked, visit_count: r.requests, confidence: null})),
    stats: {
      timeline,
      statusCodes: {"200": sum("ok"), "404": sum("warning"), "503": sum("error")},
      totalBandwidth: sum("bandwidth"),
      avgResponseSize: sum("bandwidth") * 1024 / rows.reduce((n, row) => n + row.requests, 0),
    }
  };
}

const tooltip = {background: "var(--surface)", borderColor: "var(--outline-variant)", borderRadius: 10};
const card = "min-w-0 rounded-xl border border-outline-variant/30 bg-surface-container-low p-5";
const percent = (n: number, total: number) => (total ? 100 * n / total : 0).toFixed(1) + "%";

function Breakdown({ title, items }: { title: string; items: { name: string; value: number; color: string }[] }) {
  const total = items.reduce((n, item) => n + item.value, 0);
  return <section className={card}>
    <h2 className="text-xl font-bold">{title}</h2>
    <div className="my-4 h-52">
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 300, height: 208 }}>
        <PieChart>
          <Pie data={items} dataKey="value" innerRadius={58} outerRadius={88} paddingAngle={2} stroke="none">
            {items.map(item => <Cell key={item.name} fill={item.color} />)}
          </Pie>
          <Tooltip contentStyle={tooltip} />
        </PieChart>
      </ResponsiveContainer>
    </div>
    {items.map(item => <div key={item.name} className="flex items-center justify-between gap-2 py-1 text-sm">
      <span><span className="mr-2 inline-block size-3 rounded" style={{background: item.color}} />{item.name}</span>
      <span className="tabular-nums text-on-surface-variant">{item.value} ({percent(item.value, total)})</span>
    </div>)}
  </section>;
}

function subscribe(update: () => void) {
  window.addEventListener("auth-change", update);
  window.addEventListener("storage", update);
  return () => {
    window.removeEventListener("auth-change", update);
    window.removeEventListener("storage", update);
  };
}

export default function Demo() {
  const token = useSyncExternalStore(subscribe, getAccessToken, () => null);
  return <Dashboard key={token ?? "anonymous"} signedIn={Boolean(token)} />;
}

function Dashboard({ signedIn }: { signedIn: boolean }) {
  const vi = useLanguage().language === "vi";
  const workspace = usePathname() === "/analysis/demo";
  const [selected, setSelected] = useState("");
  const [report, setReport] = useState<Analysis | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function analyze(form: FormData) {
    const logText = String(form.get("log") ?? "").trim();
    if (!logText) return;
    setPending(true);
    setFailed(false);
    setReport(null);
    setSelected("");
    try {
      const response = await authorizedFetch("/ai/analyze-logs", {
        method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({logText}),
      });
      if (!response.ok) throw new Error("Analysis failed");
      const result: Analysis = await response.json();
      if (!result.stats || !result.results.length) throw new Error("No matching requests");
      setReport(result);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  const {results, stats} = report ?? example(selected);
  const rows = results.filter(row => !selected || row.ip === selected);
  const ips = [...new Set(results.map(r => r.ip))];
  const flagged = rows.filter(row => row.is_bot);
  const codeColors: Record<string,string> = {"2":"#57cd81", "3":"#4ca6ff", "4":"#ff9d0a", "5":"#ff5b66"};
  const codes = Object.entries(stats.statusCodes).map(([name,value]) => ({name, value, color: codeColors[name[0]] ?? "#8b919f"}));
  const count = (prefix: string) => codes.reduce((n, code) => n + (code.name.startsWith(prefix) ? code.value : 0), 0);
  const total = count("");
  const flaggedLabel = report ? (vi ? "Nghi là bot" : "Suspected bot") : (vi ? "Khớp quy tắc" : "Rule match");
  const otherLabel = vi ? "Không gắn cờ" : "Unflagged";
  const segments = [{name: flaggedLabel, value: flagged.length, color: "#eb5762"}, {name: otherLabel, value: rows.length - flagged.length, color: "#57cd81"}];
  const ranking = new Map<string,number>();
  for (const row of flagged) ranking.set(row.ip, (ranking.get(row.ip) ?? 0) + row.visit_count);
  const top = [...ranking].sort((a,b) => b[1] - a[1]).slice(0,5);
  const showExample = !report && !pending && !failed;
  const data = samples[0].counts.map((_, i) => ({
    time: stats.timeline[i]?.time,
    marked: samples.filter(r => r.marked && (!selected || selected === r.ip)).reduce((n,r) => n+r.counts[i],0),
    other: samples.filter(r => !r.marked && (!selected || selected === r.ip)).reduce((n,r) => n+r.counts[i],0),
  }));
  return (
    <main className="mx-auto max-w-7xl space-y-6 px-5 py-10">
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="font-mono text-xs uppercase tracking-[.2em] text-primary">{showExample ? (vi ? "Demo · Dữ liệu mô phỏng" : "Demo · Simulated traffic") : "Nginx · Random Forest"}</p>
          <h1 className="mt-3 text-4xl font-bold tracking-tight">{vi ? "Phân tích lưu lượng truy cập" : "Traffic analytics"}</h1>
          {showExample && <p className="mt-3 max-w-2xl text-sm leading-relaxed text-on-surface-variant">
            {vi ? "Bản mẫu minh họa lưu lượng, mã HTTP và dung lượng giả lập. Quy tắc đánh dấu User-Agent chứa “bot” hoặc “crawl”."
              : "Simulated traffic, status codes and transfer sizes. The demo flags user agents containing “bot” or “crawl”."}
          </p>}
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          {!workspace && <Link href="/analysis/demo" className="text-primary">{vi ? "Không gian trải nghiệm" : "Demo workspace"}</Link>}
          <Link href="/analytics" className="rounded-lg bg-primary px-5 py-3 font-semibold text-on-primary">
            {vi ? "Phân tích tệp log" : "Analyze a log file"} →
          </Link>
        </div>
      </div>
      {signedIn ? <details open={workspace} className={card}>
        <summary className="cursor-pointer font-semibold text-primary">{vi ? "Phân tích log của bạn bằng Random Forest" : "Analyze your own logs with Random Forest"}</summary>
        <form className="mt-4 space-y-3" onSubmit={event => {event.preventDefault(); void analyze(new FormData(event.currentTarget));}}>
          <label className="block text-sm text-on-surface-variant" htmlFor="log">{vi ? "Ẩn thông tin cá nhân và token trước khi gửi log Nginx Combined tới máy chủ. Tối đa 1 MiB." : "Remove personal data and tokens before sending Nginx Combined logs to the server. Maximum 1 MiB."}</label>
          <textarea className="h-32 w-full rounded-lg border border-outline-variant bg-surface p-3 font-mono text-sm" id="log" name="log" required />
          <button className="rounded-lg bg-primary px-4 py-2 text-on-primary" disabled={pending}>{vi ? "Gửi và phân tích" : "Submit and analyze"}</button>
        </form>
      </details> : workspace && <Link href="/login" className="block text-primary">{vi ? "Đăng nhập để phân tích log của bạn →" : "Sign in to analyze your logs →"}</Link>}
      {pending && <p role="status">{vi ? "Đang phân tích…" : "Analyzing…"}</p>}
      {failed && <p role="alert" className="text-error">{vi ? "Không phân tích được. Kiểm tra định dạng, kích thước hoặc dịch vụ AI." : "Analysis failed. Check the format, file size or AI service."}</p>}
      {(failed || report) && <button className="text-primary underline" onClick={() => { setReport(null); setFailed(false); setSelected(""); }}>{vi ? "Quay về dữ liệu mẫu" : "Back to simulated data"}</button>}
      {!pending && !failed && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-on-surface-variant">{report ? (vi ? "Lọc IP chỉ áp dụng cho phiên và danh sách IP. Chỉ số HTTP và dung lượng tính trên toàn bộ tệp." : "IP filters apply to sessions and IP lists. HTTP and transfer totals cover the entire log.") : (vi ? "Khoảng thời gian mẫu · 09:00–10:00" : "Sample window · 09:00–10:00")}</p>
        <select value={selected} aria-label="IP" onChange={e => setSelected(e.target.value)} className="rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm">
          <option value="">{vi ? "Tất cả IP" : "All IPs"}</option>
          {(report ? ips : samples.map(r => r.ip)).map(ip => <option key={ip} value={ip}>{ip}</option>)}
        </select>
      </div>
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          [vi ? "Yêu cầu" : "Requests", total, percent(count("2"), total) + " · 2xx"],
          [vi ? "Địa chỉ IP" : "IP addresses", ips.length, results.length + (vi ? " phiên" : " sessions")],
          [vi ? "Dữ liệu truyền" : "Data transferred", stats.totalBandwidth.toFixed(2), "MiB"],
          [vi ? "Phản hồi trung bình" : "Average response size", stats.avgResponseSize.toFixed(2), "KiB"],
        ].map(([label,value,unit]) => <div key={label} className={card}>
          <div className="text-sm text-on-surface-variant">{label}</div>
          <strong className="mt-3 block text-3xl tabular-nums">{value}</strong>
          <span className="text-sm text-primary">{unit}</span>
        </div>)}
      </section>
      <div className="grid gap-4 xl:grid-cols-2">
        {["requests","transfer"].map(key => <section key={key} className={card}>
          <h2 className="mb-4 text-xl font-bold">{key === "requests" ? (vi ? "Yêu cầu theo thời gian" : "Requests over time") : (vi ? "Dung lượng truyền (MiB)" : "Data transfer (MiB)")}</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%" initialDimension={{width:520,height:256}}>
              <LineChart data={stats.timeline}>
                <CartesianGrid stroke="var(--outline-variant)" strokeOpacity={0.35} vertical={false} />
                <XAxis dataKey="time" stroke="var(--outline)" fontSize={10} minTickGap={20} />
                <YAxis stroke="var(--outline)" fontSize={11} width={42} />
                <Tooltip contentStyle={tooltip} />
                <Legend />
                {key === "requests" ? <>
                  <Line dataKey="ok" name={report ? "<400" : "2xx"} stroke="#57cd81" strokeWidth={2.5} />
                  <Line dataKey="warning" name="4xx" stroke="#ff9d0a" strokeWidth={2} />
                  <Line dataKey="error" name="5xx" stroke="#ff5b66" strokeWidth={2} />
                </> : <Line type="monotone" dataKey="bandwidth" name="MiB" stroke="#4ca6ff" strokeWidth={2.5} />}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>)}
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Breakdown title={vi ? "Mã HTTP" : "Status codes"} items={codes} />
        <Breakdown title={vi ? "Phân loại phiên" : "Session classification"} items={segments} />
        <section className={card}>
          <h2 className="text-xl font-bold">{report ? "Random Forest" : "User-Agent"}</h2>
          <p className="mt-6 text-4xl font-bold text-error">{percent(flagged.length, rows.length)}</p>
          <p className="mt-2 text-sm text-on-surface-variant">{flaggedLabel} · {flagged.length} / {rows.length}</p>
          <div className="my-4 h-2 overflow-hidden rounded-full bg-surface-container-high"><div className="h-full bg-error" style={{width: percent(flagged.length, rows.length)}} /></div>
          <h3 className="mt-8 mb-3 text-sm font-semibold">{vi ? "IP bị đánh dấu theo số yêu cầu" : "Flagged IPs by requests"}</h3>
          {!top.length && <p className="text-sm">{vi ? "Không có IP bị đánh dấu" : "No flagged IPs"}</p>}
          {top.map(([ip, requests]) => <button key={ip} className="flex w-full justify-between py-1 font-mono text-sm text-primary" onClick={() => setSelected(ip)}><span>{ip}</span><span>{requests}</span></button>)}
        </section>
      </div>
      {showExample && <section className={card}>
        <h2 className="mb-5 text-lg font-semibold">{vi ? "Yêu cầu mỗi 5 phút" : "Requests per 5 minutes"}</h2>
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
      </section>}
      <section className={card}>
        <h2 className="mb-5 text-xl font-bold">{vi ? "Chi tiết phiên" : "Session details"}</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-left text-sm">
            <thead className="text-on-surface-variant">
              <tr><th>IP</th>{!report && <><th>User-Agent</th><th>{vi ? "Đường dẫn" : "Path"}</th></>}<th>{vi ? "Yêu cầu" : "Requests"}</th><th>{vi ? "Phân loại" : "Classification"}</th>{report && <th>{vi ? "Độ tin cậy" : "Confidence"}</th>}</tr>
            </thead>
            <tbody>{rows.map((row,i) => <tr key={row.ip + "-" + i} className="border-b border-outline-variant/25 last:border-0">
              <td className="py-4"><button aria-pressed={selected === row.ip} className="cursor-pointer font-mono text-primary hover:underline aria-pressed:underline" onClick={() => setSelected(row.ip === selected ? "" : row.ip)}>{row.ip}</button></td>
              {!report && <><td>{row.ua}</td><td>{row.path}</td></>}<td>{row.visit_count}</td><td className={row.is_bot ? "text-error" : "text-on-surface-variant"}>{row.is_bot ? flaggedLabel : otherLabel}</td>
              {report && <td>{row.confidence == null ? "—" : percent(row.confidence, 1)}</td>}
            </tr>)}</tbody>
          </table>
        </div>
      </section>
      </>}
    </main>
  );
}
