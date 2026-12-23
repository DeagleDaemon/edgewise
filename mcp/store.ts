import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import { readFileSync } from 'node:fs';

export interface User { id: number; email: string; passwordHash: string; disabled: boolean; admin: boolean; createdAt: number }
export interface AuditEvent { userId?: number | null; email?: string | null; action: string; detail?: string | null; ip?: string | null; at?: number }
export interface AuditRow { id: number; at: number; userId: number | null; email: string | null; action: string; detail: string | null; ip: string | null }
export interface DiagramInfo { id: number; name: string; createdAt: number; updatedAt: number }
export interface TokenRow { id: number; name: string; createdAt: number; lastUsedAt: number | null }

/** Everything the accounts need from a database. MySQL in production, memory in tests. Times are epoch milliseconds. */
export interface Store {
  migrate(): Promise<void>;
  userByEmail(email: string): Promise<User | undefined>;
  createUser(email: string, passwordHash: string): Promise<User | undefined>; // undefined when the email is taken
  setPassword(userId: number, passwordHash: string): Promise<void>; // also signs the user out everywhere
  setDisabled(userId: number, disabled: boolean): Promise<void>;
  setAdmin(userId: number, admin: boolean): Promise<void>; // administrators can read the audit log
  deleteUser(userId: number): Promise<void>; // with their sessions and tokens
  listUsers(): Promise<User[]>;
  createSession(hash: string, userId: number, expiresAt: number): Promise<void>;
  sessionUser(hash: string): Promise<User | undefined>;
  deleteSession(hash: string): Promise<void>;
  createToken(userId: number, name: string, hash: string): Promise<number>;
  listTokens(userId: number): Promise<TokenRow[]>;
  revokeToken(userId: number, id: number): Promise<boolean>;
  tokenUser(hash: string): Promise<User | undefined>;
  /** Append-only record of who did what. Rows keep the email as it was, so they still read after an account is deleted. */
  audit(e: AuditEvent): Promise<void>;
  auditList(q: { email?: string; since?: number; limit: number }): Promise<AuditRow[]>; // newest first
  /** A person's stored diagrams. Every call is scoped to the owner, so one account can never reach another's. `data` is the diagram file as JSON text. */
  diagramList(userId: number): Promise<DiagramInfo[]>; // most recently updated first, without the data
  diagramGet(userId: number, id: number): Promise<(DiagramInfo & { data: string }) | undefined>;
  diagramCreate(userId: number, name: string, data: string): Promise<number>;
  diagramUpdate(userId: number, id: number, name: string, data: string): Promise<boolean>;
  diagramDelete(userId: number, id: number): Promise<boolean>;
  close(): Promise<void>;
}

const MIGRATIONS: [string, string[]][] = [
  ['001-accounts', [
    `CREATE TABLE users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(254) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      disabled TINYINT(1) NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE sessions (
      token_hash CHAR(64) PRIMARY KEY,
      user_id INT NOT NULL,
      expires_at BIGINT NOT NULL,
      INDEX (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE access_tokens (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      name VARCHAR(80) NOT NULL,
      token_hash CHAR(64) NOT NULL UNIQUE,
      created_at BIGINT NOT NULL,
      last_used_at BIGINT NULL,
      INDEX (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  ]],
  ['002-audit-log', [
    `CREATE TABLE audit_log (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      at BIGINT NOT NULL,
      user_id INT NULL,
      email VARCHAR(254) NULL,
      action VARCHAR(40) NOT NULL,
      detail VARCHAR(255) NULL,
      ip VARCHAR(45) NULL,
      INDEX (at),
      INDEX (email, at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  ]],
  ['003-admin-flag', ['ALTER TABLE users ADD COLUMN is_admin TINYINT(1) NOT NULL DEFAULT 0']],
  ['004-diagrams', [
    `CREATE TABLE diagrams (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      name VARCHAR(120) NOT NULL,
      data MEDIUMTEXT NOT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      INDEX (user_id, updated_at),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  ]],
];

const isLoopback = (h: string) => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(h);

/** Loopback connections (the database on this machine) need no TLS; anything else must use TLS, checked against DATABASE_CA when given. */
export function connectionOptions(url: string): mysql.PoolOptions {
  const host = new URL(url).hostname;
  const base: mysql.PoolOptions = { uri: url, supportBigNumbers: true, bigNumberStrings: false, connectionLimit: 5 };
  if (isLoopback(host)) return { ...base, allowPublicKeyRetrieval: true }; // nobody can sit between a process and its own machine
  const ca = process.env.DATABASE_CA;
  return { ...base, ssl: { minVersion: 'TLSv1.2', ...(ca ? { ca: readFileSync(ca) } : {}) } };
}

type Row = RowDataPacket & { id: number; email: string; password_hash: string; disabled: number; is_admin: number; created_at: number };
const user = (r: Row): User => ({ id: r.id, email: r.email, passwordHash: r.password_hash, disabled: !!r.disabled, admin: !!r.is_admin, createdAt: r.created_at });
const U = 'u.id, u.email, u.password_hash, u.disabled, u.is_admin, u.created_at';

export function mysqlStore(url: string): Store {
  const pool: Pool = mysql.createPool(connectionOptions(url));
  const rows = async <T extends RowDataPacket>(sql: string, args: unknown[] = []) => (await pool.execute<T[]>(sql, args as never[]))[0];
  return {
    async migrate() {
      await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(128) PRIMARY KEY, applied_at BIGINT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
      const done = new Set((await rows<RowDataPacket & { name: string }>('SELECT name FROM schema_migrations')).map(r => r.name));
      for (const [name, statements] of MIGRATIONS) {
        if (done.has(name)) continue;
        for (const s of statements) await pool.query(s);
        await pool.execute('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)', [name, Date.now()]);
      }
    },
    async userByEmail(email) { const r = (await rows<Row>(`SELECT ${U} FROM users u WHERE u.email = ?`, [email]))[0]; return r && user(r); },
    async createUser(email, hash) {
      try {
        await pool.execute('INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)', [email, hash, Date.now()]);
      } catch (e) { if ((e as { code?: string }).code === 'ER_DUP_ENTRY') return undefined; throw e; }
      return (await this.userByEmail(email))!;
    },
    async setPassword(id, hash) {
      await pool.execute('UPDATE users SET password_hash = ? WHERE id = ?', [hash, id]);
      await pool.execute('DELETE FROM sessions WHERE user_id = ?', [id]);
    },
    async setDisabled(id, disabled) {
      await pool.execute('UPDATE users SET disabled = ? WHERE id = ?', [disabled ? 1 : 0, id]);
      if (disabled) await pool.execute('DELETE FROM sessions WHERE user_id = ?', [id]);
    },
    async setAdmin(id, admin) { await pool.execute('UPDATE users SET is_admin = ? WHERE id = ?', [admin ? 1 : 0, id]); },
    async deleteUser(id) { await pool.execute('DELETE FROM users WHERE id = ?', [id]); }, // sessions and tokens go with it (ON DELETE CASCADE)
    async listUsers() { return (await rows<Row>(`SELECT ${U} FROM users u ORDER BY u.id`)).map(user); },
    async createSession(hash, userId, expiresAt) {
      await pool.execute('DELETE FROM sessions WHERE expires_at < ?', [Date.now()]); // housekeeping, so expired rows do not pile up
      await pool.execute('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', [hash, userId, expiresAt]);
    },
    async sessionUser(hash) {
      const r = (await rows<Row>(`SELECT ${U} FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`, [hash, Date.now()]))[0];
      return r && user(r);
    },
    async deleteSession(hash) { await pool.execute('DELETE FROM sessions WHERE token_hash = ?', [hash]); },
    async createToken(userId, name, hash) {
      const [r] = await pool.execute<ResultSetHeader>('INSERT INTO access_tokens (user_id, name, token_hash, created_at) VALUES (?, ?, ?, ?)', [userId, name, hash, Date.now()]);
      return r.insertId;
    },
    async listTokens(userId) {
      return (await rows<RowDataPacket & { id: number; name: string; created_at: number; last_used_at: number | null }>('SELECT id, name, created_at, last_used_at FROM access_tokens WHERE user_id = ? ORDER BY id', [userId]))
        .map(r => ({ id: r.id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
    },
    async revokeToken(userId, id) { return (await pool.execute<ResultSetHeader>('DELETE FROM access_tokens WHERE id = ? AND user_id = ?', [id, userId]))[0].affectedRows > 0; },
    async tokenUser(hash) {
      const r = (await rows<Row & { tid: number }>(`SELECT ${U}, t.id AS tid FROM access_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND u.disabled = 0`, [hash]))[0];
      if (!r) return undefined;
      void pool.execute('UPDATE access_tokens SET last_used_at = ? WHERE id = ?', [Date.now(), r.tid]).catch(() => {});
      return user(r);
    },
    async audit(e) {
      await pool.execute('INSERT INTO audit_log (at, user_id, email, action, detail, ip) VALUES (?, ?, ?, ?, ?, ?)',
        [e.at ?? Date.now(), e.userId ?? null, e.email?.slice(0, 254) ?? null, e.action.slice(0, 40), e.detail?.slice(0, 255) ?? null, e.ip?.slice(0, 45) ?? null]);
    },
    async auditList({ email, since, limit }) {
      const where = [email ? 'email = ?' : '', since ? 'at >= ?' : ''].filter(Boolean).join(' AND ');
      const args = [...(email ? [email] : []), ...(since ? [since] : [])];
      return (await rows<RowDataPacket & { id: number; at: number; user_id: number | null; email: string | null; action: string; detail: string | null; ip: string | null }>(
        `SELECT id, at, user_id, email, action, detail, ip FROM audit_log ${where ? 'WHERE ' + where : ''} ORDER BY id DESC LIMIT ${Math.min(Math.max(1, Math.floor(limit)), 10000)}`, args))
        .map(r => ({ id: r.id, at: r.at, userId: r.user_id, email: r.email, action: r.action, detail: r.detail, ip: r.ip }));
    },
    async diagramList(userId) {
      return (await rows<RowDataPacket & { id: number; name: string; created_at: number; updated_at: number }>('SELECT id, name, created_at, updated_at FROM diagrams WHERE user_id = ? ORDER BY updated_at DESC, id DESC', [userId]))
        .map(r => ({ id: r.id, name: r.name, createdAt: r.created_at, updatedAt: r.updated_at }));
    },
    async diagramGet(userId, id) {
      const r = (await rows<RowDataPacket & { id: number; name: string; data: string; created_at: number; updated_at: number }>('SELECT id, name, data, created_at, updated_at FROM diagrams WHERE id = ? AND user_id = ?', [id, userId]))[0];
      return r && { id: r.id, name: r.name, data: r.data, createdAt: r.created_at, updatedAt: r.updated_at };
    },
    async diagramCreate(userId, name, data) {
      const now = Date.now();
      return (await pool.execute<ResultSetHeader>('INSERT INTO diagrams (user_id, name, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [userId, name, data, now, now]))[0].insertId;
    },
    async diagramUpdate(userId, id, name, data) { return (await pool.execute<ResultSetHeader>('UPDATE diagrams SET name = ?, data = ?, updated_at = ? WHERE id = ? AND user_id = ?', [name, data, Date.now(), id, userId]))[0].affectedRows > 0; },
    async diagramDelete(userId, id) { return (await pool.execute<ResultSetHeader>('DELETE FROM diagrams WHERE id = ? AND user_id = ?', [id, userId]))[0].affectedRows > 0; },
    close: () => pool.end(),
  };
}

export function memoryStore(): Store {
  let nextUser = 1, nextToken = 1;
  const users = new Map<number, User>(), sessions = new Map<string, { userId: number; expiresAt: number }>();
  const tokens = new Map<number, { userId: number; name: string; hash: string; createdAt: number; lastUsedAt: number | null }>();
  const log: AuditRow[] = [];
  let nextDiagram = 1;
  const diagrams = new Map<number, DiagramInfo & { userId: number; data: string }>();
  const live = (id: number) => { const u = users.get(id); return u && !u.disabled ? u : undefined; };
  return {
    async migrate() {},
    async userByEmail(email) { return [...users.values()].find(u => u.email === email); },
    async createUser(email, passwordHash) {
      if ([...users.values()].some(u => u.email === email)) return undefined;
      const u = { id: nextUser++, email, passwordHash, disabled: false, admin: false, createdAt: Date.now() };
      users.set(u.id, u); return u;
    },
    async setPassword(id, hash) { users.get(id)!.passwordHash = hash; for (const [k, s] of sessions) if (s.userId === id) sessions.delete(k); },
    async setDisabled(id, disabled) { users.get(id)!.disabled = disabled; if (disabled) for (const [k, s] of sessions) if (s.userId === id) sessions.delete(k); },
    async setAdmin(id, admin) { users.get(id)!.admin = admin; },
    async deleteUser(id) { users.delete(id); for (const [k, s] of sessions) if (s.userId === id) sessions.delete(k); for (const [k, x] of tokens) if (x.userId === id) tokens.delete(k); },
    async listUsers() { return [...users.values()]; },
    async createSession(hash, userId, expiresAt) { sessions.set(hash, { userId, expiresAt }); },
    async sessionUser(hash) { const s = sessions.get(hash); return s && s.expiresAt > Date.now() ? live(s.userId) : undefined; },
    async deleteSession(hash) { sessions.delete(hash); },
    async createToken(userId, name, hash) { const id = nextToken++; tokens.set(id, { userId, name, hash, createdAt: Date.now(), lastUsedAt: null }); return id; },
    async listTokens(userId) { return [...tokens].filter(([, t]) => t.userId === userId).map(([id, t]) => ({ id, name: t.name, createdAt: t.createdAt, lastUsedAt: t.lastUsedAt })); },
    async revokeToken(userId, id) { return tokens.get(id)?.userId === userId && tokens.delete(id); },
    async tokenUser(hash) { const t = [...tokens.values()].find(x => x.hash === hash); if (!t) return undefined; t.lastUsedAt = Date.now(); return live(t.userId); },
    async audit(e) { log.push({ id: log.length + 1, at: e.at ?? Date.now(), userId: e.userId ?? null, email: e.email ?? null, action: e.action, detail: e.detail ?? null, ip: e.ip ?? null }); },
    async auditList({ email, since, limit }) { return log.filter(r => (!email || r.email === email) && (!since || r.at >= since)).reverse().slice(0, limit); },
    async diagramList(userId) { return [...diagrams.values()].filter(d => d.userId === userId).sort((a, b) => b.updatedAt - a.updatedAt || b.id - a.id).map(({ id, name, createdAt, updatedAt }) => ({ id, name, createdAt, updatedAt })); },
    async diagramGet(userId, id) { const d = diagrams.get(id); return d?.userId === userId ? { id, name: d.name, data: d.data, createdAt: d.createdAt, updatedAt: d.updatedAt } : undefined; },
    async diagramCreate(userId, name, data) { const id = nextDiagram++, now = Date.now(); diagrams.set(id, { id, userId, name, data, createdAt: now, updatedAt: now }); return id; },
    async diagramUpdate(userId, id, name, data) { const d = diagrams.get(id); if (d?.userId !== userId) return false; Object.assign(d, { name, data, updatedAt: Date.now() }); return true; },
    async diagramDelete(userId, id) { return diagrams.get(id)?.userId === userId && diagrams.delete(id); },
    async close() {},
  };
}
