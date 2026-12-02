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
  /** true quando a coleta falhou e o valor anterior foi mantido */
  stale?: boolean;
}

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
