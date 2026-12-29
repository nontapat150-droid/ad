import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Batch, BatchRow, Job, Review } from './domain';
import type { GeminiFinding, GeminiReview } from './ai-review';
import { PilotError } from './domain';

export type StoredJob = Job & {
  gemini?: GeminiReview & {
    inputKey: string;
    attemptId: string;
    findingsModel?: string;
    findingsByChecksum?: Record<string, GeminiFinding>;
  };
  closeoutGroup?: string;
};
export type RegistryData = {
  batches: Batch[];
  rows: BatchRow[];
  jobs: StoredJob[];
  reviews: Review[];
};
export const TABLES = ['batches', 'rows', 'jobs', 'reviews'] as const;
export function emptyRegistry(): RegistryData { return { batches: [], rows: [], jobs: [], reviews: [] }; }

export type JobVersion = { rev: number; updatedAt: string };

export interface RegistryBackend {
  load(): Promise<RegistryData>;
  loadJob?(id: string): Promise<StoredJob | undefined>;
  loadJobVersioned?(id: string): Promise<{ job: StoredJob; version: JobVersion } | undefined>;
  commit(previous: RegistryData, data: RegistryData): Promise<void>;
  commitJob?(id: string, version: JobVersion, record: StoredJob): Promise<void>;
}

export class RegistryConflict extends Error {}

export class Registry {
  private snapshot?: RegistryData;
  private pending: Promise<unknown> = Promise.resolve();

  constructor(private readonly backend: RegistryBackend, private readonly options: { fresh?: boolean } = {}) {}

  private async current() {
    return this.options.fresh ? this.backend.load() : (this.snapshot ??= await this.backend.load());
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.catch(() => {});
    return result;
  }

  read<T>(select: (data: RegistryData) => T): Promise<T> {
    return this.run(async () => {
      return structuredClone(select(await this.current()));
    });
  }

  readJob(id: string): Promise<StoredJob | undefined> {
    const loadJob = this.backend.loadJob;
    return loadJob ? this.run(() => loadJob(id)) : this.read(data => data.jobs.find(item => item.id === id));
  }

  changeJob<T>(id: string, change: (job: StoredJob) => T): Promise<T> {
    const loadJobVersioned = this.backend.loadJobVersioned;
    const commitJob = this.backend.commitJob;
    if (!loadJobVersioned || !commitJob) {
      return this.change(data => {
        const job = data.jobs.find(item => item.id === id);
        if (!job) throw new PilotError('ไม่พบงาน', 404);
        return change(job);
      });
    }
    return this.run(async () => {
      for (let attempt = 0; ; attempt++) {
        const loaded = await loadJobVersioned(id);
        if (!loaded) throw new PilotError('ไม่พบงาน', 404);
        const updated = structuredClone(loaded.job);
        const result = change(updated);
        if (JSON.stringify(loaded.job) === JSON.stringify(updated)) return structuredClone(result);
        try {
          await commitJob(id, loaded.version, updated);
          this.snapshot = undefined;
          return structuredClone(result);
        } catch (error) {
          this.snapshot = undefined;
          if (!(error instanceof RegistryConflict)) throw error;
          if (attempt === 3) throw new PilotError('มีงานบันทึกพร้อมกัน กรุณาลองอีกครั้ง', 409);
        }
      }
    });
  }

  change<T>(change: (data: RegistryData) => T): Promise<T> {
    return this.run(async () => {
      for (let attempt = 0; ; attempt++) {
        const previous = await this.current();
        const updated = structuredClone(previous);
        const result = change(updated);
        try {
          await this.backend.commit(previous, updated);
          if (!this.options.fresh) this.snapshot = updated;
          return structuredClone(result);
        } catch (error) {
          // A lost response can mean the write succeeded. Reload before reusing positions.
          this.snapshot = undefined;
          if (!(error instanceof RegistryConflict)) throw error;
          if (attempt === 3) throw new PilotError('มีงานบันทึกพร้อมกัน กรุณาลองอีกครั้ง', 409);
        }
      }
    });
  }
}

export interface FileStore {
  reserve(kind?: 'photo'): Promise<string>;
  folder(id: string, name: string): Promise<void>;
  put(id: string, name: string, parent: string | null, mime: string, bytes: Buffer): Promise<void>;
  get(id: string): Promise<{ mime: string; bytes: Buffer }>;
}

export type Services = { registry: Registry; files: FileStore };

async function atomicWrite(path: string, value: string | Buffer) {
  const temp = path + '.' + randomUUID() + '.tmp';
  await writeFile(temp, value, { flag: 'wx' });
  await rename(temp, path);
}

export function createDiskServices(directory: string): Services {
  const registry = new Registry({
    async load() {
      try { return JSON.parse(await readFile(join(directory, 'registry.json'), 'utf8')) as RegistryData; }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyRegistry();
        throw error;
      }
    },
    async commit(previous, data) {
      if (JSON.stringify(previous) === JSON.stringify(data)) return;
      await mkdir(directory, { recursive: true });
      await atomicWrite(join(directory, 'registry.json'), JSON.stringify(data));
    },
  });
  const filesDir = join(directory, 'files');
  function filePath(id: string) {
    if (!/^[a-f0-9-]{36}$/iu.test(id)) throw new PilotError('ไม่พบไฟล์', 404);
    return join(filesDir, id);
  }
  const files: FileStore = {
    async reserve() { return randomUUID(); },
    async folder(id) { await mkdir(filePath(id), { recursive: true }); },
    async put(id, name, parent, mime, bytes) {
      await mkdir(filesDir, { recursive: true });
      const base = filePath(id);
      await atomicWrite(base + '.data', bytes);
      await atomicWrite(base + '.json', JSON.stringify({ name, parent, mime }));
    },
    async get(id) {
      const base = filePath(id);
      try {
        const metadata = JSON.parse(await readFile(base + '.json', 'utf8')) as { mime: string };
        return { mime: metadata.mime, bytes: await readFile(base + '.data') };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new PilotError('ไม่พบไฟล์หลักฐาน', 404);
        throw error;
      }
    },
  };
  return { registry, files };
}
