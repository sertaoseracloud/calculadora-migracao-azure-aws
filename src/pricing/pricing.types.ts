export interface DiskTierPrice {
  tier: string;
  sizeGb: number;
  monthly: number;
}

export interface RegionPrices {
  /** USD por hora do control plane, por camada */
  tiers: Record<string, number>;
  /** USD por hora, por instância (Linux) */
  instances: Record<string, number>;
  /** USD por hora, por instância (Windows, licença incluída) */
  instancesWindows: Record<string, number>;
  /** Azure: faixas mensais; AWS: USD por GB-mês */
  disks: Record<string, DiskTierPrice[] | number>;
  /** USD por hora */
  loadBalancer: number | null;
  /** Serviços de uso: chave -> faixas de preço (ver USAGE_PRICE_KEYS) */
  usage: Record<string, PriceTier[]>;
  /** true quando a coleta falhou e o valor anterior foi mantido */
  stale?: boolean;
}

/** Faixa de preço por volume: `price` vale a partir de `from` unidades (até o `from` da próxima faixa). */
export interface PriceTier {
  from: number;
  price: number;
}

/**
 * Chaves de preço dos serviços de uso, com a unidade normalizada.
 * Requisições ficam sempre em USD por 10 mil operações (convenção da Azure).
 */
export const USAGE_PRICE_KEYS = {
  azure: {
    'objects.hot.storage': 'GB-mês',
    'objects.hot.write': '10 mil operações',
    'objects.hot.read': '10 mil operações',
    'objects.cool.storage': 'GB-mês',
    'objects.cool.write': '10 mil operações',
    'objects.cool.read': '10 mil operações',
    'objects.archive.storage': 'GB-mês',
    'objects.archive.write': '10 mil operações',
    'objects.archive.read': '10 mil operações',
    'files.hot.storage': 'GB-mês',
    'files.cool.storage': 'GB-mês',
    'appGateway.fixed': 'hora',
    'appGateway.unit': 'unidade-hora',
    egress: 'GB',
  },
  aws: {
    'objects.standard.storage': 'GB-mês',
    'objects.standard.write': '10 mil operações',
    'objects.standard.read': '10 mil operações',
    'objects.standard_ia.storage': 'GB-mês',
    'objects.standard_ia.write': '10 mil operações',
    'objects.standard_ia.read': '10 mil operações',
    'objects.deep_archive.storage': 'GB-mês',
    'objects.deep_archive.write': '10 mil operações',
    'objects.deep_archive.read': '10 mil operações',
    'files.standard.storage': 'GB-mês',
    'files.ia.storage': 'GB-mês',
    'appGateway.fixed': 'hora',
    'appGateway.unit': 'unidade-hora',
    egress: 'GB',
  },
} as const;

export interface PriceData {
  generatedAt: string;
  currency: 'USD';
  sources: {
    azure: { api: string; name: string };
    aws: { api: string; name: string; versions: Record<string, Record<string, string>> };
  };
  warnings: string[];
  azure: Record<string, RegionPrices>;
  aws: Record<string, RegionPrices>;
}
