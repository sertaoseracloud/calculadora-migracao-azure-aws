export type Provider = 'azure' | 'aws';
export type ComputeServiceId = 'kubernetes' | 'vm';
export const USAGE_SERVICES = ['disk', 'storage', 'network', 'database', 'containers', 'integration', 'operations', 'analytics'] as const;
export type UsageServiceId = (typeof USAGE_SERVICES)[number];
export type ServiceId = ComputeServiceId | UsageServiceId;
export type OperatingSystem = 'linux' | 'windows';
/** Modelo de preço do compute: sob demanda ou reserva de 1/3 anos (sem pagamento antecipado). */
export type PricingModel = 'ondemand' | '1yr' | '3yr' | 'sp1yr' | 'sp3yr';

export interface RegionDef {
  id: string;
  name: string;
  /** Região equivalente no outro provedor */
  pair: string;
  /** Prefixos de chaves de preço de serviços que não existem na região (não geram aviso na coleta) */
  unavailable?: string[];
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

export interface ComputeServiceDef {
  id: ComputeServiceId;
  kind: 'compute';
  label: string;
  azure: ProviderServiceDef;
  aws: ProviderServiceDef;
  /** Somente Kubernetes: equivalência de camada do control plane (origem -> destino) */
  tierMap?: Record<string, string>;
  /** Permite escolher Linux/Windows por grupo de VMs */
  operatingSystems?: OperatingSystem[];
}

export interface OptionDef {
  id: string;
  name: string;
}

/**
 * Campo de um item de uso.
 * - `shared`: um valor só, usado nos dois lados (ex.: GB armazenados).
 * - `both`: um valor por lado; o do destino fica em `targetKey(key)` (ex.: camada Hot ⇄ Standard).
 */
export interface UsageFieldDef {
  key: string;
  label: string;
  type: 'number' | 'option';
  sides: 'shared' | 'both';
  unit?: string;
  max?: number;
  /** número, ou valor padrão por provedor (id da opção, ou número quando os lados usam unidades diferentes) */
  default: number | Record<Provider, string | number>;
  options?: Record<Provider, OptionDef[]>;
  /** equivalência de opção entre provedores (ids são únicos entre os dois) */
  map?: Record<string, string>;
}

/** SKU de banco de dados ou cache com a especificação usada na coleta de preço e na equivalência. */
export interface DbSkuDef extends OptionDef {
  vcpu: number;
  mem: number;
  /** Azure: série na Retail Prices API (B = Burstable, D = General Purpose Ddsv5, E = Memory Optimized Edsv5) */
  family?: 'B' | 'D' | 'E';
  /** SKU equivalente no outro provedor */
  map: string;
}

export interface UsageItemDef {
  id: string;
  label: string;
  /** nome do produto em cada provedor, exibido no comparativo */
  product: Record<Provider, string>;
  fields: UsageFieldDef[];
}

export interface UsageServiceDef {
  id: UsageServiceId;
  kind: 'usage';
  label: string;
  azure: { name: string };
  aws: { name: string };
  items: UsageItemDef[];
}

export interface Catalog {
  meta: { hoursPerMonth: number; note: string };
  /** Modelos de preço oferecidos para VMs e nós de Kubernetes */
  pricingModels: { id: PricingModel; name: string }[];
  providers: Record<Provider, { id: Provider; name: string; short: string }>;
  regions: Record<Provider, RegionDef[]>;
  /** Azure: número da faixa de disco -> tamanho em GB */
  azureDiskSizes: Record<number, number>;
  services: Record<ComputeServiceId, ComputeServiceDef> & Record<UsageServiceId, UsageServiceDef>;
}

export const otherProvider = (p: Provider): Provider => (p === 'azure' ? 'aws' : 'azure');

/** Chave do valor de destino de um campo `both` (mesma convenção de tInstance/tDiskType). */
export const targetKey = (key: string) => 't' + key[0].toUpperCase() + key.slice(1);
