import type { PriceData } from '../src/pricing/pricing.types.js';

/** Preços fixos para teste (mesmo formato do coletado das APIs oficiais). */
export const PRICES_FIXTURE: PriceData = {
  generatedAt: '2026-12-02T00:00:00Z',
  currency: 'USD',
  sources: {
    azure: { api: 'https://prices.azure.com/api/retail/prices', name: 'Azure Retail Prices API' },
    aws: { api: 'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws', name: 'AWS Price List Bulk API', versions: {} },
  },
  warnings: [],
  azure: {
    eastus: {
      tiers: { free: 0, standard: 0.1, premium: 0.6 },
      instances: { Standard_D4s_v5: 0.192, Standard_D8s_v5: 0.384, Standard_E4s_v5: 0.252 },
      instancesWindows: { Standard_D4s_v5: 0.376, Standard_D8s_v5: 0.752, Standard_E4s_v5: 0.436 },
      disks: {
        premium_ssd: [
          { tier: 'P6', sizeGb: 64, monthly: 10 },
          { tier: 'P10', sizeGb: 128, monthly: 20 },
        ],
        standard_ssd: [{ tier: 'E10', sizeGb: 128, monthly: 9.6 }],
      },
      loadBalancer: 0.025,
    },
  },
  aws: {
    'us-east-1': {
      tiers: { standard: 0.1, extended: 0.6 },
      instances: { 'm6i.xlarge': 0.192, 'm6i.2xlarge': 0.384, 'r6i.xlarge': 0.252 },
      instancesWindows: { 'm6i.xlarge': 0.376, 'm6i.2xlarge': 0.752, 'r6i.xlarge': 0.436 },
      disks: { gp3: 0.08, gp2: 0.1 },
      loadBalancer: 0.0225,
    },
  },
};

export function sampleResource() {
  return {
    name: 'Produção',
    service: 'kubernetes' as const,
    from: 'azure' as const,
    to: 'aws' as const,
    clusters: 2,
    source: { region: 'eastus', tier: 'standard', loadBalancers: 1, computeDiscount: 0 },
    target: { region: 'us-east-1', tier: 'standard', loadBalancers: 1, computeDiscount: 0 },
    nodePools: [
      {
        name: 'system',
        instance: 'Standard_D4s_v5',
        count: 3,
        hours: 730,
        diskType: 'premium_ssd',
        diskGb: 100,
        tInstance: 'm6i.xlarge',
        tCount: 3,
        tDiskType: 'gp3',
      },
    ],
  };
}

export function sampleVmResource(os: 'linux' | 'windows' = 'linux') {
  return {
    name: 'Servidores',
    service: 'vm' as const,
    from: 'azure' as const,
    to: 'aws' as const,
    source: { region: 'eastus', computeDiscount: 0 },
    target: { region: 'us-east-1', computeDiscount: 0 },
    vms: [
      {
        name: 'app',
        os,
        instance: 'Standard_D4s_v5',
        count: 2,
        hours: 730,
        diskType: 'premium_ssd',
        diskGb: 128,
        tInstance: 'm6i.xlarge',
        tCount: 2,
        tDiskType: 'gp3',
      },
    ],
  };
}
