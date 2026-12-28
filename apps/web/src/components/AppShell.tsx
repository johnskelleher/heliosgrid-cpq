import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import * as Switch from '@radix-ui/react-switch';
import clsx from 'clsx';
import { Eye, Moon, Plus, ShieldCheck, Sun, X } from 'lucide-react';
import { api, useSession, type Role } from '../lib/api';
import { toast, useUi } from '../state/ui';

const ROLES: { id: Role; label: string; hint: string }[] = [
  { id: 'admin', label: 'Admin', hint: 'Edit rules, Excel import, backups' },
  { id: 'manager', label: 'Manager', hint: 'See margins & approve below-floor quotes' },
  { id: 'sales', label: 'Sales', hint: 'Costs & margins redacted by server' },
];

export function BrandLogo() {
  return (
    <svg viewBox="0 0 32 32" className="size-7 shrink-0" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#0f172a" />
      <rect x="6" y="7" width="8.5" height="7.5" rx="1.2" fill="#f59e0b" />
      <rect x="17.5" y="7" width="8.5" height="7.5" rx="1.2" fill="#fbbf24" opacity=".82" />
      <rect x="6" y="17.5" width="8.5" height="7.5" rx="1.2" fill="#38bdf8" opacity=".85" />
      <rect x="17.5" y="17.5" width="8.5" height="7.5" rx="1.2" fill="#f59e0b" />
    </svg>
  );
}

export function AppShell() {
  const { pathname } = useLocation();
  const qc = useQueryClient();
  const session = useSession();
  const role = useUi(s => s.role);
  const setRole = useUi(s => s.setRole);
  const theme = useUi(s => s.theme);
  const setTheme = useUi(s => s.setTheme);
  const customerView = useUi(s => s.customerView);
  const setCustomerView = useUi(s => s.setCustomerView);
  const toasts = useUi(s => s.toasts);
  const dismissToast = useUi(s => s.dismissToast);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (session.data?.user?.role && session.data.user.role !== role) {
      setRole(session.data.user.role);
    }
  }, [session.data?.user?.role, role, setRole]);

  const switchRole = async (next: Role) => {
    if (next === role) return;
    try {
      const updated = await api.setDemoRole(next);
      if (next === 'sales' && (pathname.startsWith('/rules') || pathname.startsWith('/crm'))) {
        window.location.assign('/quotes');
        return;
      }
      setRole(next);
      qc.setQueryData(['session'], updated);
      await qc.invalidateQueries({ predicate: q => q.queryKey[0] !== 'session' });
      toast(
        next === 'sales'
          ? 'Switched to Sales role — server now redacts all wholesale costs & margins.'
          : next === 'manager'
            ? 'Switched to Manager role — margins visible, below-floor approval unlocked.'
            : 'Switched to Admin role — full pricing rules & Excel import access.',
      );
    } catch (err) {
      toast((err as Error).message);
    }
  };

  const [loginError, setLoginError] = useState('');
  if (!session.data) return <p className="p-6">{session.isError ? 'Unable to connect to the API.' : 'Loading…'}</p>;
  if (!session.data.authenticated) return (
    <form className="mx-auto mt-20 max-w-sm space-y-4 p-6" onSubmit={async e => {
      e.preventDefault();
      const password = new FormData(e.currentTarget).get('password');
      e.currentTarget.reset();
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
        });
        if (res.ok) window.location.reload();
        else setLoginError(res.status === 429 ? 'Try again in 15 minutes.' : 'Sign in failed.');
      } catch { setLoginError('Server unavailable.'); }
    }}>
      <h1>HeliosGrid · Sign in</h1>
      <input name="password" required type="password" autoComplete="current-password" aria-label="Password" />
      <button className="btn btn-accent">Sign in</button>
      <p role="alert">{loginError}</p>
    </form>
  );
  if (session.data.user && session.data.user.role !== role) return null;
  const navLinks = [
    { to: '/quotes', label: 'Quotes', active: pathname === '/quotes' || (pathname.startsWith('/quotes/') && pathname !== '/quotes/new') },
    ...(role !== 'sales' ? [{ to: '/rules', label: 'Pricing Rules', active: pathname.startsWith('/rules') }] : []),
    ...(role !== 'sales' ? [{ to: '/crm', label: 'CRM Log', active: pathname.startsWith('/crm') }] : []),
  ];

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 border-b border-[var(--c-line)] bg-[color-mix(in_srgb,var(--c-panel)_88%,transparent)] backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
          <NavLink to="/quotes" className="flex items-center gap-2.5 shrink-0">
            <BrandLogo />
            <div className="hidden sm:block leading-tight">
              <span className="block text-[13.5px] font-bold tracking-tight">HeliosGrid</span>
              <span className="block text-[10px] font-semibold uppercase tracking-widest text-[var(--c-ink-3)]">
                Solar CPQ
              </span>
            </div>
          </NavLink>

          <nav className="flex items-center gap-1 ml-2">
            {navLinks.map(l => (
              <Link
                key={l.to}
                to={l.to}
                className={clsx(
                  'rounded-lg px-3 py-1.5 text-[13.5px] font-medium transition',
                  l.active
                    ? 'bg-[var(--c-panel-2)] text-[var(--c-ink)]'
                    : 'text-[var(--c-ink-3)] hover:text-[var(--c-ink)]',
                )}
              >
                {l.label}
              </Link>
            ))}
          </nav>

          <div className="flex-1" />

          {!session.data.demoMode && <button className="btn-ghost" onClick={async () => {
            await fetch('/api/auth/logout', { method: 'POST' });
            window.location.reload();
          }}>Sign out</button>}
          {session.data.demoMode && <span className="eyebrow">Offline demo</span>}
          {session.data?.demoMode !== false && (
            <div
              className="hidden md:flex items-center gap-1 rounded-xl border border-[var(--c-line)] bg-[var(--c-panel-2)] p-1"
              title="Live server-enforced RBAC demo switcher"
            >
              <ShieldCheck className="ml-1.5 size-3.5 text-[var(--c-accent)]" />
              {ROLES.map(r => (
                <button
                  key={r.id}
                  type="button"
                  title={r.hint}
                  onClick={() => void switchRole(r.id)}
                  className={clsx(
                    'rounded-lg px-2.5 py-1 text-[12px] font-semibold transition cursor-pointer',
                    role === r.id
                      ? 'bg-[var(--c-panel)] text-[var(--c-ink)] shadow-xs'
                      : 'text-[var(--c-ink-3)] hover:text-[var(--c-ink)]',
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}

          {role !== 'sales' && (
            <label className="hidden lg:flex items-center gap-2 text-[12.5px] text-[var(--c-ink-2)] cursor-pointer select-none">
              <Eye className="size-3.5 text-[var(--c-ink-3)]" />
              <span>Client View</span>
              <Switch.Root
                checked={customerView}
                onCheckedChange={setCustomerView}
                className="relative h-5 w-9 rounded-full bg-[var(--c-line-2)] transition data-[state=checked]:bg-[var(--c-accent)] cursor-pointer"
              >
                <Switch.Thumb className="block size-4 translate-x-0.5 rounded-full bg-white shadow transition data-[state=checked]:translate-x-[18px]" />
              </Switch.Root>
            </label>
          )}

          <button
            type="button"
            aria-label="Toggle theme"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            className="btn-ghost px-2.5"
          >
            {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>

          <Link to="/quotes/new" className="btn btn-accent">
            <Plus className="size-4" />
            <span className="hidden sm:inline">New Quote</span>
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-7 sm:px-6">
        <Outlet />
      </main>

      {/* Toasts */}
      <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-md">
        {toasts.map(t => (
          <div
            key={t.id}
            className="flex items-center gap-3 rounded-xl border border-[var(--c-line-2)] bg-[var(--c-ink)] px-4 py-3 text-[13px] font-medium text-[var(--c-bg)] shadow-lg"
          >
            <span className="flex-1">{t.text}</span>
            <button type="button" onClick={() => dismissToast(t.id)} className="opacity-70 hover:opacity-100 cursor-pointer">
              <X className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
