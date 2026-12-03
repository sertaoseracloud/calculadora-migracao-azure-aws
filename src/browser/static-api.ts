/**
 * API da calculadora rodando no navegador, para o site estático (GitHub Pages). Atende às mesmas rotas que o
 * app.js chama no NestJS, com os mesmos serviços; o relatório fica no localStorage e os preços vêm de
 * data/prices.json publicado junto com o site.
 */
import { z } from 'zod';
import { CATALOG } from '../catalog/catalog.data.js';
import { USAGE_SERVICES } from '../catalog/catalog.types.js';
import { CalculatorService } from '../calculator/calculator.service.js';
import { resourceListSchema, resourceSchema, type Resource } from '../calculator/resource.schema.js';
import { previewCostImport } from '../importer/cost-import.js';
import { listChanges, type PriceHistory } from '../pricing/price-history.js';
import { PriceStore } from '../pricing/price-store.service.js';
import type { PriceData } from '../pricing/pricing.types.js';
import { ReportExportService } from '../reports/report-export.service.js';
import { ReportsService } from '../reports/reports.service.js';

const REPORT_KEY = 'calc-migracao-report-v1';

class LocalReportsRepository {
  async list(): Promise<Resource[]> {
    try {
      const parsed = resourceListSchema.safeParse(JSON.parse(localStorage.getItem(REPORT_KEY) ?? '[]'));
      return parsed.success ? parsed.data : [];
    } catch {
      return [];
    }
  }

  async mutate<T>(fn: (items: Resource[]) => T): Promise<T> {
    const items = await this.list();
    const result = fn(items);
    localStorage.setItem(REPORT_KEY, JSON.stringify(items));
    return result;
  }
}

const provider = z.enum(['azure', 'aws']);
const queries = {
  default: z.object({ from: provider.default('azure'), service: z.enum(['kubernetes', 'vm', ...USAGE_SERVICES]).default('kubernetes') }),
  item: z.object({ from: provider, service: z.enum(USAGE_SERVICES), kind: z.string().min(1) }),
  suggest: z.object({
    service: z.enum(['kubernetes', 'vm']).default('kubernetes'),
    os: z.enum(['linux', 'windows']).default('linux'),
    from: provider,
    instance: z.string().min(1),
    targetRegion: z.string().optional(),
  }),
  history: z.object({
    provider: provider.optional(),
    region: z.string().min(1).optional(),
    days: z.coerce.number().int().min(1).max(3650).default(30),
    limit: z.coerce.number().int().min(1).max(5000).default(500),
  }),
  variation: z.object({ days: z.coerce.number().int().min(1).max(3650).default(30) }),
  template: z.object({ from: provider.default('azure'), region: z.string().min(1).optional() }),
  import: z.union([resourceListSchema, z.object({ resources: resourceListSchema })]),
};

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new Error(r.error.issues.map((i) => i.message).join('; '));
  return r.data;
}

async function fetchJson<T>(url: string): Promise<T | null> {
  const res = await fetch(url, { cache: 'no-cache' });
  return res.ok ? ((await res.json()) as T) : null;
}

export async function createStaticApi(dataUrl = 'data') {
  const [prices, history] = await Promise.all([
    fetchJson<PriceData>(`${dataUrl}/prices.json`),
    fetchJson<PriceHistory>(`${dataUrl}/price-history.json`),
  ]);
  const store = new PriceStore();
  store.set(prices);
  const hist = history ?? { version: 1 as const, entries: [] };
  const calc = new CalculatorService(store);
  const reports = new ReportsService(
    new LocalReportsRepository() as never,
    calc,
    store,
    { get: async () => hist } as never,
  );
  const exporter = new ReportExportService(store);

  const routes: Record<string, (q: Record<string, string>, body: unknown, id?: string) => unknown> = {
    'GET /api/catalog': () => CATALOG,
    'GET /api/prices': () => {
      if (!prices) throw new Error('Preços ainda não coletados.');
      return prices;
    },
    'GET /api/prices/status': () => ({
      generatedAt: prices?.generatedAt ?? null,
      ageHours: store.ageHours(),
      sources: prices?.sources ?? null,
      warnings: prices?.warnings ?? [],
      refreshing: false,
      lastRun: null,
      schedule: null,
      static: true,
    }),
    'GET /api/prices/history': (q) => listChanges(hist, prices, parse(queries.history, q)),
    'POST /api/calculator/calculate': (_q, body) => calc.calculate(parse(resourceSchema, body)),
    'GET /api/calculator/default': (q) => {
      const p = parse(queries.default, q);
      return calc.defaultResource(p.from, p.service);
    },
    'POST /api/calculator/swap': (_q, body) => calc.swapDirection(parse(resourceSchema, body)),
    'GET /api/calculator/item': (q) => {
      const p = parse(queries.item, q);
      return calc.defaultUsageItem(p.service, p.kind, p.from);
    },
    'GET /api/calculator/suggest': (q) => {
      const p = parse(queries.suggest, q);
      return { instance: calc.suggestInstance(p.service, p.from, p.instance, p.targetRegion, p.os) };
    },
    'GET /api/calculator/templates': () => calc.listTemplates(),
    'GET /api/reports/resources': () => reports.list(),
    'POST /api/reports/resources': (_q, body) => reports.add(parse(resourceSchema, body)),
    'PUT /api/reports/resources/:id': (_q, body, id) => reports.update(id!, parse(resourceSchema, body)),
    'POST /api/reports/resources/:id/duplicate': (_q, _b, id) => reports.duplicate(id!),
    'DELETE /api/reports/resources/:id': async (_q, _b, id) => void (await reports.remove(id!)),
    'DELETE /api/reports/resources': async () => void (await reports.clear()),
    'POST /api/reports/import': (_q, body) => {
      const b = parse(queries.import, body);
      return reports.import(Array.isArray(b) ? b : b.resources);
    },
    'POST /api/reports/templates/:id': (_q, body, id) => {
      const b = parse(queries.template, body);
      return reports.applyTemplate(id!, b.from, b.region);
    },
    'GET /api/reports/summary': () => reports.summary(),
    'GET /api/reports/variation': (q) => reports.variation(parse(queries.variation, q).days),
  };

  /** Mesma interface do fetch na API: devolve o JSON da resposta ou lança Error com a mensagem. */
  async function request(method: string, url: string, body?: unknown): Promise<unknown> {
    const u = new URL(url, location.href);
    const q = Object.fromEntries(u.searchParams);
    let path = u.pathname.slice(u.pathname.indexOf('/api/'));
    let id: string | undefined;
    const m = path.match(/^(\/api\/reports\/(?:resources|templates))\/([^/]+)(\/duplicate)?$/);
    if (m) {
      id = decodeURIComponent(m[2]);
      path = `${m[1]}/:id${m[3] ?? ''}`;
    }
    const handler = routes[`${method} ${path}`];
    if (!handler) throw new Error(`Rota indisponível no site estático: ${method} ${path}`);
    const result = await handler(q, body, id);
    return result === undefined ? null : JSON.parse(JSON.stringify(result));
  }

  /** CSV, JSON ou HTML de impressão do relatório. */
  async function exportReport(kind: 'csv' | 'json' | 'print', currency: { code: 'USD' | 'BRL'; rate: number }) {
    const rep = await reports.summary();
    const stamp = new Date().toISOString().slice(0, 10);
    if (kind === 'csv') return { filename: `relatorio-migracao-${stamp}.csv`, type: 'text/csv;charset=utf-8', content: exporter.csv(rep, currency) };
    if (kind === 'json') {
      return { filename: `relatorio-migracao-${stamp}.json`, type: 'application/json', content: JSON.stringify(exporter.json(rep, currency), null, 2) };
    }
    return { filename: '', type: 'text/html', content: exporter.html(rep, currency, true) };
  }

  /** Prévia da importação do ambiente atual a partir do arquivo enviado (CSV ou CSV.gz). */
  async function costImport(file: Blob) {
    if (!file.size) throw new Error('Envie o arquivo CSV da exportação de custos.');
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    let text: string;
    if (head[0] === 0x1f && head[1] === 0x8b) {
      try {
        text = await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).text();
      } catch {
        throw new Error('Arquivo .gz inválido.');
      }
    } else if (String.fromCharCode(...head) === 'PAR1') {
      throw new Error('Arquivos Parquet não são suportados: exporte o relatório em CSV.');
    } else if (head[0] === 0x50 && head[1] === 0x4b) {
      throw new Error('Descompacte o arquivo .zip e envie o CSV.');
    } else text = await file.text();
    return JSON.parse(JSON.stringify(previewCostImport(calc, text)));
  }

  return { request, exportReport, costImport };
}
