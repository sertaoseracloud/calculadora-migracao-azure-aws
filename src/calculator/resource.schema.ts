import { z } from 'zod';
import { CATALOG } from '../catalog/catalog.data.js';

const num = (min = 0, max = Number.MAX_SAFE_INTEGER) => z.coerce.number().min(min).max(max);

export const nodePoolSchema = z.object({
  name: z.string().max(60).default('pool'),
  instance: z.string().min(1),
  count: num(0, 10000),
  hours: num(0, 730),
  diskType: z.string().min(1),
  diskGb: num(0, 65536),
  tInstance: z.string().min(1),
  tCount: num(0, 10000),
  tDiskType: z.string().min(1),
});

const sideSchema = z.object({
  region: z.string().min(1),
  tier: z.string().min(1),
  loadBalancers: num(0, 1000),
  computeDiscount: num(0, 100),
});

export const resourceSchema = z
  .object({
    id: z.string().max(64).optional(),
    name: z.string().max(120).default(''),
    service: z.enum(['kubernetes']),
    from: z.enum(['azure', 'aws']),
    to: z.enum(['azure', 'aws']),
    clusters: num(0, 1000),
    source: sideSchema,
    target: sideSchema,
    nodePools: z.array(nodePoolSchema).min(1).max(50),
  })
  .superRefine((r, ctx) => {
    if (r.from === r.to) {
      ctx.addIssue({ code: 'custom', message: 'Origem e destino devem ser provedores diferentes.', path: ['to'] });
      return;
    }
    // Garante que todos os IDs existem no catálogo do provedor correspondente
    const svc = CATALOG.services[r.service];
    const check = (ok: boolean, path: (string | number)[], message: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', message, path });
    };
    const has = (list: { id: string }[], id: string) => list.some((x) => x.id === id);
    check(has(CATALOG.regions[r.from], r.source.region), ['source', 'region'], 'Região inválida para o provedor.');
    check(has(CATALOG.regions[r.to], r.target.region), ['target', 'region'], 'Região inválida para o provedor.');
    check(has(svc[r.from].tiers, r.source.tier), ['source', 'tier'], 'Camada inválida para o provedor.');
    check(has(svc[r.to].tiers, r.target.tier), ['target', 'tier'], 'Camada inválida para o provedor.');
    r.nodePools.forEach((p, i) => {
      check(has(svc[r.from].instances, p.instance), ['nodePools', i, 'instance'], 'Instância inválida para o provedor.');
      check(has(svc[r.to].instances, p.tInstance), ['nodePools', i, 'tInstance'], 'Instância inválida para o provedor.');
      check(has(svc[r.from].disks, p.diskType), ['nodePools', i, 'diskType'], 'Disco inválido para o provedor.');
      check(has(svc[r.to].disks, p.tDiskType), ['nodePools', i, 'tDiskType'], 'Disco inválido para o provedor.');
    });
  });

export const resourceListSchema = z.array(resourceSchema).max(500);

export type NodePool = z.infer<typeof nodePoolSchema>;
export type Resource = z.infer<typeof resourceSchema>;
