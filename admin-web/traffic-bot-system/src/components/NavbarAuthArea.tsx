'use client';

import Link from 'next/link';
import ThemeToggle from './ThemeToggle';
import { useLanguage } from '@/context/LanguageContext';

export default function NavbarAuthArea({ hasToken }: { hasToken: boolean | undefined }) {
  const { language, setLanguage, t } = useLanguage();

  if (hasToken === undefined) {
    return <div className="h-8 w-8" />;
  }

  const LanguageSwitcher = (
    <button
      onClick={() => setLanguage(language === "vi" ? "en" : "vi")}
      className="flex h-8 items-center justify-center rounded-lg border border-outline-variant/30 bg-surface-container-high px-2.5 text-xs font-mono font-bold tracking-tight text-on-surface hover:border-primary/50 transition cursor-pointer"
      title={language === "vi" ? "Switch to English" : "Chuyển sang Tiếng Việt"}
    >
      {language === "vi" ? "VI" : "EN"}
    </button>
  );

  if (hasToken) {
    return (
      <div className="flex items-center gap-1 sm:gap-3">
        <ThemeToggle />
        {LanguageSwitcher}
        <button
          onClick={() => window.dispatchEvent(new CustomEvent('toggle-dashboard'))}
          className="h-8 w-8 overflow-hidden rounded-full border border-outline-variant/30 bg-surface-container-high transition hover:ring-2 hover:ring-primary/50 cursor-pointer"
          title={t("sidebar.accountInfo")} aria-label={t("sidebar.accountInfo")}
        >
          <span className="font-mono font-semibold text-primary">@</span>
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1 sm:gap-3">
      <ThemeToggle />
      {LanguageSwitcher}
      <Link
        className="rounded-xl border border-primary/40 px-2 py-1.5 text-xs sm:px-3 sm:text-sm font-semibold text-primary transition hover:bg-primary/10"
        href="/login"
      >
        {t('navbar.login')}
      </Link>
      <Link
        className="rounded-xl bg-primary px-2 py-1.5 text-xs sm:px-3 sm:text-sm font-semibold text-on-primary-container transition hover:brightness-110"
        href="/register"
      >
        {t('navbar.register')}
      </Link>
    </div>
  );
}
