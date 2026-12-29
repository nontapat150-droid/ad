import { randomUUID } from 'node:crypto';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { IMPORT_BYTES, PilotError } from './domain';
import { applyForAdmin, approveAdmin, type AdminApplication } from './line-admins';
import { addLineGroup, emptyLineGroups, selectLineGroup, type LineGroup, type LineGroups } from './line-groups';
import { Registry, RegistryConflict, TABLES, emptyRegistry, type JobVersion, type RegistryData, type Services, type StoredJob } from './storage';
import { SettingsStore, type SettingsPersistence } from './system-settings';
import { withZcomPictures } from './zcom-pictures';

const OWNER_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const OWNER_LOGIN_MAX_ATTEMPTS = 8;
const SETTINGS_ROW_ID = 'primary';
const LINE_GROUPS_ROW_ID = 'primary';

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS fibre_work_meta (
    k VARCHAR(64) NOT NULL,
    v BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (k)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `INSERT IGNORE INTO fibre_work_meta (k, v) VALUES ('revision', 0)`,
  `CREATE TABLE IF NOT EXISTS fibre_work_records (
    table_name VARCHAR(16) NOT NULL,
    id VARCHAR(128) NOT NULL,
    sort_index INT NOT NULL DEFAULT 0,
    rev INT NOT NULL DEFAULT 0,
    updated_at VARCHAR(64) NULL,
    data LONGTEXT NOT NULL,
    PRIMARY KEY (table_name, id),
    INDEX idx_fibre_work_records_table_sort (table_name, sort_index)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS fibre_work_files (
    id VARCHAR(128) NOT NULL,
    mime VARCHAR(128) NOT NULL,
    size INT NOT NULL,
    content LONGBLOB NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS fibre_system_settings (
    id VARCHAR(32) NOT NULL,
    payload LONGTEXT NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS fibre_line_admins (
    id VARCHAR(64) NOT NULL,
    display_name VARCHAR(255) NULL,
    requested_at BIGINT NOT NULL,
    approved_at BIGINT NULL,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS fibre_line_groups (
    id VARCHAR(64) NOT NULL,
    data LONGTEXT NOT NULL,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS fibre_owner_login_attempts (
    bucket VARCHAR(128) NOT NULL,
    attempts INT NOT NULL DEFAULT 0,
    window_start BIGINT NOT NULL,
    PRIMARY KEY (bucket)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

type GlobalMysql = typeof globalThis & {
  __fibreMysqlPool?: Pool;
  __fibreMysqlSchemaReady?: Promise<void>;
  __fibreSharedPool?: Pool;
};

export function setSharedMysqlPool(pool: Pool) {
  (globalThis as GlobalMysql).__fibreSharedPool = pool;
}

export function mysqlWorkStorage() {
  return process.env.FIBRE_STORAGE === 'mysql' || Boolean((globalThis as GlobalMysql).__fibreSharedPool);
}

function mysqlConfig() {
  const url = process.env.MYSQL_URL?.trim() || process.env.DATABASE_URL?.trim();
  const sslEnabled = process.env.MYSQL_SSL !== 'false';
  const ssl = sslEnabled ? { rejectUnauthorized: process.env.MYSQL_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined;
  const maxConnections = Math.min(20, Math.max(1, Number(process.env.MYSQL_POOL_LIMIT) || 5));
  if (url) {
    return { uri: url, waitForConnections: true, connectionLimit: maxConnections, ssl, timezone: 'Z', charset: 'utf8mb4' };
  }
  const host = process.env.MYSQL_HOST?.trim();
  const user = process.env.MYSQL_USER?.trim();
  const database = process.env.MYSQL_DATABASE?.trim();
  if (!host || !user || !database) {
    throw new PilotError('ยังไม่ได้ตั้งค่าการเชื่อมต่อฐานข้อมูล MySQL (MYSQL_HOST / MYSQL_USER / MYSQL_DATABASE หรือ MYSQL_URL)', 503);
  }
  return {
    host,
    port: Number(process.env.MYSQL_PORT) || 3306,
    user,
    password: process.env.MYSQL_PASSWORD ?? '',
    database,
    waitForConnections: true,
    connectionLimit: maxConnections,
    ssl,
    timezone: 'Z',
    charset: 'utf8mb4',
  };
}

export async function ensureFibreMysqlSchema(externalPool?: Pool): Promise<void> {
  const g = globalThis as GlobalMysql;
  if (externalPool) g.__fibreSharedPool = externalPool;
  const pool = await getPool();
  void pool;
}

async function getPool(): Promise<Pool> {
  const g = globalThis as GlobalMysql;
  if (!g.__fibreSharedPool && !g.__fibreMysqlPool) {
    const mysql = await import('mysql2/promise');
    const config = mysqlConfig();
    if ('uri' in config && config.uri) {
      const parsed = new URL(config.uri);
      g.__fibreMysqlPool = mysql.createPool({
        host: parsed.hostname,
        port: Number(parsed.port) || 3306,
        user: decodeURIComponent(parsed.username),
        password: decodeURIComponent(parsed.password),
        database: parsed.pathname.replace(/^\//u, ''),
        waitForConnections: config.waitForConnections,
        connectionLimit: config.connectionLimit,
        ssl: config.ssl,
        timezone: config.timezone,
        charset: config.charset,
      });
    } else {
      g.__fibreMysqlPool = mysql.createPool(config);
    }
  }
  const activePool = g.__fibreSharedPool ?? g.__fibreMysqlPool!;
  if (!g.__fibreMysqlSchemaReady) {
    g.__fibreMysqlSchemaReady = (async () => {
      for (const statement of SCHEMA_STATEMENTS) {
        await activePool.query(statement);
      }
    })().catch(error => {
      g.__fibreMysqlSchemaReady = undefined;
      throw error;
    });
  }
  await g.__fibreMysqlSchemaReady;
  return activePool;
}

async function withTransaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const pool = await getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

type RecordRow = RowDataPacket & {
  table_name: string;
  id: string;
  sort_index: number;
  rev: number;
  updated_at: string | null;
  data: string;
};

type Item = RegistryData[keyof RegistryData][number];

function recordDelta(before: RegistryData, after: RegistryData) {
  const put: { table: string; id: string; index: number; updatedAt: string | null; data: string }[] = [];
  const remove: { table: string; id: string }[] = [];
  for (const table of TABLES) {
    const previous = new Map(before[table].map((record, index) => [record.id, { record, index }]));
    for (const [index, record] of after[table].entries()) {
      const old = previous.get(record.id);
      previous.delete(record.id);
      if (!old || old.index !== index || JSON.stringify(old.record) !== JSON.stringify(record)) {
        const updatedAt = 'updatedAt' in record && typeof record.updatedAt === 'string' ? record.updatedAt : null;
        put.push({ table, id: record.id, index, updatedAt, data: JSON.stringify(record) });
      }
    }
    for (const id of previous.keys()) remove.push({ table, id });
  }
  return { put, remove };
}

export function createMysqlFibreStorage(pool?: Pool) {
  if (pool) setSharedMysqlPool(pool);
  return {
    services: mysqlWorkServices,
    settings: mysqlSettings,
    lineAdmins: mysqlLineAdmins,
    lineGroups: mysqlLineGroups,
    ensureSchema: () => ensureFibreMysqlSchema(pool),
  };
}

export function mysqlWorkServices(): Services {
  let revision = 0;
  const registry = new Registry({
    async load() {
      return withTransaction(async conn => {
        const [metaRows] = await conn.query<(RowDataPacket & { v: number })[]>(
          'SELECT v FROM fibre_work_meta WHERE k = ? LOCK IN SHARE MODE',
          ['revision'],
        );
        revision = Number(metaRows[0]?.v ?? 0);
        const [rows] = await conn.query<RecordRow[]>(
          'SELECT table_name, id, sort_index, data FROM fibre_work_records ORDER BY table_name ASC, sort_index ASC',
        );
        const data = emptyRegistry();
        for (const row of rows) {
          const table = row.table_name as keyof RegistryData;
          if (!TABLES.includes(table)) continue;
          (data[table] as Item[]).push(JSON.parse(row.data) as Item);
        }
        return data;
      });
    },
    async loadJob(id) {
      const pool = await getPool();
      const [rows] = await pool.query<RecordRow[]>(
        'SELECT data FROM fibre_work_records WHERE table_name = ? AND id = ? LIMIT 1',
        ['jobs', id],
      );
      return rows[0] ? JSON.parse(rows[0].data) as StoredJob : undefined;
    },
    async loadJobVersioned(id) {
      const pool = await getPool();
      const [rows] = await pool.query<RecordRow[]>(
        'SELECT rev, updated_at, data FROM fibre_work_records WHERE table_name = ? AND id = ? LIMIT 1',
        ['jobs', id],
      );
      if (!rows[0]) return undefined;
      const job = JSON.parse(rows[0].data) as StoredJob;
      return {
        job,
        version: { rev: Number(rows[0].rev ?? 0), updatedAt: rows[0].updated_at ?? '' },
      };
    },
    async commit(before, after) {
      const changes = recordDelta(before, after);
      if (!changes.put.length && !changes.remove.length) return;
      await withTransaction(async conn => {
        const [metaRows] = await conn.query<(RowDataPacket & { v: number })[]>(
          'SELECT v FROM fibre_work_meta WHERE k = ? FOR UPDATE',
          ['revision'],
        );
        const current = Number(metaRows[0]?.v ?? 0);
        if (current !== revision) throw new RegistryConflict();
        for (const row of changes.put) {
          await conn.query(
            `INSERT INTO fibre_work_records (table_name, id, sort_index, rev, updated_at, data)
             VALUES (?, ?, ?, 1, ?, ?)
             ON DUPLICATE KEY UPDATE
               sort_index = VALUES(sort_index),
               rev = rev + 1,
               updated_at = VALUES(updated_at),
               data = VALUES(data)`,
            [row.table, row.id, row.index, row.updatedAt, row.data],
          );
        }
        for (const row of changes.remove) {
          await conn.query('DELETE FROM fibre_work_records WHERE table_name = ? AND id = ?', [row.table, row.id]);
        }
        await conn.query(
          'INSERT INTO fibre_work_meta (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = v + 1',
          ['revision', 1],
        );
        revision = current + 1;
      });
    },
    async commitJob(id, version: JobVersion, record: StoredJob) {
      await withTransaction(async conn => {
        const expectedUpdatedAt = version.updatedAt === '' ? null : version.updatedAt;
        const [result] = await conn.query<ResultSetHeader>(
          `UPDATE fibre_work_records
           SET rev = rev + 1, updated_at = ?, data = ?
           WHERE table_name = ? AND id = ? AND rev = ? AND (updated_at = ? OR (updated_at IS NULL AND ? IS NULL))`,
          [record.updatedAt, JSON.stringify(record), 'jobs', id, version.rev, expectedUpdatedAt, expectedUpdatedAt],
        );
        if (result.affectedRows === 0) {
          const [exists] = await conn.query<RowDataPacket[]>(
            'SELECT id FROM fibre_work_records WHERE table_name = ? AND id = ? LIMIT 1',
            ['jobs', id],
          );
          if (!exists.length) throw new PilotError('ไม่พบงาน', 404);
          throw new RegistryConflict();
        }
        await conn.query(
          'INSERT INTO fibre_work_meta (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = v + 1',
          ['revision', 1],
        );
      });
    },
  }, { fresh: true });

  return {
    registry,
    files: withZcomPictures({
      async reserve() { return randomUUID(); },
      async folder() { /* MySQL stores files directly by UUID. */ },
      async put(id, _name, _parent, mime, bytes) {
        if (!bytes.byteLength || bytes.byteLength > IMPORT_BYTES) {
          throw new PilotError('ขนาดไฟล์เกินกำหนด', 413);
        }
        const pool = await getPool();
        await pool.query(
          'INSERT IGNORE INTO fibre_work_files (id, mime, size, content) VALUES (?, ?, ?, ?)',
          [id, mime || 'application/octet-stream', bytes.byteLength, bytes],
        );
      },
      async get(id) {
        const pool = await getPool();
        const [rows] = await pool.query<(RowDataPacket & { mime: string; content: Buffer })[]>(
          'SELECT mime, content FROM fibre_work_files WHERE id = ? LIMIT 1',
          [id],
        );
        if (!rows[0]) throw new PilotError('ไม่พบไฟล์งาน', 404);
        return { mime: rows[0].mime || 'application/octet-stream', bytes: Buffer.from(rows[0].content) };
      },
    }, {
      ZCOM_PHOTO_ENDPOINT: process.env.ZCOM_PHOTO_ENDPOINT,
      ZCOM_PHOTO_TOKEN: process.env.ZCOM_PHOTO_TOKEN,
    }),
  };
}

export function mysqlSettings(environment = process.env): { store: SettingsStore; readRaw: () => Promise<string | null> } {
  const secret = environment.SYSTEM_SETTINGS_SECRET || environment.SESSION_SECRET || environment.JWT_SECRET;
  if (!secret || secret.length < 32) throw new PilotError('ตั้งคีย์เข้ารหัสระบบอย่างน้อย 32 ตัวอักษร', 503);
  const persistence: SettingsPersistence = {
    async read() {
      const pool = await getPool();
      const [rows] = await pool.query<(RowDataPacket & { payload: string })[]>(
        'SELECT payload FROM fibre_system_settings WHERE id = ? LIMIT 1',
        [SETTINGS_ROW_ID],
      );
      return rows[0]?.payload ?? null;
    },
    async compareAndSet(previous, next) {
      return withTransaction(async conn => {
        const [rows] = await conn.query<(RowDataPacket & { payload: string })[]>(
          'SELECT payload FROM fibre_system_settings WHERE id = ? FOR UPDATE',
          [SETTINGS_ROW_ID],
        );
        const current = rows[0]?.payload ?? null;
        if (current !== previous) return false;
        await conn.query(
          'INSERT INTO fibre_system_settings (id, payload) VALUES (?, ?) ON DUPLICATE KEY UPDATE payload = VALUES(payload)',
          [SETTINGS_ROW_ID, next],
        );
        return true;
      });
    },
  };
  return { store: new SettingsStore(persistence, secret), readRaw: persistence.read };
}

type AdminRow = RowDataPacket & {
  id: string;
  display_name: string | null;
  requested_at: number;
  approved_at: number | null;
};

function rowToAdmin(row: AdminRow): AdminApplication {
  return {
    id: row.id,
    ...(row.display_name ? { displayName: row.display_name } : {}),
    requestedAt: Number(row.requested_at),
    ...(row.approved_at !== null && row.approved_at !== undefined ? { approvedAt: Number(row.approved_at) } : {}),
  };
}

export function mysqlLineAdmins() {
  return {
    async list(): Promise<AdminApplication[]> {
      const pool = await getPool();
      const [rows] = await pool.query<AdminRow[]>(
        'SELECT id, display_name, requested_at, approved_at FROM fibre_line_admins ORDER BY requested_at DESC',
      );
      return rows.map(rowToAdmin);
    },
    async read(id: string): Promise<AdminApplication | null> {
      const pool = await getPool();
      const [rows] = await pool.query<AdminRow[]>(
        'SELECT id, display_name, requested_at, approved_at FROM fibre_line_admins WHERE id = ? LIMIT 1',
        [id],
      );
      return rows[0] ? rowToAdmin(rows[0]) : null;
    },
    async apply(id: string, displayName?: string): Promise<AdminApplication> {
      return withTransaction(async conn => {
        const [rows] = await conn.query<AdminRow[]>(
          'SELECT id, display_name, requested_at, approved_at FROM fibre_line_admins WHERE id = ? FOR UPDATE',
          [id],
        );
        const current = rows[0] ? rowToAdmin(rows[0]) : undefined;
        const next = applyForAdmin(current, { id, ...(displayName ? { displayName } : {}) }, Date.now());
        if (!current) {
          await conn.query(
            'INSERT INTO fibre_line_admins (id, display_name, requested_at, approved_at) VALUES (?, ?, ?, ?)',
            [next.id, next.displayName ?? null, next.requestedAt, next.approvedAt ?? null],
          );
        } else if (next.displayName !== current.displayName) {
          await conn.query(
            'UPDATE fibre_line_admins SET display_name = ? WHERE id = ?',
            [next.displayName ?? null, id],
          );
        }
        return next;
      });
    },
    async approve(id: string): Promise<AdminApplication> {
      return withTransaction(async conn => {
        const [rows] = await conn.query<AdminRow[]>(
          'SELECT id, display_name, requested_at, approved_at FROM fibre_line_admins WHERE id = ? FOR UPDATE',
          [id],
        );
        const current = rows[0] ? rowToAdmin(rows[0]) : undefined;
        const next = approveAdmin(current, Date.now());
        if (!next) throw new PilotError('ไม่พบคำขอที่ต้องการอนุมัติ', 404);
        await conn.query('UPDATE fibre_line_admins SET approved_at = ? WHERE id = ?', [next.approvedAt ?? Date.now(), id]);
        return next;
      });
    },
  };
}

export function mysqlLineGroups() {
  async function readState(conn?: PoolConnection): Promise<LineGroups> {
    const executor = conn ?? await getPool();
    const [rows] = await executor.query<(RowDataPacket & { data: string })[]>(
      'SELECT data FROM fibre_line_groups WHERE id = ? LIMIT 1' + (conn ? ' FOR UPDATE' : ''),
      [LINE_GROUPS_ROW_ID],
    );
    if (!rows[0]) return emptyLineGroups();
    return JSON.parse(rows[0].data) as LineGroups;
  }

  return {
    list: () => readState(),
    async discover(group: LineGroup): Promise<void> {
      await withTransaction(async conn => {
        const next = addLineGroup(await readState(conn), group);
        await conn.query(
          'INSERT INTO fibre_line_groups (id, data) VALUES (?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data)',
          [LINE_GROUPS_ROW_ID, JSON.stringify(next)],
        );
      });
    },
    async select(group: LineGroup): Promise<LineGroups> {
      return withTransaction(async conn => {
        const next = selectLineGroup(await readState(conn), group.id);
        await conn.query(
          'INSERT INTO fibre_line_groups (id, data) VALUES (?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data)',
          [LINE_GROUPS_ROW_ID, JSON.stringify(next)],
        );
        return next;
      });
    },
    active: async (fallback = process.env.LINE_TEST_GROUP_ID) => (await readState()).activeId ?? fallback,
  };
}

export async function mysqlOwnerLoginAttempt(bucket: string): Promise<void> {
  const now = Date.now();
  const allowed = await withTransaction(async conn => {
    const [rows] = await conn.query<(RowDataPacket & { attempts: number; window_start: number })[]>(
      'SELECT attempts, window_start FROM fibre_owner_login_attempts WHERE bucket = ? FOR UPDATE',
      [bucket],
    );
    const current = rows[0];
    if (!current || now - Number(current.window_start) >= OWNER_LOGIN_WINDOW_MS) {
      await conn.query(
        'INSERT INTO fibre_owner_login_attempts (bucket, attempts, window_start) VALUES (?, 1, ?) ON DUPLICATE KEY UPDATE attempts = 1, window_start = VALUES(window_start)',
        [bucket, now],
      );
      return true;
    }
    if (Number(current.attempts) >= OWNER_LOGIN_MAX_ATTEMPTS) return false;
    await conn.query('UPDATE fibre_owner_login_attempts SET attempts = attempts + 1 WHERE bucket = ?', [bucket]);
    return true;
  });
  if (!allowed) throw new PilotError('ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอแล้วลองใหม่', 429);
}
