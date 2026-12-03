import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ACR_INCLUDED_GB, APP_RUNNER_CONFIGS, AZURE_SQL_SKUS, BROKER_UNITS, CATALOG, CDN_GEOS, FLEX_MEMORY_MB, KAFKA_INCLUDED_GB_PER_PU, KAFKA_PUS, LINK_DEDICATED_PORTS, MSK_BROKERS_PER_CLUSTER, LINK_SPEEDS, NOSQL_UNITS, REDSHIFT_CONFIGS, VPN_INCLUDED_S2S } from '../catalog/catalog.data.js';
import {
  otherProvider,
  targetKey,
  type ComputeServiceId,
  type OperatingSystem,
  type PricingModel,
  type Provider,
  type ServiceId,
  type UsageServiceId,
} from '../catalog/catalog.types.js';
import { TEMPLATES, templateServices, type TemplateValue } from '../catalog/templates.data.js';
import { PriceStore } from '../pricing/price-store.service.js';
import type { PriceTier } from '../pricing/pricing.types.js';
import { groupsOf, isUsage, type NodePool, type Resource, type UsageItem, type UsageResource, type VmGroup } from './resource.schema.js';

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
  serviceId: ComputeServiceId;
  from: Provider;
  to: Provider;
  sReg: string;
  tReg: string;
  sDisc: number;
  tDisc: number;
  sModel: PricingModel;
  tModel: PricingModel;
  money: (unit: number | null, mult: number, what: string) => number | null;
}

@Injectable()
export class CalculatorService {
  constructor(private readonly prices: PriceStore) {}

  private svc(serviceId: ComputeServiceId) {
    return CATALOG.services[serviceId];
  }

  findRegion(provider: Provider, regionId: string) {
    return CATALOG.regions[provider].find((r) => r.id === regionId) ?? CATALOG.regions[provider][0];
  }
  findInstance(serviceId: ComputeServiceId, provider: Provider, id: string) {
    return this.svc(serviceId)[provider].instances.find((i) => i.id === id);
  }
  findDisk(serviceId: ComputeServiceId, provider: Provider, id: string) {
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
  instancePrice(provider: Provider, region: string, id: string, os: OperatingSystem = 'linux', model: PricingModel = 'ondemand'): number | null {
    const r = this.prices.region(provider, region);
    const v = model === 'ondemand' ? (os === 'windows' ? r?.instancesWindows : r?.instances)?.[id] : r?.reserved?.[model]?.[os]?.[id];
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

  usagePrice(provider: Provider, region: string, key: string): PriceTier[] | null {
    const tiers = this.prices.region(provider, region)?.usage?.[key];
    return tiers?.length ? tiers : null;
  }

  pairRegion(provider: Provider, regionId: string) {
    return this.findRegion(provider, regionId).pair;
  }
  pairTier(tierId: string) {
    return CATALOG.services.kubernetes.tierMap![tierId];
  }
  pairDisk(serviceId: ComputeServiceId, provider: Provider, diskId: string) {
    return this.findDisk(serviceId, provider, diskId).map;
  }

  /**
   * Instância equivalente no destino: mesma arquitetura, >= vCPU e >= memória,
   * preferindo mesma família e menor sobra; desempate pelo menor preço na região de destino.
   */
  suggestInstance(serviceId: ComputeServiceId, from: Provider, instanceId: string, targetRegion?: string, os: OperatingSystem = 'linux'): string {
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

  defaultPool(serviceId: ComputeServiceId, from: Provider, instance: string, diskType: string, name: string, targetRegion: string): NodePool {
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

  /** Item de uso com os valores padrão do catálogo; o destino recebe a opção equivalente. */
  defaultUsageItem(serviceId: UsageServiceId, kind: string, from: Provider): UsageItem {
    const def = CATALOG.services[serviceId].items.find((d) => d.id === kind) ?? CATALOG.services[serviceId].items[0];
    const to = otherProvider(from);
    const values: Record<string, number | string> = {};
    for (const f of def.fields) {
      if (typeof f.default === 'number') {
        values[f.key] = f.default;
        if (f.sides === 'both') values[targetKey(f.key)] = f.default;
      } else {
        values[f.key] = f.default[from];
        if (f.sides === 'both') values[targetKey(f.key)] = f.map?.[f.default[from]] ?? f.default[to];
      }
    }
    return { kind: def.id, name: def.label, values };
  }

  defaultResource(from: Provider = 'azure', serviceId: ServiceId = 'kubernetes'): Resource {
    if (serviceId !== 'kubernetes' && serviceId !== 'vm') {
      const usage = CATALOG.services[serviceId];
      const srcRegion = CATALOG.regions[from][0].id;
      return {
        id: randomUUID(),
        name: usage.label.split(' (')[0],
        service: serviceId,
        from,
        to: otherProvider(from),
        source: { region: srcRegion },
        target: { region: this.pairRegion(from, srcRegion) },
        items: [this.defaultUsageItem(serviceId, usage.items[0].id, from)],
      };
    }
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
        source: { region: srcRegion, computeDiscount: 0, pricing: 'ondemand' },
        target: { region: tgtRegion, computeDiscount: 0, pricing: 'ondemand' },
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
      source: { region: srcRegion, tier: 'standard', loadBalancers: 1, computeDiscount: 0, pricing: 'ondemand' },
      target: { region: tgtRegion, tier: this.pairTier('standard'), loadBalancers: 1, computeDiscount: 0, pricing: 'ondemand' },
      nodePools: [this.defaultPool(serviceId, from, instance, disk, 'system', tgtRegion)],
    };
  }

  listTemplates() {
    return TEMPLATES.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      services: templateServices(t).map((s) => CATALOG.services[s].label.split(' (')[0]),
      resources: t.resources.length,
    }));
  }

  /** Monta os recursos de um modelo de arquitetura para a direção e a região de origem escolhidas. */
  buildTemplate(id: string, from: Provider, region?: string): Resource[] | null {
    const t = TEMPLATES.find((x) => x.id === id);
    if (!t) return null;
    const to = otherProvider(from);
    const srcRegion = region && CATALOG.regions[from].some((r) => r.id === region) ? region : CATALOG.regions[from][0].id;
    const place = <R extends Resource>(r: R): R => ({
      ...r,
      source: { ...r.source, region: srcRegion },
      target: { ...r.target, region: this.pairRegion(from, srcRegion) },
    });

    return t.resources.map((spec) => {
      const base = place(this.defaultResource(from, spec.service));
      if (spec.service === 'vm' && base.service === 'vm') {
        const vm = { ...base.vms[0], count: spec.count, tCount: spec.count, os: spec.os ?? 'linux' };
        return { ...base, name: spec.name, vms: [vm] };
      }
      if (spec.service === 'kubernetes' && base.service === 'kubernetes') {
        const pool = { ...base.nodePools[0], count: spec.nodes, tCount: spec.nodes };
        return { ...base, name: spec.name, clusters: spec.clusters ?? 1, nodePools: [pool] };
      }
      if ('items' in spec && isUsage(base)) {
        const defs = CATALOG.services[spec.service].items;
        const items = spec.items.map((it) => {
          const item = this.defaultUsageItem(spec.service, it.kind, from);
          const def = defs.find((d) => d.id === it.kind);
          if (!def) throw new Error(`Modelo ${id}: item ${it.kind} não existe em ${spec.service}`);
          for (const [key, raw] of Object.entries(it.values ?? {})) {
            const field = def.fields.find((f) => f.key === key);
            if (!field) throw new Error(`Modelo ${id}: campo ${key} não existe em ${it.kind}`);
            const pick = (v: TemplateValue, p: Provider) => (typeof v === 'object' ? v[p] : v);
            item.values[key] = pick(raw, from);
            if (field.sides === 'both') {
              const tk = targetKey(key);
              item.values[tk] = field.type === 'option' ? (field.map?.[String(pick(raw, from))] ?? item.values[tk]) : pick(raw, to);
            }
          }
          return { ...item, name: it.name ?? item.name };
        });
        return { ...base, name: spec.name, items };
      }
      throw new Error(`Modelo ${id}: serviço ${spec.service} inválido`);
    });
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
    if (isUsage(res)) {
      const defs = CATALOG.services[res.service].items;
      const items = res.items.map((item) => {
        const values = { ...item.values };
        for (const f of defs.find((d) => d.id === item.kind)?.fields ?? []) {
          if (f.sides !== 'both') continue;
          const tk = targetKey(f.key);
          [values[f.key], values[tk]] = [item.values[tk], item.values[f.key]];
        }
        return { ...item, values };
      });
      return { ...res, from: res.to, to: res.from, source: { ...res.target }, target: { ...res.source }, items };
    }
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
    const sP = this.instancePrice(from, sReg, g.instance, os, ctx.sModel);
    const tP = this.instancePrice(to, tReg, g.tInstance, os, ctx.tModel);
    const osSuffix = isVm ? ` · ${OS_LABEL[os]}` : '';
    const modelName = (m: PricingModel) => CATALOG.pricingModels.find((p) => p.id === m)!.name;
    const modelSuffix = (m: PricingModel) => (m === 'ondemand' ? '' : ` · ${modelName(m)}`);
    const what = (id: string, m: PricingModel) =>
      [os === 'windows' ? 'Windows' : '', m === 'ondemand' ? '' : modelName(m).toLowerCase()].filter(Boolean).reduce((a, s) => `${a} (${s})`, id);
    const desc = (inst: typeof sInst, id: string, m: PricingModel) =>
      `${inst ? `${inst.id} (${inst.vcpu} vCPU / ${inst.mem} GiB)` : id}${osSuffix}${modelSuffix(m)}`;

    const gb = Math.max(0, Number(g.diskGb) || 0);
    const sDisk = this.findDisk(serviceId, from, g.diskType);
    const tDisk = this.findDisk(serviceId, to, g.tDiskType);
    const sDm = this.diskMonthly(from, sReg, sDisk.id, gb);
    const tDm = this.diskMonthly(to, tReg, tDisk.id, gb);

    return [
      {
        component: `${isVm ? 'VMs' : 'Nós'} — ${label}`,
        source: {
          desc: desc(sInst, g.instance, ctx.sModel),
          qty: `${sCount} ${unitName} × ${hours} h${multLabel}`,
          unit: sP,
          unitLabel: '/h',
          monthly: money(sP, hours * sCount * mult * ctx.sDisc, what(g.instance, ctx.sModel)),
        },
        target: {
          desc: desc(tInst, g.tInstance, ctx.tModel),
          qty: `${tCount} ${unitName} × ${hours} h${multLabel}`,
          unit: tP,
          unitLabel: '/h',
          monthly: money(tP, hours * tCount * mult * ctx.tDisc, what(g.tInstance, ctx.tModel)),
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
    if (isUsage(res)) return this.calculateUsage(res);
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
      sModel: res.source.pricing ?? 'ondemand',
      tModel: res.target.pricing ?? 'ondemand',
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

  /** Custo de `qty` unidades numa tabela de faixas (cada faixa vale do seu `from` até o `from` da próxima). */
  static tiered(qty: number, tiers: PriceTier[]): number {
    let cost = 0;
    tiers.forEach((t, i) => {
      const end = tiers[i + 1]?.from ?? Infinity;
      if (qty > t.from) cost += (Math.min(qty, end) - t.from) * t.price;
    });
    return cost;
  }

  private calculateUsage(res: UsageResource): CalcResult {
    const { from, to } = res;
    const sReg = res.source.region;
    const tReg = res.target.region;
    const svc = CATALOG.services[res.service];
    const missing: string[] = [];
    const lines: CostLine[] = [];

    /** Lado de uma linha: quantidade × preço da chave (com faixas). `unit` exibido = custo médio por unidade. */
    const side = (provider: Provider, region: string, key: string, qty: number, desc: string, qtyLabel: string, unitLabel: string): LineSide => {
      const tiers = this.usagePrice(provider, region, key);
      if (!tiers) {
        missing.push(`${CATALOG.providers[provider].short} ${key}`);
        return { desc, qty: qtyLabel, unit: null, unitLabel, monthly: null };
      }
      const cost = CalculatorService.tiered(qty, tiers);
      const unit = qty > 0 ? cost / qty : tiers[0].price;
      return { desc, qty: qtyLabel, unit: Math.round(unit * 1e10) / 1e10, unitLabel, monthly: round2(cost) };
    };
    const fmt = (n: number) => n.toLocaleString('pt-BR');
    /** Preço unitário (sem faixas) de uma chave; registra a falta. */
    const flat = (provider: Provider, region: string, key: string): number | null => {
      const tiers = this.usagePrice(provider, region, key);
      if (!tiers) missing.push(`${CATALOG.providers[provider].short} ${key}`);
      return tiers ? tiers[0].price : null;
    };
    /** Lado montado a partir de vários preços: `cost` null quando falta algum. */
    const composed = (desc: string, qtyLabel: string, cost: number | null, unit: number | null, unitLabel: string): LineSide => ({
      desc,
      qty: qtyLabel,
      unit: cost == null || unit == null ? null : Math.round(unit * 1e10) / 1e10,
      unitLabel,
      monthly: cost == null ? null : round2(cost),
    });
    const all = (...prices: (number | null)[]) => (prices.some((p) => p == null) ? null : (prices as number[]));

    res.items.forEach((item, idx) => {
      const def = svc.items.find((d) => d.id === item.kind)!;
      const v = item.values;
      const num = (key: string) => Math.max(0, Number(v[key]) || 0);
      const opt = (key: string, p: Provider) => def.fields.find((f) => f.key === key)!.options![p].find((o) => o.id === v[p === from ? key : targetKey(key)]);
      const label = item.name || `${def.label} ${idx + 1}`;
      const product = (p: Provider) => def.product[p];
      /**
       * Bancos e cache com reserva: chave `{engine}.reserved.{prazo}.{sku}` quando o lado escolheu reserva e ela existe
       * na região; sem reserva publicada para o SKU (ex.: Burstable, Redis Standard), cai no sob demanda e avisa.
       */
      const reservedKey = (p: Provider, region: string, engine: string, sku: string) => {
        const term = String(v[p === from ? 'pricing' : 'tPricing'] ?? 'ondemand');
        const onDemand = engine === 'redis' ? `redis.${sku}` : `${engine}.instance.${sku}`;
        if (term !== '1yr' && term !== '3yr') return { key: onDemand, note: '' };
        const key = `${engine}.reserved.${term}.${sku}`;
        const name = term === '1yr' ? 'Reserva 1 ano' : 'Reserva 3 anos';
        if (this.usagePrice(p, region, key)) return { key, note: ` · ${name}` };
        return { key: onDemand, note: ` · sem reserva para este tamanho (sob demanda)` };
      };

      switch (item.kind) {
        case 'disk': {
          const size = num('sizeGb');
          const count = num('count');
          const diskSide = (p: Provider, region: string, diskId: string): LineSide => {
            const dm = this.diskMonthly(p, region, diskId, size);
            const desc = `${opt('diskType', p)?.name ?? diskId}${dm.label ? ' · ' + dm.label : ''}`;
            if (dm.monthly == null) missing.push(`${CATALOG.providers[p].short} ${diskId}`);
            return { desc, qty: `${fmt(count)} disco(s) de ${fmt(size)} GB`, unit: dm.monthly, unitLabel: '/mês por disco', monthly: dm.monthly == null ? null : round2(dm.monthly * count) };
          };
          lines.push({ component: `Discos — ${label}`, source: diskSide(from, sReg, String(v.diskType)), target: diskSide(to, tReg, String(v.tDiskType)) });
          break;
        }
        case 'objects':
        case 'files': {
          const gb = num('gb');
          const tier = (p: Provider) => String(v[p === from ? 'tier' : 'tTier']);
          const desc = (p: Provider) => {
            const name = opt('tier', p)?.name ?? tier(p);
            return name.startsWith(def.product[p]) ? name : `${def.product[p]} ${name}`;
          };
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const storage = (p: Provider) => side(p, reg(p), `${item.kind}.${tier(p)}.storage`, gb, desc(p), `${fmt(gb)} GB`, '/GB-mês');
          lines.push({ component: `Armazenamento — ${label}`, source: storage(from), target: storage(to) });
          if (item.kind === 'objects') {
            for (const [key, name, opKey] of [['writesM', 'Escritas', 'write'], ['readsM', 'Leituras', 'read']] as const) {
              const millions = num(key);
              const ops = (p: Provider) =>
                side(p, reg(p), `objects.${tier(p)}.${opKey}`, millions * 100, desc(p), `${fmt(millions)} milhão(ões) de operações`, '/10 mil operações');
              lines.push({ component: `${name} — ${label}`, source: ops(from), target: ops(to) });
            }
          }
          break;
        }
        case 'appGateway': {
          const count = num('count');
          const hours = Math.min(num('hours'), CATALOG.meta.hoursPerMonth);
          const gwHours = count * hours;
          const fixed = (p: Provider, region: string) =>
            side(p, region, 'appGateway.fixed', gwHours, product(p), `${fmt(count)} × ${fmt(hours)} h`, '/h');
          lines.push({ component: `Gateway — ${label}`, source: fixed(from, sReg), target: fixed(to, tReg) });
          const units = (p: Provider, region: string, key: string, name: string) =>
            side(p, region, 'appGateway.unit', gwHours * num(key), `${name} (média ${fmt(num(key))}/h)`, `${fmt(count)} × ${fmt(hours)} h × ${fmt(num(key))}`, `/${name}-hora`);
          lines.push({
            component: `Capacidade — ${label}`,
            source: units(from, sReg, 'units', from === 'azure' ? 'CU' : 'LCU'),
            target: units(to, tReg, 'tUnits', to === 'azure' ? 'CU' : 'LCU'),
          });
          break;
        }
        case 'egress': {
          const gb = num('gb');
          const out = (p: Provider, region: string) => side(p, region, 'egress', gb, product(p), `${fmt(gb)} GB`, '/GB');
          lines.push({ component: `Saída de dados — ${label}`, source: out(from, sReg), target: out(to, tReg) });
          break;
        }
        case 'cdn': {
          const geo = CDN_GEOS.find((g) => g.id === v.geo) ?? CDN_GEOS[0];
          const gb = num('gb');
          const reqM = num('requestsM');
          const originGb = num('originGb');
          const profiles = num('profiles');
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const tier = (p: Provider) => String(v[p === from ? 'tier' : 'tTier']);
          const zone = (p: Provider) => (p === 'azure' ? geo.azure : geo.aws);
          const where = `entrega: ${geo.name}`;
          const base = (p: Provider): LineSide =>
            p === 'azure'
              ? side(p, reg(p), `cdn.base.${tier(p)}`, profiles, opt('tier', p)?.name ?? product(p), `${fmt(profiles)} perfil(is)`, '/mês por perfil')
              : { desc: `${product(p)} — sem taxa base`, qty: '—', unit: 0, unitLabel: '', monthly: 0 };
          lines.push({ component: `Taxa base — ${label}`, source: base(from), target: base(to) });
          const delivery = (p: Provider) => side(p, reg(p), `cdn.egress.${zone(p)}`, gb, `${product(p)} · ${where}`, `${fmt(gb)} GB`, '/GB');
          lines.push({ component: `Dados entregues — ${label}`, source: delivery(from), target: delivery(to) });
          const requests = (p: Provider) =>
            side(
              p,
              reg(p),
              p === 'azure' ? `cdn.requests.${tier(p)}.${zone(p)}` : `cdn.requests.${zone(p)}`,
              reqM,
              `${product(p)} · HTTPS`,
              `${fmt(reqM)} milhão(ões)`,
              '/milhão',
            );
          lines.push({ component: `Requisições — ${label}`, source: requests(from), target: requests(to) });
          const origin = (p: Provider) => side(p, reg(p), `cdn.origin.${zone(p)}`, originGb, `${product(p)} · borda → origem`, `${fmt(originGb)} GB`, '/GB');
          lines.push({ component: `Borda → origem — ${label}`, source: origin(from), target: origin(to) });
          break;
        }
        case 'postgresql':
        case 'mysql': {
          const count = num('count');
          const gb = num('storageGb');
          const hours = CATALOG.meta.hoursPerMonth;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const val = (key: string, p: Provider) => String(v[p === from ? key : targetKey(key)]);
          // HA (Azure) / Multi-AZ (AWS) mantém uma instância standby igual: instância e armazenamento em dobro
          const ha = (p: Provider) => (['zone', 'multi'].includes(val('ha', p)) ? 2 : 1);
          const haLabel = (p: Provider) => (ha(p) > 1 ? ` · ${opt('ha', p)?.name}` : '');
          const instance = (p: Provider) => {
            const { key, note } = reservedKey(p, reg(p), item.kind, val('sku', p));
            return side(
              p,
              reg(p),
              key,
              count * hours * ha(p),
              `${opt('sku', p)?.name ?? val('sku', p)}${haLabel(p)}${note}`,
              `${fmt(count)} × ${fmt(hours)} h${ha(p) > 1 ? ' × 2' : ''}`,
              '/h',
            );
          };
          lines.push({ component: `Instância — ${label}`, source: instance(from), target: instance(to) });
          const storage = (p: Provider) =>
            side(
              p,
              reg(p),
              `${item.kind}.storage`,
              gb * count * ha(p),
              `${product(p)} · ${p === 'aws' ? 'gp3' : 'SSD'}`,
              `${fmt(count)} × ${fmt(gb)} GB${ha(p) > 1 ? ' × 2' : ''}`,
              '/GB-mês',
            );
          lines.push({ component: `Armazenamento — ${label}`, source: storage(from), target: storage(to) });
          const backupGb = num('backupGb');
          if (backupGb > 0) {
            const backup = (p: Provider) =>
              side(p, reg(p), `${item.kind}.backup`, backupGb, `Backup além da franquia`, `${fmt(backupGb)} GB`, '/GB-mês');
            lines.push({ component: `Backup — ${label}`, source: backup(from), target: backup(to) });
          }
          break;
        }
        case 'sqlserver': {
          const count = num('count');
          const gb = num('storageGb');
          const hours = CATALOG.meta.hoursPerMonth;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const val = (key: string, p: Provider) => String(v[p === from ? key : targetKey(key)]);
          const isHa = (p: Provider) => ['zone', 'multi'].includes(val('ha', p));
          const haLabel = (p: Provider) => (isHa(p) ? ` · ${opt('ha', p)?.name}` : '');
          const edition = (p: Provider) => opt('edition', p)?.name ?? val('edition', p);

          const instance = (p: Provider): LineSide => {
            const region = reg(p);
            const desc = `${opt('sku', p)?.name ?? val('sku', p)} · ${edition(p)}${haLabel(p)}`;
            const qty = `${fmt(count)} × ${fmt(hours)} h`;
            let hourly: number | null;
            if (p === 'azure') {
              // vCore-hora = compute + licença (+ adicional de redundância de zona no General Purpose; no Business Critical é gratuito)
              const ed = val('edition', p);
              const vcpu = AZURE_SQL_SKUS.find((s) => s.id === val('sku', p))?.vcpu ?? 0;
              const parts = all(
                flat(p, region, `sqlserver.${ed}.vcore`),
                flat(p, region, `sqlserver.${ed}.license`),
                ed === 'gp' && isHa(p) ? flat(p, region, 'sqlserver.gp.zone') : 0,
              );
              hourly = parts ? parts.reduce((a, b) => a + b, 0) * vcpu : null;
            } else {
              hourly = flat(p, region, `sqlserver.${val('edition', p)}.${isHa(p) ? 'multiAz' : 'instance'}.${val('sku', p)}`);
            }
            return composed(desc, qty, hourly == null ? null : hourly * count * hours, hourly, '/h (licença incluída)');
          };
          lines.push({ component: `Instância — ${label}`, source: instance(from), target: instance(to) });

          const storage = (p: Provider) => {
            if (p === 'azure') {
              const ed = val('edition', p);
              const key = ed === 'gp' && isHa(p) ? 'sqlserver.gp.storageZone' : `sqlserver.${ed}.storage`;
              return side(p, reg(p), key, gb * count, `${product(p)} · ${edition(p)}`, `${fmt(count)} × ${fmt(gb)} GB`, '/GB-mês');
            }
            const mult = isHa(p) ? 2 : 1;
            return side(p, reg(p), 'sqlserver.storage', gb * count * mult, `${product(p)} · gp3`, `${fmt(count)} × ${fmt(gb)} GB${mult > 1 ? ' × 2' : ''}`, '/GB-mês');
          };
          lines.push({ component: `Armazenamento — ${label}`, source: storage(from), target: storage(to) });
          const backupGb = num('backupGb');
          if (backupGb > 0) {
            const backup = (p: Provider) => side(p, reg(p), 'sqlserver.backup', backupGb, 'Backup além da franquia', `${fmt(backupGb)} GB`, '/GB-mês');
            lines.push({ component: `Backup — ${label}`, source: backup(from), target: backup(to) });
          }
          break;
        }
        case 'nosql': {
          const readsM = num('readsM');
          const writesM = num('writesM');
          const gb = num('gb');
          const peak = Math.max(1, num('peak'));
          const hours = CATALOG.meta.hoursPerMonth;
          const perSec = (millions: number) => (millions * 1e6) / (hours * 3600);
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const mode = (p: Provider) => String(v[p === from ? 'mode' : 'tMode']);
          const U = NOSQL_UNITS;
          const ops = readsM + writesM;
          const opsLabel = `${fmt(readsM)} M leituras + ${fmt(writesM)} M escritas`;
          const perMillion = (cost: number | null) => (cost != null && ops > 0 ? cost / ops : null);

          const throughput = (p: Provider): LineSide => {
            const region = reg(p);
            const name = `${product(p)} · ${opt('mode', p)?.name ?? mode(p)}`;
            if (p === 'azure' && mode(p) === 'serverless') {
              const ru = readsM * U.cosmosReadRu + writesM * U.cosmosWriteRu;
              const price = flat(p, region, 'nosql.serverless');
              const cost = price == null ? null : ru * price;
              return composed(name, `${opsLabel} = ${fmt(round2(ru))} M RU`, cost, perMillion(cost), '/milhão de operações (média)');
            }
            if (p === 'azure') {
              // RU/s provisionadas em blocos de 100, mínimo de 400 por container
              const ruPerSec = Math.max(U.cosmosMinRu, Math.ceil(((perSec(readsM) * U.cosmosReadRu + perSec(writesM) * U.cosmosWriteRu) * peak) / 100) * 100);
              const price = flat(p, region, 'nosql.provisioned');
              const cost = price == null ? null : (ruPerSec / 100) * hours * price;
              return composed(name, `${fmt(ruPerSec)} RU/s × ${fmt(hours)} h`, cost, price, '/100 RU/s-hora');
            }
            if (mode(p) === 'ondemand') {
              const prices = all(flat(p, region, 'nosql.read'), flat(p, region, 'nosql.write'));
              const cost = prices ? readsM * U.dynamoRead * prices[0] + writesM * U.dynamoWrite * prices[1] : null;
              return composed(name, `${fmt(readsM * U.dynamoRead)} M RRU + ${fmt(writesM * U.dynamoWrite)} M WRU`, cost, perMillion(cost), '/milhão de operações (média)');
            }
            const rcu = Math.ceil(perSec(readsM) * U.dynamoRead * peak);
            const wcu = Math.ceil(perSec(writesM) * U.dynamoWrite * peak);
            const prices = all(flat(p, region, 'nosql.rcu'), flat(p, region, 'nosql.wcu'));
            const cost = prices ? (rcu * prices[0] + wcu * prices[1]) * hours : null;
            return composed(name, `${fmt(rcu)} RCU + ${fmt(wcu)} WCU × ${fmt(hours)} h`, cost, cost == null ? null : cost / hours, '/h (RCU + WCU)');
          };
          lines.push({ component: `Operações — ${label}`, source: throughput(from), target: throughput(to) });
          const storage = (p: Provider) => side(p, reg(p), 'nosql.storage', gb, product(p), `${fmt(gb)} GB`, '/GB-mês');
          lines.push({ component: `Armazenamento — ${label}`, source: storage(from), target: storage(to) });
          break;
        }
        case 'containerApps': {
          const vcpu = num('vcpu');
          const mem = num('memGb');
          const replicas = num('replicas');
          const hours = Math.min(num('hours'), CATALOG.meta.hoursPerMonth);
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const qty = (per: number, unit: string) => `${fmt(replicas)} × ${fmt(per)} ${unit} × ${fmt(hours)} h`;
          const cpu = (p: Provider) => side(p, reg(p), 'containers.vcpu', vcpu * replicas * hours, product(p), qty(vcpu, 'vCPU'), '/vCPU-hora');
          const ram = (p: Provider) => side(p, reg(p), 'containers.mem', mem * replicas * hours, product(p), qty(mem, 'GB'), '/GB-hora');
          lines.push({ component: `vCPU — ${label}`, source: cpu(from), target: cpu(to) });
          lines.push({ component: `Memória — ${label}`, source: ram(from), target: ram(to) });
          break;
        }
        case 'registry': {
          const gb = num('gb');
          const days = CATALOG.meta.hoursPerMonth / 24;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const tier = (p: Provider) => String(v[p === from ? 'tier' : 'tTier']);
          const name = (p: Provider) => `${product(p)} ${opt('tier', p)?.name ?? tier(p)}`;
          const unitSide = (p: Provider): LineSide => {
            if (p === 'aws') return { desc: `${product(p)} · sem taxa fixa`, qty: '—', unit: null, unitLabel: '', monthly: 0 };
            const daily = flat(p, reg(p), `registry.${tier(p)}`);
            return composed(name(p), `${fmt(round2(days))} dias`, daily == null ? null : daily * days, daily, '/dia');
          };
          lines.push({ component: `Registro — ${label}`, source: unitSide(from), target: unitSide(to) });
          const storage = (p: Provider) => {
            if (p === 'aws') return side(p, reg(p), 'registry.storage', gb, product(p), `${fmt(gb)} GB`, '/GB-mês');
            const included = ACR_INCLUDED_GB[tier(p)] ?? 0;
            const extra = Math.max(0, gb - included);
            return side(p, reg(p), 'registry.storage', extra, name(p), `${fmt(extra)} GB além dos ${fmt(included)} GB incluídos`, '/GB-mês');
          };
          lines.push({ component: `Armazenamento — ${label}`, source: storage(from), target: storage(to) });
          break;
        }
        case 'functions': {
          const invM = num('invocationsM');
          const seconds = num('durationMs') / 1000;
          const memMb = num('memoryMb');
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          // Flex Consumption cobra pela memória da instância (512, 2048 ou 4096 MB); Lambda pela memória configurada
          const billedMb = (p: Provider) => (p === 'azure' ? (FLEX_MEMORY_MB.find((m) => m >= memMb) ?? FLEX_MEMORY_MB.at(-1)!) : memMb);
          const exec = (p: Provider) => side(p, reg(p), 'functions.exec', invM, product(p), `${fmt(invM)} milhão(ões)`, '/milhão de execuções');
          lines.push({ component: `Execuções — ${label}`, source: exec(from), target: exec(to) });
          const duration = (p: Provider) => {
            const gbs = invM * 1e6 * seconds * (billedMb(p) / 1024);
            return side(p, reg(p), 'functions.gbs', gbs, `${product(p)} · ${fmt(billedMb(p))} MB`, `${fmt(Math.round(gbs))} GB-s`, '/GB-s');
          };
          lines.push({ component: `Duração — ${label}`, source: duration(from), target: duration(to) });
          break;
        }
        case 'appService': {
          const count = num('count');
          const hours = Math.min(num('hours'), CATALOG.meta.hoursPerMonth);
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const plan = (p: Provider) => String(v[p === from ? 'plan' : 'tPlan']);
          const qty = `${fmt(count)} × ${fmt(hours)} h`;
          const instance = (p: Provider): LineSide => {
            const desc = `${product(p)} ${opt('plan', p)?.name ?? plan(p)}`;
            if (p === 'azure') return side(p, reg(p), `appService.${plan(p)}`, count * hours, desc, qty, '/h por instância');
            if (CATALOG.regions.aws.find((r) => r.id === reg(p))?.unavailable?.includes('appRunner.')) {
              missing.push(`${product(p)} indisponível em ${reg(p)}`);
              return { desc, qty, unit: null, unitLabel: '', monthly: null };
            }
            // App Runner: vCPU-hora + GB-hora com a instância ativa o tempo todo
            const cfg = APP_RUNNER_CONFIGS.find((c) => c.id === plan(p));
            const prices = all(flat(p, reg(p), 'appRunner.vcpu'), flat(p, reg(p), 'appRunner.mem'));
            const hourly = prices && cfg ? cfg.vcpu * prices[0] + cfg.mem * prices[1] : null;
            return composed(desc, qty, hourly == null ? null : hourly * count * hours, hourly, '/h por instância (ativa)');
          };
          lines.push({ component: `Instâncias — ${label}`, source: instance(from), target: instance(to) });
          break;
        }
        case 'queues': {
          const opsM = num('opsM');
          const namespaces = Math.max(1, num('namespaces'));
          const hours = CATALOG.meta.hoursPerMonth;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const base = (p: Provider): LineSide =>
            p === 'azure'
              ? side(p, reg(p), 'queues.base', namespaces * hours, `${product(p)} · namespace`, `${fmt(namespaces)} × ${fmt(hours)} h`, '/h')
              : { desc: `${product(p)} · sem taxa fixa`, qty: '—', unit: null, unitLabel: '', monthly: 0 };
          lines.push({ component: `Base — ${label}`, source: base(from), target: base(to) });
          // Service Bus Standard: os primeiros 13 milhões de operações estão incluídos na taxa base
          const ops = (p: Provider) => side(p, reg(p), 'queues.ops', opsM, product(p), `${fmt(opsM)} milhão(ões)`, '/milhão (média)');
          lines.push({ component: `Operações — ${label}`, source: ops(from), target: ops(to) });
          break;
        }
        case 'events': {
          const eventsM = num('eventsM');
          const ev = (p: Provider, region: string) => side(p, region, 'events.ops', eventsM, product(p), `${fmt(eventsM)} milhão(ões)`, '/milhão');
          lines.push({ component: `Eventos — ${label}`, source: ev(from, sReg), target: ev(to, tReg) });
          break;
        }
        case 'streaming': {
          const eventsM = num('eventsM');
          const hours = CATALOG.meta.hoursPerMonth;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const unitName = (p: Provider) => (p === 'azure' ? 'TU' : 'shard');
          const unitPlural = (p: Provider, n: number) => (p === 'azure' || n === 1 ? unitName(p) : 'shards');
          const capacity = (p: Provider) => {
            const units = num(p === from ? 'units' : 'tUnits');
            return side(p, reg(p), 'streaming.unit', units * hours, `${product(p)} · ${fmt(units)} ${unitPlural(p, units)}`, `${fmt(units)} × ${fmt(hours)} h`, `/${unitName(p)}-hora`);
          };
          lines.push({ component: `Capacidade — ${label}`, source: capacity(from), target: capacity(to) });
          // Kinesis cobra por PUT payload unit de 25 KB: um evento de até 25 KB = 1 unidade
          const ingress = (p: Provider) => side(p, reg(p), 'streaming.ingress', eventsM, product(p), `${fmt(eventsM)} milhão(ões) de eventos`, '/milhão');
          lines.push({ component: `Ingestão — ${label}`, source: ingress(from), target: ingress(to) });
          break;
        }
        case 'notifications': {
          const publishesM = num('publishesM');
          const deliveriesM = publishesM * num('subscribers');
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          // campo compartilhado: o mesmo destino nos dois lados
          const target = String(v.target);
          const targetName = (p: Provider) => def.fields.find((f) => f.key === 'target')!.options![p].find((o) => o.id === target)?.name ?? target;
          // Event Grid cobra cada publicação e cada tentativa de entrega como uma operação; o SNS separa as duas
          const publish = (p: Provider) =>
            side(p, reg(p), p === 'azure' ? 'events.ops' : 'sns.publish', publishesM, `${product(p)} · publicações`, `${fmt(publishesM)} milhão(ões)`, '/milhão');
          lines.push({ component: `Publicações — ${label}`, source: publish(from), target: publish(to) });
          const deliver = (p: Provider): LineSide => {
            const desc = `${product(p)} · entregas (${targetName(p)})`;
            if (p === 'aws' && target !== 'http') return { desc: `${desc} — sem custo para SQS e Lambda`, qty: '—', unit: 0, unitLabel: '', monthly: 0 };
            return side(p, reg(p), p === 'azure' ? 'events.ops' : 'sns.http', deliveriesM, desc, `${fmt(deliveriesM)} milhão(ões)`, '/milhão');
          };
          lines.push({ component: `Entregas — ${label}`, source: deliver(from), target: deliver(to) });
          break;
        }
        case 'broker': {
          const count = Math.max(1, num('count'));
          const storageGb = num('storageGb');
          const hours = CATALOG.meta.hoursPerMonth;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const size = (p: Provider) => String(v[p === from ? 'size' : 'tSize']);
          const deploy = (p: Provider) => String(v[p === from ? 'deploy' : 'tDeploy']);
          const nodes = (p: Provider) => (p === 'aws' && deploy(p) === 'cluster' ? 3 : 1);
          const capacity = (p: Provider) => {
            if (p === 'azure') {
              const units = BROKER_UNITS.find((u) => u.id === size(p))?.vcpu ?? 1;
              return side(p, reg(p), 'broker.unit', count * units * hours, `${product(p)} · ${opt('size', p)?.name ?? size(p)}`, `${fmt(count)} × ${fmt(units)} × ${fmt(hours)} h`, '/unidade-hora');
            }
            const key = `broker.${deploy(p)}.${size(p)}`;
            return side(p, reg(p), key, count * hours, `${product(p)} · ${size(p)} · ${opt('deploy', p)?.name ?? deploy(p)}`, `${fmt(count)} × ${fmt(hours)} h`, '/h');
          };
          lines.push({ component: `Capacidade — ${label}`, source: capacity(from), target: capacity(to) });
          // Service Bus Premium inclui o armazenamento; no Amazon MQ cada nó tem o próprio volume
          const storage = (p: Provider): LineSide =>
            p === 'azure'
              ? { desc: `${product(p)} — armazenamento incluído`, qty: '—', unit: 0, unitLabel: '', monthly: 0 }
              : side(p, reg(p), 'broker.storage', count * nodes(p) * storageGb, `${product(p)} · armazenamento`, `${fmt(count * nodes(p))} nó(s) × ${fmt(storageGb)} GB`, '/GB-mês');
          lines.push({ component: `Armazenamento — ${label}`, source: storage(from), target: storage(to) });
          break;
        }
        case 'kafka': {
          const count = Math.max(1, num('count'));
          const storageGb = num('storageGb');
          const hours = CATALOG.meta.hoursPerMonth;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const size = (p: Provider) => String(v[p === from ? 'size' : 'tSize']);
          const units = KAFKA_PUS.find((u) => u.id === size('azure'))?.vcpu ?? 1;
          const capacity = (p: Provider) =>
            p === 'azure'
              ? side(p, reg(p), 'kafka.unit', count * units * hours, `${product(p)} · ${opt('size', p)?.name ?? size(p)}`, `${fmt(count)} × ${fmt(units)} × ${fmt(hours)} h`, '/unidade-hora')
              : side(
                  p,
                  reg(p),
                  `kafka.broker.${size(p)}`,
                  count * MSK_BROKERS_PER_CLUSTER * hours,
                  `${product(p)} · ${fmt(MSK_BROKERS_PER_CLUSTER)} × ${size(p)}`,
                  `${fmt(count)} × ${fmt(MSK_BROKERS_PER_CLUSTER)} brokers × ${fmt(hours)} h`,
                  '/broker-hora',
                );
          lines.push({ component: `Capacidade — ${label}`, source: capacity(from), target: capacity(to) });
          // Event Hubs Premium inclui 1 TB por unidade; o MSK guarda uma réplica em cada broker
          const storage = (p: Provider): LineSide => {
            if (p === 'aws') {
              const gb = count * MSK_BROKERS_PER_CLUSTER * storageGb;
              return side(p, reg(p), 'kafka.storage', gb, `${product(p)} · armazenamento (3 réplicas)`, `${fmt(count)} × ${fmt(MSK_BROKERS_PER_CLUSTER)} × ${fmt(storageGb)} GB`, '/GB-mês');
            }
            const extra = Math.max(0, storageGb - units * KAFKA_INCLUDED_GB_PER_PU);
            if (!extra) return { desc: `${product(p)} — até ${fmt(units * KAFKA_INCLUDED_GB_PER_PU)} GB incluídos`, qty: '—', unit: 0, unitLabel: '', monthly: 0 };
            return side(p, reg(p), 'kafka.storage', count * extra, `${product(p)} · retenção além do incluído`, `${fmt(count)} × ${fmt(extra)} GB`, '/GB-mês');
          };
          lines.push({ component: `Armazenamento — ${label}`, source: storage(from), target: storage(to) });
          break;
        }
        case 'apiGateway': {
          const callsM = num('callsM');
          const units = Math.max(1, num('units'));
          const hours = CATALOG.meta.hoursPerMonth;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const tier = (p: Provider) => String(v[p === from ? 'tier' : 'tTier']);
          const name = (p: Provider) => `${product(p)} ${opt('tier', p)?.name ?? tier(p)}`;
          const fixed = (p: Provider): LineSide =>
            p === 'azure' && tier(p) === 'standardv2'
              ? side(p, reg(p), 'api.standardv2.unit', units * hours, name(p), `${fmt(units)} × ${fmt(hours)} h`, '/unidade-hora')
              : { desc: `${name(p)} · sem taxa fixa`, qty: '—', unit: null, unitLabel: '', monthly: 0 };
          // a taxa por unidade só existe no Standard v2; nos modos por chamada a linha ficaria zerada dos dois lados
          if (tier(from) === 'standardv2' || tier(to) === 'standardv2') {
            lines.push({ component: `Unidades — ${label}`, source: fixed(from), target: fixed(to) });
          }
          const callKey = (p: Provider) => (p === 'azure' ? (tier(p) === 'standardv2' ? 'api.standardv2.calls' : 'api.consumption') : `api.${tier(p)}`);
          const calls = (p: Provider) => side(p, reg(p), callKey(p), callsM, name(p), `${fmt(callsM)} milhão(ões)`, '/milhão (média)');
          lines.push({ component: `Chamadas — ${label}`, source: calls(from), target: calls(to) });
          break;
        }
        case 'nat': {
          const count = num('count');
          const gb = num('gb');
          const hours = CATALOG.meta.hoursPerMonth;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const gw = (p: Provider) => side(p, reg(p), 'nat.hour', count * hours, product(p), `${fmt(count)} × ${fmt(hours)} h`, '/h');
          const data = (p: Provider) => side(p, reg(p), 'nat.gb', gb, product(p), `${fmt(gb)} GB`, '/GB processado');
          lines.push({ component: `Gateways — ${label}`, source: gw(from), target: gw(to) });
          lines.push({ component: `Dados processados — ${label}`, source: data(from), target: data(to) });
          break;
        }
        case 'vpn': {
          const connections = num('connections');
          const hours = CATALOG.meta.hoursPerMonth;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const sku = (p: Provider) => String(v[p === from ? 'sku' : 'tSku']);
          const name = (p: Provider) => `${product(p)} ${opt('sku', p)?.name ?? sku(p)}`;
          // Azure: gateway por hora + conexões além das 10 incluídas (VpnGw1–3); AWS: só conexão-hora (o VGW não é cobrado)
          const gateway = (p: Provider): LineSide =>
            p === 'azure'
              ? side(p, reg(p), `vpn.${sku(p)}`, hours, name(p), `1 × ${fmt(hours)} h`, '/h')
              : { desc: `${product(p)} · virtual private gateway sem custo`, qty: '—', unit: null, unitLabel: '', monthly: 0 };
          lines.push({ component: `Gateway — ${label}`, source: gateway(from), target: gateway(to) });
          const conn = (p: Provider) => {
            if (p === 'azure') {
              const billable = Math.max(0, connections - VPN_INCLUDED_S2S);
              return side(p, reg(p), 'vpn.s2s', billable * hours, name(p), `${fmt(billable)} além das ${VPN_INCLUDED_S2S} incluídas × ${fmt(hours)} h`, '/conexão-hora');
            }
            return side(p, reg(p), 'vpn.connection', connections * hours, name(p), `${fmt(connections)} × ${fmt(hours)} h`, '/conexão-hora');
          };
          lines.push({ component: `Conexões — ${label}`, source: conn(from), target: conn(to) });
          break;
        }
        case 'link': {
          const circuits = num('circuits');
          const gateways = num('gateways');
          const gb = num('gb');
          const hours = CATALOG.meta.hoursPerMonth;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const val = (key: string, p: Provider) => String(v[p === from ? key : targetKey(key)]);
          const speed = LINK_SPEEDS.find((s) => s.id === String(v.speed)) ?? LINK_SPEEDS[4];
          const plan = (p: Provider) => val('plan', p);
          // ExpressRoute: circuito mensal (já com o par redundante); Direct Connect: 2 conexões por circuito, porta por hora.
          // A conexão dedicada usa a menor porta (1 ou 10 Gbps) que comporta a velocidade.
          const circuit = (p: Provider): LineSide => {
            if (p === 'azure')
              return side(p, reg(p), `link.${plan(p)}.${speed.id}`, circuits, `${product(p)} ${speed.name} · ${opt('plan', p)?.name}`, `${fmt(circuits)} circuito(s)`, '/circuito-mês');
            const dedicated = plan(p) === 'dedicated';
            const portDef = LINK_DEDICATED_PORTS.find((d) => d.mbps >= speed.mbps) ?? LINK_DEDICATED_PORTS[LINK_DEDICATED_PORTS.length - 1];
            const portName = dedicated ? `porta dedicada de ${portDef.aws.replace('G', ' Gbps')}` : `conexão hospedada de ${speed.name}`;
            return side(
              p,
              reg(p),
              dedicated ? `link.dedicated.${portDef.id}` : `link.hosted.${speed.id}`,
              circuits * 2 * hours,
              `${product(p)} · ${portName}`,
              `${fmt(circuits)} × 2 conexões × ${fmt(hours)} h`,
              '/porta-hora',
            );
          };
          lines.push({ component: `Circuito — ${label}`, source: circuit(from), target: circuit(to) });
          const gateway = (p: Provider): LineSide =>
            p === 'azure'
              ? side(p, reg(p), `link.gateway.${val('gateway', p)}`, gateways * hours, `${product(p)} · gateway ${opt('gateway', p)?.name ?? ''}`, `${fmt(gateways)} × ${fmt(hours)} h`, '/h')
              : { desc: `${product(p)} — Direct Connect Gateway / VGW sem custo`, qty: '—', unit: 0, unitLabel: '', monthly: 0 };
          lines.push({ component: `Gateway — ${label}`, source: gateway(from), target: gateway(to) });
          const egress = (p: Provider): LineSide =>
            p === 'azure' && plan(p) === 'unlimited'
              ? { desc: `${product(p)} — saída incluída no plano ilimitado`, qty: '—', unit: 0, unitLabel: '', monthly: 0 }
              : side(p, reg(p), 'link.egress', gb, `${product(p)} · saída pelo link`, `${fmt(gb)} GB`, '/GB');
          lines.push({ component: `Saída de dados — ${label}`, source: egress(from), target: egress(to) });
          break;
        }
        case 'backup': {
          const vms = num('vms');
          const sizeGb = num('sizeGb');
          const storedGb = num('storedGb');
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const tier = (p: Provider) => String(v[p === from ? 'tier' : 'tTier']);
          // Azure: instâncias protegidas por VM — até 50 GB conta meia; acima, uma a cada 500 GB (preço da API = unidade de 500 GB)
          const units = sizeGb <= 50 ? 0.5 : Math.ceil(sizeGb / 500);
          const instance = (p: Provider): LineSide =>
            p === 'azure'
              ? side(
                  p,
                  reg(p),
                  'backup.instance',
                  vms * units,
                  `${product(p)} · instância protegida (${fmt(sizeGb)} GB por VM)`,
                  `${fmt(vms)} VM(s) × ${fmt(units)} instância(s)`,
                  '/instância-mês',
                )
              : { desc: `${product(p)} — sem taxa por recurso protegido`, qty: '—', unit: 0, unitLabel: '', monthly: 0 };
          lines.push({ component: `Instâncias protegidas — ${label}`, source: instance(from), target: instance(to) });
          const storage = (p: Provider) => {
            const key = p === 'azure' ? `backup.storage.${tier(p)}` : tier(p) === 'archive' ? 'backup.snapshot.archive' : 'backup.snapshot';
            return side(p, reg(p), key, vms * storedGb, `${product(p)} · ${opt('tier', p)?.name ?? tier(p)}`, `${fmt(vms)} × ${fmt(storedGb)} GB`, '/GB-mês');
          };
          lines.push({ component: `Armazenamento — ${label}`, source: storage(from), target: storage(to) });
          break;
        }
        case 'firewall': {
          const count = num('count');
          const zones = Math.max(1, num('zones'));
          const gb = num('gb');
          const hours = CATALOG.meta.hoursPerMonth;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const deploy = (p: Provider) => {
            const units = p === 'aws' ? count * zones : count;
            const qty = p === 'aws' ? `${fmt(count)} × ${fmt(zones)} endpoints × ${fmt(hours)} h` : `${fmt(count)} × ${fmt(hours)} h`;
            return side(p, reg(p), 'firewall.hour', units * hours, product(p), qty, p === 'aws' ? '/endpoint-hora' : '/h');
          };
          const data = (p: Provider) => side(p, reg(p), 'firewall.gb', gb, product(p), `${fmt(gb)} GB`, '/GB processado');
          lines.push({ component: `Implantação — ${label}`, source: deploy(from), target: deploy(to) });
          lines.push({ component: `Dados processados — ${label}`, source: data(from), target: data(to) });
          break;
        }
        case 'dns': {
          const zones = num('zones');
          const queriesM = num('queriesM');
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const zone = (p: Provider) => side(p, reg(p), 'dns.zone', zones, product(p), `${fmt(zones)} zona(s)`, '/zona-mês (média)');
          const queries = (p: Provider) => side(p, reg(p), 'dns.queries', queriesM, product(p), `${fmt(queriesM)} milhão(ões)`, '/milhão (média)');
          lines.push({ component: `Zonas — ${label}`, source: zone(from), target: zone(to) });
          lines.push({ component: `Consultas — ${label}`, source: queries(from), target: queries(to) });
          break;
        }
        case 'secrets': {
          const secrets = num('secrets');
          const opsM = num('opsM');
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const stored = (p: Provider): LineSide =>
            p === 'aws'
              ? side(p, reg(p), 'secrets.secret', secrets, product(p), `${fmt(secrets)} segredo(s)`, '/segredo-mês')
              : { desc: `${product(p)} · sem cobrança por segredo`, qty: `${fmt(secrets)} segredo(s)`, unit: null, unitLabel: '', monthly: 0 };
          const ops = (p: Provider) => side(p, reg(p), 'secrets.ops', opsM, product(p), `${fmt(opsM)} milhão(ões)`, '/milhão');
          lines.push({ component: `Segredos — ${label}`, source: stored(from), target: stored(to) });
          lines.push({ component: `Operações — ${label}`, source: ops(from), target: ops(to) });
          break;
        }
        case 'logs': {
          const gb = num('gb');
          const months = num('retentionMonths');
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const ingest = (p: Provider) => side(p, reg(p), 'logs.ingest', gb, product(p), `${fmt(gb)} GB`, '/GB ingerido');
          // volume guardado em regime: ingestão mensal × meses de retenção; no Log Analytics o 1º mês (31 dias) é incluído
          const storage = (p: Provider) => {
            const billedMonths = p === 'azure' ? Math.max(0, months - 1) : months;
            const stored = gb * billedMonths;
            return side(p, reg(p), 'logs.retention', stored, product(p), `${fmt(gb)} GB × ${fmt(billedMonths)} mês(es)${p === 'azure' ? ' além dos 31 dias incluídos' : ''}`, '/GB-mês');
          };
          lines.push({ component: `Ingestão — ${label}`, source: ingest(from), target: ingest(to) });
          lines.push({ component: `Retenção — ${label}`, source: storage(from), target: storage(to) });
          break;
        }
        case 'warehouse': {
          const hours = Math.min(num('hours'), CATALOG.meta.hoursPerMonth);
          const gb = num('storageGb');
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const sku = (p: Provider) => String(v[p === from ? 'sku' : 'tSku']);
          const compute = (p: Provider): LineSide => {
            const name = `${product(p)} ${opt('sku', p)?.name ?? sku(p)}`;
            if (p === 'azure') return side(p, reg(p), `warehouse.${sku(p)}`, hours, name, `${fmt(hours)} h`, '/h');
            const cfg = REDSHIFT_CONFIGS.find((c) => c.id === sku(p));
            if (!cfg) return { desc: name, qty: '—', unit: null, unitLabel: '', monthly: null };
            return side(p, reg(p), `warehouse.node.${cfg.node}`, cfg.nodes * hours, name, `${fmt(cfg.nodes)} nós × ${fmt(hours)} h`, '/nó-hora');
          };
          const storage = (p: Provider) => side(p, reg(p), 'warehouse.storage', gb, product(p), `${fmt(gb)} GB`, '/GB-mês');
          lines.push({ component: `Computação — ${label}`, source: compute(from), target: compute(to) });
          lines.push({ component: `Armazenamento — ${label}`, source: storage(from), target: storage(to) });
          break;
        }
        case 'serverlessWarehouse': {
          const tb = num('tbScanned');
          const rpu = num('rpu');
          const activeHours = Math.min(num('activeHours'), CATALOG.meta.hoursPerMonth);
          const gb = num('storageGb');
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          // Synapse serverless: por TB lido; Redshift Serverless: RPU-hora da capacidade base enquanto há consultas
          const compute = (p: Provider) =>
            p === 'azure'
              ? side(p, reg(p), 'warehouse.serverless.tb', tb, `${product(p)} · dados processados`, `${fmt(tb)} TB`, '/TB')
              : side(p, reg(p), 'warehouse.serverless.rpu', rpu * activeHours, `${product(p)} · ${fmt(rpu)} RPUs`, `${fmt(rpu)} RPUs × ${fmt(activeHours)} h`, '/RPU-hora');
          lines.push({ component: `Computação — ${label}`, source: compute(from), target: compute(to) });
          const storage = (p: Provider) =>
            p === 'azure'
              ? side(p, reg(p), 'objects.hot.storage', gb, `${product(p)} · Data Lake (Blob Hot)`, `${fmt(gb)} GB`, '/GB-mês (média)')
              : side(p, reg(p), 'warehouse.storage', gb, `${product(p)} · Redshift Managed Storage`, `${fmt(gb)} GB`, '/GB-mês');
          lines.push({ component: `Armazenamento — ${label}`, source: storage(from), target: storage(to) });
          break;
        }
        case 'etl': {
          const runs = num('runs');
          const runHours = num('minutes') / 60;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const mode = (p: Provider) => String(v[p === from ? 'mode' : 'tMode']);
          const units = (p: Provider) => num(p === from ? 'units' : 'tUnits');
          const unitName = (p: Provider) => (p === 'aws' ? 'DPU' : mode(p) === 'copy' ? 'DIU' : 'vCore');
          const compute = (p: Provider) => {
            const total = runs * runHours * units(p);
            return side(
              p,
              reg(p),
              `etl.${mode(p)}`,
              total,
              `${product(p)} · ${opt('mode', p)?.name ?? mode(p)}`,
              `${fmt(runs)} × ${fmt(round2(runHours * 60))} min × ${fmt(units(p))} ${unitName(p)} = ${fmt(round2(total))} ${unitName(p)}-h`,
              `/${unitName(p)}-hora`,
            );
          };
          lines.push({ component: `Computação — ${label}`, source: compute(from), target: compute(to) });
          // Data Factory cobra a orquestração por mil execuções de atividade; no Glue, gatilhos e workflows não são cobrados
          const orchestration = (p: Provider): LineSide => {
            if (p === 'aws') return { desc: `${product(p)} · orquestração sem custo`, qty: '—', unit: null, unitLabel: '', monthly: 0 };
            const thousands = (runs * num('activities')) / 1000;
            return side(p, reg(p), 'etl.orchestration', thousands, product(p), `${fmt(round2(thousands))} mil execuções de atividade`, '/mil execuções');
          };
          lines.push({ component: `Orquestração — ${label}`, source: orchestration(from), target: orchestration(to) });
          break;
        }
        case 'documentdb': {
          const count = num('count');
          const gb = num('storageGb');
          const ioM = num('ioM');
          const hours = CATALOG.meta.hoursPerMonth;
          const reg = (p: Provider) => (p === from ? sReg : tReg);
          const val = (key: string, p: Provider) => String(v[p === from ? key : targetKey(key)]);
          // HA: 2 nós por cluster nos dois provedores (réplica do shard / réplica de leitura)
          const nodes = (p: Provider) => (['zone', 'replica'].includes(val('ha', p)) ? 2 : 1);
          const iopt = (p: Provider) => p === 'aws' && val('storageMode', p) === 'iopt';
          const instance = (p: Provider) =>
            side(
              p,
              reg(p),
              p === 'azure' ? `docdb.node.${val('sku', p)}` : `docdb.${iopt(p) ? 'iopt' : 'instance'}.${val('sku', p)}`,
              count * nodes(p) * hours,
              `${product(p)} ${opt('sku', p)?.name ?? val('sku', p)}${nodes(p) > 1 ? ` · ${opt('ha', p)?.name}` : ''}`,
              `${fmt(count)} × ${fmt(nodes(p))} ${nodes(p) > 1 ? 'nós' : 'nó'} × ${fmt(hours)} h`,
              '/h por nó',
            );
          lines.push({ component: `Instância — ${label}`, source: instance(from), target: instance(to) });
          // Azure provisiona o disco por nó; na AWS o volume é do cluster, compartilhado pelas réplicas
          const storage = (p: Provider) => {
            const perNode = p === 'azure' ? nodes(p) : 1;
            return side(
              p,
              reg(p),
              iopt(p) ? 'docdb.storage.iopt' : 'docdb.storage',
              count * gb * perNode,
              `${product(p)} · ${opt('storageMode', p)?.name ?? ''}`,
              `${fmt(count)} × ${fmt(gb)} GB${perNode > 1 ? ' × 2 nós' : ''}`,
              '/GB-mês',
            );
          };
          lines.push({ component: `Armazenamento — ${label}`, source: storage(from), target: storage(to) });
          const io = (p: Provider): LineSide => {
            if (p === 'azure' || iopt(p))
              return { desc: `${product(p)} — I/O incluído no preço`, qty: '—', unit: 0, unitLabel: '', monthly: 0 };
            return side(p, reg(p), 'docdb.io', count * ioM, product(p), `${fmt(count)} × ${fmt(ioM)} milhões de I/O`, '/milhão de I/O');
          };
          lines.push({ component: `I/O — ${label}`, source: io(from), target: io(to) });
          break;
        }
        case 'redis': {
          const count = num('count');
          const hours = CATALOG.meta.hoursPerMonth;
          // Azure cobra o cache (primário + réplica); a AWS cobra por nó, então são 2 nós por cache
          const cache = (p: Provider, region: string, sku: string) => {
            const nodes = p === 'aws' ? 2 : 1;
            const { key, note } = reservedKey(p, region, 'redis', sku);
            return side(
              p,
              region,
              key,
              count * nodes * hours,
              `${product(p)} ${opt('sku', p)?.name ?? sku}${note}`,
              p === 'aws' ? `${fmt(count)} × 2 nós × ${fmt(hours)} h` : `${fmt(count)} × ${fmt(hours)} h`,
              p === 'aws' ? '/h por nó' : '/h por cache',
            );
          };
          lines.push({ component: `Cache — ${label}`, source: cache(from, sReg, String(v.sku)), target: cache(to, tReg, String(v.tSku)) });
          break;
        }
      }
    });

    const sum = (k: 'source' | 'target') => round2(lines.reduce((a, l) => a + (l[k].monthly ?? 0), 0));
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
      sourceLabel: `${svc[from].name} · ${this.findRegion(from, sReg).name}`,
      targetLabel: `${svc[to].name} · ${this.findRegion(to, tReg).name}`,
      suggestions: [],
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
