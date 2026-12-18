import { env } from "./config.ts";
import { randomToken, sha256url } from "./crypto.ts";
import { requestJson, UserError } from "./http.ts";
import type { Provider } from "./types.ts";

const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

/** Microsoft's tenant for personal accounts (outlook.com, hotmail.com), where Microsoft itself verifies the address. */
const MS_PERSONAL_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";

interface ProviderConfig {
  authorize: string;
  token: string;
  clientId: string;
  clientSecret: string;
  scope: string;
}

function providerConfig(provider: Provider): ProviderConfig {
  const c: ProviderConfig =
    provider === "gmail"
      ? {
          authorize: "https://accounts.google.com/o/oauth2/v2/auth",
          token: "https://oauth2.googleapis.com/token",
          clientId: env("GOOGLE_CLIENT_ID"),
          clientSecret: env("GOOGLE_CLIENT_SECRET"),
          scope: `openid email profile ${GMAIL_SCOPE}`,
        }
      : {
          authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
          token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
          clientId: env("MICROSOFT_CLIENT_ID"),
          clientSecret: env("MICROSOFT_CLIENT_SECRET"),
          scope: "openid email profile offline_access User.Read Mail.Read",
        };
  if (!c.clientId || !c.clientSecret) throw new UserError(`${provider === "gmail" ? "Google" : "Microsoft"} sign-in is not configured yet.`, 503);
  return c;
}

/** Kept in an encrypted, http-only cookie between leaving for the provider and coming back. */
export interface OAuthFlow {
  provider: Provider;
  mode: "login" | "connect";
  state: string;
  nonce: string;
  verifier: string;
  expires: number;
}

export function startFlow(provider: Provider, mode: OAuthFlow["mode"], redirectUri: string, opts: { consent: boolean; hint?: string }) {
  const c = providerConfig(provider);
  const flow: OAuthFlow = {
    provider, mode, state: randomToken(), nonce: randomToken(), verifier: randomToken(48), expires: Date.now() + 10 * 60_000,
  };
  const p = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: c.scope,
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: sha256url(flow.verifier),
    code_challenge_method: "S256",
  });
  if (provider === "gmail") {
    p.set("access_type", "offline");
    p.set("include_granted_scopes", "true");
    p.set("prompt", opts.consent ? "consent select_account" : "select_account");
  } else {
    p.set("response_mode", "query");
    p.set("prompt", "select_account");
  }
  if (opts.hint) p.set("login_hint", opts.hint);
  return { flow, url: `${c.authorize}?${p}` };
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  scope: string;
}

export interface Profile {
  provider: Provider;
  /** The provider's permanent id for this account. Emails can change hands; this cannot. */
  subject: string;
  email: string;
  name: string | null;
  /** Only true when the provider vouches that this person owns the address. */
  emailTrusted: boolean;
  tenantId: string | null;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  id_token?: string;
}

const toTokens = (r: TokenResponse): TokenSet => ({
  accessToken: r.access_token,
  refreshToken: r.refresh_token ?? null,
  expiresAt: new Date(Date.now() + r.expires_in * 1000),
  scope: r.scope ?? "",
});

async function tokenRequest(provider: Provider, body: Record<string, string>): Promise<TokenResponse> {
  const c = providerConfig(provider);
  return requestJson<TokenResponse>(provider === "gmail" ? "Google sign-in" : "Microsoft sign-in", c.token, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...body }).toString(),
  });
}

/** The id_token arrives straight from the provider's token endpoint over TLS, so its claims are checked, not its signature. */
export function readIdToken(provider: Provider, idToken: string, nonce: string, clientId: string, now = Date.now()): Profile {
  const claims = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
  const bad = (why: string) => new UserError(`Sign-in could not be verified (${why}). Please try again.`, 401);
  if (claims.aud !== clientId) throw bad("audience");
  if (claims.nonce !== nonce) throw bad("nonce");
  if (typeof claims.exp !== "number" || claims.exp * 1000 < now - 60_000) throw bad("expired");
  const name = typeof claims.name === "string" ? claims.name : null;

  if (provider === "gmail") {
    if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") throw bad("issuer");
    return {
      provider, subject: String(claims.sub), email: String(claims.email ?? "").toLowerCase(), name,
      emailTrusted: claims.email_verified === true, tenantId: null,
    };
  }
  const tid = String(claims.tid ?? "");
  if (!tid || !claims.oid || claims.iss !== `https://login.microsoftonline.com/${tid}/v2.0`) throw bad("issuer");
  return {
    provider,
    subject: `${tid}:${String(claims.oid)}`,
    email: String(claims.preferred_username ?? claims.email ?? "").toLowerCase(),
    name,
    // Any organisation's admin can put any address on an account, so a work address counts only from a tenant the owner listed.
    emailTrusted: tid === MS_PERSONAL_TENANT || listed("MICROSOFT_ALLOWED_TENANTS").includes(tid.toLowerCase()),
    tenantId: tid,
  };
}

const listed = (name: string) => env(name).toLowerCase().split(/[\s,;]+/).filter(Boolean);

/** ALLOWED_EMAILS holds addresses or @domains. Nobody else can sign in and use the owner's API keys. */
export function signInAllowed(email: string): boolean {
  const e = email.toLowerCase();
  return listed("ALLOWED_EMAILS").some((rule) => (rule.startsWith("@") ? e.endsWith(rule) : e === rule));
}

/** The first plain address in ALLOWED_EMAILS owns the installation. */
export const isOwner = (email: string) => listed("ALLOWED_EMAILS").find((r) => !r.startsWith("@")) === email.toLowerCase();

export async function finishFlow(flow: OAuthFlow, code: string, redirectUri: string): Promise<{ profile: Profile; tokens: TokenSet; mailGranted: boolean }> {
  const r = await tokenRequest(flow.provider, {
    grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: flow.verifier,
  });
  if (!r.id_token) throw new UserError("Sign-in did not return an identity. Please try again.", 401);
  const profile = readIdToken(flow.provider, r.id_token, flow.nonce, providerConfig(flow.provider).clientId);
  const tokens = toTokens(r);
  const scopes = tokens.scope.toLowerCase().split(/\s+/);
  const mailGranted = flow.provider === "gmail"
    ? scopes.includes(GMAIL_SCOPE)
    : scopes.some((s) => s === "mail.read" || s.endsWith("/mail.read"));
  return { profile, tokens, mailGranted };
}

export async function refreshTokens(provider: Provider, refreshToken: string): Promise<TokenSet> {
  return toTokens(await tokenRequest(provider, { grant_type: "refresh_token", refresh_token: refreshToken }));
}

/** Google lets an app hand back its access. Microsoft has no equivalent; the user removes it at account.live.com/consent. */
export async function revokeGoogle(token: string): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }).toString(),
    signal: AbortSignal.timeout(10000),
  });
}
