'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { clearAccessToken, getDashboard, getAccessToken, type AuthUser, type DashboardResponse } from '@/lib/auth-client';
import { useLanguage } from '@/context/LanguageContext';

export default function DashboardSidebar({ user }: { user?: AuthUser | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const { language, t } = useLanguage();
  const [widgets, setWidgets] = useState<DashboardResponse["widgets"]>();
  useEffect(() => {
    const open = () => {
      dialog.current?.showModal();
      const token = getAccessToken();
      if (token && user) void getDashboard(token).then(d => setWidgets(d.widgets)).catch(() => setWidgets(undefined));
    };
    window.addEventListener('toggle-dashboard', open);
    return () => window.removeEventListener('toggle-dashboard', open);
  }, [user]);

  return (
    <dialog ref={dialog} aria-label={t('sidebar.accountInfo')} className="ml-auto h-dvh max-h-none w-80 bg-surface p-6 text-on-surface backdrop:bg-black/50">
      <div className="mb-6 flex items-center justify-between">
        <h2 className="font-bold">{t('sidebar.accountInfo')}</h2>
        <button onClick={() => dialog.current?.close()} aria-label={language === 'vi' ? 'Đóng' : 'Close'} className="px-2 text-2xl">×</button>
      </div>
      {user && <>
        <div className="mb-6 rounded-xl bg-surface-container p-4 text-sm">
          <p className="truncate font-bold">{user.name}</p>
          <p className="truncate text-on-surface-variant">{user.email}</p>
          <p className="mt-3 font-mono text-primary">{user.role} · {user.provider}</p>
          {widgets && <p className="mt-2">{t('sidebar.daysActive')} · {widgets.accountAgeDays}</p>}
        </div>
        <nav className="grid gap-4 text-sm text-primary" onClick={() => dialog.current?.close()}>
          <Link href="/analytics">{t("sidebar.goToAnalytics")}</Link>
          {user.role === 'admin' && <>
            <Link href="/settings">{t("sidebar.configureStream")}</Link>
            <Link href="/firewall">{t("navbar.firewall")}</Link>
          </>}
        </nav>
      </>}
      <button className="mt-8 w-full rounded-lg bg-surface-container-high p-3 text-error" onClick={() => {
        clearAccessToken();
        router.replace('/');
      }}>{t('navbar.logout')}</button>
    </dialog>
  );
}
