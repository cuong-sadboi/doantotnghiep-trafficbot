'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CloseOutlined, KeyOutlined, LogoutOutlined, MenuFoldOutlined, MenuUnfoldOutlined,
  SafetyCertificateOutlined, SettingOutlined, UserOutlined,
} from '@ant-design/icons';
import {
  authorizedFetch, clearAccessToken, getDashboard, getAccessToken,
  type AuthUser, type DashboardResponse,
} from '@/lib/auth-client';
import { useLanguage } from '@/context/LanguageContext';

const card = 'rounded-2xl border border-outline-variant/15 bg-surface-container-low p-4';
const action = 'flex w-full items-center justify-center gap-2 rounded-xl border border-outline/25 bg-surface-container-low py-3 text-sm font-bold text-primary hover:bg-surface-container-high';
const input = 'mt-2 w-full rounded-xl border border-outline/30 bg-surface-container-low px-4 py-2.5 font-mono text-sm focus:border-primary focus:outline-none';

function StreamDialog({ dismiss }: { dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const tokenInput = useRef<HTMLInputElement>(null);
  function clearToken() {
    if (tokenInput.current) tokenInput.current.value = '';
  }
  const { language, t } = useLanguage();
  const vi = language === 'vi';
  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const saving = state === 'saving';
  const done = state === 'done';

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || done) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const apiToken = String(values.get('apiToken')).trim();
    if (!apiToken) {
      setState('error');
      return;
    }
    setState('saving');
    try {
      const response = await authorizedFetch('/streams/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceKey: String(values.get('sourceKey')).trim() || undefined,
          sourceUrl: String(values.get('sourceUrl')).trim(),
          apiToken,
        }),
      });
      if (!response.ok || !(await response.json()).success) throw new Error();
      window.dispatchEvent(new Event('stream-config-changed'));
      form.reset();
      setState('done');
    } catch {
      setState('error');
    }
  }

  return (
    <dialog ref={dialog} onClose={dismiss} aria-labelledby="stream-dialog-title"
      onCancel={e => { if (saving) e.preventDefault(); }}
      className="m-auto w-full max-w-md rounded-2xl border border-outline-variant/20 bg-surface p-6 text-on-surface shadow-2xl backdrop:bg-black/70">
      <div className="mb-6 flex items-center justify-between">
        <h3 id="stream-dialog-title" className="flex items-center gap-2 text-lg font-bold text-primary">
          <KeyOutlined /> {t('sidebar.configureStream')}
        </h3>
        <button disabled={saving} onClick={dismiss} aria-label={vi ? 'Đóng' : 'Close'}><CloseOutlined /></button>
      </div>
      {done ? <div className="space-y-4">
        <p role="status">{vi ? 'Đã lưu cấu hình trên máy chủ. Kiểm tra nguồn ở mục Đồng bộ trong Cài đặt.' : 'Server settings saved. Check the source under Sync in Settings.'}</p>
        <Link href="/streams" onClick={dismiss} className={action}>{t('navbar.streams')}</Link>
      </div> : <form onSubmit={submit} autoComplete="off" className="space-y-4 text-sm">
        <p className="text-xs text-on-surface-variant">{vi
          ? 'Nguồn trên máy chủ. Nhập URL HTTPS của tệp trong /var/log/ trên PythonAnywhere và token mới cho nguồn này.'
          : 'Server source. Enter a PythonAnywhere HTTPS log URL under /var/log/ and a new token for this source.'}</p>
        <label className="block">{t('settings.streamForm.sourceKey')}
          <input className={input} name="sourceKey" onChange={clearToken} maxLength={64} placeholder="pythonanywhere" />
        </label>
        <label className="block">{t('settings.streamForm.sourceUrl')}
          <input className={input} name="sourceUrl" onChange={clearToken} type="url" required maxLength={2048}
            placeholder="https://www.pythonanywhere.com/user/username/files/var/log/username.pythonanywhere.com.access.log" />
        </label>
        <label className="block">{t('settings.streamForm.apiToken')} *
          <input className={input} name="apiToken" ref={tokenInput} type="password" required maxLength={256} autoComplete="new-password" />
        </label>
        <p className="text-xs text-on-surface-variant">{vi
          ? 'Token nhập ở đây chỉ có hiệu lực đến khi máy chủ khởi động lại.'
          : 'This token override lasts until the server restarts.'}</p>
        {state === 'error' && <p role="alert" className="text-error">{vi
          ? 'Chưa lưu được. Kiểm tra nguồn log, URL và token rồi thử lại.'
          : 'Unable to save. Check the source key, URL and token and try again.'}</p>}
        <div className="flex gap-3">
          <button type="button" className={action} disabled={saving} onClick={dismiss}>{vi ? 'Hủy' : 'Cancel'}</button>
          <button type="submit" disabled={saving} className="w-full rounded-xl bg-primary px-3 font-bold text-on-primary disabled:opacity-50">
            {t(saving ? 'settings.streamForm.submitActive' : 'settings.streamForm.submit')}
          </button>
        </div>
      </form>}
    </dialog>
  );
}

export default function DashboardSidebar({ user }: { user?: AuthUser | null }) {
  const drawer = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const { language, t } = useLanguage();
  const vi = language === 'vi';
  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState(false);
  const [widgets, setWidgets] = useState<DashboardResponse['widgets'] | null>();

  useEffect(() => {
    const toggle = () => setOpen(value => !value);
    window.addEventListener('toggle-dashboard', toggle);
    return () => window.removeEventListener('toggle-dashboard', toggle);
  }, []);

  useEffect(() => {
    if (!open) return;
    const viewport = window.matchMedia('(min-width: 80rem)');
    const closeOnResize = () => setOpen(false);
    if (!viewport.matches) drawer.current?.showModal();
    viewport.addEventListener('change', closeOnResize);
    const token = getAccessToken();
    let active = true;
    if (token && user) {
      void getDashboard(token).then(
        data => { if (active) setWidgets(data.widgets); },
        () => { if (active) setWidgets(null); },
      );
    }
    return () => {
      active = false;
      viewport.removeEventListener('change', closeOnResize);
    };
  }, [open, user]);

  const close = () => setOpen(false);
  const panel = <>
    <div className="flex items-center justify-between">
      <h2 className="text-xl font-bold tracking-tight">{t('navbar.dashboard')}</h2>
      <button className="p-2 hover:text-error" title={t('navbar.logout')} aria-label={t('navbar.logout')}
        onClick={() => { close(); clearAccessToken(); router.replace('/'); }}><LogoutOutlined /></button>
      <button className="p-2 xl:hidden" onClick={close} aria-label={vi ? 'Đóng' : 'Close'}><CloseOutlined /></button>
    </div>
    {user ? <>
      <div className={card + ' flex items-center gap-4'}>
        {user.avatar?.startsWith('https://') ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={user.avatar} referrerPolicy="no-referrer" alt="" className="h-12 w-12 rounded-full object-cover" />
        ) : <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-primary/20 text-primary"><UserOutlined /></span>}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{user.name}</p>
          <p className="truncate text-xs text-on-surface-variant" title={user.email}>{user.email}</p>
          {widgets && <>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-container-high">
              <div style={{ width: widgets.profileCompletion + '%' }} className="h-full bg-primary" />
            </div>
            <p className="mt-1 text-xs text-on-surface-variant">{vi ? 'Hồ sơ' : 'Profile'} · {widgets.profileCompletion}%</p>
          </>}
        </div>
      </div>
      {widgets === null && <p className="text-xs text-error">{t('sidebar.failed')}</p>}
      <div className="grid grid-cols-2 gap-3">
        <div className={card}>
          <p className="text-xs uppercase tracking-wide text-primary">{t('sidebar.daysActive')}</p>
          <p className="mt-2 text-2xl font-bold">{widgets?.accountAgeDays ?? '—'}</p>
        </div>
        <div className={card}>
          <p className="text-xs uppercase tracking-wide text-primary">{t('sidebar.provider')}</p>
          <p className="mt-2 text-2xl font-bold capitalize">{user.provider}</p>
        </div>
      </div>
      <div className={card + ' text-sm'}>
        <h3 className="mb-3 font-semibold">{t('sidebar.accountInfo')}</h3>
        <dl className="space-y-3 text-on-surface-variant">
          <div className="flex justify-between"><dt>{t('sidebar.age')}</dt><dd>{user.age || '—'}</dd></div>
          <div className="flex justify-between"><dt>{t('sidebar.status')}</dt><dd className="text-primary">
            {user.isActive ? (vi ? 'Hoạt động' : 'Active') : (vi ? 'Tạm dừng' : 'Inactive')}
          </dd></div>
          <div className="flex justify-between"><dt>{t('sidebar.createdDate')}</dt><dd>
            {user.createdAt ? new Date(user.createdAt).toLocaleDateString(vi ? 'vi-VN' : 'en-US') : '—'}
          </dd></div>
          <div className="flex justify-between"><dt>{vi ? 'Vai trò' : 'Role'}</dt><dd className="capitalize">{user.role}</dd></div>
        </dl>
        <details className="mt-3"><summary className="cursor-pointer text-xs">{vi ? 'Mã tài khoản' : 'Account ID'}</summary>
          <code className="select-all break-all text-xs">{user.id}</code></details>
      </div>
      {user.role === 'admin'
        ? <button className={action} onClick={() => { close(); setConfig(true); }}><SettingOutlined /> {t('sidebar.configureStream')}</button>
        : <Link href="/settings" className={action} onClick={close}><SettingOutlined /> {t('sidebar.configureStream')}</Link>}
      <Link href="/firewall" className={action} onClick={close}><SafetyCertificateOutlined /> {vi ? 'Quản lý Firewall' : 'Firewall Settings'}</Link>
      <Link href="/analytics" onClick={close} className="block rounded-xl bg-primary py-3 text-center text-sm font-bold text-on-primary">
        {t('sidebar.goToAnalytics')}
      </Link>
    </> : <p role="status">{t(user === null ? 'sidebar.failed' : 'sidebar.loading')}</p>}
  </>;

  return <>
    <aside aria-label={t('sidebar.accountInfo')} className="sticky top-0 z-30 hidden h-dvh shrink-0 self-start xl:block">
      <button aria-expanded={open} aria-label={t('sidebar.accountInfo')} onClick={() => setOpen(value => !value)}
        className="absolute -left-12 top-24 grid h-12 w-12 place-items-center rounded-l-xl border border-r-0 border-outline-variant/20 bg-surface-container-lowest/90 text-xl shadow-lg backdrop-blur-md hover:text-primary">
        {open ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
      </button>
      {open && <div className="h-full w-80 space-y-5 overflow-y-auto border-l border-outline-variant/15 bg-surface-container-lowest/50 p-6">{panel}</div>}
    </aside>
    {open && <dialog ref={drawer} aria-label={t('sidebar.accountInfo')} onClose={close}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
      className="m-0 h-dvh max-h-none w-80 bg-surface text-on-surface backdrop:bg-black/50">
      <div className="min-h-full space-y-5 p-6">{panel}</div>
    </dialog>}
    {config && user?.role === 'admin' && <StreamDialog dismiss={() => setConfig(false)} />}
  </>;
}
