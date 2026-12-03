import { Injectable } from '@nestjs/common';
import { ER_GATEWAYS, ER_ZONE, LINK_SPEEDS, APP_SERVICE_PLANS, AZURE_DB_SKUS, AZURE_DOCDB_METERS, AZURE_DOCDB_TIERS, CDN_AZURE_ZONES, SYNAPSE_DWU, AZURE_REDIS_SKUS, CATALOG, azureDbReservable, azureRedisReservable } from '../catalog/catalog.data.js';
import { fetchRetry } from './fetch-retry.js';
import type { DiskTierPrice, PriceTier, RegionPrices } from './pricing.types.js';

export const AZURE_API = 'https://prices.azure.com/api/retail/prices';

/** Prazos de reserva e o nome que a API usa em `reservationTerm`. */
const RESERVATION_YEARS = [['1yr', 1], ['3yr', 3]] as const;
const termName = (years: number) => (years === 1 ? '1 Year' : '3 Years');
/** Reserva: `unitPrice` é o total do período; vira preço por hora equivalente (× unidades, ex.: vCores ou nós). */
const perHour = (total: number, years: number, units = 1) => Math.round(((total * units) / (years * 8760)) * 1e6) / 1e6;

interface AzureItem {
  productName: string;
  armRegionName: string;
  skuName: string;
  armSkuName: string;
  meterName: string;
  unitOfMeasure: string;
  retailPrice: number;
  unitPrice: number;
  reservationTerm?: string;
  tierMinimumUnits: number;
  /** só com `api-version=2023-01-01-preview`: preço por hora do savings plan for compute */
  savingsPlan?: { retailPrice: number; term: string }[];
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

  async query(filter: string, apiVersion?: string): Promise<AzureItem[]> {
    const items: AzureItem[] = [];
    let url: string | null = `${AZURE_API}?${apiVersion ? `api-version=${apiVersion}&` : ''}$filter=${encodeURIComponent(filter)}`;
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
      // a versão preview traz o savings plan for compute (só nos medidores Linux; o Windows soma a licença abaixo)
      const vms = await this.query(
        `serviceName eq 'Virtual Machines' and armRegionName eq '${region}' and priceType eq 'Consumption' and (${or})`,
        '2023-01-01-preview',
      );
      for (const v of vms) {
        if (/Spot|Low Priority/i.test(v.skuName) || v.unitOfMeasure !== '1 Hour' || !chunk.includes(v.armSkuName)) continue;
        const windows = /Windows/i.test(v.productName);
        (windows ? r.instancesWindows : r.instances)[v.armSkuName] = v.retailPrice;
        if (windows) continue;
        for (const sp of v.savingsPlan ?? []) {
          const term = sp.term === '1 Year' ? 'sp1yr' : sp.term === '3 Years' ? 'sp3yr' : null;
          if (term) ((r.reserved ??= {})[term] ??= { linux: {}, windows: {} }).linux[v.armSkuName] = sp.retailPrice;
        }
      }

      // Reservas: unitPrice é o total do período; vira preço por hora equivalente
      const reservations = await this.query(
        `serviceName eq 'Virtual Machines' and armRegionName eq '${region}' and priceType eq 'Reservation' and (${or})`,
      );
      for (const v of reservations) {
        const years = v.reservationTerm === '1 Year' ? 1 : v.reservationTerm === '3 Years' ? 3 : 0;
        if (!years || !chunk.includes(v.armSkuName) || /Windows/i.test(v.productName)) continue;
        const term = years === 1 ? '1yr' : '3yr';
        const hourly = Math.round((v.unitPrice / (years * 8760)) * 1e6) / 1e6;
        ((r.reserved ??= {})[term] ??= { linux: {}, windows: {} }).linux[v.armSkuName] = hourly;
      }
    }

    // A reserva e o savings plan da Azure cobrem só o compute: no Windows soma-se a licença (diferença do sob demanda)
    for (const res of Object.values(r.reserved ?? {})) {
      for (const [sku, linux] of Object.entries(res.linux)) {
        const win = r.instancesWindows[sku];
        const lin = r.instances[sku];
        if (win != null && lin != null) res.windows[sku] = Math.round((linux + (win - lin)) * 1e6) / 1e6;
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

    // Front Door Standard/Premium: preço global por zona de entrega (igual em todas as regiões)
    const afd = await this.query(`productName eq 'Azure Front Door' and priceType eq 'Consumption'`);
    const afdRows = (sku: string, meter: string, zone?: string) =>
      afd.filter((i) => i.skuName === sku && i.meterName === `${sku} ${meter}` && (!zone || i.armRegionName === zone));
    for (const sku of ['Standard', 'Premium']) {
      set(`cdn.base.${sku.toLowerCase()}`, afdRows(sku, 'Base Fees', 'Zone 1'));
      for (const z of CDN_AZURE_ZONES) {
        const zone = `Zone ${z.slice(1)}`;
        if (sku === 'Standard') {
          set(`cdn.egress.${z}`, afdRows(sku, 'Data Transfer Out', zone));
          set(`cdn.origin.${z}`, afdRows(sku, 'Data Transfer In', zone));
        }
        // requisições por 10 mil (faixas em 10 mil) → por milhão
        const req = toTiers(afdRows(sku, 'Requests', zone)).map((t) => ({ from: t.from / 100, price: Math.round(t.price * 100 * 1e9) / 1e9 }));
        if (req.length) u[`cdn.requests.${sku.toLowerCase()}.${z}`] = req;
      }
    }

    for (const engine of ['PostgreSQL', 'MySQL'] as const) await this.database(region, engine, u);

    // Azure Cache for Redis Standard/Premium: meter "{SKU} Cache" = cache inteiro (primário + réplica)
    const redis = await this.query(
      `serviceName eq 'Redis Cache' and armRegionName eq '${region}' and priceType eq 'Consumption' and (productName eq 'Azure Redis Cache Standard' or productName eq 'Azure Redis Cache Premium')`,
    );
    for (const s of AZURE_REDIS_SKUS) set(`redis.${s.id}`, redis.filter((i) => i.skuName === s.id && i.meterName === `${s.id} Cache`));
    // Reserva do Redis Premium: o preço publicado é por nó ("Cache Instance"); o cache Premium tem 2 nós (primário + réplica)
    const redisRes = await this.query(
      `serviceName eq 'Redis Cache' and armRegionName eq '${region}' and priceType eq 'Reservation' and productName eq 'Azure Redis Cache Premium'`,
    );
    for (const s of AZURE_REDIS_SKUS.filter(azureRedisReservable)) {
      for (const [term, years] of RESERVATION_YEARS) {
        const row = redisRes.find((i) => i.skuName === s.id && i.meterName === `${s.id} Cache Instance` && i.reservationTerm === termName(years));
        if (row) u[`redis.reserved.${term}.${s.id}`] = [{ from: 0, price: perHour(row.unitPrice, years, 2) }];
      }
    }

    await this.sqlDatabase(region, u);

    // Cosmos DB (API NoSQL): serverless por milhão de RU, provisionado por 100 RU/s-hora (região única)
    const cosmos = await this.query(
      `serviceName eq 'Azure Cosmos DB' and armRegionName eq '${region}' and priceType eq 'Consumption' and (productName eq 'Azure Cosmos DB' or productName eq 'Azure Cosmos DB serverless')`,
    );
    const cm = (product: string, sku: string, meter: string) =>
      cosmos.filter((i) => i.productName === product && i.skuName === sku && i.meterName === meter);
    set('nosql.serverless', cm('Azure Cosmos DB serverless', 'RUs', '1M RUs'));
    set('nosql.provisioned', cm('Azure Cosmos DB', 'RUs', '100 RU/s'));
    set('nosql.storage', cm('Azure Cosmos DB', 'RUs', 'Data Stored'));

    // Azure DocumentDB (MongoDB vCore): preço do nó por tier (os tiers M30+ usam o medidor "Worker Node") e GB provisionado
    const docdb = await this.query(
      `serviceName eq 'Azure Cosmos DB' and armRegionName eq '${region}' and priceType eq 'Consumption' and productName eq 'Azure DocumentDB'`,
    );
    for (const t of AZURE_DOCDB_TIERS) set(`docdb.node.${t.id}`, docdb.filter((i) => i.skuName === AZURE_DOCDB_METERS[t.id] && i.meterName === 'vCore'));
    set('docdb.storage', docdb.filter((i) => i.skuName === 'General Purpose Storage' && i.meterName === 'General Purpose Storage Data Stored'));

    await this.appPlatform(region, u);
    await this.integration(region, u);
    await this.operations(region, u);
    await this.analytics(region, u);
    return u;
  }

  /** Synapse dedicated SQL pool (DWU-hora + armazenamento), serverless SQL pool (TB processado) e Data Factory (cópia, data flow e orquestração). */
  private async analytics(region: string, u: Record<string, PriceTier[]>) {
    const flat = (key: string, price: number | undefined, mult = 1) => {
      if (price != null) u[key] = [{ from: 0, price: Math.round(price * mult * 1e12) / 1e12 }];
    };
    const find = (rows: AzureItem[], product: string, sku: string, meter: string) =>
      rows.find((i) => i.productName === product && i.skuName === sku && i.meterName === meter)?.retailPrice;

    const syn = await this.query(`serviceName eq 'Azure Synapse Analytics' and armRegionName eq '${region}' and priceType eq 'Consumption'`);
    // "100 DWUs" com skuName = nível (DW500c): preço por hora do pool inteiro
    for (const d of SYNAPSE_DWU) flat(`warehouse.${d.id}`, find(syn, 'Azure Synapse Analytics Dedicated SQL Pool', d.id, '100 DWUs'));
    flat('warehouse.storage', find(syn, 'Azure Synapse Analytics SQL Provisioned Storage', 'Standard', 'Standard Data Stored'), 1 / 1024); // TB -> GB
    flat('warehouse.serverless.tb', find(syn, 'Azure Synapse Analytics Serverless SQL Pool', 'Standard', 'Standard Data Processed'));

    const adf = await this.query(`serviceName eq 'Azure Data Factory v2' and armRegionName eq '${region}' and priceType eq 'Consumption'`);
    flat('etl.copy', find(adf, 'Azure Data Factory v2', 'Cloud', 'Cloud Data Movement'));
    flat('etl.orchestration', find(adf, 'Azure Data Factory v2', 'Cloud', 'Cloud Orchestration Activity Run'));
    flat('etl.dataflow', find(adf, 'Azure Data Factory v2 Data Flow - General Purpose', 'vCore', 'vCore'));
  }

  /** NAT Gateway, VPN Gateway, Azure Firewall, Azure DNS, Key Vault e Log Analytics. */
  private async operations(region: string, u: Record<string, PriceTier[]>) {
    const pick = (list: AzureItem[], sku: string, meter: string) => list.filter((i) => i.skuName === sku && i.meterName === meter);
    const set = (key: string, tiers: PriceTier[]) => {
      if (tiers.length) u[key] = tiers;
    };
    const q = (filter: string) => this.query(`priceType eq 'Consumption' and ${filter}`);

    // NAT Gateway e Azure DNS têm preço único (região "Global" / sem região)
    const nat = await q(`serviceName eq 'NAT Gateway' and armRegionName eq 'Global'`);
    set('nat.hour', toTiers(pick(nat, 'Standard', 'Standard Gateway')));
    set('nat.gb', toTiers(pick(nat, 'Standard', 'Standard Data Processed')));

    const vpn = await q(`serviceName eq 'VPN Gateway' and armRegionName eq '${region}'`);
    for (const sku of ['VpnGw1', 'VpnGw2', 'VpnGw3']) set(`vpn.${sku}`, toTiers(pick(vpn, sku, sku)));
    set('vpn.s2s', toTiers(pick(vpn, 'VpnGw1', 'S2S Connection')));

    // ExpressRoute Standard: circuito mensal e saída medida pela zona do local de peering; gateway por hora na região
    const zone = ER_ZONE[region];
    if (zone) {
      const er = await q(`serviceName eq 'ExpressRoute' and productName eq 'ExpressRoute' and armRegionName eq 'Zone ${zone}'`);
      for (const sp of LINK_SPEEDS) {
        set(`link.metered.${sp.id}`, toTiers(er.filter((i) => i.meterName === `Standard Metered Data ${sp.azure} Circuit`)));
        set(`link.unlimited.${sp.id}`, toTiers(er.filter((i) => i.meterName === `Standard Unlimited Data ${sp.azure} Circuit`)));
      }
      set('link.egress', toTiers(er.filter((i) => i.skuName === '1 Gbps Metered Data' && i.meterName === 'Metered Data - Data Transfer Out')));
    }
    const erGw = await q(`serviceName eq 'ExpressRoute' and productName eq 'ExpressRoute Gateway' and armRegionName eq '${region}'`);
    for (const g of ER_GATEWAYS) set(`link.gateway.${g}`, toTiers(pick(erGw, g, `${g} Gateway`)));

    // Azure Backup de VMs: instância protegida (por 500 GB) e armazenamento do cofre Standard
    const bk = await q(`serviceName eq 'Backup' and armRegionName eq '${region}'`);
    set('backup.instance', toTiers(pick(bk, 'Azure VM', 'Azure VM Protected Instance')));
    set('backup.storage.lrs', toTiers(pick(bk, 'Standard', 'Standard LRS Data Stored')));
    set('backup.storage.grs', toTiers(pick(bk, 'Standard', 'Standard GRS Data Stored')));

    const fw = await q(`serviceName eq 'Azure Firewall' and armRegionName eq '${region}'`);
    set('firewall.hour', toTiers(pick(fw, 'Standard', 'Standard Deployment')));
    set('firewall.gb', toTiers(pick(fw, 'Standard', 'Standard Data Processed')));

    const dns = (await q(`serviceName eq 'Azure DNS' and skuName eq 'Public'`)).filter((i) => i.armRegionName === '');
    set('dns.zone', toTiers(pick(dns, 'Public', 'Public Zone')));
    set('dns.queries', toTiers(pick(dns, 'Public', 'Public Queries')));

    // Key Vault: operações por 10 mil -> por milhão; sem cobrança por segredo armazenado
    const kv = await q(`serviceName eq 'Key Vault' and armRegionName eq '${region}'`);
    set('secrets.ops', toTiers(pick(kv, 'Standard', 'Operations')).map((t) => ({ ...t, price: Math.round(t.price * 100 * 1e12) / 1e12 })));

    // Log Analytics: a faixa gratuita (5 GB por conta de cobrança) é descartada; 31 dias de retenção estão incluídos
    const la = await q(`serviceName eq 'Log Analytics' and armRegionName eq '${region}'`);
    const ingest = toTiers(pick(la, 'Analytics Logs', 'Analytics Logs Data Ingestion')).filter((t) => t.price > 0);
    set('logs.ingest', ingest.slice(0, 1).map((t) => ({ ...t, from: 0 })));
    set('logs.retention', toTiers(pick(la, 'Analytics Logs', 'Analytics Logs Data Retention')));
  }

  /**
   * Service Bus Standard, Event Grid, Event Hubs Standard e API Management.
   * Medidores por 10K/100K são convertidos para milhão; a faixa gratuita da assinatura (Event Grid, APIM Consumption)
   * é descartada, mas o volume incluído no preço base (Service Bus, APIM Standard v2) é mantido.
   */
  private async integration(region: string, u: Record<string, PriceTier[]>) {
    const q = (service: string) => this.query(`serviceName eq '${service}' and armRegionName eq '${region}' and priceType eq 'Consumption'`);
    const rows = (list: AzureItem[], sku: string, meter: string) => list.filter((i) => i.skuName === sku && i.meterName === meter);
    /** faixas em milhões; `unit` = tamanho do medidor (ex.: 10_000 chamadas) */
    const perMillion = (list: AzureItem[], unit: number, dropFree = false): PriceTier[] => {
      const tiers = toTiers(list).map((t) => ({ from: (t.from * unit) / 1e6, price: Math.round(t.price * (1e6 / unit) * 1e12) / 1e12 }));
      const paid = dropFree ? tiers.filter((t) => t.price > 0) : tiers;
      return dropFree && paid.length ? [{ ...paid[0], from: 0 }, ...paid.slice(1)] : paid;
    };
    const set = (key: string, tiers: PriceTier[]) => {
      if (tiers.length) u[key] = tiers;
    };

    const sb = await q('Service Bus');
    set('queues.base', toTiers(rows(sb, 'Standard', 'Standard Base Unit').filter((i) => i.unitOfMeasure === '1/Hour')));
    set('queues.ops', perMillion(rows(sb, 'Standard', 'Standard Messaging Operations'), 1e6));
    set('broker.unit', toTiers(rows(sb, 'Premium', 'Premium Messaging Unit').filter((i) => i.unitOfMeasure === '1 Hour' || i.unitOfMeasure === '1/Hour')));

    const eg = await q('Event Grid');
    set('events.ops', perMillion(rows(eg, 'Standard', 'Standard Operations'), 1e5, true));

    const eh = await q('Event Hubs');
    set('streaming.unit', toTiers(rows(eh, 'Standard', 'Standard Throughput Unit')));
    set('streaming.ingress', perMillion(rows(eh, 'Standard', 'Standard Ingress Events'), 1e6));
    set('kafka.unit', toTiers(rows(eh, 'Premium', 'Premium Processing Unit').filter((i) => i.unitOfMeasure === '1 Hour' || i.unitOfMeasure === '1/Hour')));
    set('kafka.storage', toTiers(rows(eh, 'Premium', 'Premium Extended Retention')));

    const apim = await q('API Management');
    set('api.consumption', perMillion(rows(apim, 'Consumption', 'Consumption Calls'), 1e4, true));
    set('api.standardv2.unit', toTiers(rows(apim, 'Standard v2', 'Standard v2 Unit')));
    set('api.standardv2.calls', perMillion(rows(apim, 'Standard v2', 'Standard v2 Calls'), 1e4));
  }

  /** Container Apps, Container Registry, Functions Flex Consumption e App Service (Linux). */
  private async appPlatform(region: string, u: Record<string, PriceTier[]>) {
    const flat = (key: string, price: number | undefined, mult = 1) => {
      if (price != null) u[key] = [{ from: 0, price: Math.round(price * mult * 1e12) / 1e12 }];
    };
    const q = (service: string, extra = '') =>
      this.query(`serviceName eq '${service}' and armRegionName eq '${region}' and priceType eq 'Consumption'${extra}`);

    // Container Apps (consumo): vCPU-segundo e GiB-segundo ativos, convertidos para hora
    const aca = await q('Azure Container Apps', ` and skuName eq 'Standard'`);
    const meter = (rows: AzureItem[], name: string) => rows.find((i) => i.meterName === name)?.retailPrice;
    flat('containers.vcpu', meter(aca, 'Standard vCPU Active Usage'), 3600);
    flat('containers.mem', meter(aca, 'Standard Memory Active Usage'), 3600);

    // Container Registry: unidade por dia em cada camada + GB armazenado além do incluído
    const acr = await q('Container Registry');
    for (const [id, name] of [['basic', 'Basic'], ['standard', 'Standard'], ['premium', 'Premium']]) {
      flat(`registry.${id}`, acr.find((i) => i.skuName === name && i.meterName === `${name} Registry Unit`)?.retailPrice);
    }
    flat('registry.storage', acr.find((i) => i.skuName === 'Standard' && i.meterName === 'Data Stored')?.retailPrice);

    // Functions Flex Consumption sob demanda; a faixa gratuita da assinatura é descartada (fica o preço pago)
    const fx = (await q('Functions', ` and productName eq 'Flex Consumption' and skuName eq 'On Demand'`)).sort(
      (a, b) => b.tierMinimumUnits - a.tierMinimumUnits,
    );
    flat('functions.gbs', meter(fx, 'On Demand Execution Time'));
    // "Total Executions" é cobrado por 10 execuções
    flat('functions.exec', meter(fx, 'On Demand Total Executions'), 100_000);

    // App Service Linux: preço por instância do plano (skuName "P1 v3" ⇄ id "P1v3")
    const app = await q('Azure App Service', ` and endswith(productName, 'Plan - Linux')`);
    for (const plan of APP_SERVICE_PLANS) {
      const row = app.find(
        (i) =>
          /^Azure App Service (Basic|Standard|Premium v3) Plan - Linux$/.test(i.productName) &&
          i.skuName.replace(/\s/g, '') === plan.id &&
          i.unitOfMeasure === '1 Hour',
      );
      flat(`appService.${plan.id}`, row?.retailPrice);
    }
  }

  /** Azure SQL Database vCore Gen5 (single database): compute + licença por vCore, redundância de zona, armazenamento. */
  private async sqlDatabase(region: string, u: Record<string, PriceTier[]>) {
    const flat = (price: number | undefined, key: string) => {
      if (price != null) u[key] = [{ from: 0, price }];
    };
    const rows = await this.query(
      `serviceName eq 'SQL Database' and armRegionName eq '${region}' and priceType eq 'Consumption' and startswith(productName, 'SQL Database Single/Elastic Pool')`,
    );
    const prod = (name: string) => rows.filter((i) => i.productName === `SQL Database Single/Elastic Pool ${name}`);
    const perVcore = (list: AzureItem[], sku: string, meter: string) => list.find((i) => i.skuName === sku && i.meterName === meter)?.retailPrice;

    const gp = prod('General Purpose - Compute Gen5');
    flat(perVcore(gp, 'vCore', 'vCore'), 'sqlserver.gp.vcore');
    // adicional de redundância de zona, cobrado por vCore além do compute
    flat(perVcore(gp, '1 vCore Zone Redundancy', 'Zone Redundancy vCore'), 'sqlserver.gp.zone');
    flat(perVcore(prod('Business Critical - Compute Gen5'), 'vCore', 'vCore'), 'sqlserver.bc.vcore');
    const gpStorage = prod('General Purpose - Storage');
    flat(perVcore(gpStorage, 'General Purpose', 'General Purpose Data Stored'), 'sqlserver.gp.storage');
    flat(perVcore(gpStorage, 'General Purpose Zone Redundancy', 'General Purpose Zone Redundancy Data Stored'), 'sqlserver.gp.storageZone');
    flat(perVcore(prod('Business Critical - Storage'), 'Business Critical', 'Business Critical Data Stored'), 'sqlserver.bc.storage');
    flat(perVcore(prod('PITR Backup Storage'), 'Backup LRS', 'LRS Data Stored'), 'sqlserver.backup');

    // licença: produto global, igual em todas as regiões
    const license = await this.query(
      `serviceName eq 'SQL Database' and armRegionName eq 'Global' and priceType eq 'Consumption' and endswith(productName, '- SQL License')`,
    );
    const lic = (edition: string) =>
      license.find((i) => i.productName === `SQL Database Single/Elastic Pool ${edition} - SQL License` && i.meterName === 'vCore')?.retailPrice;
    flat(lic('General Purpose'), 'sqlserver.gp.license');
    flat(lic('Business Critical'), 'sqlserver.bc.license');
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

    // Reservas por vCore (só D/E; Burstable não tem). O MySQL publica a reserva sem a série ("General Purpose Series").
    const res = await this.query(
      `armRegionName eq '${region}' and priceType eq 'Reservation' and contains(productName, 'Database for ${engine} Flexible Server')`,
    );
    const resProduct = (name: string) => res.filter((i) => i.productName === `Azure Database for ${engine} Flexible Server ${name}`);
    const reserved = {
      D: [resProduct('General Purpose Ddsv5 Series Compute'), resProduct('General Purpose Series Compute')],
      E: [resProduct('Memory Optimized Edsv5 Series Compute'), resProduct('Memory Optimized Series Compute')],
    };
    for (const s of AZURE_DB_SKUS.filter(azureDbReservable)) {
      for (const [term, years] of RESERVATION_YEARS) {
        const pick = (rows: AzureItem[]) => rows.find((i) => i.meterName === 'vCore' && i.reservationTerm === termName(years));
        const row = pick(reserved[s.family as 'D' | 'E'][0]) ?? pick(reserved[s.family as 'D' | 'E'][1]);
        if (row) u[`${key}.reserved.${term}.${s.id}`] = [{ from: 0, price: perHour(row.unitPrice, years, s.vcpu) }];
      }
    }
  }
}
