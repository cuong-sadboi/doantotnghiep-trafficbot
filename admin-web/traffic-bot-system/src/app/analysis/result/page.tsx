"use client";

import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CodeOutlined,
  DatabaseOutlined,
  GlobalOutlined,
  LineChartOutlined,
  UserOutlined,
} from "@ant-design/icons";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useLanguage } from "@/context/LanguageContext";
import { authorizedFetch } from "@/lib/auth-client";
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
  results: {ip: string; is_bot: boolean; confidence: number; visit_count: number}[];
  stats: null | {
    statusCodes: Record<string, number>;
    totalBandwidth: number;
    avgResponseSize: number;
    timeline: {time: string; bandwidth: number; ok: number; warning: number; error: number}[];
  };
}

export default function AnalysisResultPage() {
  const { language, t } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [realData, setRealData] = useState<Analysis | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const send = async () => {
      const logText = sessionStorage.getItem("log-curator:raw-access-log");
      sessionStorage.removeItem("log-curator:raw-access-log");
      try {
        if (!logText) return;
        const response = await authorizedFetch("/ai/analyze-logs", {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ logText }),
        });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data: Analysis = await response.json();
        if (!data.total || !data.stats) throw new Error("Nginx Combined · 0");
        setRealData(data);
      } catch (error) {
        if (!controller.signal.aborted) setErrorMessage(error instanceof Error ? error.message : "Request failed");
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
                <>{errorMessage} · <Link href="/analytics" className="text-primary underline">{t("navbar.analytics")}</Link></>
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
