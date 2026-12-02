import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CATALOG } from '../catalog/catalog.data.js';
import { otherProvider, type OperatingSystem, type Provider, type ServiceId } from '../catalog/catalog.types.js';
import { PriceStore } from '../pricing/price-store.service.js';
import { groupsOf, type NodePool, type Resource, type VmGroup } from './resource.schema.js';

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
  /** instância sugerida para cada node pool / grupo de VMs */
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
const OS_LABEL: Record<OperatingSystem, string> = { linux: 'Linux', windows: 'Windows' };

/** Contexto de um cálculo: provedores, regiões, descontos e coleta de itens sem preço. */
interface CalcContext {
  serviceId: ServiceId;
  from: Provider;
  to: Provider;
  sReg: string;
  tReg: string;
  sDisc: number;
  tDisc: number;
  money: (unit: number | null, mult: number, what: string) => number | null;
}

@Injectable()
export class CalculatorService {
  constructor(private readonly prices: PriceStore) {}

  private svc(serviceId: ServiceId) {
    return CATALOG.services[serviceId];
  }

  findRegion(provider: Provider, regionId: string) {
    return CATALOG.regions[provider].find((r) => r.id === regionId) ?? CATALOG.regions[provider][0];
  }
  findInstance(serviceId: ServiceId, provider: Provider, id: string) {
    return this.svc(serviceId)[provider].instances.find((i) => i.id === id);
  }
  findDisk(serviceId: ServiceId, provider: Provider, id: string) {
    const disks = this.svc(serviceId)[provider].disks;
    return disks.find((d) => d.id === id) ?? disks[0];
  }
  findTier(provider: Provider, id: string) {
    const tiers = CATALOG.services.kubernetes[provider].tiers!;
    return tiers.find((t) => t.id === id) ?? tiers[0];
  }

  tierPrice(provider: Provider, region: string, tierId: string): number | null {
    const v = this.prices.region(provider, region)?.tiers?.[tierId];
    return v == null ? null : Number(v);
  }
  instancePrice(provider: Provider, region: string, id: string, os: OperatingSystem = 'linux'): number | null {
    const r = this.prices.region(provider, region);
    const v = (os === 'windows' ? r?.instancesWindows : r?.instances)?.[id];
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
  pairTier(tierId: string) {
    return CATALOG.services.kubernetes.tierMap![tierId];
  }
  pairDisk(serviceId: ServiceId, provider: Provider, diskId: string) {
    return this.findDisk(serviceId, provider, diskId).map;
  }

  /**
   * Instância equivalente no destino: mesma arquitetura, >= vCPU e >= memória,
   * preferindo mesma família e menor sobra; desempate pelo menor preço na região de destino.
   */
  suggestInstance(serviceId: ServiceId, from: Provider, instanceId: string, targetRegion?: string, os: OperatingSystem = 'linux'): string {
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
    const price = (i: (typeof list)[number]) =>
      targetRegion ? (this.instancePrice(to, targetRegion, i.id, os) ?? Infinity) : Infinity;

    return [...candidates].sort((a, b) => score(a) - score(b) || price(a) - price(b))[0].id;
  }

  defaultPool(serviceId: ServiceId, from: Provider, instance: string, diskType: string, name: string, targetRegion: string): NodePool {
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

  defaultResource(from: Provider = 'azure', serviceId: ServiceId = 'kubernetes'): Resource {
    const s = this.svc(serviceId);
    const to = otherProvider(from);
    const srcRegion = CATALOG.regions[from][0].id;
    const tgtRegion = this.pairRegion(from, srcRegion);
    const instance = from === 'azure' ? 'Standard_D4s_v5' : 'm6i.xlarge';
    const disk = s[from].disks[0].id;

    if (serviceId === 'vm') {
      const vm: VmGroup = { ...this.defaultPool(serviceId, from, instance, disk, 'app', tgtRegion), count: 2, tCount: 2, os: 'linux' };
      return {
        id: randomUUID(),
        name: `VMs ${s[from].name}`,
        service: 'vm',
        from,
        to,
        source: { region: srcRegion, computeDiscount: 0 },
        target: { region: tgtRegion, computeDiscount: 0 },
        vms: [vm],
      };
    }
    return {
      id: randomUUID(),
      name: `Cluster ${s[from].name}`,
      service: 'kubernetes',
      from,
      to,
      clusters: 1,
      source: { region: srcRegion, tier: 'standard', loadBalancers: 1, computeDiscount: 0 },
      target: { region: tgtRegion, tier: this.pairTier('standard'), loadBalancers: 1, computeDiscount: 0 },
      nodePools: [this.defaultPool(serviceId, from, instance, disk, 'system', tgtRegion)],
    };
  }

  swapDirection(res: Resource): Resource {
    const swapGroup = <G extends NodePool>(g: G): G => ({
      ...g,
      instance: g.tInstance,
      count: g.tCount,
      diskType: g.tDiskType,
      tInstance: g.instance,
      tCount: g.count,
      tDiskType: g.diskType,
    });
    if (res.service === 'vm') {
      return { ...res, from: res.to, to: res.from, source: { ...res.target }, target: { ...res.source }, vms: res.vms.map(swapGroup) };
    }
    return { ...res, from: res.to, to: res.from, source: { ...res.target }, target: { ...res.source }, nodePools: res.nodePools.map(swapGroup) };
  }

  /** Linhas de compute + disco de SO de um node pool ou grupo de VMs. */
  private groupLines(ctx: CalcContext, g: NodePool & { os?: OperatingSystem }, idx: number, mult: number, multLabel: string): CostLine[] {
    const { serviceId, from, to, sReg, tReg, money } = ctx;
    const H = CATALOG.meta.hoursPerMonth;
    const isVm = serviceId === 'vm';
    const os = g.os ?? 'linux';
    const label = g.name || `${isVm ? 'grupo' : 'pool'} ${idx + 1}`;
    const unitName = isVm ? 'VM(s)' : 'nó(s)';
    const hours = clamp(Number(g.hours) || 0, 0, H);
    const sCount = Math.max(0, Number(g.count) || 0);
    const tCount = Math.max(0, Number(g.tCount) || 0);
    const sInst = this.findInstance(serviceId, from, g.instance);
    const tInst = this.findInstance(serviceId, to, g.tInstance);
    const sP = this.instancePrice(from, sReg, g.instance, os);
    const tP = this.instancePrice(to, tReg, g.tInstance, os);
    const osSuffix = isVm ? ` · ${OS_LABEL[os]}` : '';
    const what = (id: string) => (os === 'windows' ? `${id} (Windows)` : id);
    const desc = (inst: typeof sInst, id: string) => (inst ? `${inst.id} (${inst.vcpu} vCPU / ${inst.mem} GiB)${osSuffix}` : id);

    const gb = Math.max(0, Number(g.diskGb) || 0);
    const sDisk = this.findDisk(serviceId, from, g.diskType);
    const tDisk = this.findDisk(serviceId, to, g.tDiskType);
    const sDm = this.diskMonthly(from, sReg, sDisk.id, gb);
    const tDm = this.diskMonthly(to, tReg, tDisk.id, gb);

    return [
      {
        component: `${isVm ? 'VMs' : 'Nós'} — ${label}`,
        source: {
          desc: desc(sInst, g.instance),
          qty: `${sCount} ${unitName} × ${hours} h${multLabel}`,
          unit: sP,
          unitLabel: '/h',
          monthly: money(sP, hours * sCount * mult * ctx.sDisc, what(g.instance)),
        },
        target: {
          desc: desc(tInst, g.tInstance),
          qty: `${tCount} ${unitName} × ${hours} h${multLabel}`,
          unit: tP,
          unitLabel: '/h',
          monthly: money(tP, hours * tCount * mult * ctx.tDisc, what(g.tInstance)),
        },
      },
      {
        component: `Disco OS — ${label}`,
        source: {
          desc: `${sDisk.name}${sDm.label ? ' · ' + sDm.label : ''}`,
          qty: `${sCount} disco(s)${multLabel}`,
          unit: sDm.monthly,
          unitLabel: '/mês por disco',
          monthly: money(sDm.monthly, sCount * mult, sDisk.name),
        },
        target: {
          desc: `${tDisk.name}${tDm.label ? ' · ' + tDm.label : ''}`,
          qty: `${tCount} disco(s)${multLabel}`,
          unit: tDm.monthly,
          unitLabel: '/mês por disco',
          monthly: money(tDm.monthly, tCount * mult, tDisk.name),
        },
      },
    ];
  }

  calculate(res: Resource): CalcResult {
    const s = this.svc(res.service);
    const { from, to } = res;
    const H = CATALOG.meta.hoursPerMonth;
    const missing: string[] = [];
    const ctx: CalcContext = {
      serviceId: res.service,
      from,
      to,
      sReg: res.source.region,
      tReg: res.target.region,
      sDisc: 1 - clamp(Number(res.source.computeDiscount) || 0, 0, 100) / 100,
      tDisc: 1 - clamp(Number(res.target.computeDiscount) || 0, 0, 100) / 100,
      money: (unit, mult, what) => {
        if (unit == null) {
          missing.push(what);
          return null;
        }
        return round2(unit * mult);
      },
    };
    const { sReg, tReg, money } = ctx;
    const lines: CostLine[] = [];

    if (res.service === 'kubernetes') {
      const clusters = Math.max(0, Number(res.clusters) || 0);
      const per = ` × ${clusters} cluster(s)`;
      const sTier = this.findTier(from, res.source.tier);
      const tTier = this.findTier(to, res.target.tier);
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

      res.nodePools.forEach((p, i) => lines.push(...this.groupLines(ctx, p, i, clusters, per)));

      const sLb = Math.max(0, Number(res.source.loadBalancers) || 0);
      const tLb = Math.max(0, Number(res.target.loadBalancers) || 0);
      const sLbP = this.lbPrice(from, sReg);
      const tLbP = this.lbPrice(to, tReg);
      const sLbName = s[from].loadBalancer!.name;
      const tLbName = s[to].loadBalancer!.name;
      lines.push({
        component: 'Load balancer',
        source: { desc: sLbName, qty: `${sLb}${per} × ${H} h`, unit: sLbP, unitLabel: '/h', monthly: money(sLbP, H * sLb * clusters, sLbName) },
        target: { desc: tLbName, qty: `${tLb}${per} × ${H} h`, unit: tLbP, unitLabel: '/h', monthly: money(tLbP, H * tLb * clusters, tLbName) },
      });
    } else {
      res.vms.forEach((g, i) => lines.push(...this.groupLines(ctx, g, i, 1, '')));
    }

    const sum = (side: 'source' | 'target') => round2(lines.reduce((a, l) => a + (l[side].monthly ?? 0), 0));
    const sourceTotal = sum('source');
    const targetTotal = sum('target');
    const diff = round2(targetTotal - sourceTotal);
    const osOf = (g: NodePool & { os?: OperatingSystem }) => g.os ?? 'linux';

    return {
      lines,
      sourceTotal,
      targetTotal,
      diff,
      diffPct: sourceTotal > 0 ? round2((diff / sourceTotal) * 100) : 0,
      missing: [...new Set(missing)],
      sourceLabel: `${s[from].name} · ${this.findRegion(from, sReg).name}`,
      targetLabel: `${s[to].name} · ${this.findRegion(to, tReg).name}`,
      suggestions: groupsOf(res).map((g) => this.suggestInstance(res.service, from, g.instance, tReg, osOf(g))),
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
