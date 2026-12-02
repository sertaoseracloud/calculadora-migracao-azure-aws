import { Injectable } from '@nestjs/common';
import { AZURE_DB_SKUS, AZURE_REDIS_SKUS, CATALOG } from '../catalog/catalog.data.js';
import { fetchRetry } from './fetch-retry.js';
import type { DiskTierPrice, PriceTier, RegionPrices } from './pricing.types.js';

export const AZURE_API = 'https://prices.azure.com/api/retail/prices';

interface AzureItem {
  productName: string;
  skuName: string;
  armSkuName: string;
  meterName: string;
  unitOfMeasure: string;
  retailPrice: number;
  tierMinimumUnits: number;
}

/** Linhas da Retail Prices API -> faixas ordenadas (tierMinimumUnits = início da faixa). */
function toTiers(rows: AzureItem[]): PriceTier[] {
  const byFrom = new Map<number, number>();
  for (const r of rows) byFrom.set(r.tierMinimumUnits, r.retailPrice);
  return [...byFrom].map(([from, price]) => ({ from, price })).sort((a, b) => a.from - b.from);
}

/**
 * Azure Retail Prices API (pública, sem autenticação).
 * https://learn.microsoft.com/rest/api/cost-management/retail-prices/azure-retail-prices
 */
@Injectable()
export class AzurePricingClient {
  private readonly compute = CATALOG.services.vm.azure;

  async query(filter: string): Promise<AzureItem[]> {
    const items: AzureItem[] = [];
    let url: string | null = `${AZURE_API}?$filter=${encodeURIComponent(filter)}`;
    while (url) {
      const data = (await (await fetchRetry(url)).json()) as { Items: AzureItem[]; NextPageLink: string | null };
      items.push(...data.Items);
      url = data.NextPageLink;
    }
    return items;
  }

  /** Standard Load Balancer é publicado como região 'Global'. */
  async loadBalancer(): Promise<number | null> {
    const rows = await this.query(`serviceName eq 'Load Balancer' and priceType eq 'Consumption'`);
    const row = rows.find((i) => i.skuName === 'Standard' && i.meterName === 'Standard Included LB Rules and Outbound Rules');
    return row ? row.retailPrice : null;
  }

  async region(region: string): Promise<RegionPrices> {
    const r: RegionPrices = { tiers: {}, instances: {}, instancesWindows: {}, disks: {}, loadBalancer: null, usage: {} };

    const aks = await this.query(
      `serviceName eq 'Azure Kubernetes Service' and armRegionName eq '${region}' and priceType eq 'Consumption'`,
    );
    const meter = (name: string) => aks.find((i) => i.productName === 'Azure Kubernetes Service' && i.meterName === name);
    r.tiers.free = 0;
    const std = meter('Standard Uptime SLA');
    const lts = meter('Standard Long Term Support');
    if (std) r.tiers.standard = std.retailPrice;
    if (lts) r.tiers.premium = lts.retailPrice;

    // VMs sob demanda, Linux e Windows (exclui Spot e Low Priority)
    const skus = this.compute.instances.map((i) => i.id);
    for (let i = 0; i < skus.length; i += 8) {
      const chunk = skus.slice(i, i + 8);
      const or = chunk.map((s) => `armSkuName eq '${s}'`).join(' or ');
      const vms = await this.query(
        `serviceName eq 'Virtual Machines' and armRegionName eq '${region}' and priceType eq 'Consumption' and (${or})`,
      );
      for (const v of vms) {
        if (/Spot|Low Priority/i.test(v.skuName) || v.unitOfMeasure !== '1 Hour' || !chunk.includes(v.armSkuName)) continue;
        const target = /Windows/i.test(v.productName) ? r.instancesWindows : r.instances;
        target[v.armSkuName] = v.retailPrice;
      }
    }

    // Discos gerenciados: preço mensal por faixa (LRS)
    for (const d of this.compute.disks) {
      const rows = await this.query(
        `serviceName eq 'Storage' and armRegionName eq '${region}' and productName eq '${d.product}' and priceType eq 'Consumption'`,
      );
      const re = new RegExp(`^${d.prefix}(\\d+) LRS Disk$`);
      const tiers: DiskTierPrice[] = [];
      for (const row of rows) {
        const m = row.meterName.match(re);
        const size = m ? CATALOG.azureDiskSizes[Number(m[1])] : undefined;
        if (m && size) tiers.push({ tier: `${d.prefix}${m[1]}`, sizeGb: size, monthly: row.retailPrice });
      }
      r.disks[d.id] = tiers.sort((a, b) => a.sizeGb - b.sizeGb);
    }

    r.usage = await this.usage(region);
    return r;
  }

  /** Serviços de uso (armazenamento e rede). Chaves em USAGE_PRICE_KEYS.azure. */
  async usage(region: string): Promise<Record<string, PriceTier[]>> {
    const u: Record<string, PriceTier[]> = {};
    const storage = (product: string) =>
      this.query(`serviceName eq 'Storage' and armRegionName eq '${region}' and productName eq '${product}' and priceType eq 'Consumption'`);
    const set = (key: string, rows: AzureItem[]) => {
      if (rows.length) u[key] = toTiers(rows);
    };

    // Blob (LRS): armazenamento por faixa de volume; operações por 10 mil
    const blob = await storage('General Block Blob v2');
    for (const [id, name] of [['hot', 'Hot'], ['cool', 'Cool'], ['archive', 'Archive']]) {
      const lrs = blob.filter((i) => i.skuName === `${name} LRS`);
      set(`objects.${id}.storage`, lrs.filter((i) => i.meterName === `${name} LRS Data Stored`));
      set(`objects.${id}.write`, lrs.filter((i) => i.meterName === `${name} LRS Write Operations`));
      set(`objects.${id}.read`, lrs.filter((i) => i.meterName === `${name} Read Operations`));
    }

    const files = await storage('Files v2');
    for (const [id, name] of [['hot', 'Hot'], ['cool', 'Cool']]) {
      set(`files.${id}.storage`, files.filter((i) => i.skuName === `${name} LRS` && i.meterName === `${name} LRS Data Stored`));
    }

    const appgw = await this.query(
      `serviceName eq 'Application Gateway' and armRegionName eq '${region}' and productName eq 'Application Gateway Standard v2' and priceType eq 'Consumption'`,
    );
    set('appGateway.fixed', appgw.filter((i) => i.skuName === 'Standard' && i.meterName === 'Standard Fixed Cost'));
    set('appGateway.unit', appgw.filter((i) => i.skuName === 'Standard' && i.meterName === 'Standard Capacity Units'));

    // Saída para a internet pelo roteamento padrão (rede Microsoft), já com a faixa gratuita
    const egress = await this.query(
      `serviceName eq 'Bandwidth' and armRegionName eq '${region}' and productName eq 'Rtn Preference: MGN' and meterName eq 'Standard Data Transfer Out'`,
    );
    set('egress', egress);

    for (const engine of ['PostgreSQL', 'MySQL'] as const) await this.database(region, engine, u);

    // Azure Cache for Redis Standard/Premium: meter "{SKU} Cache" = cache inteiro (primário + réplica)
    const redis = await this.query(
      `serviceName eq 'Redis Cache' and armRegionName eq '${region}' and priceType eq 'Consumption' and (productName eq 'Azure Redis Cache Standard' or productName eq 'Azure Redis Cache Premium')`,
    );
    for (const s of AZURE_REDIS_SKUS) set(`redis.${s.id}`, redis.filter((i) => i.skuName === s.id && i.meterName === `${s.id} Cache`));
    return u;
  }

  /** Flexible Server: instância (B* por instância; D/E por vCore), armazenamento e backup além da franquia. */
  private async database(region: string, engine: 'PostgreSQL' | 'MySQL', u: Record<string, PriceTier[]>) {
    const key = engine.toLowerCase();
    const rows = await this.query(
      `armRegionName eq '${region}' and priceType eq 'Consumption' and contains(productName, 'Database for ${engine} Flex')`,
    );
    const product = (suffix: string) => rows.filter((i) => i.productName === `Azure Database for ${engine} Flexible Server ${suffix}`);
    const series = { B: product('Burstable BS Series Compute'), D: product('General Purpose Ddsv5 Series Compute'), E: product('Memory Optimized Edsv5 Series Compute') };
    for (const s of AZURE_DB_SKUS) {
      const list = series[s.family!];
      let hourly: number | undefined;
      if (s.family === 'B') {
        hourly = list.find((i) => new RegExp(`^${s.id}( vCore)?$`, 'i').test(i.meterName))?.retailPrice;
      } else {
        // preço da instância inteira ("4 vCore") ou, na falta, o preço por vCore × vCores
        const whole = list.find((i) => i.skuName === `${s.vcpu} vCore` || i.meterName === `${s.vcpu} vCore`);
        const perVcore = list.find((i) => ['vCore', '1 vCore'].includes(i.skuName) && ['vCore', '1 vCore'].includes(i.meterName));
        hourly = whole?.retailPrice ?? (perVcore ? Math.round(perVcore.retailPrice * s.vcpu * 1e6) / 1e6 : undefined);
      }
      if (hourly != null) u[`${key}.instance.${s.id}`] = [{ from: 0, price: hourly }];
    }
    // o produto de armazenamento do PostgreSQL usa o nome abreviado "Flex Server"
    const storage = rows.find(
      (i) => /Flex(ible)? Server Storage$/.test(i.productName) && i.skuName === 'Storage' && i.meterName === 'Storage Data Stored',
    );
    if (storage) u[`${key}.storage`] = [{ from: 0, price: storage.retailPrice }];
    const backup = product('Backup Storage').find((i) => i.meterName === 'Backup Storage LRS Data Stored');
    if (backup) u[`${key}.backup`] = [{ from: 0, price: backup.retailPrice }];
  }
}
