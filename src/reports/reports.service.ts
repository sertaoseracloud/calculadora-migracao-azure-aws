import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { gunzipSync } from 'node:zlib';
import { previewCostImport } from '../importer/cost-import.js';
import type { Provider } from '../catalog/catalog.types.js';
import { randomUUID } from 'node:crypto';
import { CalculatorService } from '../calculator/calculator.service.js';
import type { Resource } from '../calculator/resource.schema.js';
import { pricesAt, PriceHistoryStore, snapshots } from '../pricing/price-history.js';
import { PriceStore } from '../pricing/price-store.service.js';
import { ReportsRepository } from './reports.repository.js';

const pct = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 10000) / 100 : 0);
const r2 = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class ReportsService {
  constructor(
    private readonly repo: ReportsRepository,
    private readonly calc: CalculatorService,
    private readonly prices: PriceStore,
    private readonly history: PriceHistoryStore,
  ) {}

  list() {
    return this.repo.list();
  }

  add(resource: Resource) {
    const item: Resource = { ...resource, id: randomUUID(), name: resource.name.trim() || 'Recurso' };
    return this.repo.mutate((items) => {
      items.push(item);
      return item;
    });
  }

  update(id: string, resource: Resource) {
    return this.repo.mutate((items) => {
      const idx = items.findIndex((r) => r.id === id);
      if (idx < 0) throw new NotFoundException('Recurso não encontrado.');
      items[idx] = { ...resource, id };
      return items[idx];
    });
  }

  duplicate(id: string) {
    return this.repo.mutate((items) => {
      const src = items.find((r) => r.id === id);
      if (!src) throw new NotFoundException('Recurso não encontrado.');
      const copy: Resource = { ...structuredClone(src), id: randomUUID(), name: `${src.name} (cópia)` };
      items.push(copy);
      return copy;
    });
  }

  remove(id: string) {
    return this.repo.mutate((items) => {
      const idx = items.findIndex((r) => r.id === id);
      if (idx < 0) throw new NotFoundException('Recurso não encontrado.');
      items.splice(idx, 1);
    });
  }

  clear() {
    return this.repo.mutate((items) => {
      items.length = 0;
    });
  }

  import(resources: Resource[]) {
    return this.repo.mutate((items) => {
      const added = resources.map((r) => ({ ...r, id: randomUUID() }));
      items.push(...added);
      return { imported: added.length };
    });
  }

  /** Adiciona ao relatório todos os recursos de um modelo de arquitetura. */
  applyTemplate(id: string, from: Provider, region?: string) {
    const resources = this.calc.buildTemplate(id, from, region);
    if (!resources) throw new NotFoundException('Modelo não encontrado.');
    return this.import(resources);
  }

  /** Lê a exportação de custos (CSV ou CSV.gz) e devolve os recursos sugeridos, sem gravar no relatório. */
  previewCostImport(body: Buffer) {
    if (!body.length) throw new BadRequestException('Envie o arquivo CSV da exportação de custos.');
    let buf = body;
    if (buf[0] === 0x1f && buf[1] === 0x8b) {
      try {
        buf = gunzipSync(buf);
      } catch {
        throw new BadRequestException('Arquivo .gz inválido.');
      }
    }
    if (buf.subarray(0, 4).toString('latin1') === 'PAR1') {
      throw new BadRequestException('Arquivos Parquet não são suportados: exporte o relatório em CSV.');
    }
    if (buf[0] === 0x50 && buf[1] === 0x4b) throw new BadRequestException('Descompacte o arquivo .zip e envie o CSV.');
    try {
      return previewCostImport(this.calc, buf.toString('utf8'));
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : String(e));
    }
  }

  async summary() {
    return this.calc.buildReport(await this.repo.list());
  }

  /**
   * Quanto o relatório mudou só por variação de preço: recalcula os mesmos recursos com os preços da coleta
   * mais recente que tenha pelo menos `days` dias (ou a mais antiga do histórico, se não houver).
   */
  async variation(days: number) {
    const current = this.prices.get();
    const resources = await this.repo.list();
    const now = this.calc.buildReport(resources);
    const history = await this.history.get();
    const snaps = current ? snapshots(history, current) : [];
    const cutoff = current ? new Date(Date.parse(current.generatedAt) - days * 864e5).toISOString() : '';
    const baselineAt = snaps.filter((s) => s <= cutoff).pop() ?? snaps[0] ?? null;
    if (!current || !baselineAt || baselineAt === current.generatedAt) {
      return { days, baselineAt: null, currentAt: current?.generatedAt ?? null, items: [] };
    }
    const store = new PriceStore();
    store.set(pricesAt(current, history, baselineAt));
    const before = new CalculatorService(store).buildReport(resources);
    const items = now.items
      .map((i, idx) => {
        const b = before.items[idx].result;
        return {
          id: i.resource.id,
          name: i.resource.name,
          source: { before: b.sourceTotal, now: i.result.sourceTotal, diff: r2(i.result.sourceTotal - b.sourceTotal) },
          target: { before: b.targetTotal, now: i.result.targetTotal, diff: r2(i.result.targetTotal - b.targetTotal) },
        };
      })
      .filter((i) => i.source.diff !== 0 || i.target.diff !== 0);
    return {
      days,
      baselineAt,
      currentAt: current.generatedAt,
      source: { before: before.sourceTotal, now: now.sourceTotal, diff: r2(now.sourceTotal - before.sourceTotal), pct: pct(now.sourceTotal, before.sourceTotal) },
      target: { before: before.targetTotal, now: now.targetTotal, diff: r2(now.targetTotal - before.targetTotal), pct: pct(now.targetTotal, before.targetTotal) },
      items,
    };
  }
}
