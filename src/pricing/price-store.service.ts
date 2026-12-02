import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Provider } from '../catalog/catalog.types.js';
import type { PriceData, RegionPrices } from './pricing.types.js';

export const dataDir = () => process.env.DATA_DIR ?? join(process.cwd(), 'data');

@Injectable()
export class PriceStore implements OnModuleInit {
  private readonly logger = new Logger(PriceStore.name);
  private data: PriceData | null = null;
  private mtimeMs = 0;

  get file() {
    return join(dataDir(), 'prices.json');
  }

  async onModuleInit() {
    await this.load();
  }

  async load(): Promise<void> {
    try {
      this.mtimeMs = (await stat(this.file)).mtimeMs;
      this.data = JSON.parse(await readFile(this.file, 'utf8')) as PriceData;
    } catch {
      this.logger.warn(`Sem preços em ${this.file}; serão coletados das APIs oficiais.`);
      this.data = null;
    }
  }

  /** Recarrega se o arquivo foi alterado por outro processo (ex.: CLI do Agendador de Tarefas). */
  async reloadIfChanged(): Promise<boolean> {
    try {
      const { mtimeMs } = await stat(this.file);
      if (mtimeMs === this.mtimeMs) return false;
      await this.load();
      this.logger.log(`Preços recarregados de ${this.file} (${this.data?.generatedAt}).`);
      return true;
    } catch {
      return false;
    }
  }

  async save(data: PriceData) {
    await mkdir(dataDir(), { recursive: true });
    const tmp = this.file + '.tmp';
    await writeFile(tmp, JSON.stringify(data, null, 2) + '\n');
    await rename(tmp, this.file); // escrita atômica
    this.mtimeMs = (await stat(this.file)).mtimeMs;
    this.data = data;
  }

  /** Permite injetar preços (testes). */
  set(data: PriceData | null) {
    this.data = data;
  }

  get(): PriceData | null {
    return this.data;
  }

  region(provider: Provider, regionId: string): RegionPrices | null {
    return this.data?.[provider]?.[regionId] ?? null;
  }

  ageHours(): number | null {
    if (!this.data) return null;
    return (Date.now() - new Date(this.data.generatedAt).getTime()) / 36e5;
  }
}
