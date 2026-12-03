import { randomUUID } from 'node:crypto';
import { CATALOG, CDN_GEOS } from '../catalog/catalog.data.js';
import { targetKey, type OperatingSystem, type Provider, type UsageServiceId } from '../catalog/catalog.types.js';
import type { CalculatorService } from '../calculator/calculator.service.js';
import type { K8sResource, NodePool, Resource, UsageItem, UsageResource, VmGroup, VmResource } from '../calculator/resource.schema.js';
import { pick, readRecords, toDate, toNumber } from './csv.js';
import { mapInstance } from './instance-map.js';

/**
 * Importação do ambiente atual a partir da exportação de custos:
 * - Azure: Cost Management → exportação de "Cost details" (EA/MCA, real ou amortizado), CSV;
 * - AWS: Cost and Usage Report legado (`lineItem/...`) ou CUR 2.0 / Data Exports (`line_item_...`), CSV ou CSV.gz.
 * Lê o uso (horas, GB-mês, GB, requisições) de VMs, nós de Kubernetes, discos, armazenamento de objetos e
 * arquivos e saída de dados, e monta os recursos equivalentes da calculadora (mês de 730 h). O restante aparece
 * como custo não mapeado, por categoria.
 */

export type ExportFormat = 'azure-cost-details' | 'aws-cur';

export interface ImportPreview {
  provider: Provider;
  format: ExportFormat;
  rows: number;
  period: { start: string | null; end: string | null; days: number };
  currency: string;
  /** custos da exportação convertidos para um mês (730 h), na moeda da exportação */
  monthly: { total: number; mapped: number };
  resources: Resource[];
  unmapped: { name: string; monthly: number }[];
  notes: string[];
}

const HOURS = CATALOG.meta.hoursPerMonth;

interface Compute {
  sku: string;
  vcpu?: number;
  os: OperatingSystem;
  hours: number;
  /** grupo/escala de VMs (VMSS, nós de Kubernetes): conta instâncias pela média de horas */
  scaleSet: boolean;
  cluster?: string;
  pool?: string;
}

interface RegionAcc {
  compute: Map<string, Compute>;
  clusters: Set<string>;
  tiers: Map<string, number>;
  disks: Map<string, { type: string; sizeGb: number; qty: number; perVolumeGb: boolean }>;
  objects: Map<string, { gbMonths: number; writes: number; reads: number }>;
  files: Map<string, number>;
  egressGb: number;
  cost: number;
}

const newRegion = (): RegionAcc => ({
  compute: new Map(),
  clusters: new Set(),
  tiers: new Map(),
  disks: new Map(),
  objects: new Map(),
  files: new Map(),
  egressGb: 0,
  cost: 0,
});

/** Multiplicador da unidade da Azure: "10 Hours" → 10, "10K" → 10.000, "1 GB/Month" → 1. */
function uomFactor(uom: string): number {
  const m = uom.trim().match(/^(\d+(?:\.\d+)?)\s*([KM])?/i);
  if (!m) return 1;
  return Number(m[1]) * (m[2]?.toUpperCase() === 'K' ? 1e3 : m[2]?.toUpperCase() === 'M' ? 1e6 : 1);
}

/** Prefixo regional dos tipos de uso da AWS ("USE2-BoxUsage:m5.large"); sem prefixo = us-east-1. */
const AWS_USAGE_PREFIX: Record<string, string> = {
  USE1: 'us-east-1',
  USE2: 'us-east-2',
  USW2: 'us-west-2',
  CAN1: 'ca-central-1',
  SAE1: 'sa-east-1',
  EU: 'eu-west-1',
  EUW2: 'eu-west-2',
  EUC1: 'eu-central-1',
  APS3: 'ap-south-1',
  APS1: 'ap-southeast-1',
  APN1: 'ap-northeast-1',
  APS2: 'ap-southeast-2',
};

interface Classified {
  region: string;
  cost: number;
  /** categoria para o custo não mapeado */
  category: string;
  mapped: boolean;
}

/** Zona do Front Door → geografia de entrega do catálogo (a zona 1 junta América do Norte, Europa e Oriente Médio). */
const AZURE_ZONE_GEO: Record<string, string> = { '1': 'na', '2': 'asia', '3': 'sa', '4': 'oceania', '5': 'india' };
/** Prefixo do tipo de uso do CloudFront → geografia de entrega. */
const AWS_CDN_GEO: Record<string, string> = { US: 'na', CA: 'na', EU: 'eu', SA: 'sa', JP: 'japan', AP: 'asia', AU: 'oceania', IN: 'india', ME: 'mea' };

/** Meses do calendário cobertos pelo intervalo [início, fim), com frações proporcionais aos dias de cada mês. */
export function calendarMonths(start: number, end: number): number {
  let total = 0;
  let t = start;
  while (t < end) {
    const d = new Date(t);
    const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    total += (Math.min(end, next) - t) / (next - monthStart);
    t = next;
  }
  return Math.max(total, 1 / 31);
}

/** Nome do cluster AKS pelo grupo de recursos dos nós: MC_<grupo>_<cluster>_<região>. */
const aksCluster = (nodeGroup: string) => {
  const parts = nodeGroup.split('_');
  return parts[0] === 'mc' && parts.length >= 4 ? parts[parts.length - 2] : nodeGroup;
};

function detectFormat(headers: string[]): ExportFormat | null {
  const h = new Set(headers);
  // CUR legado (lineItem/UsageType) e CUR 2.0 (line_item_usage_type) ficam iguais depois de normalizados
  if (h.has('lineitemusagetype') && h.has('lineitemusageamount')) return 'aws-cur';
  if (h.has('metercategory') && h.has('quantity')) return 'azure-cost-details';
  return null;
}

export class CostImporter {
  private readonly regions = new Map<string, RegionAcc>();
  private readonly unmapped = new Map<string, number>();
  private readonly notes = new Set<string>();
  /** CDN (Front Door / CloudFront): preço por geografia de entrega, sem região */
  private readonly cdn = new Map<string, { gb: number; requests: number; originGb: number; profileMonths: number; premium: boolean }>();
  private total = 0;
  private mappedCost = 0;
  private rows = 0;
  private minDate = Infinity;
  private maxDate = -Infinity;
  private currency = '';
  private provider: Provider = 'azure';
  private format: ExportFormat = 'azure-cost-details';

  constructor(private readonly calc: CalculatorService) {}

  parse(text: string): ImportPreview {
    let started = false;
    for (const rec of readRecords(text)) {
      if (!started) {
        const format = detectFormat(Object.keys(rec));
        if (!format) {
          throw new Error(
            'Formato não reconhecido. Use a exportação de custos detalhados da Azure (Cost Management) ou o Cost and Usage Report da AWS (CUR ou CUR 2.0) em CSV.',
          );
        }
        this.format = format;
        this.provider = format === 'azure-cost-details' ? 'azure' : 'aws';
        started = true;
      }
      this.rows++;
      const c = this.provider === 'azure' ? this.azure(rec) : this.aws(rec);
      if (!c) continue;
      this.total += c.cost;
      if (c.mapped) {
        this.mappedCost += c.cost;
        if (c.region || !this.isGlobal(c)) this.acc(c.region).cost += c.cost;
      } else this.unmapped.set(c.category, (this.unmapped.get(c.category) ?? 0) + c.cost);
    }
    if (!started) throw new Error('Arquivo vazio.');
    return this.build();
  }

  /** Linhas sem região (CDN) não criam uma região no relatório. */
  private isGlobal(c: Classified) {
    return c.region === '' && c.category !== '' && this.cdn.size > 0;
  }

  private cdnAcc(geo: string) {
    let c = this.cdn.get(geo);
    if (!c) this.cdn.set(geo, (c = { gb: 0, requests: 0, originGb: 0, profileMonths: 0, premium: false }));
    return c;
  }

  private acc(region: string) {
    let r = this.regions.get(region);
    if (!r) this.regions.set(region, (r = newRegion()));
    return r;
  }

  private date(start: string, end?: string) {
    const a = toDate(start);
    const b = end ? toDate(end) : null;
    if (a != null) this.minDate = Math.min(this.minDate, a);
    // linhas diárias (Azure) cobrem o dia todo; a AWS informa o fim do intervalo
    const last = b ?? (a != null ? a + 864e5 : null);
    if (last != null) this.maxDate = Math.max(this.maxDate, last);
  }

  // ---------------------------------------------------------------- Azure
  private azure(rec: Record<string, string>): Classified | null {
    const cost = toNumber(pick(rec, 'costinbillingcurrency', 'cost', 'pretaxcost', 'costinusd', 'costinpricingcurrency', 'billedcost'));
    const category = pick(rec, 'metercategory') || 'Outros';
    const sub = pick(rec, 'metersubcategory');
    const meter = pick(rec, 'metername');
    const qty = toNumber(pick(rec, 'quantity')) * uomFactor(pick(rec, 'unitofmeasure'));
    const region = pick(rec, 'resourcelocationnormalized', 'resourcelocation', 'location').toLowerCase().replace(/[^a-z0-9]/g, '');
    const id = pick(rec, 'resourceid', 'instanceid').toLowerCase();
    this.currency ||= pick(rec, 'billingcurrency', 'billingcurrencycode', 'currency', 'billingcurrencyname');
    this.date(pick(rec, 'date', 'usagedatetime', 'usagedate', 'chargeperiodstart'));
    const charge = pick(rec, 'chargetype');
    const out = (mapped: boolean, cat = category): Classified => ({ region, cost, category: cat, mapped });
    if (charge && !/^usage$/i.test(charge)) return out(false, `Cobranças (${charge})`);

    if (/^Virtual Machines/i.test(category)) {
      let info: Record<string, unknown> = {};
      try {
        info = JSON.parse(pick(rec, 'additionalinfo') || '{}');
      } catch {}
      const sku = String(info.ServiceType ?? '') || `Standard_${meter.replace(/\s+/g, '_')}`;
      const image = String(info.ImageType ?? '');
      const windows = /Windows/i.test(`${sub} ${meter}`) || (/Windows/i.test(image) && !/BYOL/i.test(image));
      const aks = id.match(/\/resourcegroups\/([^/]+)\/providers\/microsoft\.compute\/virtualmachinescalesets\/aks-([a-z0-9]+)-/);
      const key = `${id || sku}|${sku}|${windows}`;
      const c = this.acc(region).compute.get(key) ?? {
        sku,
        vcpu: Number(info.VCPUs) || undefined,
        os: windows ? 'windows' : 'linux',
        hours: 0,
        scaleSet: !id || id.includes('/virtualmachinescalesets/'),
        ...(aks ? { cluster: aksCluster(aks[1]), pool: aks[2] } : {}),
      };
      c.hours += qty;
      this.acc(region).compute.set(key, c);
      if (aks) this.acc(region).clusters.add(aksCluster(aks[1]));
      return out(true);
    }
    if (/Kubernetes Service/i.test(category)) {
      const tier = /Long Term Support|Premium/i.test(meter) ? 'premium' : /Uptime SLA|Standard/i.test(meter) ? 'standard' : null;
      if (!tier) return out(false);
      const r = this.acc(region);
      r.tiers.set(tier, (r.tiers.get(tier) ?? 0) + qty);
      if (id) r.clusters.add(id.match(/\/resourcegroups\/[^/]+\/providers\/microsoft\.containerservice\/managedclusters\/([^/]+)/)?.[1] ?? id);
      return out(true);
    }
    if (/^Storage$/i.test(category)) {
      const disk = /Managed Disks/i.test(sub) && meter.match(/^([PES])(\d+)\s+(LRS|ZRS)\s+Disk/i);
      if (disk) {
        const sizeGb = (CATALOG.azureDiskSizes as Record<string, number>)[disk[2]];
        if (!sizeGb) return out(false);
        const type = disk[1].toUpperCase() === 'P' ? 'premium_ssd' : 'standard_ssd';
        if (disk[1].toUpperCase() === 'S') this.notes.add('Discos Standard HDD (S) foram estimados como Standard SSD.');
        const key = `${id}|${type}|${sizeGb}`;
        const d = this.acc(region).disks.get(key) ?? { type, sizeGb, qty: 0, perVolumeGb: false };
        d.qty += qty;
        this.acc(region).disks.set(key, d);
        return out(true);
      }
      const tierWord = meter.match(/^(Hot|Cool|Cold|Archive)\b/i)?.[1].toLowerCase();
      const files = /Files/i.test(sub);
      if (/Data Stored$/i.test(meter) && files) {
        const tier = tierWord === 'cool' || tierWord === 'cold' ? 'cool' : 'hot';
        const r = this.acc(region);
        r.files.set(tier, (r.files.get(tier) ?? 0) + qty);
        return out(true);
      }
      if (tierWord && /Blob/i.test(sub) && /(Data Stored|Write Operations|Read Operations)$/i.test(meter)) {
        const tier = tierWord === 'cold' ? 'cool' : tierWord;
        const r = this.acc(region);
        const o = r.objects.get(tier) ?? { gbMonths: 0, writes: 0, reads: 0 };
        if (/Data Stored$/i.test(meter)) o.gbMonths += qty;
        else if (/Write Operations$/i.test(meter)) o.writes += qty;
        else o.reads += qty;
        r.objects.set(tier, o);
        return out(true);
      }
      return out(false);
    }
    if (/^Azure Front Door/i.test(category) || /Front Door/i.test(pick(rec, 'productname'))) {
      const zone = pick(rec, 'meterregion').match(/^Zone (\d)$/)?.[1];
      const sku = meter.match(/^(Standard|Premium) (Base Fees|Data Transfer Out|Data Transfer In|Requests)$/i);
      if (!sku) return out(false, 'Azure Front Door (outros)');
      const c = this.cdnAcc(AZURE_ZONE_GEO[zone ?? '1'] ?? 'na');
      if (/Premium/i.test(sku[1])) c.premium = true;
      const what = sku[2].toLowerCase();
      if (what === 'base fees') c.profileMonths += qty;
      else if (what === 'data transfer out') c.gb += qty;
      else if (what === 'data transfer in') c.originGb += qty;
      else c.requests += qty;
      return { region: '', cost, category, mapped: true };
    }
    if (/^Bandwidth$/i.test(category) && /Data Transfer Out/i.test(meter) && !/Inter|Intra/i.test(meter)) {
      this.acc(region).egressGb += qty;
      return out(true);
    }
    return out(false);
  }

  // ---------------------------------------------------------------- AWS
  private aws(rec: Record<string, string>): Classified | null {
    const product = pick(rec, 'lineitemproductcode', 'productservicecode');
    const usage = pick(rec, 'lineitemusagetype');
    const type = pick(rec, 'lineitemlineitemtype');
    const qty = toNumber(pick(rec, 'lineitemusageamount'));
    const cost = toNumber(pick(rec, 'lineitemunblendedcost', 'lineitemnetunblendedcost', 'lineitemblendedcost'));
    const id = pick(rec, 'lineitemresourceid');
    this.currency ||= pick(rec, 'lineitemcurrencycode');
    this.date(pick(rec, 'lineitemusagestartdate'), pick(rec, 'lineitemusageenddate'));
    const category = pick(rec, 'productproductname') || product || 'Outros';
    const prefix = usage.match(/^([A-Z]{2,4}\d?)-/)?.[1];
    const code = pick(rec, 'productregioncode', 'productregion');
    const az = pick(rec, 'lineitemavailabilityzone').replace(/[a-z]$/, '');
    const region = /^[a-z]{2}-[a-z]+-\d$/.test(code) ? code : /^[a-z]{2}-[a-z]+-\d$/.test(az) ? az : prefix ? (AWS_USAGE_PREFIX[prefix] ?? prefix) : 'us-east-1';
    const out = (mapped: boolean, cat = category): Classified => ({ region, cost, category: cat, mapped });
    if (type && !/^(Usage|DiscountedUsage|SavingsPlanCoveredUsage)$/.test(type)) {
      if (/Tax/.test(type)) return out(false, 'Impostos');
      if (/RIFee|SavingsPlan|Fee/.test(type)) return out(false, 'Taxas de Reserved Instances e Savings Plans');
      return out(false, `Créditos, descontos e reembolsos`);
    }

    if (product === 'AmazonEC2' && /(^|-)(BoxUsage|DedicatedUsage|SpotUsage)(:|$)/.test(usage)) {
      const sku = pick(rec, 'productinstancetype') || usage.split(':')[1] || 'm1.small';
      const os = /Windows/i.test(pick(rec, 'productoperatingsystem')) && !/Bring your own/i.test(pick(rec, 'productlicensemodel')) ? 'windows' : 'linux';
      const cluster = this.tag(rec, /eks.?cluster.?name$/);
      const pool = this.tag(rec, /nodegroup.?name$/) || (cluster ? 'nodes' : undefined);
      const key = cluster ? `eks|${cluster}|${pool}|${sku}|${os}` : `${id || sku}|${sku}|${os}`;
      const r = this.acc(region);
      const c = r.compute.get(key) ?? { sku, os, hours: 0, scaleSet: !id || !!cluster, ...(cluster ? { cluster, pool } : {}) };
      c.hours += qty;
      r.compute.set(key, c);
      if (cluster) r.clusters.add(cluster);
      return out(true);
    }
    if (product === 'AmazonEKS' && /AmazonEKS-Hours:perCluster/.test(usage)) {
      const r = this.acc(region);
      const tier = /extendedSupport/i.test(usage) ? 'extended' : 'standard';
      r.tiers.set(tier, (r.tiers.get(tier) ?? 0) + qty);
      if (id) r.clusters.add(id.split('/').pop()!);
      return out(true);
    }
    const ebs = product === 'AmazonEC2' && usage.match(/EBS:VolumeUsage(?:\.(\w+))?$/);
    if (ebs) {
      const t = ebs[1] === 'gp2' ? 'gp2' : 'gp3';
      if (ebs[1] && ebs[1] !== 'gp2' && ebs[1] !== 'gp3') this.notes.add(`Volumes EBS ${ebs[1]} foram estimados como gp3.`);
      const key = `${id || usage}|${t}`;
      const d = this.acc(region).disks.get(key) ?? { type: t, sizeGb: 0, qty: 0, perVolumeGb: true };
      d.qty += qty;
      this.acc(region).disks.set(key, d);
      return out(true);
    }
    if (product === 'AmazonS3') {
      const st = usage.match(/TimedStorage-(.*?)ByteHrs$/);
      const req = usage.match(/Requests-(Tier1|Tier2)$/);
      if (!st && !req) return out(false);
      const tier = st ? (/^(SIA|ZIA|INT-IA)/.test(st[1]) ? 'standard_ia' : /GDA|Glacier|GIR|GS/.test(st[1]) ? 'deep_archive' : 'standard') : 'standard';
      if (st && /Glacier|GIR|GS/.test(st[1]) && !/GDA/.test(st[1])) this.notes.add('S3 Glacier (exceto Deep Archive) foi estimado como Glacier Deep Archive.');
      const r = this.acc(region);
      const o = r.objects.get(tier) ?? { gbMonths: 0, writes: 0, reads: 0 };
      if (st) o.gbMonths += qty;
      else if (req![1] === 'Tier1') o.writes += qty;
      else o.reads += qty;
      r.objects.set(tier, o);
      return out(true);
    }
    if (product === 'AmazonEFS' && /TimedStorage-ByteHrs$/.test(usage)) {
      const tier = /IATimedStorage|-IA-/.test(usage) ? 'ia' : 'standard';
      const r = this.acc(region);
      r.files.set(tier, (r.files.get(tier) ?? 0) + qty);
      return out(true);
    }
    if (product === 'AmazonCloudFront') {
      const m = usage.match(/^([A-Z]{2})-(DataTransfer-Out-Bytes|DataTransfer-Out-OBytes|Requests-Tier1|Requests-Tier2-HTTPS)$/);
      if (!m) return out(false);
      const c = this.cdnAcc(AWS_CDN_GEO[m[1]] ?? 'na');
      if (m[2] === 'DataTransfer-Out-Bytes') c.gb += qty;
      else if (m[2] === 'DataTransfer-Out-OBytes') c.originGb += qty;
      else c.requests += qty;
      return { region: '', cost, category, mapped: true };
    }
    if (/(^|-)DataTransfer-Out-Bytes$/.test(usage)) {
      this.acc(region).egressGb += qty;
      return out(true);
    }
    return out(false);
  }

  /** Tag de recurso: colunas `resourceTags/...` (CUR) ou o mapa JSON `resource_tags` (CUR 2.0). */
  private tag(rec: Record<string, string>, re: RegExp): string | undefined {
    for (const [k, v] of Object.entries(rec)) if (v && k.startsWith('resourcetags') && k !== 'resourcetags' && re.test(k)) return v;
    const json = rec.resourcetags;
    if (json && json.startsWith('{')) {
      try {
        const tags = JSON.parse(json) as Record<string, string>;
        for (const [k, v] of Object.entries(tags)) if (v && re.test(k.toLowerCase().replace(/[^a-z0-9]/g, ''))) return v;
      } catch {}
    }
    return undefined;
  }

  // ---------------------------------------------------------------- montagem
  private build(): ImportPreview {
    const from = this.provider;
    const hasDates = Number.isFinite(this.minDate) && this.maxDate > this.minDate;
    const periodHours = hasDates ? Math.max(24, (this.maxDate - this.minDate) / 36e5) : HOURS;
    if (!hasDates) this.notes.add('A exportação não traz datas de uso: o período foi considerado como um mês.');
    // volumes do período (custo, GB transferidos, requisições) viram um mês de 730 h; quantidades em GB-mês e
    // disco-mês já vêm rateadas pelo mês do calendário, então só se dividem pelos meses cobertos
    const months = periodHours / HOURS;
    const monthly = (v: number) => Math.round((v / months) * 100) / 100;
    const calMonths = hasDates ? calendarMonths(this.minDate, this.maxDate) : 1;
    const perMonth = (v: number) => Math.round((v / calMonths) * 100) / 100;

    // regiões fora do catálogo: estimadas na região do catálogo com mais custo
    const catalogIds = new Set(CATALOG.regions[from].map((r) => r.id));
    const known = [...this.regions.entries()].filter(([id]) => catalogIds.has(id)).sort((a, b) => b[1].cost - a[1].cost);
    const fallback = known[0]?.[0] ?? CATALOG.regions[from][0].id;
    const byRegion = new Map<string, RegionAcc[]>();
    for (const [id, acc] of this.regions) {
      const target = catalogIds.has(id) ? id : fallback;
      if (target !== id) this.notes.add(`Região "${id || 'sem região'}" não está no catálogo: os recursos dela foram estimados em ${target}.`);
      byRegion.set(target, [...(byRegion.get(target) ?? []), acc]);
    }

    const resources: Resource[] = [];
    let approx = 0;
    for (const [region, accs] of byRegion) {
      const tReg = this.calc.pairRegion(from, region);
      const regionName = CATALOG.regions[from].find((r) => r.id === region)!.name;
      const compute = accs.flatMap((a) => [...a.compute.values()]);

      // VMs (fora de Kubernetes)
      const vmGroups = new Map<string, VmGroup & { weight: number }>();
      for (const c of compute.filter((x) => !x.cluster)) {
        const avg = c.hours / periodHours;
        if (avg <= 0) continue;
        const instances = c.scaleSet ? Math.max(1, Math.round(avg)) : 1;
        const hours = c.scaleSet && avg >= 1 ? HOURS : Math.min(HOURS, HOURS * avg);
        const m = mapInstance('vm', from, c.sku, c.vcpu);
        if (!m.exact) approx++;
        const key = `${c.sku}|${m.id}|${c.os}`;
        const g = vmGroups.get(key) ?? {
          name: c.sku.replace(/^Standard_/, '').slice(0, 60),
          instance: m.id,
          count: 0,
          hours: 0,
          diskType: CATALOG.services.vm[from].disks[0].id,
          diskGb: 0,
          tInstance: this.calc.suggestInstance('vm', from, m.id, tReg, c.os),
          tCount: 0,
          tDiskType: this.calc.pairDisk('vm', from, CATALOG.services.vm[from].disks[0].id),
          os: c.os,
          weight: 0,
        };
        g.hours = (g.hours * g.count + hours * instances) / (g.count + instances);
        g.count += instances;
        g.tCount = g.count;
        vmGroups.set(key, g);
      }
      if (vmGroups.size) {
        const vms = [...vmGroups.values()]
          .sort((a, b) => b.count * b.hours - a.count * a.hours)
          .slice(0, 100)
          .map(({ weight: _w, ...g }) => ({ ...g, hours: Math.round(g.hours) }));
        const base = this.calc.defaultResource(from, 'vm') as VmResource;
        resources.push({ ...base, id: randomUUID(), name: `VMs importadas · ${regionName}`, source: { ...base.source, region }, target: { ...base.target, region: tReg }, vms });
      }

      // Kubernetes: nós agrupados por node pool e instância
      const nodes = compute.filter((x) => x.cluster);
      const clusters = new Set(accs.flatMap((a) => [...a.clusters]));
      if (nodes.length || clusters.size) {
        const pools = new Map<string, { sku: string; vcpu?: number; hours: number; pool: string }>();
        for (const n of nodes) {
          const key = `${n.pool}|${n.sku}`;
          const p = pools.get(key) ?? { sku: n.sku, vcpu: n.vcpu, hours: 0, pool: n.pool ?? 'nodes' };
          p.hours += n.hours;
          pools.set(key, p);
        }
        const nodePools: NodePool[] = [...pools.values()].slice(0, 50).map((p) => {
          const m = mapInstance('kubernetes', from, p.sku, p.vcpu);
          if (!m.exact) approx++;
          const count = Math.max(1, Math.round(p.hours / periodHours));
          const disk = CATALOG.services.kubernetes[from].disks[0].id;
          return {
            name: `${p.pool} · ${p.sku.replace(/^Standard_/, '')}`.slice(0, 60),
            instance: m.id,
            count,
            hours: HOURS,
            diskType: disk,
            diskGb: 0,
            tInstance: this.calc.suggestInstance('kubernetes', from, m.id, tReg),
            tCount: count,
            tDiskType: this.calc.pairDisk('kubernetes', from, disk),
          };
        });
        const base = this.calc.defaultResource(from, 'kubernetes') as K8sResource;
        const tiers = new Map<string, number>();
        accs.forEach((a) => a.tiers.forEach((v, k) => tiers.set(k, (tiers.get(k) ?? 0) + v)));
        const tier = [...tiers.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (from === 'azure' ? 'free' : 'standard');
        resources.push({
          ...base,
          id: randomUUID(),
          name: `Kubernetes importado · ${regionName}`,
          clusters: Math.max(1, clusters.size),
          source: { ...base.source, region, tier, loadBalancers: 0 },
          target: { ...base.target, region: tReg, tier: this.calc.pairTier(tier), loadBalancers: 0 },
          nodePools: nodePools.length ? nodePools : base.nodePools.map((p) => ({ ...p, count: 0, tCount: 0 })),
        });
        if (!nodePools.length) this.notes.add(`Kubernetes em ${regionName}: nenhum nó identificado; ajuste os node pools manualmente.`);
      }

      // Discos
      const diskGroups = new Map<string, { type: string; sizeGb: number; count: number }>();
      for (const d of accs.flatMap((a) => [...a.disks.values()])) {
        const sizeGb = d.perVolumeGb ? Math.max(1, Math.round(d.qty / calMonths)) : d.sizeGb;
        const share = d.perVolumeGb ? 1 : d.qty / calMonths;
        const key = `${d.type}|${sizeGb}`;
        const g = diskGroups.get(key) ?? { type: d.type, sizeGb, count: 0 };
        g.count += share;
        diskGroups.set(key, g);
      }
      const diskItems = [...diskGroups.values()]
        .map((g) => ({ ...g, count: Math.max(1, Math.round(g.count)) }))
        .sort((a, b) => b.sizeGb * b.count - a.sizeGb * a.count)
        .slice(0, 100)
        .map((g) => this.item('disk', 'disk', `${g.type} ${g.sizeGb} GB`, { diskType: g.type, sizeGb: g.sizeGb, count: g.count }));
      if (diskItems.length) resources.push(this.usage('disk', `Discos importados · ${regionName}`, region, tReg, diskItems));

      // Armazenamento
      const storageItems: UsageItem[] = [];
      const objects = new Map<string, { gbMonths: number; writes: number; reads: number }>();
      accs.forEach((a) =>
        a.objects.forEach((o, t) => {
          const x = objects.get(t) ?? { gbMonths: 0, writes: 0, reads: 0 };
          objects.set(t, { gbMonths: x.gbMonths + o.gbMonths, writes: x.writes + o.writes, reads: x.reads + o.reads });
        }),
      );
      for (const [tier, o] of objects) {
        storageItems.push(
          this.item('storage', 'objects', `objetos ${tier}`, {
            tier,
            gb: perMonth(o.gbMonths),
            writesM: Math.round((o.writes / months / 1e6) * 1000) / 1000,
            readsM: Math.round((o.reads / months / 1e6) * 1000) / 1000,
          }),
        );
      }
      const files = new Map<string, number>();
      accs.forEach((a) => a.files.forEach((v, t) => files.set(t, (files.get(t) ?? 0) + v)));
      for (const [tier, gbMonths] of files) storageItems.push(this.item('storage', 'files', `arquivos ${tier}`, { tier, gb: perMonth(gbMonths) }));
      if (storageItems.length) resources.push(this.usage('storage', `Armazenamento importado · ${regionName}`, region, tReg, storageItems));

      // Saída de dados
      const egress = accs.reduce((s, a) => s + a.egressGb, 0);
      if (egress > 0) {
        resources.push(this.usage('network', `Saída de dados importada · ${regionName}`, region, tReg, [this.item('network', 'egress', 'internet', { gb: monthly(egress) })]));
      }
    }
    // CDN: entra no recurso de rede da região principal (o preço não depende da região)
    if (this.cdn.size) {
      const tReg = this.calc.pairRegion(from, fallback);
      const cdnItems = [...this.cdn.entries()].map(([geo, c]) => {
        const name = CDN_GEOS.find((g) => g.id === geo)?.name ?? geo;
        return this.item('network', 'cdn', `CDN · ${name}`, {
          ...(from === 'azure' ? { tier: c.premium ? 'premium' : 'standard' } : {}),
          profiles: from === 'azure' ? Math.max(1, Math.round(c.profileMonths / calMonths)) : 1,
          geo,
          gb: monthly(c.gb),
          requestsM: Math.round((c.requests / months / 1e6) * 1000) / 1000,
          originGb: monthly(c.originGb),
        });
      });
      const net = resources.find((r) => r.service === 'network' && r.source.region === fallback) as UsageResource | undefined;
      if (net) net.items.push(...cdnItems);
      else resources.push(this.usage('network', `CDN importada`, fallback, tReg, cdnItems));
      if (from === 'aws') this.notes.add('CDN: o CloudFront não tem taxa base; no Front Door de destino entra 1 perfil por geografia (ajuste se usar um só).');
    }
    if (approx) this.notes.add(`${approx} tipo(s) de instância fora do catálogo foram aproximados pela instância do catálogo com vCPU e memória suficientes.`);
    if (resources.some((r) => r.service === 'vm' || r.service === 'kubernetes')) {
      this.notes.add('Discos de VMs e nós entram no recurso de discos importados (o disco das VMs/node pools fica em 0 GB).');
    }

    const days = Math.round((periodHours / 24) * 10) / 10;
    return {
      provider: from,
      format: this.format,
      rows: this.rows,
      period: {
        start: hasDates ? new Date(this.minDate).toISOString() : null,
        end: hasDates ? new Date(this.maxDate).toISOString() : null,
        days,
      },
      currency: this.currency || (from === 'aws' ? 'USD' : ''),
      monthly: { total: monthly(this.total), mapped: monthly(this.mappedCost) },
      resources,
      unmapped: [...this.unmapped.entries()]
        .map(([name, v]) => ({ name, monthly: monthly(v) }))
        .filter((u) => u.monthly !== 0)
        .sort((a, b) => Math.abs(b.monthly) - Math.abs(a.monthly)),
      notes: [...this.notes],
    };
  }

  /** Item de uso com valores informados; opções do destino recebem o equivalente pelo mapa do catálogo. */
  private item(service: UsageServiceId, kind: string, name: string, values: Record<string, number | string>): UsageItem {
    const from = this.provider;
    const item = this.calc.defaultUsageItem(service, kind, from);
    const def = CATALOG.services[service].items.find((d) => d.id === kind)!;
    for (const [key, v] of Object.entries(values)) {
      const f = def.fields.find((x) => x.key === key)!;
      item.values[key] = v;
      if (f.sides === 'both') {
        item.values[targetKey(key)] = f.type === 'option' ? (f.map?.[String(v)] ?? item.values[targetKey(key)]) : v;
      }
    }
    return { ...item, name: name.slice(0, 60) };
  }

  private usage(service: UsageServiceId, name: string, region: string, tReg: string, items: UsageItem[]): UsageResource {
    const base = this.calc.defaultResource(this.provider, service) as UsageResource;
    return { ...base, id: randomUUID(), name, source: { region }, target: { region: tReg }, items };
  }
}

/** Atalho: lê a exportação e devolve a prévia da importação. */
export const previewCostImport = (calc: CalculatorService, text: string) => new CostImporter(calc).parse(text);
