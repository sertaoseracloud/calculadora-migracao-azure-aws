import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Provider } from '../catalog/catalog.types.js';
import { dataDir } from './price-store.service.js';
import { USAGE_PRICE_KEYS, type PriceData, type RegionPrices } from './pricing.types.js';

/**
 * Histórico de preços: cada coleta grava só os valores que mudaram em relação à anterior (log compacto).
 * Com o snapshot atual (`prices.json`) e esse log, dá para reconstruir os preços de qualquer coleta passada.
 * Só entram mudanças de valores que existiam nas duas coletas; preços novos (catálogo ampliado) ou que
 * sumiram não são variação de preço.
 */

/** Caminho do valor dentro de RegionPrices, ex.: ['instances', 'm6i.xlarge'], ['usage', 'nat.hour', '0']. */
export type PricePath = string[];

export interface PriceChange {
  provider: Provider;
  region: string;
  path: PricePath;
  from: number;
  to: number;
}

export interface HistoryEntry {
  /** coleta que trouxe as mudanças */
  generatedAt: string;
  /** coleta anterior, com a qual foi comparada */
  previousAt: string;
  changes: PriceChange[];
}

export interface PriceHistory {
  version: 1;
  entries: HistoryEntry[];
}

export const HISTORY_MAX_ENTRIES = 730;

const SEP = '\u0000';

/** Achata os preços de uma região em caminho → valor (faixas de volume indexadas pelo início da faixa). */
export function flattenRegion(r: RegionPrices): Map<string, number> {
  const out = new Map<string, number>();
  const put = (path: PricePath, v: unknown) => {
    if (typeof v === 'number' && Number.isFinite(v)) out.set(path.join(SEP), v);
  };
  for (const [k, v] of Object.entries(r.tiers ?? {})) put(['tiers', k], v);
  for (const [k, v] of Object.entries(r.instances ?? {})) put(['instances', k], v);
  for (const [k, v] of Object.entries(r.instancesWindows ?? {})) put(['instancesWindows', k], v);
  for (const [term, os] of Object.entries(r.reserved ?? {})) {
    for (const [o, map] of Object.entries(os ?? {})) for (const [k, v] of Object.entries(map)) put(['reserved', term, o, k], v);
  }
  for (const [k, v] of Object.entries(r.disks ?? {})) {
    if (Array.isArray(v)) v.forEach((t) => put(['disks', k, t.tier], t.monthly));
    else put(['disks', k], v);
  }
  put(['loadBalancer'], r.loadBalancer);
  for (const [k, tiers] of Object.entries(r.usage ?? {})) tiers.forEach((t) => put(['usage', k, String(t.from)], t.price));
  return out;
}

/** Mudanças de preço entre duas coletas (regiões mantidas da coleta anterior por falha são ignoradas). */
export function diffPrices(prev: PriceData, next: PriceData): PriceChange[] {
  const changes: PriceChange[] = [];
  for (const provider of ['azure', 'aws'] as Provider[]) {
    for (const [region, n] of Object.entries(next[provider] ?? {})) {
      const p = prev[provider]?.[region];
      if (!p || n.stale) continue;
      const a = flattenRegion(p);
      for (const [key, to] of flattenRegion(n)) {
        const from = a.get(key);
        if (from == null || Math.abs(to - from) <= 1e-12 * Math.max(1, Math.abs(from))) continue;
        changes.push({ provider, region, path: key.split(SEP), from, to });
      }
    }
  }
  return changes;
}

/** Grava um valor num caminho de RegionPrices (inverso de flattenRegion). */
function setValue(r: RegionPrices, path: PricePath, value: number) {
  const [group, ...rest] = path;
  if (group === 'loadBalancer') r.loadBalancer = value;
  else if (group === 'tiers' || group === 'instances' || group === 'instancesWindows') r[group][rest[0]] = value;
  else if (group === 'reserved') {
    const [term, os, id] = rest as ['1yr' | '3yr', 'linux' | 'windows', string];
    const t = r.reserved?.[term];
    if (t?.[os]) t[os][id] = value;
  } else if (group === 'disks') {
    const d = r.disks[rest[0]];
    if (Array.isArray(d)) {
      const t = d.find((x) => x.tier === rest[1]);
      if (t) t.monthly = value;
    } else r.disks[rest[0]] = value;
  } else if (group === 'usage') {
    const t = r.usage?.[rest[0]]?.find((x) => String(x.from) === rest[1]);
    if (t) t.price = value;
  }
}

/** Coletas disponíveis no histórico, da mais antiga para a mais nova (inclui a que serviu de base à primeira mudança). */
export function snapshots(history: PriceHistory, current: PriceData): string[] {
  const s = new Set<string>();
  for (const e of history.entries) s.add(e.previousAt).add(e.generatedAt);
  s.add(current.generatedAt);
  return [...s].sort();
}

/**
 * Preços como estavam na data `at`: parte do snapshot atual e desfaz, da mais nova para a mais antiga,
 * as mudanças das coletas posteriores a `at`.
 */
export function pricesAt(current: PriceData, history: PriceHistory, at: string): PriceData {
  const data = structuredClone(current);
  const later = history.entries.filter((e) => e.generatedAt > at).sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  for (const e of later) {
    for (const c of e.changes) {
      const r = data[c.provider]?.[c.region];
      if (r) setValue(r, c.path, c.from);
    }
  }
  const base = snapshots(history, current).filter((s) => s <= at).pop();
  data.generatedAt = base ?? at;
  return data;
}

const OS_NAME: Record<string, string> = { linux: 'Linux', windows: 'Windows' };

/** Nome legível e unidade de um caminho de preço. */
export function describePath(provider: Provider, path: PricePath): { label: string; unit: string } {
  const [group, a, b, c] = path;
  switch (group) {
    case 'tiers':
      return { label: `Control plane ${a}`, unit: 'hora' };
    case 'instances':
      return { label: `${a} (Linux)`, unit: 'hora' };
    case 'instancesWindows':
      return { label: `${a} (Windows)`, unit: 'hora' };
    case 'reserved':
      return { label: `${c} (${OS_NAME[b] ?? b}, reserva ${a === '1yr' ? '1 ano' : '3 anos'})`, unit: 'hora' };
    case 'disks':
      return b ? { label: `Disco ${a} ${b}`, unit: 'mês' } : { label: `Disco ${a}`, unit: 'GB-mês' };
    case 'loadBalancer':
      return { label: 'Load balancer', unit: 'hora' };
    case 'usage': {
      const unit = USAGE_PRICE_KEYS[provider][a] ?? '';
      return { label: Number(b) > 0 ? `${a} (a partir de ${Number(b).toLocaleString('pt-BR')})` : a, unit };
    }
    default:
      return { label: path.join(' '), unit: '' };
  }
}

/** Arquivo `data/price-history.json`, relido quando outro processo (CLI) o altera. */
/** Mudanças de preço das coletas dos últimos `days` dias (mais novas primeiro). */
export function listChanges(
  history: PriceHistory,
  current: PriceData | null,
  q: { provider?: Provider; region?: string; days: number; limit: number },
) {
  const ref = current?.generatedAt ?? new Date().toISOString();
  const since = new Date(Date.parse(ref) - q.days * 864e5).toISOString();
  const entries = history.entries.filter((e) => e.generatedAt >= since);
  const changes = entries
    .flatMap((e) =>
      e.changes
        .filter((c) => (!q.provider || c.provider === q.provider) && (!q.region || c.region === q.region))
        .map((c) => ({
          generatedAt: e.generatedAt,
          provider: c.provider,
          region: c.region,
          ...describePath(c.provider, c.path),
          from: c.from,
          to: c.to,
          pct: c.from ? Math.round(((c.to - c.from) / c.from) * 10000) / 100 : null,
        })),
    )
    .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt) || Math.abs(b.pct ?? 0) - Math.abs(a.pct ?? 0));
  return {
    days: q.days,
    since,
    oldestAt: current ? snapshots(history, current)[0] : null,
    collections: entries.length,
    total: changes.length,
    changes: changes.slice(0, q.limit),
  };
}

@Injectable()
export class PriceHistoryStore {
  private readonly logger = new Logger(PriceHistoryStore.name);
  private cache: PriceHistory | null = null;
  private mtimeMs = -1;

  get file() {
    return join(dataDir(), 'price-history.json');
  }

  async get(): Promise<PriceHistory> {
    try {
      const { mtimeMs } = await stat(this.file);
      if (mtimeMs !== this.mtimeMs || !this.cache) {
        this.cache = JSON.parse(await readFile(this.file, 'utf8')) as PriceHistory;
        this.mtimeMs = mtimeMs;
      }
    } catch {
      this.cache = { version: 1, entries: [] };
      this.mtimeMs = -1;
    }
    return this.cache;
  }

  /** Registra a coleta `next` comparada à `prev`; coletas sem mudança também entram (mostram que o preço foi conferido). */
  async record(prev: PriceData | null, next: PriceData): Promise<HistoryEntry | null> {
    if (!prev || prev.generatedAt >= next.generatedAt) return null;
    const history = await this.get();
    const entry: HistoryEntry = { generatedAt: next.generatedAt, previousAt: prev.generatedAt, changes: diffPrices(prev, next) };
    const entries = [...history.entries, entry].slice(-HISTORY_MAX_ENTRIES);
    await this.save({ version: 1, entries });
    this.logger.log(`Histórico: ${entry.changes.length} preço(s) mudaram desde ${prev.generatedAt}.`);
    return entry;
  }

  async save(history: PriceHistory) {
    await mkdir(dataDir(), { recursive: true });
    const tmp = this.file + '.tmp';
    await writeFile(tmp, JSON.stringify(history, null, 1) + '\n');
    await rename(tmp, this.file);
    this.mtimeMs = (await stat(this.file)).mtimeMs;
    this.cache = history;
  }
}
