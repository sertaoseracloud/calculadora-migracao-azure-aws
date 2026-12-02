import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CATALOG } from '../catalog/catalog.data.js';
import { otherProvider, type Provider } from '../catalog/catalog.types.js';
import { PriceStore } from '../pricing/price-store.service.js';
import type { NodePool, Resource } from './resource.schema.js';

export interface LineSide {
  desc: string;
  qty: string;
  /** preço unitário (USD) */
  unit: number | null;
  unitLabel: string;
  /** custo mensal (USD); null = sem preço oficial */
  monthly: number | null;
}

export interface CostLine {
  component: string;
  source: LineSide;
  target: LineSide;
}

export interface CalcResult {
  lines: CostLine[];
  sourceTotal: number;
  targetTotal: number;
  diff: number;
  diffPct: number;
  missing: string[];
  sourceLabel: string;
  targetLabel: string;
  /** instância sugerida para cada node pool */
  suggestions: string[];
}

export interface ReportSummary {
  generatedAt: string;
  pricesUpdatedAt: string | null;
  items: { resource: Resource; result: CalcResult }[];
  sourceTotal: number;
  targetTotal: number;
  diff: number;
  diffPct: number;
  annualDiff: number;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

@Injectable()
export class CalculatorService {
  constructor(private readonly prices: PriceStore) {}

  private svc(serviceId: string) {
    const s = CATALOG.services[serviceId];
    if (!s) throw new Error(`Serviço não suportado: ${serviceId}`);
    return s;
  }

  findRegion(provider: Provider, regionId: string) {
    return CATALOG.regions[provider].find((r) => r.id === regionId) ?? CATALOG.regions[provider][0];
  }
  findInstance(serviceId: string, provider: Provider, id: string) {
    return this.svc(serviceId)[provider].instances.find((i) => i.id === id);
  }
  findDisk(serviceId: string, provider: Provider, id: string) {
    const disks = this.svc(serviceId)[provider].disks;
    return disks.find((d) => d.id === id) ?? disks[0];
  }
  findTier(serviceId: string, provider: Provider, id: string) {
    const tiers = this.svc(serviceId)[provider].tiers;
    return tiers.find((t) => t.id === id) ?? tiers[0];
  }

  tierPrice(provider: Provider, region: string, tierId: string): number | null {
    const v = this.prices.region(provider, region)?.tiers?.[tierId];
    return v == null ? null : Number(v);
  }
  instancePrice(provider: Provider, region: string, id: string): number | null {
    const v = this.prices.region(provider, region)?.instances?.[id];
    return v == null ? null : Number(v);
  }
  lbPrice(provider: Provider, region: string): number | null {
    const v = this.prices.region(provider, region)?.loadBalancer;
    return v == null ? null : Number(v);
  }
  /** Azure: menor faixa (P/E) >= GB solicitado. AWS: preço por GB-mês. */
  diskMonthly(provider: Provider, region: string, diskId: string, gb: number): { monthly: number | null; label: string } {
    const v = this.prices.region(provider, region)?.disks?.[diskId];
    if (v == null) return { monthly: null, label: '' };
    if (Array.isArray(v)) {
      if (!v.length) return { monthly: null, label: '' };
      const tier = v.find((t) => t.sizeGb >= gb) ?? v[v.length - 1];
      return { monthly: Number(tier.monthly), label: `${tier.tier} ${tier.sizeGb} GB` };
    }
    return { monthly: Number(v) * gb, label: `${gb} GB (preço por GB-mês)` };
  }

  pairRegion(provider: Provider, regionId: string) {
    return this.findRegion(provider, regionId).pair;
  }
  pairTier(serviceId: string, tierId: string) {
    return this.svc(serviceId).tierMap[tierId];
  }
  pairDisk(serviceId: string, provider: Provider, diskId: string) {
    return this.findDisk(serviceId, provider, diskId).map;
  }

  /**
   * Instância equivalente no destino: mesma arquitetura, >= vCPU e >= memória,
   * preferindo mesma família e menor sobra; desempate pelo menor preço na região de destino.
   */
  suggestInstance(serviceId: string, from: Provider, instanceId: string, targetRegion?: string): string {
    const to = otherProvider(from);
    const list = this.svc(serviceId)[to].instances;
    const src = this.findInstance(serviceId, from, instanceId);
    if (!src) return list[0].id;

    let pool = list.filter((i) => i.arch === src.arch);
    if (!pool.length) pool = list;
    const fits = pool.filter((i) => i.vcpu >= src.vcpu && i.mem >= src.mem);
    const candidates = fits.length ? fits : pool;

    const score = (i: (typeof list)[number]) =>
      (i.cat === src.cat ? 0 : 1) + Math.abs(i.vcpu - src.vcpu) / src.vcpu + Math.abs(i.mem - src.mem) / src.mem;
    const price = (i: (typeof list)[number]) => (targetRegion ? (this.instancePrice(to, targetRegion, i.id) ?? Infinity) : Infinity);

    return [...candidates].sort((a, b) => score(a) - score(b) || price(a) - price(b))[0].id;
  }

  defaultPool(serviceId: string, from: Provider, instance: string, diskType: string, name: string, targetRegion: string): NodePool {
    return {
      name,
      instance,
      count: 3,
      hours: CATALOG.meta.hoursPerMonth,
      diskType,
      diskGb: 128,
      tInstance: this.suggestInstance(serviceId, from, instance, targetRegion),
      tCount: 3,
      tDiskType: this.pairDisk(serviceId, from, diskType),
    };
  }

  defaultResource(from: Provider = 'azure'): Resource {
    const serviceId = 'kubernetes';
    const s = this.svc(serviceId);
    const srcRegion = CATALOG.regions[from][0].id;
    const tgtRegion = this.pairRegion(from, srcRegion);
    const instance = from === 'azure' ? 'Standard_D4s_v5' : 'm6i.xlarge';
    return {
      id: randomUUID(),
      name: `Cluster ${s[from].name}`,
      service: serviceId,
      from,
      to: otherProvider(from),
      clusters: 1,
      source: { region: srcRegion, tier: 'standard', loadBalancers: 1, computeDiscount: 0 },
      target: { region: tgtRegion, tier: this.pairTier(serviceId, 'standard'), loadBalancers: 1, computeDiscount: 0 },
      nodePools: [this.defaultPool(serviceId, from, instance, s[from].disks[0].id, 'system', tgtRegion)],
    };
  }

  swapDirection(res: Resource): Resource {
    return {
      ...res,
      from: res.to,
      to: res.from,
      source: { ...res.target },
      target: { ...res.source },
      nodePools: res.nodePools.map((p) => ({
        ...p,
        instance: p.tInstance,
        count: p.tCount,
        diskType: p.tDiskType,
        tInstance: p.instance,
        tCount: p.count,
        tDiskType: p.diskType,
      })),
    };
  }

  calculate(res: Resource): CalcResult {
    const serviceId = res.service;
    const s = this.svc(serviceId);
    const { from, to } = res;
    const H = CATALOG.meta.hoursPerMonth;
    const clusters = Math.max(0, Number(res.clusters) || 0);
    const sReg = res.source.region;
    const tReg = res.target.region;
    const sDisc = 1 - clamp(Number(res.source.computeDiscount) || 0, 0, 100) / 100;
    const tDisc = 1 - clamp(Number(res.target.computeDiscount) || 0, 0, 100) / 100;

    const missing: string[] = [];
    const money = (unit: number | null, mult: number, what: string) => {
      if (unit == null) {
        missing.push(what);
        return null;
      }
      return round2(unit * mult);
    };
    const lines: CostLine[] = [];

    const sTier = this.findTier(serviceId, from, res.source.tier);
    const tTier = this.findTier(serviceId, to, res.target.tier);
    const sTierP = this.tierPrice(from, sReg, sTier.id);
    const tTierP = this.tierPrice(to, tReg, tTier.id);
    lines.push({
      component: 'Control plane',
      source: {
        desc: `${s[from].name} ${sTier.name}`,
        qty: `${clusters} cluster(s) × ${H} h`,
        unit: sTierP,
        unitLabel: '/h',
        monthly: money(sTierP, H * clusters, `${s[from].name} ${sTier.name}`),
      },
      target: {
        desc: `${s[to].name} ${tTier.name}`,
        qty: `${clusters} cluster(s) × ${H} h`,
        unit: tTierP,
        unitLabel: '/h',
        monthly: money(tTierP, H * clusters, `${s[to].name} ${tTier.name}`),
      },
    });

    res.nodePools.forEach((p, idx) => {
      const label = p.name || `pool ${idx + 1}`;
      const hours = clamp(Number(p.hours) || 0, 0, H);
      const sInst = this.findInstance(serviceId, from, p.instance);
      const tInst = this.findInstance(serviceId, to, p.tInstance);
      const sCount = Math.max(0, Number(p.count) || 0);
      const tCount = Math.max(0, Number(p.tCount) || 0);
      const sP = this.instancePrice(from, sReg, p.instance);
      const tP = this.instancePrice(to, tReg, p.tInstance);
      lines.push({
        component: `Nós — ${label}`,
        source: {
          desc: sInst ? `${sInst.id} (${sInst.vcpu} vCPU / ${sInst.mem} GiB)` : p.instance,
          qty: `${sCount} nó(s) × ${hours} h × ${clusters} cluster(s)`,
          unit: sP,
          unitLabel: '/h',
          monthly: money(sP, hours * sCount * clusters * sDisc, p.instance),
        },
        target: {
          desc: tInst ? `${tInst.id} (${tInst.vcpu} vCPU / ${tInst.mem} GiB)` : p.tInstance,
          qty: `${tCount} nó(s) × ${hours} h × ${clusters} cluster(s)`,
          unit: tP,
          unitLabel: '/h',
          monthly: money(tP, hours * tCount * clusters * tDisc, p.tInstance),
        },
      });

      const gb = Math.max(0, Number(p.diskGb) || 0);
      const sDisk = this.findDisk(serviceId, from, p.diskType);
      const tDisk = this.findDisk(serviceId, to, p.tDiskType);
      const sDm = this.diskMonthly(from, sReg, sDisk.id, gb);
      const tDm = this.diskMonthly(to, tReg, tDisk.id, gb);
      lines.push({
        component: `Disco OS — ${label}`,
        source: {
          desc: `${sDisk.name}${sDm.label ? ' · ' + sDm.label : ''}`,
          qty: `${sCount} disco(s) × ${clusters} cluster(s)`,
          unit: sDm.monthly,
          unitLabel: '/mês por disco',
          monthly: money(sDm.monthly, sCount * clusters, sDisk.name),
        },
        target: {
          desc: `${tDisk.name}${tDm.label ? ' · ' + tDm.label : ''}`,
          qty: `${tCount} disco(s) × ${clusters} cluster(s)`,
          unit: tDm.monthly,
          unitLabel: '/mês por disco',
          monthly: money(tDm.monthly, tCount * clusters, tDisk.name),
        },
      });
    });

    const sLb = Math.max(0, Number(res.source.loadBalancers) || 0);
    const tLb = Math.max(0, Number(res.target.loadBalancers) || 0);
    const sLbP = this.lbPrice(from, sReg);
    const tLbP = this.lbPrice(to, tReg);
    lines.push({
      component: 'Load balancer',
      source: {
        desc: s[from].loadBalancer.name,
        qty: `${sLb} × ${clusters} cluster(s) × ${H} h`,
        unit: sLbP,
        unitLabel: '/h',
        monthly: money(sLbP, H * sLb * clusters, s[from].loadBalancer.name),
      },
      target: {
        desc: s[to].loadBalancer.name,
        qty: `${tLb} × ${clusters} cluster(s) × ${H} h`,
        unit: tLbP,
        unitLabel: '/h',
        monthly: money(tLbP, H * tLb * clusters, s[to].loadBalancer.name),
      },
    });

    const sum = (side: 'source' | 'target') => round2(lines.reduce((a, l) => a + (l[side].monthly ?? 0), 0));
    const sourceTotal = sum('source');
    const targetTotal = sum('target');
    const diff = round2(targetTotal - sourceTotal);

    return {
      lines,
      sourceTotal,
      targetTotal,
      diff,
      diffPct: sourceTotal > 0 ? round2((diff / sourceTotal) * 100) : 0,
      missing: [...new Set(missing)],
      sourceLabel: `${s[from].name} · ${this.findRegion(from, sReg).name}`,
      targetLabel: `${s[to].name} · ${this.findRegion(to, tReg).name}`,
      suggestions: res.nodePools.map((p) => this.suggestInstance(serviceId, from, p.instance, tReg)),
    };
  }

  buildReport(resources: Resource[]): ReportSummary {
    const items = resources.map((resource) => ({ resource, result: this.calculate(resource) }));
    const sourceTotal = round2(items.reduce((a, i) => a + i.result.sourceTotal, 0));
    const targetTotal = round2(items.reduce((a, i) => a + i.result.targetTotal, 0));
    const diff = round2(targetTotal - sourceTotal);
    return {
      generatedAt: new Date().toISOString(),
      pricesUpdatedAt: this.prices.get()?.generatedAt ?? null,
      items,
      sourceTotal,
      targetTotal,
      diff,
      diffPct: sourceTotal > 0 ? round2((diff / sourceTotal) * 100) : 0,
      annualDiff: round2(diff * 12),
    };
  }
}
