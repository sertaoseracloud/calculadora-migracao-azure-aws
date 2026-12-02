import { Injectable, NotFoundException } from '@nestjs/common';
import type { Provider } from '../catalog/catalog.types.js';
import { randomUUID } from 'node:crypto';
import { CalculatorService } from '../calculator/calculator.service.js';
import type { Resource } from '../calculator/resource.schema.js';
import { ReportsRepository } from './reports.repository.js';

@Injectable()
export class ReportsService {
  constructor(
    private readonly repo: ReportsRepository,
    private readonly calc: CalculatorService,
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

  async summary() {
    return this.calc.buildReport(await this.repo.list());
  }
}
