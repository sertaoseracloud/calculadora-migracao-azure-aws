import { z } from 'zod';
import { CATALOG } from '../catalog/catalog.data.js';
import { targetKey, USAGE_SERVICES, type Provider, type UsageItemDef } from '../catalog/catalog.types.js';

const num = (min = 0, max = Number.MAX_SAFE_INTEGER) => z.coerce.number().min(min).max(max);
const providerSchema = z.enum(['azure', 'aws']);

const groupBase = {
  name: z.string().max(60).default('pool'),
  instance: z.string().min(1),
  count: num(0, 10000),
  hours: num(0, 730),
  diskType: z.string().min(1),
  diskGb: num(0, 65536),
  tInstance: z.string().min(1),
  tCount: num(0, 10000),
  tDiskType: z.string().min(1),
};

export const nodePoolSchema = z.object(groupBase);
export const vmGroupSchema = z.object({ ...groupBase, os: z.enum(['linux', 'windows']).default('linux') });

const sideBase = {
  region: z.string().min(1),
  computeDiscount: num(0, 100),
  // opcional: recursos salvos antes da reserva continuam válidos (sob demanda)
  pricing: z.enum(['ondemand', '1yr', '3yr', 'sp1yr', 'sp3yr']).optional(),
};
const k8sSideSchema = z.object({ ...sideBase, tier: z.string().min(1), loadBalancers: num(0, 1000) });
const vmSideSchema = z.object(sideBase);

const common = {
  id: z.string().max(64).optional(),
  name: z.string().max(120).default(''),
  from: providerSchema,
  to: providerSchema,
};

const k8sResourceSchema = z.object({
  ...common,
  service: z.literal('kubernetes'),
  clusters: num(0, 1000),
  source: k8sSideSchema,
  target: k8sSideSchema,
  nodePools: z.array(nodePoolSchema).min(1).max(50),
});

const vmResourceSchema = z.object({
  ...common,
  service: z.literal('vm'),
  source: vmSideSchema,
  target: vmSideSchema,
  vms: z.array(vmGroupSchema).min(1).max(100),
});

const usageItemSchema = z.object({
  kind: z.string().min(1).max(40),
  name: z.string().max(60).default(''),
  // números e ids de opção; validados contra a definição do item no catálogo
  values: z.record(z.string().max(40), z.union([z.number(), z.string().max(60)])),
});

const usageResourceSchema = z.object({
  ...common,
  service: z.enum(USAGE_SERVICES),
  source: z.object({ region: z.string().min(1) }),
  target: z.object({ region: z.string().min(1) }),
  items: z.array(usageItemSchema).min(1).max(100),
});

type Group = z.infer<typeof nodePoolSchema>;
const has = (list: { id: string }[] | undefined, id: string) => !!list?.some((x) => x.id === id);

/** Normaliza e valida os valores de um item de uso; números chegam como texto dos formulários. */
function checkUsageItem(def: UsageItemDef, values: Record<string, number | string>, from: Provider, to: Provider, add: (key: string, msg: string) => void) {
  for (const f of def.fields) {
    const keys: [string, Provider][] = f.sides === 'both' ? [[f.key, from], [targetKey(f.key), to]] : [[f.key, from]];
    for (const [key, provider] of keys) {
      // opção ausente (item salvo antes de o campo existir, ex.: modelo de preço dos bancos) usa o padrão do catálogo
      if (f.type === 'option' && values[key] == null && f.default != null) {
        values[key] = typeof f.default === 'object' ? f.default[provider] : f.default;
      }
      const v = values[key];
      if (f.type === 'option') {
        if (!f.options![provider].some((o) => o.id === v)) add(key, `${f.label}: opção inválida para o provedor.`);
      } else {
        const n = Number(v);
        if (v === '' || v == null || !Number.isFinite(n) || n < 0 || (f.max != null && n > f.max)) {
          add(key, `${f.label}: informe um número entre 0 e ${f.max ?? 'o limite'}.`);
        } else values[key] = n;
      }
    }
  }
}

export const resourceSchema = z.discriminatedUnion('service', [k8sResourceSchema, vmResourceSchema, usageResourceSchema]).superRefine((r, ctx) => {
  if (r.from === r.to) {
    ctx.addIssue({ code: 'custom', message: 'Origem e destino devem ser provedores diferentes.', path: ['to'] });
    return;
  }
  // Garante que todos os IDs existem no catálogo do provedor correspondente
  const check = (ok: boolean, path: (string | number)[], message: string) => {
    if (!ok) ctx.addIssue({ code: 'custom', message, path });
  };
  check(has(CATALOG.regions[r.from], r.source.region), ['source', 'region'], 'Região inválida para o provedor.');
  check(has(CATALOG.regions[r.to], r.target.region), ['target', 'region'], 'Região inválida para o provedor.');
  if (r.service !== 'kubernetes' && r.service !== 'vm') {
    const defs = CATALOG.services[r.service].items;
    r.items.forEach((item, i) => {
      const def = defs.find((d) => d.id === item.kind);
      if (!def) return check(false, ['items', i, 'kind'], 'Tipo de item inválido para o serviço.');
      checkUsageItem(def, item.values, r.from, r.to, (key, msg) => check(false, ['items', i, 'values', key], msg));
    });
    return;
  }
  const svc = CATALOG.services[r.service];
  if (r.service === 'kubernetes') {
    check(has(svc[r.from].tiers, r.source.tier), ['source', 'tier'], 'Camada inválida para o provedor.');
    check(has(svc[r.to].tiers, r.target.tier), ['target', 'tier'], 'Camada inválida para o provedor.');
  }
  const key = r.service === 'kubernetes' ? 'nodePools' : 'vms';
  const ids = (p: Provider, kind: 'instances' | 'disks') => svc[p][kind];
  groupsOf(r).forEach((g, i) => {
    check(has(ids(r.from, 'instances'), g.instance), [key, i, 'instance'], 'Instância inválida para o provedor.');
    check(has(ids(r.to, 'instances'), g.tInstance), [key, i, 'tInstance'], 'Instância inválida para o provedor.');
    check(has(ids(r.from, 'disks'), g.diskType), [key, i, 'diskType'], 'Disco inválido para o provedor.');
    check(has(ids(r.to, 'disks'), g.tDiskType), [key, i, 'tDiskType'], 'Disco inválido para o provedor.');
  });
});

export const resourceListSchema = z.array(resourceSchema).max(500);

export type NodePool = z.infer<typeof nodePoolSchema>;
export type VmGroup = z.infer<typeof vmGroupSchema>;
export type K8sResource = z.infer<typeof k8sResourceSchema>;
export type VmResource = z.infer<typeof vmResourceSchema>;
export type UsageItem = z.infer<typeof usageItemSchema>;
export type UsageResource = z.infer<typeof usageResourceSchema>;
export type ComputeResource = K8sResource | VmResource;
export type Resource = z.infer<typeof resourceSchema>;

export const isUsage = (r: Resource): r is UsageResource => (USAGE_SERVICES as readonly string[]).includes(r.service);

/** Grupos de compute do recurso (node pools ou grupos de VMs). */
export function groupsOf(r: ComputeResource): Group[] {
  return r.service === 'kubernetes' ? r.nodePools : r.vms;
}
