import type { Context, Hono } from "hono";
import type { Child } from "hono/jsx";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Optional R2 bucket for uploads. Without it, uploads are stored in D1. */
  MEDIA?: R2Bucket;
  /** Needed once, to claim a new site at /setup. */
  SETUP_CODE?: string;
  /** Optional: enables email through Resend. */
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}

export type AppEnv = { Bindings: Env; Variables: { ctx: Ctx } };
export type App = Hono<AppEnv>;
export type C = Context<AppEnv>;
export type Vars = Record<string, string | number>;

export interface User {
  id: number;
  email: string;
  name: string;
  status: "active" | "pending" | "unverified" | "suspended" | "deleted";
  email_notifications: number;
  created_at: number;
}

/** Everything a page or a plugin needs to know about the current request. */
export interface Ctx {
  env: Env;
  db: D1Database;
  user: User | null;
  /** Role ids that apply to this visitor, including the implicit `guest` and `member`. */
  roles: string[];
  permissions: Set<string>;
  can(permission: string): boolean;
  /** Reads a setting, falling back to its declared default. */
  setting<T = string>(key: string): T;
  /** Translates a string. English text is the key. */
  t(text: string, vars?: Vars): string;
  /** Translates with a count, available as {n}. */
  tn(one: string, other: string, n: number, vars?: Vars): string;
  locale: string;
  tz: string;
  /** Public address of the site, without a trailing slash. */
  origin: string;
  path: string;
  unread: number;
  plugins: Plugin[];
  waitUntil(p: Promise<unknown>): void;
}

export interface Permission {
  key: string;
  label: string;
  /** Roles that receive this permission when it first appears on a site. */
  roles?: string[];
}

export interface SettingDef {
  key: string;
  label: string;
  help?: string;
  type: "text" | "markdown" | "number" | "bool" | "select" | "color" | "image";
  default: string | number | boolean;
  options?: [value: string, label: string][];
  required?: boolean;
}

export interface NavItem {
  href: string;
  label: string;
  permission?: string;
}

export interface SearchHit {
  title: string;
  url: string;
  kind: string;
  excerpt?: string;
}

/** Things that happen in the core that plugins can react to. */
export interface Events {
  /** An account was erased. Remove or anonymise personal data. Runs for disabled plugins too. */
  "user.deleted": { userId: number };
  /** An account became active for the first time. */
  "user.activated": { userId: number };
}

export interface Plugin {
  /** Also the URL prefix: routes are served under /<id>. */
  id: string;
  name: string;
  description: string;
  /** Whether a new site starts with this plugin turned on. Defaults to true. */
  enabledByDefault?: boolean;
  permissions?: Permission[];
  /** Append only. Never edit a migration that has been deployed. */
  migrations?: { id: string; sql: string[] }[];
  settings?: SettingDef[];
  nav?: NavItem[] | ((ctx: Ctx) => NavItem[] | Promise<NavItem[]>);
  adminNav?: NavItem[];
  /** Pages under /<id>. */
  routes?(app: App): void;
  /** Pages under /admin/<id>. Each route checks its own permission. */
  admin?(app: App): void;
  /** Block on the home page. Return null to show nothing. */
  home?: { column: "main" | "side"; render(ctx: Ctx): Promise<Child | null> };
  search?(ctx: Ctx, query: string): Promise<SearchHit[]>;
  /** Items that need attention, for the admin overview. */
  todo?(ctx: Ctx): Promise<{ label: string; count: number; href: string }[]>;
  /** Runs hourly. */
  scheduled?(ctx: Ctx): Promise<void>;
  on?: { [K in keyof Events]?: (ctx: Ctx, payload: Events[K]) => Promise<void> };
  /** Translations, by locale. */
  locales?: Record<string, Record<string, string>>;
}

export const definePlugin = (p: Plugin): Plugin => p;
