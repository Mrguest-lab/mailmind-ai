import { decrypt, encrypt, randomToken, sha256 } from "./crypto.ts";
import type { Db } from "./db/types.ts";
import { ServiceError, UserError } from "./http.ts";
import type { MailClient } from "./mail/client.ts";
import { gmailClient } from "./mail/gmail.ts";
import { outlookClient } from "./mail/outlook.ts";
import { isOwner, refreshTokens, revokeGoogle, signInAllowed } from "./oauth.ts";
import type { Profile, TokenSet } from "./oauth.ts";
import type { MailAccount, Settings, User } from "./types.ts";

export const SESSION_DAYS = 30;

const tokenContext = (a: Pick<MailAccount, "user_id" | "provider" | "provider_account_id">, kind: "access" | "refresh") =>
  `${kind}:${a.user_id}:${a.provider}:${a.provider_account_id}`;

/** Finds or creates the person behind a sign-in. Accounts are matched by the provider's id, never by email. */
export async function signIn(db: Db, p: Profile): Promise<User> {
  if (!p.emailTrusted) {
    throw new UserError(
      p.tenantId
        ? `This is a work or school Microsoft account. The app owner must add tenant ${p.tenantId} to MICROSOFT_ALLOWED_TENANTS first.`
        : "Your email address is not verified with the provider.",
      403,
    );
  }
  if (!signInAllowed(p.email)) throw new UserError(`${p.email} is not on this app's allowed list (ALLOWED_EMAILS).`, 403);

  const patch = { email: p.email, name: p.name, role: isOwner(p.email) ? "owner" : "member", last_login_at: new Date().toISOString() };
  const known = await db.one<{ user_id: string }>("identities", [["provider", "eq", p.provider], ["subject", "eq", p.subject]]);
  if (known) return (await db.update<User>("users", [["id", "eq", known.user_id]], patch))[0];

  const user = await db.insert<User>("users", patch);
  await db.insert("identities", { user_id: user.id, provider: p.provider, subject: p.subject });
  await db.insertIgnore("user_settings", [{ user_id: user.id }], "user_id");
  return user;
}

export async function createSession(db: Db, userId: string): Promise<string> {
  const token = randomToken();
  await db.remove("sessions", [["expires_at", "lt", new Date().toISOString()]]);
  await db.insert("sessions", {
    user_id: userId, token_hash: sha256(token), expires_at: new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString(),
  });
  return token;
}

export async function sessionUser(db: Db, token: string): Promise<User | null> {
  const s = await db.one<{ user_id: string }>("sessions", [["token_hash", "eq", sha256(token)], ["expires_at", "gt", new Date().toISOString()]]);
  if (!s) return null;
  const user = await db.one<User>("users", [["id", "eq", s.user_id]]);
  // Taking someone off ALLOWED_EMAILS locks them out at once, not when their session ends.
  return user && signInAllowed(user.email) ? user : null;
}

export const endSession = (db: Db, token: string) => db.remove("sessions", [["token_hash", "eq", sha256(token)]]);

export async function getSettings(db: Db, userId: string): Promise<Settings> {
  return (await db.one<Settings>("user_settings", [["user_id", "eq", userId]])) ??
    (await db.upsert<Settings>("user_settings", { user_id: userId }, "user_id"));
}

/** Saves a mailbox. Returns null when the provider gave no refresh token and none is stored: consent must be asked again. */
export async function connectMailbox(db: Db, userId: string, p: Profile, t: TokenSet): Promise<MailAccount | null> {
  const id = { user_id: userId, provider: p.provider, provider_account_id: p.subject };
  const existing = await db.one<MailAccount>("mail_accounts", [
    ["user_id", "eq", userId], ["provider", "eq", p.provider], ["provider_account_id", "eq", p.subject],
  ]);
  if (!t.refreshToken && !existing?.refresh_token_enc) return null;
  return db.upsert<MailAccount>("mail_accounts", {
    ...id,
    email: p.email,
    status: "active",
    last_sync_error: null,
    access_token_enc: encrypt(t.accessToken, tokenContext(id, "access")),
    refresh_token_enc: t.refreshToken ? encrypt(t.refreshToken, tokenContext(id, "refresh")) : existing!.refresh_token_enc,
    token_expires_at: t.expiresAt.toISOString(),
  }, "user_id,provider,provider_account_id");
}

/** Opens a stored token. If the encryption key was changed since, only connecting again helps, so say that. */
function openToken(a: MailAccount, kind: "access" | "refresh"): string {
  try {
    return decrypt(a[`${kind}_token_enc`]!, tokenContext(a, kind));
  } catch {
    throw new UserError(`The saved access to ${a.email} cannot be opened any more (the encryption key was changed). Please connect it again.`, 409);
  }
}

async function accessToken(db: Db, a: MailAccount): Promise<string> {
  if (a.status !== "active" || !a.refresh_token_enc) throw new UserError(`Please reconnect ${a.email}.`, 409);
  if (a.access_token_enc && a.token_expires_at && Date.parse(a.token_expires_at) > Date.now() + 120_000) {
    return openToken(a, "access");
  }
  try {
    const t = await refreshTokens(a.provider, openToken(a, "refresh"));
    await db.update("mail_accounts", [["id", "eq", a.id]], {
      access_token_enc: encrypt(t.accessToken, tokenContext(a, "access")),
      token_expires_at: t.expiresAt.toISOString(),
      // Microsoft replaces the refresh token on every use; Google usually keeps the old one.
      ...(t.refreshToken ? { refresh_token_enc: encrypt(t.refreshToken, tokenContext(a, "refresh")) } : {}),
    });
    return t.accessToken;
  } catch (e) {
    if (e instanceof ServiceError && (e.code === "invalid_grant" || e.code === "interaction_required")) {
      await db.update("mail_accounts", [["id", "eq", a.id]], {
        status: "reauth_required", last_sync_error: "Access expired or was removed. Please reconnect.",
      });
      throw new UserError(`Access to ${a.email} expired. Please reconnect it.`, 409);
    }
    throw e;
  }
}

export async function mailClient(db: Db, a: MailAccount): Promise<MailClient> {
  const token = await accessToken(db, a);
  return a.provider === "gmail" ? gmailClient(token, a.email) : outlookClient(token);
}

/** Removes our access. With `purge`, everything learned from this mailbox goes too. */
export async function disconnectMailbox(db: Db, a: MailAccount, purge: boolean): Promise<void> {
  if (a.provider === "gmail" && a.refresh_token_enc) {
    try {
      await revokeGoogle(decrypt(a.refresh_token_enc, tokenContext(a, "refresh")));
    } catch {
      // Already revoked or unreachable: our copy is deleted below either way.
    }
  }
  if (purge) return db.remove("mail_accounts", [["id", "eq", a.id]]);
  await db.update("mail_accounts", [["id", "eq", a.id]], {
    status: "disconnected", access_token_enc: null, refresh_token_enc: null, token_expires_at: null, last_sync_error: null,
  });
}
