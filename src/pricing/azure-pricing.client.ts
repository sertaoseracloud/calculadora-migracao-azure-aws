import { Injectable } from '@nestjs/common';
import { CATALOG } from '../catalog/catalog.data.js';
import { fetchRetry } from './fetch-retry.js';
import type { DiskTierPrice, RegionPrices } from './pricing.types.js';

export const AZURE_API = 'https://prices.azure.com/api/retail/prices';

interface AzureItem {
  productName: string;
  skuName: string;
  armSkuName: string;
  meterName: string;
  unitOfMeasure: string;
  retailPrice: number;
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
    const r: RegionPrices = { tiers: {}, instances: {}, instancesWindows: {}, disks: {}, loadBalancer: null };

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
    return r;
  }
}
