"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { getAccessToken, me, type AuthUser } from "@/lib/auth-client";
import { useLanguage } from "@/context/LanguageContext";
import DashboardSidebar from "./DashboardSidebar";
import NavbarAuthArea from "./NavbarAuthArea";

const adminRoutes = ["/streams", "/incidents", "/firewall", "/settings"];
const publicRoutes = ["/", "/demo", "/analysis/demo"];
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
  const links = ["/demo", "/analytics", ...(admin ? adminRoutes : [])];
  const isPublic = publicRoutes.includes(path);
  const loading = token === undefined || (token && user === undefined);
  const permitted = isPublic || (user && (admin || ["/analytics", "/analysis/result", "/analysis-result"].includes(path)));
  return <>
    <header className="sticky top-0 z-40 border-b border-outline-variant/40 bg-background/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-5 px-4 py-3 sm:px-6 lg:flex-nowrap">
        <Link href="/" className="flex items-center gap-2 text-base font-bold tracking-tight sm:text-xl">
          <span aria-hidden className="hidden rounded-lg bg-primary px-2 py-1 font-mono text-sm text-on-primary sm:block">&gt;_</span>
          Log Curator
        </Link>
        <nav className="order-last mt-2 flex w-full gap-5 overflow-x-auto text-sm lg:order-none lg:mt-0 lg:w-auto">
          {links.map(href => <Link key={href} href={href} aria-current={path === href ? "page" : undefined}
            className="shrink-0 border-b-2 border-transparent py-1 text-on-surface-variant hover:text-primary aria-[current=page]:border-primary aria-[current=page]:text-primary">
            {href === "/demo" ? "Demo" : t("navbar." + href.slice(1))}
          </Link>)}
        </nav>
        <NavbarAuthArea hasToken={token === undefined ? undefined : Boolean(token)} />
      </div>
    </header>
    {permitted ? <div key={isPublic ? "public" : user?.id}>{children}</div> :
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
    {token && <DashboardSidebar key={user?.id} user={user} />}
  </>;
}
