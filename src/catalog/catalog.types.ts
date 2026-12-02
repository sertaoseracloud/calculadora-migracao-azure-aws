export type Provider = 'azure' | 'aws';
export type ServiceId = 'kubernetes' | 'vm';
export type OperatingSystem = 'linux' | 'windows';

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
  instances: InstanceDef[];
  disks: DiskDef[];
  /** Somente Kubernetes: camadas do control plane e load balancer */
  tiers?: TierDef[];
  loadBalancer?: { name: string };
}

export interface ServiceDef {
  id: ServiceId;
  label: string;
  azure: ProviderServiceDef;
  aws: ProviderServiceDef;
  /** Somente Kubernetes: equivalência de camada do control plane (origem -> destino) */
  tierMap?: Record<string, string>;
  /** Permite escolher Linux/Windows por grupo de VMs */
  operatingSystems?: OperatingSystem[];
}

export interface Catalog {
  meta: { hoursPerMonth: number; note: string };
  providers: Record<Provider, { id: Provider; name: string; short: string }>;
  regions: Record<Provider, RegionDef[]>;
  /** Azure: número da faixa de disco -> tamanho em GB */
  azureDiskSizes: Record<number, number>;
  services: Record<ServiceId, ServiceDef>;
}

export const otherProvider = (p: Provider): Provider => (p === 'azure' ? 'aws' : 'azure');
