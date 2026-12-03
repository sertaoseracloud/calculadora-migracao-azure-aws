import { Injectable, Logger } from '@nestjs/common';
import { CATALOG } from '../catalog/catalog.data.js';
import type { Provider } from '../catalog/catalog.types.js';
import { AWS_BULK, AwsPricingClient } from './aws-pricing.client.js';
import { AZURE_API, AzurePricingClient } from './azure-pricing.client.js';
import { PriceHistoryStore } from './price-history.js';
import { PriceStore } from './price-store.service.js';
import { USAGE_PRICE_KEYS, type PriceData, type RegionPrices } from './pricing.types.js';

export interface RefreshRun {
  startedAt: string;
  finishedAt?: string;
  ok?: boolean;
  error?: string;
  warnings?: string[];
}

@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);
  private running: Promise<PriceData> | null = null;
  lastRun: RefreshRun | null = null;

  constructor(
    private readonly store: PriceStore,
    private readonly history: PriceHistoryStore,
    private readonly azure: AzurePricingClient,
    private readonly aws: AwsPricingClient,
  ) {}

  get refreshing() {
    return this.running !== null;
  }

  /** Executa a coleta; chamadas concorrentes reaproveitam a execução em andamento. */
  refresh(): Promise<PriceData> {
    if (!this.running) {
      this.running = this.doRefresh().finally(() => (this.running = null));
    }
    return this.running;
  }

  private async doRefresh(): Promise<PriceData> {
    const startedAt = new Date().toISOString();
    this.lastRun = { startedAt };
    this.logger.log('Atualizando preços (Azure Retail Prices API + AWS Price List Bulk API)...');
    const previous = this.store.get();

    const out: PriceData = {
      generatedAt: startedAt,
      currency: 'USD',
      sources: {
        azure: { api: AZURE_API, name: 'Azure Retail Prices API' },
        aws: { api: AWS_BULK, name: 'AWS Price List Bulk API', versions: {} },
      },
      warnings: [],
      azure: {},
      aws: {},
    };

    try {
      const azLb = await this.azure.loadBalancer().catch(() => null);
      for (const reg of CATALOG.regions.azure) {
        try {
          const d = await this.azure.region(reg.id);
          d.loadBalancer = azLb;
          out.azure[reg.id] = d;
          this.logger.log(`Azure ${reg.id}: ${Object.keys(d.instances).length} VMs`);
        } catch (e) {
          this.keepPrevious(out, previous, 'azure', reg.id, e);
        }
      }

      for (const reg of CATALOG.regions.aws) {
        try {
          const { prices, versions } = await this.aws.region(reg.id);
          out.aws[reg.id] = prices;
          out.sources.aws.versions[reg.id] = versions;
        } catch (e) {
          this.keepPrevious(out, previous, 'aws', reg.id, e);
        }
      }

      for (const provider of ['azure', 'aws'] as Provider[]) {
        for (const [reg, d] of Object.entries(out[provider])) {
          const m = missingPrices(provider, d, reg);
          if (m.length) out.warnings.push(`${provider === 'azure' ? 'Azure' : 'AWS'} ${reg}: sem preço para ${m.join(', ')}`);
        }
      }

      if (!Object.keys(out.azure).length && !Object.keys(out.aws).length) {
        throw new Error('Nenhuma região foi coletada.');
      }

      await this.store.save(out);
      // o histórico não pode derrubar a coleta
      await this.history.record(previous, out).catch((e) => this.logger.warn(`Histórico não gravado: ${e instanceof Error ? e.message : e}`));
      out.warnings.forEach((w) => this.logger.warn(w));
      this.lastRun = { startedAt, finishedAt: new Date().toISOString(), ok: true, warnings: out.warnings };
      this.logger.log('Preços atualizados.');
      return out;
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      this.lastRun = { startedAt, finishedAt: new Date().toISOString(), ok: false, error };
      this.logger.error(`Falha ao atualizar preços: ${error}`);
      throw e;
    }
  }

  private keepPrevious(out: PriceData, previous: PriceData | null, provider: Provider, region: string, e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    out.warnings.push(`${provider === 'azure' ? 'Azure' : 'AWS'} ${region}: falha (${msg}) — mantido valor anterior`);
    const prev = previous?.[provider]?.[region];
    if (prev) out[provider][region] = { ...prev, stale: true };
  }
}

export function missingPrices(provider: Provider, data: RegionPrices, region?: string): string[] {
  const k8s = CATALOG.services.kubernetes[provider];
  const compute = CATALOG.services.vm[provider];
  const m: string[] = [];
  for (const t of k8s.tiers ?? []) if (data.tiers[t.id] == null) m.push(`tier:${t.id}`);
  for (const i of compute.instances) {
    if (data.instances[i.id] == null) m.push(i.id);
    // Windows não é oferecido em instâncias ARM
    if (i.arch === 'x86' && data.instancesWindows?.[i.id] == null) m.push(`${i.id} (Windows)`);
  }
  // Reservas: nem toda série tem reserva publicada (ex.: Azure B v1 e Fsv2), e a calculadora já marca a linha como
  // "sem preço". Aqui só avisa quando um prazo inteiro sumiu da região, o que indica falha na coleta.
  for (const term of ['1yr', '3yr', 'sp1yr', 'sp3yr'] as const) {
    if (!Object.keys(data.reserved?.[term]?.linux ?? {}).length) m.push(`reservas ${term}`);
  }
  for (const d of compute.disks) {
    const v = data.disks[d.id];
    if (v == null || (Array.isArray(v) && !v.length)) m.push(`disk:${d.id}`);
  }
  if (data.loadBalancer == null) m.push('loadBalancer');
  // serviços que não existem na região não contam como falta
  const unavailable = CATALOG.regions[provider].find((r) => r.id === region)?.unavailable ?? [];
  for (const key of Object.keys(USAGE_PRICE_KEYS[provider])) {
    if (!data.usage?.[key]?.length && !unavailable.some((prefix) => key.startsWith(prefix))) m.push(key);
  }
  return m;
}
