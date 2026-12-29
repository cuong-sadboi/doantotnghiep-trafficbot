"use client";

import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CodeOutlined,
  DatabaseOutlined,
  GlobalOutlined,
  LineChartOutlined,
  RadarChartOutlined,
  RobotOutlined,
  UserOutlined,
} from "@ant-design/icons";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useLanguage } from "@/context/LanguageContext";
import { authorizedFetch, getAccessToken } from "@/lib/auth-client";
import {
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const tooltipStyle = {
  backgroundColor: "var(--surface-container-high)",
  borderColor: "var(--outline-variant)",
  color: "var(--on-surface)",
  borderRadius: 10,
};

interface Analysis {
  total: number;
  bots_detected: number;
  results: {ip: string; is_bot: boolean; confidence: number; visit_count: number; unique_pages: number}[];
  stats: null | {
    statusCodes: Record<string, number>;
    totalBandwidth: number;
    avgResponseSize: number;
    timeline: {time: string; bandwidth: number; ok: number; warning: number; error: number}[];
  };
}

// Switch report layouts without persisting the original log or sending it twice.
let latest: { token: string; data: Analysis; dispose: () => void } | undefined;

function rememberReport(token: string, data: Analysis) {
  latest?.dispose();
  const dispose = () => {
    window.clearTimeout(timeout);
    window.removeEventListener("auth-change", dispose);
    window.removeEventListener("storage", checkToken);
    latest = undefined;
  };
  const checkToken = () => {
    if (getAccessToken() !== token) dispose();
  };
  const timeout = window.setTimeout(dispose, 10 * 60 * 1000);
  latest = { token, data, dispose };
  window.addEventListener("auth-change", dispose);
  window.addEventListener("storage", checkToken);
}

function exportSessions(data: Analysis) {
  // Only numeric measurements and generated labels go into the CSV.
  const aliases = new Map<string, number>();
  const rows = data.results.map((row, index) => {
    if (!aliases.has(row.ip)) aliases.set(row.ip, aliases.size + 1);
    return [
      index + 1, "IP-" + aliases.get(row.ip), row.is_bot ? "suspected_bot" : "unflagged",
      Number(row.visit_count), Number(row.unique_pages), Number(row.confidence).toFixed(4),
    ].join(",");
  });
  rows.unshift("session,ip_alias,classification,requests,unique_paths,confidence");
  const url = URL.createObjectURL(new Blob([rows.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "log-curator-sessions.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function AnalysisResultPage() {
  const summary = usePathname().replace(/\/+$/, "") === "/analysis-result";
  const { language, t } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [realData, setRealData] = useState<Analysis | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const send = async () => {
      try {
        const token = getAccessToken();
        if (!token) return;
        const logText = sessionStorage.getItem("log-curator:raw-access-log");
        sessionStorage.removeItem("log-curator:raw-access-log");
        if (!logText) {
          if (latest?.token === token) setRealData(latest.data);
          return;
        }
        latest?.dispose();
        const response = await authorizedFetch("/ai/analyze-logs", {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ logText }),
        });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data: Analysis = await response.json();
        if (!data.total || !data.stats) throw new Error("Nginx Combined · 0");
        if (controller.signal.aborted || getAccessToken() !== token) return;
        rememberReport(token, data);
        setRealData(data);
      } catch (error) {
        if (!controller.signal.aborted) {
          setErrorMessage(error instanceof Error && error.message === "HTTP 400" ? "format" : "service");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    const id = window.setTimeout(send, 0);
    return () => { window.clearTimeout(id); controller.abort(); };
  }, []);

  const stats = realData?.stats;
  const requestCount = Object.values(stats?.statusCodes ?? {}).reduce((a,b) => a+b, 0);
  const requestsData = stats?.timeline || [];
  const transferData = stats?.timeline?.map((t) => ({ time: t.time, value: t.bandwidth })) || [];

  const statusCodes = stats
    ? Object.entries(stats.statusCodes).map(([name, value]) => ({
        name,
        value,
        color: name.startsWith("2")
          ? "#57cd81"
          : name.startsWith("4")
          ? "#ff9d0a"
          : name.startsWith("5")
          ? "#ff5b66"
          : "#4ca6ff",
      }))
    : [];

  const trafficSegments = realData
    ? [
        { name: language === "vi" ? "Không gắn cờ" : "Unflagged", value: realData.total - realData.bots_detected, color: "#57cd81" },
        { name: language === "vi" ? "Nghi là bot" : "Suspected bot", value: realData.bots_detected, color: "#eb4349" },
      ]
    : [];

  const botPercentage =
    realData && realData.total > 0 ? ((realData.bots_detected / realData.total) * 100).toFixed(1) : "0";
  const successRate =
    stats && requestCount > 0
      ? (
          (Object.entries(stats.statusCodes)
            .filter(([k]) => k.startsWith("2"))
            .reduce((s, [, v]) => s + (v as number), 0) /
            requestCount) *
          100
        ).toFixed(1)
      : "0";

  const reportActions = realData && (
    <div className="flex flex-wrap items-center gap-3 text-sm text-primary">
      <Link href="/analytics" className="hover:underline">{language === "vi" ? "Phân tích mới" : "New analysis"}</Link>
      <Link href={summary ? "/analysis/result" : "/analysis-result"} className="hover:underline">
        {summary ? (language === "vi" ? "Báo cáo chi tiết" : "Full report") : (language === "vi" ? "Tóm tắt" : "Summary")}
      </Link>
      <button type="button" onClick={() => exportSessions(realData)} className="cursor-pointer rounded-lg border border-primary/40 px-3 py-2 hover:bg-primary/10">
        {language === "vi" ? "Xuất CSV ẩn IP" : "Export masked CSV"}
      </button>
    </div>
  );

  if (summary && realData) {
    const totalCount = realData.total;
    const botCount = realData.bots_detected;
    const flaggedRequests = realData.results.reduce((n, r) => n + (r.is_bot ? r.visit_count : 0), 0);
    return (
      <main className="max-w-7xl mx-auto px-6 py-10 space-y-8">
        <header>
          <div className="flex items-center gap-3 text-primary mb-2">
            <RobotOutlined />
            <span className="text-xs uppercase tracking-[0.2em] font-semibold">{t("report.liveWorkspace")}</span>
          </div>
          <h1 className="text-4xl font-bold tracking-tight">{t("report.title")}</h1>
          <p className="text-on-surface-variant mt-2 italic">{t("report.subtitle")}</p>
        </header>
        {reportActions}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Summary Card */}
          <div className="lg:col-span-2 rounded-2xl border border-outline-variant/30 bg-surface-container-low p-8 relative overflow-hidden">
            <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-primary/5 blur-[80px]" />

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 relative z-10">
              <div className="space-y-1">
                <p className="text-xs text-on-surface-variant uppercase font-bold tracking-wider">{language === "vi" ? "TỔNG SỐ PHIÊN" : "TOTAL SESSIONS"}</p>
                <p className="text-4xl font-bold text-on-surface">{totalCount}</p>
                <p className="text-xs text-green-400">{language === "vi" ? "Phân tích qua Batch API" : "Analyzed via Batch API"}</p>
              </div>
              <div className="space-y-1">
                <p className="text-xs text-on-surface-variant uppercase font-bold tracking-wider">{language === "vi" ? "NGHI LÀ BOT" : "SUSPECTED BOTS"}</p>
                <p className="text-4xl font-bold text-[#eb4349]">{botCount}</p>
                <p className="text-xs text-error/60">{language === "vi" ? "Phiên cần xem xét" : "Sessions for review"}</p>
              </div>
              <div className="space-y-1">
                <p className="text-xs text-on-surface-variant uppercase font-bold tracking-wider">{language === "vi" ? "TỶ LỆ GẮN CỜ" : "FLAGGED SHARE"}</p>
                <p className={`text-4xl font-bold ${+botPercentage > 30 ? 'text-error' : 'text-primary'}`}>
                  {botPercentage}%
                </p>
                <p className="text-xs text-outline">{language === "vi" ? "Theo số phiên" : "By session"}</p>
              </div>
            </div>

            <div className="mt-12 p-6 rounded-xl bg-surface-container-high/40 border border-outline-variant/30">
              <h3 className="text-lg font-bold mb-4 flex items-center gap-2">
                <RadarChartOutlined className="text-primary" /> {language === "vi" ? "Phát hiện chính" : "Key Findings"}
              </h3>
              <ul className="space-y-3 text-sm text-on-surface-variant">
                <li className="flex gap-3 items-start">
                  <span className="h-5 w-5 rounded-full bg-primary/20 flex items-center justify-center text-primary text-[10px] shrink-0 mt-0.5">1</span>
                  <span>{language === "vi" ? <>Random Forest đánh dấu <b>{botCount}</b> trên <b>{totalCount}</b> phiên cần xem xét.</> : <>Random Forest flagged <b>{botCount}</b> of <b>{totalCount}</b> sessions for review.</>}</span>
                </li>
                <li className="flex gap-3 items-start">
                  <span className="h-5 w-5 rounded-full bg-primary/20 flex items-center justify-center text-primary text-[10px] shrink-0 mt-0.5">2</span>
                  <span>{language === "vi" ? <>Các phiên này có <b>{flaggedRequests}</b> trên tổng số <b>{requestCount}</b> yêu cầu.</> : <>Those sessions represent <b>{flaggedRequests}</b> of <b>{requestCount}</b> requests.</>}</span>
                </li>
              </ul>
            </div>
          </div>

          {/* Pie Chart Card */}
          <div className="rounded-2xl border border-outline-variant/30 bg-surface-container-low p-8 flex flex-col items-center justify-center">
            <h3 className="text-sm font-bold uppercase tracking-widest text-on-surface-variant mb-6">{t("report.charts.segments")}</h3>
            <div className="h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={[
                      { name: trafficSegments[1].name, value: botCount, color: "#eb4349" },
                      { name: trafficSegments[0].name, value: totalCount - botCount, color: "#57cd81" }
                    ]}
                    dataKey="value"
                    innerRadius={60}
                    outerRadius={80}
                    paddingAngle={5}
                    stroke="none"
                  >
                    <Cell fill="#eb4349" />
                    <Cell fill="#57cd81" />
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-6 flex gap-6 text-xs font-bold">
              <div className="flex items-center gap-2"><div className="h-2 w-2 rounded-full bg-[#eb4349]" /> {trafficSegments[1].name}</div>
              <div className="flex items-center gap-2"><div className="h-2 w-2 rounded-full bg-[#57cd81]" /> {trafficSegments[0].name}</div>
            </div>
          </div>
        </div>

        {/* Detailed Table */}
        <section className="rounded-2xl border border-outline-variant/30 bg-surface-container-low overflow-hidden">
          <div className="px-8 py-6 border-b border-outline-variant/30 flex items-center justify-between">
            <h2 className="text-xl font-bold tracking-tight">{t("report.table.title")}</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="text-[10px] uppercase tracking-widest text-on-surface-variant border-b border-[#353535]/10">
                  <th className="px-8 py-4">{t("report.table.ip")}</th>
                  <th className="px-8 py-4">{t("report.table.classification")}</th>
                  <th className="px-8 py-4">{t("report.table.visits")}</th>
                  <th className="px-8 py-4 text-right">{t("report.table.confidence")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#353535]/10">
                {realData.results.map((row, index) => (
                  <tr key={row.ip + "-" + index} className="hover:bg-white/[0.02] transition-colors group">
                    <td className="px-8 py-4 font-mono text-sm">{row.ip}</td>
                    <td className="px-8 py-4">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-tighter ${row.is_bot ? 'bg-error/10 text-error' : 'bg-green-500/10 text-green-400'}`}>
                        {row.is_bot ? (language === "vi" ? "Nghi là bot" : "Suspected bot") : (language === "vi" ? "Không gắn cờ" : "Unflagged")}
                      </span>
                    </td>
                    <td className="px-8 py-4 text-sm font-medium text-on-surface-variant">{row.visit_count} {language === "vi" ? "yêu cầu" : "reqs"}</td>
                    <td className="px-8 py-4 text-right font-mono text-sm text-primary">{(row.confidence * 100).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    );
  }

  return (
    <div className="selection:bg-primary/30 selection:text-primary min-h-screen bg-surface flex">
      <div className="flex flex-1 flex-col overflow-x-hidden">

      <main className="relative overflow-hidden px-6 pb-20 pt-10">
        {loading && <p role="status" className="py-24 text-center text-primary">{language === "vi" ? "Đang phân tích…" : "Analyzing…"}</p>}
        {!realData && !loading && (
          <div className="flex flex-col items-center justify-center py-40 space-y-4">
            <div className="p-6 rounded-full bg-surface-container-high border border-outline/20">
              <CodeOutlined className="text-4xl text-primary" />
            </div>
            <h2 className="text-2xl font-bold">{errorMessage ? (language === "vi" ? "Phân tích thất bại" : "Analysis Failed") : (language === "vi" ? "Không có dữ liệu" : "No Data Available")}</h2>
            <p className="text-on-surface-variant">
              {errorMessage ? (
                <>{errorMessage === "format"
                  ? (language === "vi" ? "Kiểm tra định dạng Nginx Combined và kích thước log." : "Check the Nginx Combined format and log size.")
                  : (language === "vi" ? "Không thể xử lý log lúc này. Hãy thử lại." : "Unable to process logs right now. Try again.")} · <Link href="/analytics" className="text-primary underline">{t("navbar.analytics")}</Link></>
              ) : (
                <>
                  {language === "vi" ? (
                    <>
                      Vui lòng thực hiện phân tích log tại trang{" "}
                      <Link className="text-primary underline" href="/analytics">
                        Phân tích
                      </Link>
                      .
                    </>
                  ) : (
                    <>
                      Please analyze logs from the{" "}
                      <Link className="text-primary underline" href="/analytics">
                        Analytics page
                      </Link>
                      .
                    </>
                  )}
                </>
              )}
            </p>
          </div>
        )}

        {realData && (
          <div className="relative mx-auto max-w-7xl space-y-6">
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
              <div>
                <p className="font-label text-xs uppercase tracking-[0.22em] text-primary">{t("report.liveWorkspace")}</p>
                <h1 className="mt-2 text-4xl font-bold tracking-tight text-on-surface md:text-5xl">
                  {t("report.title")}
                </h1>
                <p className="mt-2 max-w-3xl text-on-surface-variant">
                  {t("report.updated")}
                </p>
              </div>
              {reportActions}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-5">
                <p className="mb-4 flex items-center gap-2 text-sm text-on-surface-variant">
                  <LineChartOutlined className="text-primary" /> {t("report.kpis.totalReqs")}
                </p>
                <p className="text-4xl font-bold tracking-tight">{requestCount}</p>
                <p className={`mt-2 flex items-center gap-2 text-sm ${+successRate > 90 ? "text-green-400" : "text-error"}`}>
                  {+successRate > 90 ? <ArrowUpOutlined /> : <ArrowDownOutlined />} {successRate}% {t("report.kpis.success")}
                </p>
              </div>
              <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-5">
                <p className="mb-4 flex items-center gap-2 text-sm text-on-surface-variant">
                  <UserOutlined className="text-primary" /> {t("report.kpis.uniqueIps")}
                </p>
                <p className="text-4xl font-bold tracking-tight">{new Set(realData.results.map(row => row.ip)).size}</p>
              </div>
              <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-5">
                <p className="mb-4 flex items-center gap-2 text-sm text-on-surface-variant">
                  <DatabaseOutlined className="text-primary" /> {t("report.kpis.bandwidth")}
                </p>
                <p className="text-4xl font-bold tracking-tight">{stats?.totalBandwidth} MB</p>
              </div>
              <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-5">
                <p className="mb-4 flex items-center gap-2 text-sm text-on-surface-variant">
                  <GlobalOutlined className="text-primary" /> {t("report.kpis.avgResponse")}
                </p>
                <p className="text-4xl font-bold tracking-tight">{stats?.avgResponseSize} KB</p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-6">
                <h3 className="text-xl font-bold mb-4">{t("report.charts.reqsTime")}</h3>
                <div className="h-64">
                  <ResponsiveContainer height="100%" width="100%">
                    <LineChart data={requestsData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(139,145,159,0.15)" vertical={false} />
                      <XAxis dataKey="time" stroke="#8b919f" fontSize={10} />
                      <YAxis stroke="#8b919f" fontSize={10} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend />
                      <Line type="monotone" dataKey="ok" name={"<400"} stroke="#57cd81" dot={requestsData.length < 2} />
                      <Line type="monotone" dataKey="warning" name="4xx" stroke="#ff9d0a" dot={requestsData.length < 2} />
                      <Line type="monotone" dataKey="error" name="5xx" stroke="#ff5b66" dot={requestsData.length < 2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-6">
                <h3 className="text-xl font-bold mb-4">{t("report.charts.transfer")}</h3>
                <div className="h-64">
                  <ResponsiveContainer height="100%" width="100%">
                    <LineChart data={transferData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(139,145,159,0.15)" vertical={false} />
                      <XAxis dataKey="time" stroke="#8b919f" fontSize={10} />
                      <YAxis stroke="#8b919f" fontSize={10} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Line type="monotone" dataKey="value" name="MB" stroke="#4ca6ff" dot={requestsData.length < 2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
              <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-6">
                <h3 className="text-lg font-bold mb-6">{t("report.charts.statusCodes")}</h3>
                <div className="h-52">
                  <ResponsiveContainer height="100%" width="100%">
                    <PieChart>
                      <Pie data={statusCodes} dataKey="value" innerRadius={60} outerRadius={80} paddingAngle={5} stroke="none">
                        {statusCodes.map((entry, index) => (
                          <Cell fill={entry.color} key={index} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={tooltipStyle} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-6">
                <h3 className="text-lg font-bold mb-6">{t("report.charts.segments")}</h3>
                <div className="h-52">
                  <ResponsiveContainer height="100%" width="100%">
                    <PieChart>
                      <Pie data={trafficSegments} dataKey="value" innerRadius={60} outerRadius={80} paddingAngle={5} stroke="none">
                        {trafficSegments.map((entry, index) => (
                          <Cell fill={entry.color} key={index} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={tooltipStyle} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-6">
                <h3 className="text-lg font-bold mb-6">{t("report.charts.aiInsights")}</h3>
                <div className="space-y-4">
                  <div className="p-4 rounded-lg bg-surface-container-high/50 border border-outline/20 text-center">
                    <p className="text-4xl font-bold text-error">{botPercentage}%</p>
                    <p className="text-xs text-outline uppercase tracking-widest mt-1">{t("report.charts.ratio")}</p>
                  </div>
                  <div className="p-4 rounded-lg bg-surface-container-high/50 border border-outline/20">
                    <p className="text-sm font-semibold mb-2">{t("report.charts.topIps")}</p>
                    <div className="space-y-1">
                      {!realData.bots_detected && <p className="text-xs text-on-surface-variant">{language === "vi" ? "Không có phiên nào bị gắn cờ." : "No flagged sessions."}</p>}
                      {realData?.results
                        ?.filter((r) => r.is_bot)
                        .sort((a,b) => b.confidence - a.confidence).slice(0, 3)
                        .map((r, i) => (
                          <div className="flex justify-between text-xs font-mono" key={r.ip + "-" + i}>
                            <span>{r.ip}</span>
                            <span className="text-error">{(r.confidence * 100).toFixed(0)}%</span>
                          </div>
                        ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low overflow-hidden">
              <div className="px-6 py-4 border-b border-outline-variant/10 flex justify-between items-center">
                <h3 className="text-xl font-bold">{t("report.table.title")}</h3>
              </div>
              <div className="overflow-x-auto p-6">
                <table className="w-full text-left">
                  <thead>
                    <tr className="text-xs uppercase text-outline tracking-wider border-b border-outline-variant/10">
                      <th className="pb-3">{t("report.table.ip")}</th>
                      <th className="pb-3">{t("report.table.classification")}</th>
                      <th className="pb-3 text-right">{t("report.table.visits")}</th>
                      <th className="pb-3 text-right">{language === "vi" ? "Đường dẫn riêng biệt" : "Unique paths"}</th>
                      <th className="pb-3 text-right">{t("report.table.confidence")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/10">
                    {realData?.results?.map((row, i) => (
                      <tr className="hover:bg-white/[0.02]" key={row.ip + "-" + i}>
                        <td className="py-4 font-mono text-sm">{row.ip}</td>
                        <td>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              row.is_bot ? "bg-error/20 text-error" : "bg-green-500/20 text-green-400"
                            }`}
                          >
                            {row.is_bot ? (language === "vi" ? "NGHI LÀ BOT" : "SUSPECTED BOT") : language === "vi" ? "KHÔNG GẮN CỜ" : "UNFLAGGED"}
                          </span>
                        </td>
                        <td className="text-right text-sm">{row.visit_count}</td>
                        <td className="text-right text-sm">{row.unique_pages}</td>
                        <td className="text-right font-mono text-sm text-primary">
                          {(row.confidence * 100).toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>
      </div>

    </div>
  );
}
