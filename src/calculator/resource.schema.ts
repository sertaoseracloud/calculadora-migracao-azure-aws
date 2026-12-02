import { z } from 'zod';
import { CATALOG } from '../catalog/catalog.data.js';
import type { Provider } from '../catalog/catalog.types.js';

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

const sideBase = { region: z.string().min(1), computeDiscount: num(0, 100) };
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

type Group = z.infer<typeof nodePoolSchema>;
const has = (list: { id: string }[] | undefined, id: string) => !!list?.some((x) => x.id === id);

export const resourceSchema = z.discriminatedUnion('service', [k8sResourceSchema, vmResourceSchema]).superRefine((r, ctx) => {
  if (r.from === r.to) {
    ctx.addIssue({ code: 'custom', message: 'Origem e destino devem ser provedores diferentes.', path: ['to'] });
    return;
  }
  // Garante que todos os IDs existem no catálogo do provedor correspondente
  const svc = CATALOG.services[r.service];
  const check = (ok: boolean, path: (string | number)[], message: string) => {
    if (!ok) ctx.addIssue({ code: 'custom', message, path });
  };
  check(has(CATALOG.regions[r.from], r.source.region), ['source', 'region'], 'Região inválida para o provedor.');
  check(has(CATALOG.regions[r.to], r.target.region), ['target', 'region'], 'Região inválida para o provedor.');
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
export type Resource = z.infer<typeof resourceSchema>;

/** Grupos de compute do recurso (node pools ou grupos de VMs). */
export function groupsOf(r: Resource): Group[] {
  return r.service === 'kubernetes' ? r.nodePools : r.vms;
}
