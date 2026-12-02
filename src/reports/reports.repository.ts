import { Injectable } from '@nestjs/common';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resourceListSchema, type Resource } from '../calculator/resource.schema.js';
import { dataDir } from '../pricing/price-store.service.js';

@Injectable()
export class ReportsRepository {
  private cache: Resource[] | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  get file() {
    return join(dataDir(), 'reports.json');
  }

  async list(): Promise<Resource[]> {
    if (this.cache) return this.cache;
    try {
      const parsed = resourceListSchema.safeParse(JSON.parse(await readFile(this.file, 'utf8')));
      this.cache = parsed.success ? parsed.data : [];
    } catch {
      this.cache = [];
    }
    return this.cache;
  }

  /** Serializa as escritas para evitar condições de corrida. */
  async mutate<T>(fn: (items: Resource[]) => T): Promise<T> {
    const run = this.queue.then(async () => {
      const items = [...(await this.list())];
      const result = fn(items);
      await mkdir(dataDir(), { recursive: true });
      const tmp = this.file + '.tmp';
      await writeFile(tmp, JSON.stringify(items, null, 2) + '\n');
      await rename(tmp, this.file);
      this.cache = items;
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
