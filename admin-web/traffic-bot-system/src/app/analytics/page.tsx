"use client";

import {
  CloudUploadOutlined,
  CodeOutlined,
  FileTextOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { useRouter } from "next/navigation";
import { ChangeEvent, DragEvent, useRef, useState } from "react";
import { useLanguage } from "@/context/LanguageContext";

export default function AnalyticsPage() {
  const [logText, setLogText] = useState("");
  const [feedback, setFeedback] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const { t, language } = useLanguage();

  const nonEmptyLines = logText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean).length;

  const loadLogText = (text: string, source: "paste" | "file" | "drop") => {
    setLogText(text);

    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean).length;

    if (!lines) {
      setFeedback(language === 'vi' ? "Không phát hiện dòng log hợp lệ nào." : "No valid log lines were detected.");
      return;
    }

    const sourceLabel = source === "file" ? (language === 'vi' ? "tệp" : "file") : source === "drop" ? (language === 'vi' ? "thao tác kéo thả" : "drop") : (language === 'vi' ? "bộ nhớ tạm" : "clipboard");
    setFeedback(language === 'vi' ? `Đã tải ${lines} dòng log từ ${sourceLabel}.` : `Loaded ${lines} log lines from ${sourceLabel}.`);
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);

    const droppedFile = event.dataTransfer.files?.[0];
    if (droppedFile) {
      const fileContent = await droppedFile.text();
      loadLogText(fileContent, "drop");
      return;
    }

    const droppedText = event.dataTransfer.getData("text");
    if (droppedText) {
      loadLogText(droppedText, "drop");
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const selectedFile = event.target.files?.[0];
    if (!selectedFile) {
      return;
    }

    const fileContent = await selectedFile.text();
    loadLogText(fileContent, "file");
    event.target.value = "";
  };

  const handleAnalyzeLogs = () => {
    const normalizedText = logText.trim();
    if (!normalizedText) {
      setFeedback(t('analytics.feedbackPaste'));
      return;
    }

    if (new Blob([normalizedText]).size > 1024 * 1024 || new Blob([JSON.stringify({ logText: normalizedText })]).size > 2 * 1024 * 1024) {
      setFeedback(language === "vi" ? "Vui lòng chia nhỏ log. Tối đa 1 MiB log mỗi lần." : "Split the input into smaller batches. Up to 1 MiB of logs per batch.");
      return;
    }
    try {
      sessionStorage.setItem("log-curator:raw-access-log", normalizedText);
    } catch {
      setFeedback(language === "vi" ? "Không thể lưu tạm log. Hãy kiểm tra bộ nhớ trình duyệt." : "Unable to prepare the log. Check browser storage settings.");
      return;
    }
    setFeedback(language === 'vi' ? `Đang phân tích ${nonEmptyLines} dòng log...` : `Analyzing ${nonEmptyLines} log lines...`);
    router.push("/analysis/result");
  };

  return (
    <div className="min-h-screen flex bg-surface text-on-surface selection:bg-primary/30 selection:text-primary">
      <div className="flex flex-1 flex-col overflow-x-hidden">
        {/* Top Navigation Bar */}

        <main className="flex-grow">
          {/* Hero Section */}
          <section className="pt-20 pb-12 px-6 text-center">
            <div className="max-w-4xl mx-auto">
              <div className="flex justify-center mb-8">
                <div className="w-12 h-12 bg-surface-container-high rounded-lg flex items-center justify-center border border-outline">
                  <CodeOutlined className="text-primary text-2xl" />
                </div>
              </div>
              <h1 className="text-5xl md:text-6xl font-bold tracking-tight mb-4">{t('analytics.title')}</h1>
              <p className="text-xl text-on-surface-variant mb-10 max-w-2xl mx-auto leading-relaxed">
                {t('analytics.desc')}
              </p>
            </div>
          </section>

          {/* Main Interaction Area */}
          <section className="px-6 pb-24">
            <div className="max-w-4xl mx-auto">
              {/* Drop Zone */}
              <div
                className={`relative dashed-border rounded-xl min-h-80 p-6 transition-colors ${
                  isDragging ? "bg-primary/10 border-primary/40" : "hover:bg-surface-container/30"
                }`}
                onDragEnter={() => setIsDragging(true)}
                onDragLeave={() => setIsDragging(false)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={handleDrop}
              >
                <div className="mb-4 text-center">
                  <CloudUploadOutlined className="text-5xl text-on-surface-variant mb-4" />
                  <h3 className="text-xl font-semibold mb-1">{t('analytics.pasteLabel')}</h3>
                  <p className="text-on-surface-variant">{t('analytics.dragLabel')}</p>
                </div>

                <textarea
                  className="h-48 w-full resize-y rounded-xl border border-outline/60 bg-surface-container-low p-4 font-mono text-sm text-on-surface placeholder:text-[#8b919f] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/25"
                  onChange={(event) => {
                    setLogText(event.target.value);
                    if (feedback) {
                      setFeedback("");
                    }
                  }}
                  onPaste={(event) => {
                    const pastedText = event.clipboardData.getData("text");
                    if (!pastedText) {
                      return;
                    }

                    const currentSelection = event.currentTarget;
                    const start = currentSelection.selectionStart;
                    const end = currentSelection.selectionEnd;
                    const nextText = `${logText.slice(0, start)}${pastedText}${logText.slice(end)}`;
                    loadLogText(nextText, "paste");
                    event.preventDefault();
                  }}
                  placeholder='203.0.113.1 - - [24/Apr/2026:10:12:45 +0000] "GET / HTTP/1.1" 200 1234 "-" "Mozilla/5.0"'
                  spellCheck={false}
                  value={logText}
                />

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-on-surface-variant">
                  <span>{nonEmptyLines} {t('analytics.linesDetected')}</span>
                  <button
                    className="rounded-md border border-outline/40 px-3 py-1 text-on-surface transition-colors hover:bg-surface-container-high"
                    onClick={() => {
                      setLogText("");
                      setFeedback("");
                    }}
                    type="button"
                  >
                    {t('analytics.clear')}
                  </button>
                </div>
                {feedback ? <p className="mt-3 text-sm text-primary">{feedback}</p> : null}
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-6">
                <button
                  className="flex items-center justify-center gap-2 bg-[#2F80ED] hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-50 text-white font-semibold py-3 px-6 rounded-lg transition-colors cursor-pointer"
                  disabled={!logText.trim()}
                  onClick={handleAnalyzeLogs}
                  type="button"
                >
                  <FileTextOutlined className="text-xl" />
                  {t('analytics.analyze')}
                </button>
                <button
                  className="flex items-center justify-center gap-2 bg-surface-container-high hover:bg-surface-container-high/80 border border-outline text-on-surface font-semibold py-3 px-6 rounded-lg transition-colors cursor-pointer"
                  onClick={() => fileInputRef.current?.click()}
                  type="button"
                >
                  <UploadOutlined className="text-xl" />
                  {t('analytics.upload')}
                </button>
                <a
                  className="flex items-center justify-center gap-2 bg-surface-container-high hover:bg-surface-container-high/80 border border-outline text-on-surface font-semibold py-3 px-6 rounded-lg transition-colors cursor-pointer text-center"
                  href="/demo"
                >
                  {t('analytics.demo')}
                </a>
              </div>

              <input
                accept=".log,.txt,text/plain"
                className="hidden"
                onChange={handleFileChange}
                ref={fileInputRef}
                type="file"
              />

              {/* Supported Formats Card */}
              <div className="mt-8 bg-surface-container border border-outline rounded-lg p-6">
                <h4 className="text-sm font-bold uppercase tracking-wider text-on-surface-variant mb-3">{t('analytics.supported')}</h4>
                <div className="bg-surface-container-low p-4 rounded border border-outline/50 font-mono text-xs text-on-surface-variant mb-3 overflow-x-auto whitespace-nowrap">
                  192.168.1.1 - - [08/Mar/2026:10:00:00 +0000] &quot;GET /path HTTP/1.1&quot; 200 1234 &quot;referrer&quot; &quot;user-agent&quot;
                </div>
                <p className="text-xs text-on-surface-variant">
                  {t('analytics.privacy')}
                </p>
              </div>

            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
