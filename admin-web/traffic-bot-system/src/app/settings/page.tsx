"use client";

import {
  CheckCircleOutlined,
  DatabaseOutlined,
  GlobalOutlined,
  InfoCircleOutlined,
  KeyOutlined,
  RobotOutlined,
  SettingOutlined,
  SyncOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import { useCallback, useEffect, useState } from "react";
import { useLanguage } from "@/context/LanguageContext";
import { translations } from "@/lib/translations";
import { authorizedFetch, getAccessToken } from "@/lib/auth-client";
import { useWorkspaceApi } from "@/components/WorkspaceMode";

interface StreamStatus {
  tokenConfigured: boolean;
  ddosEnabled?: boolean;
  ddosThreshold?: number;
  ddosLimitRpm?: number;
  ddosLimitDuration?: number;
  sourceKey: string;
  sourceUrl: string;
  lastByteOffset: number;
  updatedAt: string | null;
}

interface AIModelInfo {
  model_type: string;
  n_estimators: number;
  n_features: number;
  features: string[];
  classes: number[];
  error?: string;
}

const formatTimestamp = (value?: string | null, language?: string) => {
  if (!value) return language === "vi" ? "Chưa đồng bộ" : "Not synchronized";
  const date = new Date(value);
  if (isNaN(date.getTime())) return "-";
  return date.toLocaleString(language === "vi" ? "vi-VN" : "en-US");
};

export default function SettingsPage() {
  const { request, local } = useWorkspaceApi();
  const { language, t } = useLanguage();
  const [activeTab, setActiveTab] = useState<"stream" | "ai" | "sync" | "ddos">("stream");
  const [status, setStatus] = useState<StreamStatus | null>(null);
  const [aiInfo, setAiInfo] = useState<AIModelInfo | null>(null);

  // Form states
  const [sourceKey, setSourceKey] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [apiToken, setApiToken] = useState("");
  const vi = language === "vi";
  const sourceReady = Boolean(status?.sourceUrl && status.tokenConfigured);
  const needsToken = !sourceReady || sourceUrl.trim() !== status?.sourceUrl ||
    Boolean(sourceKey.trim() && sourceKey.trim() !== status?.sourceKey);
  const [ddosEnabled, setDdosEnabled] = useState(false);
  const [ddosThreshold, setDdosThreshold] = useState(100);
  const [ddosLimitRpm, setDdosLimitRpm] = useState(60);
  const [ddosLimitDuration, setDdosLimitDuration] = useState(24);

  // Loading & notification states
  const [loadingStream, setLoadingStream] = useState(true);
  const [loadingAI, setLoadingAI] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [statusError, setStatusError] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configSuccess, setConfigSuccess] = useState(false);
  const [syncSuccess, setSyncSuccess] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const fetchStreamStatus = useCallback(async () => {
    setLoadingStream(true);
    setStatusError(false);
    setApiToken("");
    try {
      const res = await request(`/streams/status`);
      if (!res.ok) throw new Error();
      const data = (await res.json()) as StreamStatus;
      setStatus(data);
      setSourceKey(data.sourceKey || "");
      setSourceUrl(data.sourceUrl || "");

      setDdosEnabled(data.ddosEnabled ?? false);
      setDdosThreshold(data.ddosThreshold ?? 100);
      setDdosLimitRpm(data.ddosLimitRpm ?? 60);
      setDdosLimitDuration(data.ddosLimitDuration ?? 24);
    } catch {
      setStatus(null);
      setStatusError(true);
    } finally {
      setLoadingStream(false);
    }
  }, [request]);

  const fetchAIInfo = useCallback(async () => {
    setLoadingAI(true);
    setAiError(null);
    try {
      if (!getAccessToken()) throw new Error(language === "vi" ? "Đăng nhập để xem thông số của mô hình." : "Sign in to view the model details.");
      const res = await authorizedFetch(`/ai/model-info`);
      if (!res.ok) throw new Error(language === "vi" ? "Không thể kết nối tới AI Engine." : "Failed to connect to AI Engine.");
      const data = (await res.json()) as AIModelInfo;
      if (data.error) {
        throw new Error(data.error);
      }
      setAiInfo(data);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : (language === "vi" ? "Đã xảy ra lỗi khi kết nối tới dịch vụ AI." : "An error occurred while connecting to the AI service."));
    } finally {
      setLoadingAI(false);
    }
  }, [language]);

  useEffect(() => {
    void fetchStreamStatus();
    if (local) return;
    const onSourceChanged = () => {
      setSyncSuccess(false);
      setSyncError(null);
      setConfigSuccess(false);
      setConfigError(null);
      void fetchStreamStatus();
    };
    window.addEventListener("stream-config-changed", onSourceChanged);
    return () => window.removeEventListener("stream-config-changed", onSourceChanged);
  }, [fetchStreamStatus, local]);

  useEffect(() => {
    if (activeTab === "ai" && !aiInfo) {
      fetchAIInfo();
    }
  }, [activeTab, aiInfo, fetchAIInfo]);

  function switchTab(next: typeof activeTab) {
    if (activeTab === next) return;
    setConfigSuccess(false);
    setConfigError(null);
    setSyncSuccess(false);
    setSyncError(null);
    setApiToken("");
    setSourceUrl(status?.sourceUrl || "");
    setSourceKey(status?.sourceKey || "");
    setActiveTab(next);
  }

  const handleConfigSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!status || savingConfig || loadingStream) return;
    setConfigSuccess(false);
    const limitsOnly = activeTab === "ddos";
    if (!limitsOnly && !local && (!sourceUrl.trim() || (needsToken && !apiToken.trim()))) {
      setConfigError(vi ? "Hãy nhập URL và token mới cho nguồn này." : "Enter a URL and a new token for this source.");
      return;
    }

    // Limit updates must never submit an unsaved source URL or token.
    const payload = limitsOnly ? {
      sourceKey: status.sourceKey,
      sourceUrl: "",
      ddosEnabled,
      ddosThreshold,
      ddosLimitRpm,
      ddosLimitDuration,
    } : {
      sourceKey: sourceKey.trim() || undefined,
      sourceUrl: local ? "" : sourceUrl.trim(),
      apiToken: local ? undefined : apiToken.trim() || undefined,
    };

    setSavingConfig(true);
    setConfigError(null);
    try {
      const res = await request("/streams/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.status === 409) {
        setConfigError(vi ? "Nguồn đang đồng bộ. Vui lòng thử lại sau." : "The stream is busy. Please retry shortly.");
        return;
      }
      if (!res.ok || !(await res.json()).success) {
        if (!local && !limitsOnly) {
          setConfigError(vi ? "Không lưu được. Kiểm tra tên nguồn, URL, token và quyền đọc tệp PythonAnywhere." : "Could not save. Check the source key, URL, token and PythonAnywhere file access.");
          return;
        }
        throw new Error();
      }
      setConfigSuccess(true);
      await fetchStreamStatus();
    } catch {
      setConfigError(vi ? "Không thể lưu cấu hình. Kiểm tra thông tin và thử lại." : "Unable to save. Check the settings and try again.");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSync = async () => {
    if (!status || syncing || loadingStream || (!local && !sourceReady)) return;
    setSyncing(true);
    setSyncError(null);
    setSyncSuccess(false);
    try {
      const res = await request("/streams/sync", { method: "POST" });
      if (res.status === 409) {
        setSyncError(vi ? "Nguồn đang đồng bộ. Vui lòng thử lại sau." : "The stream is busy. Please retry shortly.");
        return;
      }
      if (!res.ok) {
        if (!local && res.status === 400) await fetchStreamStatus();
        throw new Error();
      }
      const result = await res.json();
      if (local) {
        if (!result.success) throw new Error();
        await fetchStreamStatus();
      } else {
        if (!result.sourceUrl || !result.tokenConfigured || result.lastByteOffset == null) throw new Error();
        setStatus(result);
      }
      setSyncSuccess(true);
    } catch {
      setSyncError(local
        ? (vi ? "Không thể làm mới dữ liệu trong tab." : "Could not refresh local data.")
        : (vi ? "Đồng bộ thất bại. Kiểm tra URL, quyền đọc log và token PythonAnywhere." : "Sync failed. Check the URL, log access and PythonAnywhere token."));
    } finally {
      setSyncing(false);
    }
  };

  const getFeatureDescription = (feature: string) => {
    const details = (translations[language]?.settings?.aiTab?.features as Record<string, {label: string; desc: string}>)?.[feature] || {
      label: feature,
      desc: t("settings.aiTab.genericFeature")
    };
    return details;
  };

  return (
    <div className="min-h-screen bg-surface text-on-surface selection:bg-primary/30 selection:text-primary flex">
      <div className="flex flex-1 flex-col overflow-x-hidden">
        {/* Navigation Bar */}

        {/* Main Content Area */}
        <main className="px-6 pb-20 pt-10 flex-grow">
          <div className="mx-auto max-w-4xl space-y-8">
            <div>
              <p className="font-label text-xs uppercase tracking-[0.22em] text-primary">{t("settings.systemControl")}</p>
              <h1 className="mt-2 text-4xl font-bold tracking-tight text-on-surface md:text-5xl">{t("settings.title")}</h1>
              <p className="mt-2 text-on-surface-variant">
                {t("settings.subtitle")}
              </p>
            </div>

            {/* Custom Tabs */}
            <div className="flex overflow-x-auto border-b border-outline-variant/15 gap-8">
              <button
                disabled={savingConfig || syncing}
                onClick={() => switchTab("stream")}
                className={`pb-3 text-sm font-bold tracking-wide uppercase transition-all flex items-center gap-2 cursor-pointer ${
                  activeTab === "stream"
                    ? "border-b-2 border-primary text-primary"
                    : "text-on-surface-variant/60 hover:text-on-surface"
                }`}
              >
                <SettingOutlined /> {t("settings.tabs.stream")}
              </button>
              <button
                disabled={savingConfig || syncing}
                onClick={() => switchTab("ai")}
                className={`pb-3 text-sm font-bold tracking-wide uppercase transition-all flex items-center gap-2 cursor-pointer ${
                  activeTab === "ai"
                    ? "border-b-2 border-primary text-primary"
                    : "text-on-surface-variant/60 hover:text-on-surface"
                }`}
              >
                <RobotOutlined /> {t("settings.tabs.ai")}
              </button>
              <button
                disabled={savingConfig || syncing}
                onClick={() => switchTab("sync")}
                className={`pb-3 text-sm font-bold tracking-wide uppercase transition-all flex items-center gap-2 cursor-pointer ${
                  activeTab === "sync"
                    ? "border-b-2 border-primary text-primary"
                    : "text-on-surface-variant/60 hover:text-on-surface"
                }`}
              >
                <SyncOutlined /> {t("settings.tabs.sync")}
              </button>
              <button
                disabled={savingConfig || syncing}
                onClick={() => switchTab("ddos")}
                className={`pb-3 text-sm font-bold tracking-wide uppercase transition-all flex items-center gap-2 cursor-pointer ${
                  activeTab === "ddos"
                    ? "border-b-2 border-primary text-primary"
                    : "text-on-surface-variant/60 hover:text-on-surface"
                }`}
              >
                <WarningOutlined /> {t("settings.ddos.title")}
              </button>
            </div>

            {activeTab !== "ai" && (statusError ? (
              <div role="alert" className="flex flex-wrap items-center gap-4 rounded-xl border border-error/30 p-4 text-sm text-error">
                {vi ? "Không tải được trạng thái nguồn log." : "Could not load stream status."}
                <button className="font-bold underline" onClick={() => void fetchStreamStatus()}>{vi ? "Thử lại" : "Retry"}</button>
              </div>
            ) : status && !loadingStream && (
              <div className="space-y-1 rounded-xl border border-outline-variant/20 bg-surface-container-low px-5 py-4 text-sm">
                <p className="break-all font-bold text-primary">
                  {local ? (vi ? "Nguồn trong tab" : "Local tab") : (vi ? "Nguồn trên máy chủ" : "Server source")} · {status.sourceKey}
                </p>
                {!local && <>
                  {status.sourceUrl && <p className="break-all font-mono text-xs">{status.sourceUrl}</p>}
                  <p className="text-on-surface-variant">{sourceReady
                    ? (vi ? "Đã cấu hình PythonAnywhere. Dùng mục Đồng bộ để kiểm tra quyền đọc log." : "PythonAnywhere configured. Use Sync to verify log access.")
                    : (vi ? "Chưa kết nối PythonAnywhere. Mở cấu hình dòng log, nhập URL HTTPS của tệp trong /var/log/ và token của tài khoản sở hữu tệp." : "PythonAnywhere is disconnected. In stream settings, enter the HTTPS URL for a file under /var/log/ and its owner's API token.")}</p>
                  {activeTab === "ddos" && <p className="text-on-surface-variant">{vi
                    ? "Bạn có thể lưu ngưỡng cho nguồn hiện tại trước khi có log. Máy chủ áp dụng ngưỡng khi nhận yêu cầu mới."
                    : "You can save limits before connecting a log source. The server applies them as new events arrive."}</p>}
                </>}
              </div>
            ))}

            {/* Tab Panels */}
            <div className="mt-6">
              {/* Tab 1: Stream Config */}
              {activeTab === "stream" && (
                <div className="rounded-2xl border border-outline-variant/15 bg-surface-container-low p-6 md:p-8 space-y-6">
                  <div className="flex items-center gap-3 border-b border-outline-variant/10 pb-4">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <KeyOutlined className="text-lg" />
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-on-surface">{t("settings.streamForm.title")}</h3>
                      <p className="text-xs text-on-surface-variant">{local ? (language === "vi" ? "Đặt tên nguồn cho tệp hoặc dữ liệu mẫu." : "Name the file or sample source.") : t("settings.streamForm.desc")}</p>
                    </div>
                  </div>

                  {loadingStream ? (
                    <div className="py-12 text-center text-on-surface-variant flex flex-col items-center gap-3">
                      <SyncOutlined className="animate-spin text-2xl text-primary" />
                      <span className="text-sm font-mono uppercase tracking-widest">{t("settings.streamForm.loading")}</span>
                    </div>
                  ) : (
                    <form onSubmit={handleConfigSubmit} onChange={() => { setConfigError(null); setConfigSuccess(false); }} className="space-y-5">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="md:col-span-2">
                          <label className="block text-xs uppercase tracking-wider text-outline mb-2 font-bold">
                            {t("settings.streamForm.sourceKey")}
                          </label>
                          <input
                            type="text"
                            placeholder={language === "vi" ? "Ví dụ: pythonanywhere_example" : "e.g. pythonanywhere_example"}
                            value={sourceKey}
                            onChange={(e) => { setSourceKey(e.target.value); setApiToken(""); }}
                            className="w-full rounded-xl border border-outline/30 bg-surface-container-lowest px-4 py-2.5 text-sm font-mono text-on-surface placeholder:text-outline-variant/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                          />
                        </div>

                        {local ? <p className="md:col-span-2 text-sm text-on-surface-variant">
                          {language === "vi" ? "Dùng Nạp tệp log ở đầu trang để đổi dữ liệu. URL và API Token của PythonAnywhere chỉ dành cho quản trị viên." : "Use Load log file above to change the data. Only administrators can set a PythonAnywhere URL and API token."}
                        </p> : <>
                        <div className="md:col-span-2">
                          <label className="block text-xs uppercase tracking-wider text-outline mb-2 font-bold">
                            {t("settings.streamForm.sourceUrl")}
                          </label>
                          <input
                            type="url"
                            required
                            placeholder="https://www.pythonanywhere.com/user/username/files/var/log/username.pythonanywhere.com.access.log"
                            value={sourceUrl}
                            onChange={(e) => { setSourceUrl(e.target.value); setApiToken(""); }}
                            className="w-full rounded-xl border border-outline/30 bg-surface-container-lowest px-4 py-2.5 text-sm font-mono text-on-surface placeholder:text-outline-variant/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                          />
                        </div>

                        <div className="md:col-span-2">
                          <label className="block text-xs uppercase tracking-wider text-outline mb-2 font-bold">
                            {t("settings.streamForm.apiToken")}
                            <span className="mt-1 block text-sm font-normal normal-case tracking-normal">
                              {needsToken
                                ? (vi ? "Nhập token mới khi kết nối, đổi tên nguồn hoặc URL. " : "Enter a new token when connecting or changing the source key or URL. ")
                                : (vi ? "Để trống để giữ token hiện tại. " : "Leave blank to keep the current token. ")}
                              {language === "vi" ? "Token nhập tại đây chỉ có hiệu lực đến khi máy chủ khởi động lại." : "An override lasts until the server restarts."}
                            </span>
                          </label>
                          <input
                            type="password"
                            autoComplete="new-password"
                            required={needsToken}
                            maxLength={256}
                            placeholder={language === "vi" ? "Nhập API Token bảo mật của bạn..." : "Enter your secure API Token..."}
                            value={apiToken}
                            onChange={(e) => setApiToken(e.target.value)}
                            className="w-full rounded-xl border border-outline/30 bg-surface-container-lowest px-4 py-2.5 text-sm font-mono text-on-surface placeholder:text-outline-variant/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                          />
                        </div>
                        </>}
                      </div>

                      {configError && (
                        <div className="rounded-xl border border-error/20 bg-error/10 p-4 text-xs text-error flex items-start gap-2">
                          <WarningOutlined className="mt-0.5" />
                          <span>{configError}</span>
                        </div>
                      )}

                      {configSuccess && (
                        <div className="rounded-xl border border-green-500/20 bg-green-500/10 p-4 text-xs text-green-400 flex items-start gap-2">
                          <CheckCircleOutlined className="mt-0.5" />
                          <span>{local ? (language === "vi" ? "Đã lưu tên nguồn trong tab này." : "Source name saved in this tab.") : (vi ? "Đã lưu cấu hình. Dùng mục Đồng bộ để kiểm tra nguồn." : "Configuration saved. Use Sync to check the source.")}</span>
                        </div>
                      )}

                      <div className="flex justify-end pt-2">
                        <button
                          type="submit"
                          disabled={savingConfig || !status}
                          className="rounded-xl bg-primary py-2.5 px-6 text-sm font-bold text-on-primary-container hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer flex items-center gap-2"
                        >
                          {savingConfig ? (
                            <>
                              <SyncOutlined className="animate-spin" /> {t("settings.streamForm.submitActive")}
                            </>
                          ) : (
                            t("settings.streamForm.submit")
                          )}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* Tab 4: DDoS Config */}
              {activeTab === "ddos" && (
                <div className="rounded-2xl border border-outline-variant/15 bg-surface-container-low p-6 md:p-8 space-y-6">
                  <div className="flex items-center gap-3 border-b border-outline-variant/10 pb-4">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <WarningOutlined className="text-lg" />
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-on-surface">{t("settings.ddos.title")}</h3>
                      <p className="text-xs text-on-surface-variant">{t("settings.ddos.desc")}</p>
                    </div>
                  </div>

                  {loadingStream ? (
                    <div className="py-12 text-center text-on-surface-variant flex flex-col items-center gap-3">
                      <SyncOutlined className="animate-spin text-2xl text-primary" />
                      <span className="text-sm font-mono uppercase tracking-widest">{t("settings.streamForm.loading")}</span>
                    </div>
                  ) : (
                    <form onSubmit={handleConfigSubmit} onChange={() => { setConfigError(null); setConfigSuccess(false); }} className="space-y-5">
                      <div className="flex items-center gap-3 bg-surface-container-lowest p-4 rounded-xl border border-outline-variant/20">
                        <input
                          type="checkbox"
                          id="ddosEnabled"
                          checked={ddosEnabled}
                          onChange={(e) => setDdosEnabled(e.target.checked)}
                          className="h-5 w-5 rounded border-outline/30 bg-surface text-primary focus:ring-primary cursor-pointer animate-fade-in"
                        />
                        <label htmlFor="ddosEnabled" className="text-sm font-bold text-on-surface cursor-pointer select-none">
                          {t("settings.ddos.enabled")}
                        </label>
                      </div>

                      {ddosEnabled && (
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                          <div>
                            <label className="block text-xs uppercase tracking-wider text-outline mb-2 font-bold">
                              {t("settings.ddos.threshold")}
                            </label>
                            <input
                              type="number"
                              min="1"
                              required
                              value={ddosThreshold}
                              onChange={(e) => setDdosThreshold(Number(e.target.value))}
                              className="w-full rounded-xl border border-outline/30 bg-surface-container-lowest px-4 py-2.5 text-sm font-bold font-mono text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                          </div>

                          <div>
                            <label className="block text-xs uppercase tracking-wider text-outline mb-2 font-bold">
                              {t("settings.ddos.limitRpm")}
                            </label>
                            <input
                              type="number"
                              min="1"
                              required
                              value={ddosLimitRpm}
                              onChange={(e) => setDdosLimitRpm(Number(e.target.value))}
                              className="w-full rounded-xl border border-outline/30 bg-surface-container-lowest px-4 py-2.5 text-sm font-bold font-mono text-on-surface focus:outline-none"
                            />
                          </div>

                          <div>
                            <label className="block text-xs uppercase tracking-wider text-outline mb-2 font-bold">
                              {t("settings.ddos.duration")}
                            </label>
                            <select
                              value={ddosLimitDuration}
                              onChange={(e) => setDdosLimitDuration(Number(e.target.value))}
                              className="w-full rounded-xl border border-outline/30 bg-surface-container-lowest px-4 py-2.5 text-sm font-semibold text-on-surface focus:outline-none"
                            >
                              <option value="1">1 {language === "vi" ? "giờ" : "hour"}</option>
                              <option value="24">24 {language === "vi" ? "giờ (1 ngày)" : "hours (1 day)"}</option>
                              <option value="168">168 {language === "vi" ? "giờ (1 tuần)" : "hours (1 week)"}</option>
                            </select>
                          </div>
                        </div>
                      )}

                      {configError && (
                        <div className="rounded-xl border border-error/20 bg-error/10 p-4 text-xs text-error flex items-start gap-2">
                          <WarningOutlined className="mt-0.5" />
                          <span>{configError}</span>
                        </div>
                      )}

                      {configSuccess && (
                        <div className="rounded-xl border border-green-500/20 bg-green-500/10 p-4 text-xs text-green-400 flex items-start gap-2">
                          <CheckCircleOutlined className="mt-0.5" />
                          <span>{local ? (vi ? "Đã lưu ngưỡng trong tab này." : "Limits saved in this tab.") : t("settings.ddos.success")}</span>
                        </div>
                      )}

                      <div className="flex justify-end pt-2">
                        <button
                          type="submit"
                          disabled={savingConfig || !status}
                          className="rounded-xl bg-primary py-2.5 px-6 text-sm font-bold text-on-primary-container hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer flex items-center gap-2"
                        >
                          {savingConfig ? (
                            <>
                              <SyncOutlined className="animate-spin" /> {t("settings.streamForm.submitActive")}
                            </>
                          ) : (
                            t("settings.streamForm.submit")
                          )}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* Tab 2: AI Engine Info */}
              {activeTab === "ai" && (
                <div className="space-y-6">
                  {loadingAI ? (
                    <div className="rounded-2xl border border-outline-variant/15 bg-surface-container-low p-12 text-center text-on-surface-variant flex flex-col items-center gap-3">
                      <SyncOutlined className="animate-spin text-2xl text-primary" />
                      <span className="text-sm font-mono uppercase tracking-widest">{t("settings.aiTab.loading")}</span>
                    </div>
                  ) : aiError ? (
                    <div className="rounded-2xl border border-outline-variant/15 bg-surface-container-low p-8 text-center space-y-4">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-error/10 text-error">
                        <WarningOutlined className="text-xl" />
                      </div>
                      <h3 className="text-lg font-bold">{t("settings.aiTab.errorTitle")}</h3>
                      <p className="text-sm text-on-surface-variant max-w-md mx-auto">
                        {t("settings.aiTab.errorDesc")}
                      </p>
                      <button
                        onClick={fetchAIInfo}
                        className="rounded-xl border border-outline/30 bg-surface-container-high py-2 px-4 text-xs font-semibold text-on-surface hover:bg-surface-container-highest transition cursor-pointer"
                      >
                        {t("settings.aiTab.retry")}
                      </button>
                    </div>
                  ) : aiInfo ? (
                    <div className="space-y-6">
                      {/* Model Overall Status */}
                      <div className="rounded-2xl border border-outline-variant/15 bg-surface-container-low p-6 md:p-8 grid grid-cols-1 md:grid-cols-3 gap-6">
                        <div className="md:col-span-2 space-y-3">
                          <div className="inline-flex items-center gap-2 rounded-full border border-green-500/30 bg-green-500/10 px-3 py-1 text-xs text-green-400">
                            <span className="h-2 w-2 rounded-full bg-green-400 animate-pulse" />
                            {t("settings.aiTab.status")}
                          </div>
                          <h3 className="text-2xl font-bold text-on-surface">{t("settings.aiTab.modelName")}</h3>
                          <p className="text-sm text-on-surface-variant">
                            {t("settings.aiTab.desc")}
                          </p>
                        </div>
                        <div className="flex flex-col justify-center gap-4 rounded-xl border border-outline-variant/15 bg-surface-container-lowest p-5 text-center">
                          <p className="text-xs uppercase tracking-widest text-primary/70">{t("settings.aiTab.estimators")}</p>
                          <p className="text-4xl font-extrabold text-on-surface">{aiInfo.n_estimators}</p>
                          <span className="text-[10px] text-on-surface-variant font-mono">n_estimators: {aiInfo.n_estimators}</span>
                        </div>
                      </div>

                      {/* Model parameters grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="rounded-2xl border border-outline-variant/15 bg-surface-container-low p-6">
                          <h4 className="text-xs uppercase tracking-wider text-outline mb-4 font-bold flex items-center gap-2">
                            <DatabaseOutlined className="text-primary" /> {t("settings.aiTab.infoTitle")}
                          </h4>
                          <ul className="space-y-3 text-sm text-on-surface-variant">
                            <li className="flex justify-between border-b border-outline-variant/5 pb-2">
                              <span>{t("settings.aiTab.modelClass")}</span>
                              <span className="font-mono text-on-surface font-semibold">{aiInfo.model_type}</span>
                            </li>
                            <li className="flex justify-between border-b border-outline-variant/5 pb-2">
                              <span>{t("settings.aiTab.featuresCount")}</span>
                              <span className="font-mono text-on-surface font-semibold">{aiInfo.n_features} {language === "vi" ? "đặc trưng" : "features"}</span>
                            </li>
                            <li className="flex justify-between pb-1">
                              <span>{t("settings.aiTab.classes")}</span>
                              <span className="font-mono text-on-surface font-semibold">
                                {aiInfo.classes.map((c) => (c === 1 ? "1 (Bot)" : language === "vi" ? "0 (Người dùng thật)" : "0 (Real User)")).join(", ")}
                              </span>
                            </li>
                          </ul>
                        </div>

                        <div className="rounded-2xl border border-outline-variant/15 bg-surface-container-low p-6">
                          <h4 className="text-xs uppercase tracking-wider text-outline mb-4 font-bold flex items-center gap-2">
                            <InfoCircleOutlined className="text-primary" /> {t("settings.aiTab.mechanismTitle")}
                          </h4>
                          <p className="text-xs text-on-surface-variant leading-relaxed">
                            {t("settings.aiTab.mechanismDesc")}
                          </p>

                        </div>
                      </div>

                      {/* Features List */}
                      <div className="rounded-2xl border border-outline-variant/15 bg-surface-container-low p-6 md:p-8">
                        <h4 className="text-sm uppercase tracking-wider text-outline mb-6 font-bold flex items-center gap-2">
                          <GlobalOutlined className="text-primary" /> {t("settings.aiTab.featuresListTitle")}
                        </h4>
                        <div className="space-y-4">
                          {aiInfo.features.map((feature, idx) => {
                            const details = getFeatureDescription(feature);
                            return (
                              <div
                                key={feature}
                                className="flex flex-col sm:flex-row sm:items-start gap-2 border-b border-outline-variant/10 pb-4 last:border-0 last:pb-0"
                              >
                                <div className="sm:w-1/3 flex items-center gap-3">
                                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-mono text-primary font-bold">
                                    {idx + 1}
                                  </span>
                                  <div>
                                    <span className="font-mono text-xs text-on-surface font-bold block">{feature}</span>
                                    <span className="text-[10px] text-primary font-semibold">{details.label}</span>
                                  </div>
                                </div>
                                <div className="sm:w-2/3 text-xs text-on-surface-variant leading-relaxed">
                                  {details.desc}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}

              {/* Tab 3: Sync & System */}
              {activeTab === "sync" && (
                <div className="space-y-6">
                  <div className="rounded-2xl border border-outline-variant/15 bg-surface-container-low p-6 md:p-8 space-y-6">
                    <div className="flex items-center gap-3 border-b border-outline-variant/10 pb-4">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <SyncOutlined className="text-lg" />
                      </div>
                      <div>
                        <h3 className="text-lg font-bold text-on-surface">{t("settings.syncTab.title")}</h3>
                        <p className="text-xs text-on-surface-variant">{local ? (language === "vi" ? "Đọc lại nguồn dữ liệu cục bộ." : "Refresh the local data source.") : (vi ? "Đọc log mới từ PythonAnywhere và lưu vào cơ sở dữ liệu trên máy chủ." : "Read new PythonAnywhere entries into the server database.")}</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="rounded-xl border border-outline-variant/10 bg-surface-container-lowest p-5">
                        <span className="text-xs text-outline block">{t("settings.syncTab.offsetLabel")}</span>
                        <p className="text-2xl font-mono font-bold text-on-surface mt-2">
                          {status ? `${status.lastByteOffset.toLocaleString()} Bytes` : "-"}
                        </p>
                        <span className="text-[10px] text-on-surface-variant block mt-1">
                          {language === "vi" ? "Đảm bảo việc đọc log tuần tự, không bị trùng lặp." : "Ensures sequential log reading without duplicates."}
                        </span>
                      </div>

                      <div className="rounded-xl border border-outline-variant/10 bg-surface-container-lowest p-5">
                        <span className="text-xs text-outline block">{vi ? "Cập nhật nguồn gần nhất" : "Latest source update"}</span>
                        <p className="text-lg font-mono font-bold text-on-surface mt-2">
                          {status ? formatTimestamp(status.updatedAt, language) : "-"}
                        </p>
                        <span className="text-[10px] text-on-surface-variant block mt-1">{local ? (language === "vi" ? "Các thay đổi chỉ áp dụng trong tab này." : "Changes apply to this tab only.") : (vi ? "Thời gian này bao gồm cả thay đổi cấu hình." : "Includes configuration changes.")}</span>
                      </div>
                    </div>

                    {syncError && (
                      <div className="rounded-xl border border-error/20 bg-error/10 p-4 text-xs text-error flex items-start gap-2">
                        <WarningOutlined className="mt-0.5" />
                        <span>{syncError}</span>
                      </div>
                    )}

                    {syncSuccess && (
                      <div className="rounded-xl border border-green-500/20 bg-green-500/10 p-4 text-xs text-green-400 flex items-start gap-2">
                        <CheckCircleOutlined className="mt-0.5" />
                        <span>{local ? (language === "vi" ? "Đã làm mới dữ liệu trong tab." : "Local data refreshed.") : (vi ? "Máy chủ đã kiểm tra nguồn log." : "The server checked the log source.")}</span>
                      </div>
                    )}

                    <div className="flex gap-4">
                      <button
                        onClick={handleSync}
                        disabled={syncing || loadingStream || !status || (!local && !sourceReady)}
                        className="rounded-xl bg-primary py-3 px-6 text-sm font-bold text-on-primary-container hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer flex items-center gap-2"
                      >
                        {syncing ? (
                          <>
                            <SyncOutlined className="animate-spin" /> {t("settings.syncTab.syncing")}
                          </>
                        ) : (
                          <>
                            <SyncOutlined /> {local ? (vi ? "Làm mới" : "Refresh") : t("settings.syncTab.syncButton")}
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* System specifications */}
                  <div className="rounded-2xl border border-outline-variant/15 bg-surface-container-low p-6">
                    <h4 className="text-xs uppercase tracking-wider text-outline mb-4 font-bold flex items-center gap-2">
                      <InfoCircleOutlined className="text-primary" /> {t("settings.syncTab.infoTitle")}
                    </h4>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                      <div>
                        <span className="text-on-surface-variant/70 block">Database</span>
                        <span className="font-mono text-on-surface font-bold block mt-1">{local ? "sessionStorage" : "MySQL / TiDB"}</span>
                      </div>
                      <div>
                        <span className="text-on-surface-variant/70 block">Backend Server</span>
                        <span className="font-mono text-on-surface font-bold block mt-1">NestJS v11</span>
                      </div>
                      <div>
                        <span className="text-on-surface-variant/70 block">AI Backend</span>
                        <span className="font-mono text-on-surface font-bold block mt-1">Flask / Python 3</span>
                      </div>
                      <div>
                        <span className="text-on-surface-variant/70 block">Frontend</span>
                        <span className="font-mono text-on-surface font-bold block mt-1">Next.js v16 (App)</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>

      {/* Persistent Sidebar */}

    </div>
  );
}
