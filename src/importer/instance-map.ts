import { CATALOG } from '../catalog/catalog.data.js';
import type { InstanceDef, Provider } from '../catalog/catalog.types.js';

export interface InstanceSpec {
  vcpu: number;
  mem: number;
  cat: InstanceDef['cat'];
  arch: InstanceDef['arch'];
}

/**
 * Especificação aproximada de uma instância pelo nome, para instâncias fora do catálogo.
 * Azure: Standard_<família><vCPU><recursos>_v<geração> (B burstable, D uso geral, E/M memória, F computação; "p" = Arm).
 * AWS: <família><geração><atributos>.<tamanho> (t burstable, m uso geral, r/x/z memória, c computação; "g" = Graviton).
 */
export function specFromName(provider: Provider, sku: string, vcpuHint?: number): InstanceSpec | null {
  if (provider === 'azure') {
    const m = sku.match(/^(?:Standard_|Basic_)?([A-Z]+)(\d+)(?:-\d+)?([a-z]*)(?:_v(\d+))?/i);
    if (!m) return null;
    const fam = m[1].toUpperCase();
    const feats = m[3].toLowerCase();
    const vcpu = vcpuHint || Number(m[2]);
    if (!vcpu) return null;
    const arch = feats.includes('p') ? 'arm' : 'x86';
    if (fam.startsWith('B')) return { vcpu, mem: vcpu * (feats.includes('m') ? 4 : 2), cat: 'burstable', arch };
    if (fam.startsWith('E') || fam.startsWith('M')) return { vcpu, mem: vcpu * 8, cat: 'memory', arch };
    if (fam.startsWith('F')) return { vcpu, mem: vcpu * 2, cat: 'compute', arch };
    return { vcpu, mem: vcpu * 4, cat: 'general', arch };
  }
  const m = sku.toLowerCase().match(/^([a-z]+)(\d+)([a-z-]*)\.(\w+)$/);
  if (!m) return null;
  const [, fam, , attrs, size] = m;
  const sizeVcpu: Record<string, number> = { nano: 2, micro: 2, small: 2, medium: 2, large: 2, xlarge: 4, metal: 96 };
  const mult = size.match(/^(\d+)xlarge$/);
  const vcpu = vcpuHint || (mult ? Number(mult[1]) * 4 : sizeVcpu[size]);
  if (!vcpu) return null;
  const arch = attrs.includes('g') && fam !== 'g' ? 'arm' : 'x86';
  if (fam.startsWith('t')) {
    const mem: Record<string, number> = { nano: 0.5, micro: 1, small: 2, medium: 4, large: 8 };
    return { vcpu, mem: mem[size] ?? vcpu * 4, cat: 'burstable', arch };
  }
  if (/^[rxz]/.test(fam)) return { vcpu, mem: vcpu * 8, cat: 'memory', arch };
  if (fam.startsWith('c')) return { vcpu, mem: vcpu * 2, cat: 'compute', arch };
  return { vcpu, mem: vcpu * 4, cat: 'general', arch };
}

/**
 * Instância do catálogo que representa a instância da exportação: a própria, se existir; senão a menor da
 * mesma categoria e arquitetura com vCPU e memória suficientes.
 */
export function mapInstance(service: 'vm' | 'kubernetes', provider: Provider, sku: string, vcpuHint?: number): { id: string; exact: boolean } {
  const list = CATALOG.services[service][provider].instances;
  const exact = list.find((i) => i.id.toLowerCase() === sku.toLowerCase());
  if (exact) return { id: exact.id, exact: true };
  const spec = specFromName(provider, sku, vcpuHint);
  const fallback = provider === 'azure' ? 'Standard_D4s_v5' : 'm6i.xlarge';
  if (!spec) return { id: fallback, exact: false };
  const sameArch = list.filter((i) => i.arch === spec.arch);
  const pool = sameArch.length ? sameArch : list;
  const sameCat = pool.filter((i) => i.cat === spec.cat);
  const candidates = sameCat.length ? sameCat : pool;
  const fits = candidates.filter((i) => i.vcpu >= spec.vcpu && i.mem >= spec.mem);
  const choice = fits.length
    ? fits.sort((a, b) => a.vcpu - b.vcpu || a.mem - b.mem)[0]
    : candidates.sort((a, b) => b.vcpu - a.vcpu || b.mem - a.mem)[0];
  return { id: choice?.id ?? fallback, exact: false };
}
