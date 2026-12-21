/**
 * The dashboard's own sign-in for service control (ANT#9 AC-1, AC-6; OQ-2, OQ-3).
 *
 * Self-contained (Node built-ins only), because the install step copies it into
 * the service's runtime directory.
 *
 * One user name and one password, set with `pnpm intranet set-password` and
 * stored OUTSIDE any repository as a salted scrypt hash in an owner-only file
 * (mode 600) beside the deploy directory. The password itself is never
 * written, logged or sent back. The server re-reads the file when it changes,
 * so setting a new password needs no restart, and it refuses every control
 * action while the file is missing, empty, unreadable, open to others or
 * malformed, saying why without printing any value (AC-6). Too-short and
 * placeholder passwords are refused when the password is set, because a hash
 * cannot be checked for them afterwards.
 */
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto"
import type { BinaryLike, ScryptOptions } from "node:crypto"
import { lstat, mkdir, readFile, rename, rm, writeFile, chmod } from "node:fs/promises"
import { dirname } from "node:path"

export const CREDENTIALS_FILE = "credentials.json"
export const MIN_PASSWORD_LENGTH = 12
export const MAX_PASSWORD_LENGTH = 1024
export const MAX_USER_LENGTH = 64

/** scrypt cost: 16 MiB and roughly 50 ms per check on the Mac Studio. */
export const SCRYPT = Object.freeze({ N: 16384, r: 8, p: 1, keylen: 64 })

const PLACEHOLDERS = new Set([
  "admin",
  "changeme",
  "change-me",
  "change_me",
  "default",
  "example",
  "letmein",
  "password",
  "placeholder",
  "replaceme",
  "replace-me",
  "secret",
  "todo",
  "user",
  "username",
  "your-password",
  "yourpassword",
])

/** Why a user name cannot be used, or null when it can. Never echoes the value. */
export function userProblem(user: string): string | null {
  if (user.length === 0) return "the user name is empty"
  if (user.length > MAX_USER_LENGTH) return `the user name is longer than ${MAX_USER_LENGTH} characters`
  if (!/^[A-Za-z0-9._@-]+$/.test(user)) return "the user name may hold only letters, digits and . _ @ -"
  if (PLACEHOLDERS.has(user.toLowerCase())) return "the user name is a placeholder"
  return null
}

/** Why a password cannot be used, or null when it can. Never echoes the value. */
export function passwordProblem(password: string, user = ""): string | null {
  if (password.length === 0) return "the password is empty"
  if (password.length < MIN_PASSWORD_LENGTH) return `the password is shorter than ${MIN_PASSWORD_LENGTH} characters`
  if (password.length > MAX_PASSWORD_LENGTH) return `the password is longer than ${MAX_PASSWORD_LENGTH} characters`
  const lower = password.toLowerCase()
  const stem = lower.replace(/[^a-z]/g, "")
  if (PLACEHOLDERS.has(lower) || PLACEHOLDERS.has(stem) || /^(.)\1+$/.test(password) || /changeme|placeholder/.test(lower)) {
    return "the password is a placeholder"
  }
  if (user && lower.includes(user.toLowerCase())) return "the password contains the user name"
  return null
}

export interface CredentialRecord {
  version: 1
  user: string
  salt: string
  hash: string
  N: number
  r: number
  p: number
  keylen: number
}

export function derive(password: BinaryLike, salt: Buffer, params: { N: number; r: number; p: number; keylen: number }): Promise<Buffer> {
  const options: ScryptOptions = { N: params.N, r: params.r, p: params.p, maxmem: 256 * params.N * params.r + 1024 * 1024 }
  return new Promise((resolveKey, rejectKey) => {
    scryptCallback(password, salt, params.keylen, options, (error, key) => (error ? rejectKey(error) : resolveKey(key)))
  })
}

export async function hashCredential(user: string, password: string, salt: Buffer = randomBytes(16)): Promise<CredentialRecord> {
  const key = await derive(password, salt, SCRYPT)
  return { version: 1, user, salt: salt.toString("base64"), hash: key.toString("base64"), ...SCRYPT }
}

export class CredentialError extends Error {}

/** Write the credential file owner-only (0600) and atomically. Refuses a weak or placeholder value. */
export async function writeCredentials(path: string, user: string, password: string): Promise<void> {
  const problem = userProblem(user) ?? passwordProblem(password, user)
  if (problem) throw new CredentialError(`refused: ${problem}`)
  const record = await hashCredential(user, password)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temp = `${path}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`
  try {
    await writeFile(temp, JSON.stringify(record, null, 2) + "\n", { mode: 0o600, flag: "wx" })
    await chmod(temp, 0o600)
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}

export type CredentialState = { ok: true; record: CredentialRecord; key: Buffer; salt: Buffer } | { ok: false; reason: string }

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 1 && (n & (n - 1)) === 0
}

/** Validate a parsed credential file, returning why it is unusable or the record. */
export function parseRecord(raw: unknown): CredentialState {
  const malformed = (what: string): CredentialState => ({ ok: false, reason: `the credentials file is malformed (${what}); run pnpm intranet set-password` })
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return malformed("not an object")
  const r = raw as Record<string, unknown>
  if (r.version !== 1) return malformed("unknown version")
  if (typeof r.user !== "string") return malformed("no user name")
  const userIssue = userProblem(r.user)
  if (userIssue) return { ok: false, reason: `the credentials file is unusable: ${userIssue}` }
  if (typeof r.N !== "number" || !isPowerOfTwo(r.N) || r.N < 16384 || r.N > 1048576) return malformed("scrypt N")
  if (typeof r.r !== "number" || !Number.isInteger(r.r) || r.r < 8 || r.r > 32) return malformed("scrypt r")
  if (typeof r.p !== "number" || !Number.isInteger(r.p) || r.p < 1 || r.p > 4) return malformed("scrypt p")
  if (typeof r.keylen !== "number" || !Number.isInteger(r.keylen) || r.keylen < 32 || r.keylen > 128) return malformed("key length")
  if (typeof r.salt !== "string" || typeof r.hash !== "string") return malformed("no salt or hash")
  const salt = Buffer.from(r.salt, "base64")
  const key = Buffer.from(r.hash, "base64")
  if (salt.length < 16) return malformed("salt too short")
  if (key.length !== r.keylen) return malformed("hash length")
  const record: CredentialRecord = { version: 1, user: r.user, salt: r.salt, hash: r.hash, N: r.N, r: r.r, p: r.p, keylen: r.keylen }
  return { ok: true, record, key, salt }
}

/** Read and check the credential file. Every refusal names the problem and never a value (AC-6). */
export async function loadCredentials(path: string, uid?: number): Promise<CredentialState> {
  let info
  try {
    info = await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: false, reason: "no dashboard credentials are set; run pnpm intranet set-password on the Mac Studio" }
    }
    return { ok: false, reason: "the credentials file cannot be read" }
  }
  if (!info.isFile()) return { ok: false, reason: "the credentials path is not a regular file" }
  if ((info.mode & 0o077) !== 0) {
    return { ok: false, reason: `the credentials file is open to other users (mode ${(info.mode & 0o777).toString(8)}); chmod 600 it` }
  }
  if (uid !== undefined && info.uid !== uid) return { ok: false, reason: "the credentials file belongs to another user" }
  if (info.size === 0) return { ok: false, reason: "the credentials file is empty; run pnpm intranet set-password" }
  if (info.size > 4096) return { ok: false, reason: "the credentials file is too large to be one" }
  let text: string
  try {
    text = await readFile(path, "utf8")
  } catch {
    return { ok: false, reason: "the credentials file cannot be read" }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, reason: "the credentials file is malformed (not JSON); run pnpm intranet set-password" }
  }
  return parseRecord(raw)
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest()
}

/**
 * The live credential: re-read whenever the file's identity changes (inode,
 * size, mtime), so `set-password` takes effect without a restart. Logs each
 * change of readiness once, with the reason and never a value.
 */
export class Credentials {
  readonly path: string
  private readonly options: { uid?: number; log?: (line: string) => void }
  private cached: CredentialState | null = null
  private stamp = ""

  constructor(path: string, options: { uid?: number; log?: (line: string) => void } = {}) {
    this.path = path
    this.options = options
  }

  async current(): Promise<CredentialState> {
    let stamp: string
    try {
      const info = await lstat(this.path)
      stamp = `${info.ino}:${info.size}:${info.mtimeMs}:${info.mode}:${info.uid}`
    } catch {
      stamp = "missing"
    }
    if (this.cached && stamp === this.stamp) return this.cached
    const next = await loadCredentials(this.path, this.options.uid)
    const before = this.cached
    this.cached = next
    this.stamp = stamp
    const changed = !before || before.ok !== next.ok || (!before.ok && !next.ok && before.reason !== next.reason)
    if (changed) this.options.log?.(next.ok ? "control: credentials ready" : `control: every control action is refused: ${next.reason}`)
    return next
  }

  /** The hash of the live record, so a caller can drop sessions when the password changes. */
  async version(): Promise<string | null> {
    const state = await this.current()
    return state.ok ? state.record.hash : null
  }

  /** Constant-time check of both values; the scrypt work is done even when the user name is wrong. */
  async verify(user: unknown, password: unknown): Promise<boolean> {
    const state = await this.current()
    if (!state.ok) return false
    // The service-control form trims pasted names. Apply that consistently to every owner login.
    const givenUser = typeof user === "string" ? user.trim() : ""
    const givenPassword = typeof password === "string" && password.length <= MAX_PASSWORD_LENGTH ? password : ""
    const key = await derive(givenPassword, state.salt, state.record)
    const userMatches = timingSafeEqual(digest(givenUser), digest(state.record.user))
    const passwordMatches = timingSafeEqual(key, state.key)
    return userMatches && passwordMatches && givenPassword.length > 0
  }
}

export interface Session {
  csrf: string
  expires: number
}

/** In-memory sessions: a restart signs everyone out. Tokens are stored by their SHA-256, never as given. */
export class Sessions {
  private readonly byDigest = new Map<string, Session>()
  private readonly options: { ttlMs?: number; max?: number; now?: () => number }

  constructor(options: { ttlMs?: number; max?: number; now?: () => number } = {}) {
    this.options = options
  }

  get ttlMs(): number {
    return this.options.ttlMs ?? 12 * 60 * 60 * 1000
  }

  private now(): number {
    return (this.options.now ?? Date.now)()
  }

  create(): { token: string; session: Session } {
    this.prune()
    const max = this.options.max ?? 32
    while (this.byDigest.size >= max) {
      const oldest = this.byDigest.keys().next().value as string
      this.byDigest.delete(oldest)
    }
    const token = randomBytes(32).toString("base64url")
    const session = { csrf: randomBytes(32).toString("base64url"), expires: this.now() + this.ttlMs }
    this.byDigest.set(digest(token).toString("hex"), session)
    return { token, session }
  }

  get(token: string | null | undefined): Session | null {
    if (!token) return null
    const key = digest(token).toString("hex")
    const session = this.byDigest.get(key)
    if (!session) return null
    if (session.expires <= this.now()) {
      this.byDigest.delete(key)
      return null
    }
    return session
  }

  delete(token: string | null | undefined): void {
    if (token) this.byDigest.delete(digest(token).toString("hex"))
  }

  clear(): void {
    this.byDigest.clear()
  }

  get size(): number {
    return this.byDigest.size
  }

  private prune(): void {
    const now = this.now()
    for (const [key, session] of this.byDigest) if (session.expires <= now) this.byDigest.delete(key)
  }
}

/** Constant-time comparison of two strings of any length. */
export function sameSecret(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b)) && a.length === b.length
}

/**
 * Failed sign-ins per client address: `max` failures inside `windowMs` lock the
 * address out until the window passes (AS-3's per-device rate limit).
 */
export class LoginLimiter {
  private readonly failures = new Map<string, number[]>()
  private readonly options: { max?: number; windowMs?: number; maxKeys?: number; now?: () => number }

  constructor(options: { max?: number; windowMs?: number; maxKeys?: number; now?: () => number } = {}) {
    this.options = options
  }

  private now(): number {
    return (this.options.now ?? Date.now)()
  }

  private recent(key: string): number[] {
    const windowMs = this.options.windowMs ?? 15 * 60 * 1000
    const cutoff = this.now() - windowMs
    const kept = (this.failures.get(key) ?? []).filter((t) => t > cutoff)
    if (kept.length) this.failures.set(key, kept)
    else this.failures.delete(key)
    return kept
  }

  /** Seconds until the address may try again, or 0 when it may now. */
  retryAfter(key: string): number {
    const max = this.options.max ?? 5
    const windowMs = this.options.windowMs ?? 15 * 60 * 1000
    const kept = this.recent(key)
    if (kept.length < max) return 0
    return Math.max(1, Math.ceil((kept[kept.length - max] + windowMs - this.now()) / 1000))
  }

  fail(key: string): void {
    const maxKeys = this.options.maxKeys ?? 1024
    if (!this.failures.has(key) && this.failures.size >= maxKeys) {
      const oldest = this.failures.keys().next().value as string
      this.failures.delete(oldest)
    }
    this.failures.set(key, [...this.recent(key), this.now()])
  }

  succeed(key: string): void {
    this.failures.delete(key)
  }
}
