"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { getAccessToken, me, type AuthUser } from "@/lib/auth-client";
import { useLanguage } from "@/context/LanguageContext";
import { BellOutlined, CodeOutlined, SearchOutlined } from "@ant-design/icons";
import { WorkspaceMode, LocalToolbar } from "./WorkspaceMode";
import DashboardSidebar from "./DashboardSidebar";
import NavbarAuthArea from "./NavbarAuthArea";

const adminRoutes = ["/streams", "/incidents", "/firewall", "/settings"];
const publicRoutes = ["/", "/demo", "/analysis/demo", "/analytics"];
function subscribe(update: () => void) {
  window.addEventListener("auth-change", update);
  window.addEventListener("storage", update);
  return () => {
    window.removeEventListener("auth-change", update);
    window.removeEventListener("storage", update);
  };
}

export function Workspace({ children }: { children: ReactNode }) {
  const path = usePathname().replace(/\/+$/, "") || "/";
  const { language, t } = useLanguage();
  const vi = language === "vi";
  const token = useSyncExternalStore(subscribe, getAccessToken, () => undefined);
  const [profile, setProfile] = useState<{ token: string; user: AuthUser | null }>();
  const [search, setSearch] = useState("");
  const [revision, setRevision] = useState(0);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!token) return;
    let current = true;
    void me(token).then(
      user => { if (current) setProfile({ token, user }); },
      () => { if (current) setProfile({ token, user: null }); },
    );
    return () => { current = false; };
  }, [token, attempt]);

  if (path === "/login" || path === "/register") return children;
  const user = token && profile?.token === token ? profile.user : undefined;
  const admin = user?.role === "admin";
  const links = ["/", "/analytics", ...adminRoutes, "/demo"];
  const label = (href: string) => href === "/" ? t("navbar.dashboard") : href === "/demo" ? "Demo" : t("navbar." + href.slice(1));
  const matches = links.filter(href => (label(href) + " " + href).toLowerCase().includes(search.trim().toLowerCase()));
  const isPublic = publicRoutes.includes(path);
  const managed = adminRoutes.includes(path);
  const loading = token === undefined || (token && user === undefined);
  const permitted = isPublic || (managed && !loading) ||
    (user && ["/analysis/result", "/analysis-result"].includes(path));
  return <div className="flex min-h-screen">
    <div className="min-w-0 flex-1">
    <header className="sticky top-0 z-40 border-b border-outline-variant/15 bg-background">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-3 font-medium tracking-tight sm:px-6 xl:min-h-16 xl:flex-nowrap">
        <Link href="/" className="shrink-0 text-sm font-bold tracking-tighter text-primary sm:text-xl">Log Curator</Link>
        <nav className="order-last mt-2 flex w-full gap-5 overflow-x-auto text-sm xl:order-none xl:mt-0 xl:w-auto xl:gap-4 2xl:gap-6">
          {links.map(href => <Link key={href} href={href} aria-current={path === href ? "page" : undefined}
            className="shrink-0 border-b-2 border-transparent py-1 text-on-surface-variant hover:text-primary aria-[current=page]:border-primary aria-[current=page]:text-primary">
            {label(href)}
          </Link>)}
        </nav>
        <div className="flex items-center gap-2">
          <div className="relative hidden 2xl:block">
            <SearchOutlined className="pointer-events-none absolute left-3 top-2.5 text-sm text-outline" />
            <input aria-label={t("navbar.search")} placeholder={t("navbar.search")} type="search" value={search}
              className="w-40 rounded-xl border border-outline-variant/40 bg-surface-container-lowest py-2 pl-9 pr-2 text-sm focus:border-primary"
              onChange={e => setSearch(e.target.value)} onKeyDown={e => {if (e.key === "Escape") setSearch("");}} />
            {search.trim() && <div className="absolute right-0 top-full mt-1 grid w-52 rounded-xl border border-outline-variant bg-surface p-2 text-sm shadow-lg">
              {matches.map(href => <Link key={href} href={href} className="rounded p-2 hover:bg-surface-container-high" onClick={() => setSearch("")}>{label(href)}</Link>)}
              {!matches.length && <span className="p-2">{vi ? "Không tìm thấy mục nào" : "No matches"}</span>}
            </div>}
          </div>
          <Link className="hidden p-2 text-on-surface-variant hover:text-primary md:block" href="/incidents" title={t("navbar.incidents")}><BellOutlined /></Link>
          <a className="hidden p-2 text-on-surface-variant hover:text-primary md:block" href="https://github.com/cuong-sadboi/doantotnghiep-trafficbot" title="GitHub"><CodeOutlined /></a>
          <NavbarAuthArea hasToken={token === undefined ? undefined : Boolean(token)} />
        </div>
      </div>
    </header>
    {permitted ? <WorkspaceMode.Provider value={admin ? "server" : "local"}>
      {managed && user === null && <div className="flex gap-4 px-6 py-2 text-sm text-error" role="alert">
        {vi ? "Chưa kết nối được máy chủ. Đang dùng dữ liệu trong tab." : "Server unavailable. Using tab data."}
        <button className="underline" onClick={() => setAttempt(n => n + 1)}>{vi ? "Thử lại" : "Retry"}</button>
      </div>}
      {managed && !admin && <LocalToolbar onRefresh={() => setRevision(n => n + 1)} />}
      <div key={isPublic ? "public" : (user?.id ?? "guest") + ":" + revision + ":" + admin}>{children}</div>
    </WorkspaceMode.Provider> :
      <main className="mx-auto max-w-xl px-6 py-24 text-center" role="status">
        <h1 className="text-2xl font-bold">
          {loading ? (vi ? "Đang xác minh phiên…" : "Checking session…")
            : user === null ? (vi ? "Chưa kết nối được máy chủ" : "Could not verify your account")
            : user ? (vi ? "Khu vực quản trị" : "Administrator access required")
            : (vi ? "Đăng nhập để tiếp tục" : "Sign in to continue")}
        </h1>
        {!loading && <div className="mt-6 space-y-6">
          <p className="text-on-surface-variant">{user ?
            (vi ? "Bạn có thể phân tích log của mình. Chỉ quản trị viên mới có quyền xem dữ liệu hệ thống." : "You can analyze your own logs. System traffic is available to administrators only.")
            : (vi ? "Bạn có thể xem bản demo bằng dữ liệu mẫu mà không cần tài khoản." : "Explore the sample dashboard without an account.")}</p>
          <div className="flex justify-center gap-5 text-primary">
            {user === null ? <button onClick={() => setAttempt(n => n + 1)}>{vi ? "Thử lại" : "Retry"}</button> :
              <Link href={user ? "/analytics" : "/login"}>{t(user ? "navbar.analytics" : "navbar.login")}</Link>}
            <Link href="/demo">{t("analytics.demo")}</Link>
          </div>
        </div>}
      </main>}
    </div>
    {token && <DashboardSidebar key={user?.id} user={user} />}
  </div>;
}
