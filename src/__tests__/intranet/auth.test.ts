/** @jest-environment node */
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  CredentialError,
  Credentials,
  LoginLimiter,
  MIN_PASSWORD_LENGTH,
  SCRYPT,
  Sessions,
  hashCredential,
  loadCredentials,
  parseRecord,
  passwordProblem,
  sameSecret,
  userProblem,
  writeCredentials,
} from "../../../ops/intranet/auth.mts"
import { removeDir, tempDir } from "./helpers"

// A throwaway value made up for these tests; it is no one's password.
const PASSWORD = "test-only-river-lantern-42"

let dir: string
let path: string
beforeEach(() => {
  dir = tempDir()
  path = join(dir, "AnteikuNET", "credentials.json")
})
afterEach(() => removeDir(dir))

function write(body: string, mode = 0o600): void {
  mkdirSync(join(dir, "AnteikuNET"), { recursive: true })
  writeFileSync(path, body, { mode })
  chmodSync(path, mode)
}

describe("what may be set", () => {
  it("refuses empty, short, placeholder and user-derived passwords, naming no value", () => {
    expect(passwordProblem("")).toBe("the password is empty")
    expect(passwordProblem("a".repeat(MIN_PASSWORD_LENGTH - 1))).toBe("the password is shorter than 12 characters")
    expect(passwordProblem("x".repeat(1025))).toBe("the password is longer than 1024 characters")
    expect(passwordProblem("aaaaaaaaaaaaaaa")).toBe("the password is a placeholder")
    expect(passwordProblem("Password1234")).toBe("the password is a placeholder")
    expect(passwordProblem("please-changeme-now")).toBe("the password is a placeholder")
    expect(passwordProblem("owner-river-lantern", "owner")).toBe("the password contains the user name")
    expect(passwordProblem(PASSWORD, "owner")).toBeNull()
  })

  it("refuses empty, long, odd and placeholder user names", () => {
    expect(userProblem("")).toBe("the user name is empty")
    expect(userProblem("x".repeat(65))).toBe("the user name is longer than 64 characters")
    expect(userProblem("a b")).toBe("the user name may hold only letters, digits and . _ @ -")
    expect(userProblem("Admin")).toBe("the user name is a placeholder")
    expect(userProblem("owner")).toBeNull()
  })
})

describe("writeCredentials", () => {
  it("stores a salted scrypt hash, owner-only, and never the password", async () => {
    await writeCredentials(path, "owner", PASSWORD)
    expect(statSync(path).mode & 0o777).toBe(0o600)
    const text = readFileSync(path, "utf8")
    expect(text).not.toContain(PASSWORD)
    const record = JSON.parse(text)
    expect(record).toMatchObject({ version: 1, user: "owner", ...SCRYPT })
    expect(Buffer.from(record.salt, "base64")).toHaveLength(16)
    expect(Buffer.from(record.hash, "base64")).toHaveLength(SCRYPT.keylen)
  })

  it("refuses a weak value and leaves an existing file alone", async () => {
    await writeCredentials(path, "owner", PASSWORD)
    const before = readFileSync(path, "utf8")
    await expect(writeCredentials(path, "owner", "short")).rejects.toThrow(CredentialError)
    await expect(writeCredentials(path, "admin", PASSWORD)).rejects.toThrow("refused: the user name is a placeholder")
    expect(readFileSync(path, "utf8")).toBe(before)
  })

  it("salts every write differently", async () => {
    const a = await hashCredential("owner", PASSWORD)
    const b = await hashCredential("owner", PASSWORD)
    expect(a.salt).not.toBe(b.salt)
    expect(a.hash).not.toBe(b.hash)
  })
})

describe("loadCredentials refuses an unusable file and says why (AC-6)", () => {
  it("missing", async () => {
    expect(await loadCredentials(path)).toEqual({
      ok: false,
      reason: "no dashboard credentials are set; run pnpm intranet set-password on the Mac Studio",
    })
  })

  it("empty", async () => {
    write("")
    expect(await loadCredentials(path)).toMatchObject({ ok: false, reason: expect.stringContaining("is empty") })
  })

  it("open to other users", async () => {
    await writeCredentials(path, "owner", PASSWORD)
    chmodSync(path, 0o644)
    expect(await loadCredentials(path)).toEqual({
      ok: false,
      reason: "the credentials file is open to other users (mode 644); chmod 600 it",
    })
  })

  it("owned by someone else", async () => {
    await writeCredentials(path, "owner", PASSWORD)
    expect(await loadCredentials(path, statSync(path).uid + 1)).toEqual({ ok: false, reason: "the credentials file belongs to another user" })
  })

  it("not a file, too large, or not JSON", async () => {
    mkdirSync(path, { recursive: true })
    expect(await loadCredentials(path)).toMatchObject({ reason: "the credentials path is not a regular file" })
    removeDir(path)
    write("x".repeat(5000))
    expect(await loadCredentials(path)).toMatchObject({ reason: "the credentials file is too large to be one" })
    write("{not json")
    expect(await loadCredentials(path)).toMatchObject({ reason: expect.stringContaining("malformed (not JSON)") })
  })

  it("malformed fields, each named without a value", async () => {
    const good = await hashCredential("owner", PASSWORD)
    const cases: [Record<string, unknown> | unknown, string][] = [
      [[], "not an object"],
      [{ ...good, version: 2 }, "unknown version"],
      [{ ...good, user: 5 }, "no user name"],
      [{ ...good, N: 1000 }, "scrypt N"],
      [{ ...good, N: 1024 }, "scrypt N"],
      [{ ...good, r: 2 }, "scrypt r"],
      [{ ...good, p: 9 }, "scrypt p"],
      [{ ...good, keylen: 8 }, "key length"],
      [{ ...good, salt: undefined }, "no salt or hash"],
      [{ ...good, salt: "c2hvcnQ=" }, "salt too short"],
      [{ ...good, hash: "c2hvcnQ=" }, "hash length"],
    ]
    for (const [raw, what] of cases) {
      expect(parseRecord(raw)).toEqual({ ok: false, reason: `the credentials file is malformed (${what}); run pnpm intranet set-password` })
    }
    expect(parseRecord({ ...good, user: "changeme" })).toEqual({ ok: false, reason: "the credentials file is unusable: the user name is a placeholder" })
    expect(parseRecord(good)).toMatchObject({ ok: true, record: good })
  })
})

describe("Credentials", () => {
  it("verifies both values and nothing else", async () => {
    await writeCredentials(path, "owner", PASSWORD)
    const credentials = new Credentials(path)
    expect(await credentials.verify("owner", PASSWORD)).toBe(true)
    expect(await credentials.verify("owner", PASSWORD + "x")).toBe(false)
    expect(await credentials.verify("Owner", PASSWORD)).toBe(false)
    expect(await credentials.verify("owner", "")).toBe(false)
    expect(await credentials.verify(undefined, null)).toBe(false)
    expect(await credentials.verify("owner", { toString: () => PASSWORD })).toBe(false)
    expect(await credentials.verify("owner", "x".repeat(2000))).toBe(false)
  })

  it("refuses everything while the file is unusable", async () => {
    const credentials = new Credentials(path)
    expect(await credentials.verify("owner", PASSWORD)).toBe(false)
    expect(await credentials.version()).toBeNull()
  })

  it("picks up a new password without a restart and logs readiness changes, never values", async () => {
    const lines: string[] = []
    const credentials = new Credentials(path, { log: (line) => lines.push(line) })
    await credentials.current()
    await writeCredentials(path, "owner", PASSWORD)
    expect(await credentials.verify("owner", PASSWORD)).toBe(true)
    const first = await credentials.version()
    await writeCredentials(path, "owner", "test-only-second-value-77")
    expect(await credentials.verify("owner", PASSWORD)).toBe(false)
    expect(await credentials.version()).not.toBe(first)
    chmodSync(path, 0o640)
    await credentials.current()
    expect(lines).toEqual([
      "control: every control action is refused: no dashboard credentials are set; run pnpm intranet set-password on the Mac Studio",
      "control: credentials ready",
      "control: every control action is refused: the credentials file is open to other users (mode 640); chmod 600 it",
    ])
    expect(lines.join("\n")).not.toContain(PASSWORD)
  })
})

describe("Sessions", () => {
  it("hands out random tokens with their own CSRF token, and expires them", () => {
    let now = 1000
    const sessions = new Sessions({ ttlMs: 100, now: () => now })
    const a = sessions.create()
    const b = sessions.create()
    expect(a.token).not.toBe(b.token)
    expect(a.session.csrf).not.toBe(a.token)
    expect(sessions.get(a.token)).toBe(a.session)
    expect(sessions.get("forged")).toBeNull()
    expect(sessions.get(null)).toBeNull()
    now += 100
    expect(sessions.get(a.token)).toBeNull()
    expect(sessions.size).toBe(1)
    sessions.create()
    expect(sessions.size).toBe(1)
  })

  it("keeps at most max sessions, dropping the oldest, and signs out on delete or clear", () => {
    const sessions = new Sessions({ max: 2 })
    const a = sessions.create()
    const b = sessions.create()
    const c = sessions.create()
    expect(sessions.get(a.token)).toBeNull()
    expect(sessions.get(b.token)).not.toBeNull()
    sessions.delete(b.token)
    sessions.delete(undefined)
    expect(sessions.get(b.token)).toBeNull()
    sessions.clear()
    expect(sessions.get(c.token)).toBeNull()
    expect(new Sessions().ttlMs).toBe(12 * 60 * 60 * 1000)
  })
})

describe("sameSecret", () => {
  it("compares in constant time and refuses different lengths", () => {
    expect(sameSecret("abc", "abc")).toBe(true)
    expect(sameSecret("abc", "abd")).toBe(false)
    expect(sameSecret("abc", "abcd")).toBe(false)
  })
})

describe("LoginLimiter", () => {
  it("locks an address out after max failures in the window, and only that address", () => {
    let now = 0
    const limiter = new LoginLimiter({ max: 3, windowMs: 60_000, now: () => now })
    for (let i = 0; i < 3; i++) {
      expect(limiter.retryAfter("10.0.0.2")).toBe(0)
      limiter.fail("10.0.0.2")
      now += 1000
    }
    expect(limiter.retryAfter("10.0.0.2")).toBe(57)
    expect(limiter.retryAfter("10.0.0.3")).toBe(0)
    now += 57_000
    expect(limiter.retryAfter("10.0.0.2")).toBe(0)
  })

  it("forgets an address on success, and bounds how many it remembers", () => {
    const limiter = new LoginLimiter({ max: 1, maxKeys: 2 })
    limiter.fail("a")
    expect(limiter.retryAfter("a")).toBeGreaterThan(0)
    limiter.succeed("a")
    expect(limiter.retryAfter("a")).toBe(0)
    limiter.fail("a")
    limiter.fail("b")
    limiter.fail("c")
    expect(limiter.retryAfter("a")).toBe(0)
    expect(limiter.retryAfter("c")).toBeGreaterThan(0)
  })
})
