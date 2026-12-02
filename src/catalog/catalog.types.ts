export type Provider = 'azure' | 'aws';

export interface RegionDef {
  id: string;
  name: string;
  /** Região equivalente no outro provedor */
  pair: string;
}

export interface TierDef {
  id: string;
  name: string;
}

export interface InstanceDef {
  id: string;
  vcpu: number;
  mem: number;
  cat: 'burstable' | 'general' | 'memory' | 'compute';
  arch: 'x86' | 'arm';
}

export interface DiskDef {
  id: string;
  name: string;
  /** Tipo de disco equivalente no outro provedor */
  map: string;
  /** Azure: prefixo da faixa (P/E) e nome do produto na Retail Prices API */
  prefix?: string;
  product?: string;
}

export interface ProviderServiceDef {
  name: string;
  fullName: string;
  tiers: TierDef[];
  instances: InstanceDef[];
  disks: DiskDef[];
  /** Azure: número da faixa -> tamanho em GB */
  diskSizes?: Record<number, number>;
  loadBalancer: { name: string };
}

export interface ServiceDef {
  id: string;
  label: string;
  azure: ProviderServiceDef;
  aws: ProviderServiceDef;
  /** Equivalência de camada do control plane (origem -> destino) */
  tierMap: Record<string, string>;
}

export interface Catalog {
  meta: { hoursPerMonth: number; note: string };
  providers: Record<Provider, { id: Provider; name: string; short: string }>;
  regions: Record<Provider, RegionDef[]>;
  services: Record<string, ServiceDef>;
}

export const otherProvider = (p: Provider): Provider => (p === 'azure' ? 'aws' : 'azure');
