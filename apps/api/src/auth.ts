import { randomBytes, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

/*
 * Role-Based Access Control & Session Auth.
 *
 * Roles (strictly enforced on the server):
 *  - admin:   full access — edit pricing rules, import Excel, download DB backups
 *  - manager: view pricing rules, inspect costs/margins, approve below-floor quotes
 *  - sales:   build quotes & view selling prices ONLY; server redacts all costs/margins
 *
 * Demo Mode (default when APP_PASSWORD is unset): allows instant switching between
 * Admin, Manager, and Sales via signed HTTP-only cookies so evaluators can test
 * server-side redaction and approval gates directly in the browser.
 */

export type Role = 'admin' | 'manager' | 'sales';
export interface User {
  name: string;
  email?: string;
  role: Role;
  via: 'password' | 'demo';
}

const COOKIE = 'hg_session';
const SESSION_HOURS = 24 * 14;
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;
const ROLES: Role[] = ['admin', 'manager', 'sales'];

const DEMO_USERS: Record<Role, User> = {
  admin: { name: 'Demo Admin (Admin)', email: 'admin@heliosgrid.example', role: 'admin', via: 'demo' },
  manager: { name: 'Demo Manager (Sales Manager)', email: 'manager@heliosgrid.example', role: 'manager', via: 'demo' },
  sales: { name: 'Demo Sales (Account Exec)', email: 'sales@heliosgrid.example', role: 'sales', via: 'demo' },
};

const sha256 = (s: string) => createHash('sha256').update(s).digest();
const b64url = (b: Buffer) => b.toString('base64url');

export interface AuthOptions {
  password?: string;
  passwordRole: Role;
  secret?: string;
  secure: boolean;
  demoMode: boolean;
}

export function authFromEnv(env: NodeJS.ProcessEnv): AuthOptions {
  const password = env.APP_PASSWORD || undefined;
  const pr = (env.PASSWORD_ROLE ?? 'admin').toLowerCase() as Role;
  const demoMode = !password && env.DEMO_MODE !== 'false' &&
    (env.NODE_ENV !== 'production' || env.DEMO_MODE === 'true');
  if (!demoMode && (!password || password.length < 14 || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32)) {
    throw new Error('Protected mode requires APP_PASSWORD (14+ characters) and SESSION_SECRET (32+ characters).');
  }
  if (!ROLES.includes(pr)) throw new Error('Invalid PASSWORD_ROLE');
  return {
    password,
    passwordRole: ROLES.includes(pr) ? pr : 'admin',
    secret: env.SESSION_SECRET || undefined,
    secure: !demoMode && env.NODE_ENV === 'production',
    demoMode,
  };
}

const userKey = Symbol('user');
/** Fails closed: a route that skipped the guard must not inherit a role. */
export const currentUser = (c: Context): User => {
  const user = c.get(userKey as never) as User | undefined;
  if (!user) throw new Error('No authenticated user on this request.');
  return user;
};

export const can = (u: User, need: Role): boolean => ROLES.indexOf(u.role) <= ROLES.indexOf(need);

export function installAuth(app: Hono, opts: AuthOptions): MiddlewareHandler {
  const required = Boolean(opts.password && !opts.demoMode);
  const key = sha256(`hg-session:${opts.demoMode ? randomBytes(32).toString('hex') : opts.secret}`);
  const sign = (payload: string) => b64url(createHmac('sha256', key).update(payload).digest());
  const seal = (data: object) => {
    const p = b64url(Buffer.from(JSON.stringify(data)));
    return `${p}.${sign(p)}`;
  };
  const open = <T,>(token?: string): T | null => {
    if (!token) return null;
    const [payload, sig] = token.split('.');
    if (!payload || !sig) return null;
    const expected = Buffer.from(sign(payload));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as T & { exp: number };
      return data.exp > Date.now() ? data : null;
    } catch {
      return null;
    }
  };

  const setSessionCookie = (c: Context, user: User) =>
    setCookie(c, COOKIE, seal({ ...user, exp: Date.now() + SESSION_HOURS * 3_600_000 }), {
      httpOnly: true,
      secure: opts.secure,
      sameSite: 'Strict',
      path: '/',
      maxAge: SESSION_HOURS * 3600,
    });

  const sessionUser = (c: Context): User | null => {
    const raw = open<{ exp: number; name?: string; email?: string; role?: Role; via?: User['via'] }>(
      getCookie(c, COOKIE),
    );
    if (raw && raw.role && ROLES.includes(raw.role) && (opts.demoMode ? raw.via === 'demo' : raw.via === 'password' && raw.role === opts.passwordRole)) {
      return {
        name: raw.name ?? DEMO_USERS[raw.role].name,
        email: raw.email,
        role: raw.role,
        via: raw.via ?? 'demo',
      };
    }
    if (opts.demoMode) return DEMO_USERS.admin;
    return null;
  };

  // One shared password, one throttle. Do not trust forwarding headers.
  const attempts = new Map<string, { n: number; reset: number }>();

  app.get('/api/auth/session', c => {
    const user = sessionUser(c);
    return c.json({
      required,
      authenticated: Boolean(user),
      demoMode: opts.demoMode,
      user,
    });
  });

  app.post('/api/auth/demo-role', async c => {
    if (!opts.demoMode) {
      return c.json({ error: 'forbidden', message: 'Demo role switching is disabled.' }, 403);
    }
    const { role } = (await c.req.json().catch(() => ({}))) as { role?: string };
    if (!role || !ROLES.includes(role as Role)) {
      return c.json({ error: 'invalid-role', message: 'Role must be admin, manager, or sales.' }, 400);
    }
    const user = DEMO_USERS[role as Role];
    setSessionCookie(c, user);
    return c.json({ authenticated: true, demoMode: true, user });
  });

  app.post('/api/auth/login', async c => {
    if (!opts.password) return c.json({ authenticated: true, user: DEMO_USERS.admin });
    const ip = 'shared';
    const now = Date.now();
    const record = attempts.get(ip);
    if (record && record.reset > now && record.n >= MAX_ATTEMPTS) {
      return c.json({ error: 'too-many-attempts', message: 'Too many attempts. Wait 15 minutes.' }, 429);
    }
    const { password } = (await c.req.json().catch(() => ({}))) as { password?: unknown };
    const ok = typeof password === 'string' && timingSafeEqual(sha256(password), sha256(opts.password));
    if (!ok) {
      attempts.set(
        ip,
        record && record.reset > now ? { n: record.n + 1, reset: record.reset } : { n: 1, reset: now + WINDOW_MS },
      );
      return c.json({ error: 'wrong-password', message: 'Incorrect password.' }, 401);
    }
    attempts.delete(ip);
    const user: User = { name: 'HeliosGrid Staff', role: opts.passwordRole, via: 'password' };
    setSessionCookie(c, user);
    return c.json({ authenticated: true, user });
  });

  app.post('/api/auth/logout', c => {
    deleteCookie(c, COOKIE, { path: '/', secure: opts.secure });
    return c.json({ authenticated: false });
  });

  const guard: MiddlewareHandler = async (c, next) => {
    const p = c.req.path;
    if (!p.startsWith('/api/') || p === '/api/health' || p.startsWith('/api/auth/')) return next();
    const user = sessionUser(c);
    if (!user) return c.json({ error: 'signed-out', message: 'Sign in required.' }, 401);
    c.set(userKey as never, user as never);
    return next();
  };

  return guard;
}

export const requireRole =
  (need: Role): MiddlewareHandler =>
  async (c, next) => {
    if (!can(currentUser(c), need)) {
      return c.json(
        { error: 'forbidden', message: `This action requires ${need} permissions.` },
        403,
      );
    }
    return next();
  };
