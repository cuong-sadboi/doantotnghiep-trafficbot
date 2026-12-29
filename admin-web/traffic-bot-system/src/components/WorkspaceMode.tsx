"use client";

import { createContext, useContext, useState } from "react";
import { UploadOutlined, ReloadOutlined } from "@ant-design/icons";
import { useLanguage } from "@/context/LanguageContext";
import { authorizedFetch } from "@/lib/auth-client";
import { localFetch, getLocalSource, importLocalLogs, resetLocalWorkspace } from "@/lib/local-workspace";

export const WorkspaceMode = createContext<"local" | "server">("local");

export function useWorkspaceApi() {
  const local = useContext(WorkspaceMode) === "local";
  return { local, request: local ? localFetch : authorizedFetch };
}

export function LocalToolbar({ onRefresh }: { onRefresh: () => void }) {
  const vi = useLanguage().language === "vi";
  const [message, setMessage] = useState("");
  const file = getLocalSource() === "file";
  async function load(input: HTMLInputElement) {
    const selected = input.files?.[0];
    input.value = "";
    if (!selected) return;
    try {
      if (selected.size > 1048576) throw Error();
      const count = importLocalLogs(await selected.text());
      if (!count) {
        setMessage(vi ? "Không tìm thấy dòng Nginx Combined hợp lệ." : "No valid Nginx Combined lines found.");
        return;
      }
      setMessage(vi ? `Đã đọc ${count} yêu cầu.` : `Loaded ${count} requests.`);
      onRefresh();
    } catch {
      setMessage(vi ? "Không thể lưu. Giới hạn 1 MiB, 10.000 dòng và dung lượng tab." : "Could not load. Check tab storage and limits of 1 MiB and 10,000 lines.");
    }
  }
  return <aside className="flex flex-wrap items-center justify-between gap-3 border-b border-primary/20 bg-primary/5 px-6 py-3 text-sm">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <strong className="text-primary">{file ? (vi ? "Log từ tệp" : "Imported logs") : (vi ? "Dữ liệu mẫu" : "Sample traffic")}</strong>
      <span>{vi ? "Log và quy tắc chỉ áp dụng trong tab này. Đăng nhập quản trị để kết nối máy chủ." : "Logs and rules stay in this tab. Sign in as an admin to manage the server."}</span>
      <span role="status" className="text-primary">{message}</span>
    </div>
    <div className="flex flex-wrap gap-4 text-primary">
      <label className="cursor-pointer font-semibold focus-within:underline"><UploadOutlined /> {vi ? "Nạp tệp log" : "Load log file"}
        <input type="file" className="sr-only" accept=".log,.txt,text/plain" onChange={e => void load(e.currentTarget)} />
      </label>
      <button type="button" onClick={() => {
        if (window.confirm(vi ? "Xóa log và quy tắc trong tab để trở về dữ liệu mẫu?" : "Clear this tab’s logs and rules and restore sample traffic?")) {
          resetLocalWorkspace(); setMessage(""); onRefresh();
        }
      }}><ReloadOutlined /> {vi ? "Đặt lại" : "Reset"}</button>
    </div>
  </aside>;
}
