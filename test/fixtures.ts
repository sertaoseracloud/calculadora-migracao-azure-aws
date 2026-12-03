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
      reserved: {
        '1yr': { linux: { Standard_D4s_v5: 0.1185 }, windows: { Standard_D4s_v5: 0.3025 } },
        sp1yr: { linux: { Standard_D4s_v5: 0.1317 }, windows: { Standard_D4s_v5: 0.3157 } },
      },
      disks: {
        premium_ssd: [
          { tier: 'P6', sizeGb: 64, monthly: 10 },
          { tier: 'P10', sizeGb: 128, monthly: 20 },
        ],
        standard_ssd: [{ tier: 'E10', sizeGb: 128, monthly: 9.6 }],
      },
      loadBalancer: 0.025,
      usage: {
        'objects.hot.storage': [
          { from: 0, price: 0.02 },
          { from: 1000, price: 0.01 },
        ],
        'objects.hot.write': [{ from: 0, price: 0.05 }],
        'objects.hot.read': [{ from: 0, price: 0.004 }],
        'files.hot.storage': [{ from: 0, price: 0.03 }],
        'appGateway.fixed': [{ from: 0, price: 0.2 }],
        'appGateway.unit': [{ from: 0, price: 0.008 }],
        egress: [
          { from: 0, price: 0 },
          { from: 100, price: 0.08 },
        ],
        'postgresql.instance.D4ds_v5': [{ from: 0, price: 0.356 }],
        'postgresql.reserved.1yr.D4ds_v5': [{ from: 0, price: 0.2137 }],
        'postgresql.reserved.3yr.D4ds_v5': [{ from: 0, price: 0.1425 }],
        'redis.reserved.1yr.P1': [{ from: 0, price: 0.3546 }],
        'postgresql.storage': [{ from: 0, price: 0.115 }],
        'postgresql.backup': [{ from: 0, price: 0.095 }],
        'redis.C3': [{ from: 0, price: 0.45 }],
        'docdb.node.M30': [{ from: 0, price: 0.28575 }],
        'docdb.node.M40': [{ from: 0, price: 0.5715 }],
        'docdb.storage': [{ from: 0, price: 0.115 }],
        'link.metered.1g': [{ from: 0, price: 436 }],
        'link.unlimited.1g': [{ from: 0, price: 5700 }],
        'link.metered.2g': [{ from: 0, price: 872 }],
        'link.egress': [{ from: 0, price: 0.025 }],
        'link.gateway.ErGw1AZ': [{ from: 0, price: 0.361 }],
        'backup.instance': [{ from: 0, price: 10 }],
        'backup.storage.lrs': [{ from: 0, price: 0.0224 }],
        'backup.storage.grs': [{ from: 0, price: 0.0448 }],
        'broker.unit': [{ from: 0, price: 0.9275 }],
        'kafka.unit': [{ from: 0, price: 1.027 }],
        'kafka.storage': [{ from: 0, price: 0.1 }],
        'sqlserver.gp.vcore': [{ from: 0, price: 0.15 }],
        'sqlserver.gp.license': [{ from: 0, price: 0.1 }],
        'sqlserver.gp.zone': [{ from: 0, price: 0.09 }],
        'sqlserver.gp.storage': [{ from: 0, price: 0.115 }],
        'sqlserver.gp.storageZone': [{ from: 0, price: 0.23 }],
        'sqlserver.backup': [{ from: 0, price: 0.1 }],
        'nosql.serverless': [{ from: 0, price: 0.25 }],
        'nosql.provisioned': [{ from: 0, price: 0.008 }],
        'nosql.storage': [{ from: 0, price: 0.25 }],
        'containers.vcpu': [{ from: 0, price: 0.0864 }],
        'containers.mem': [{ from: 0, price: 0.0108 }],
        'registry.standard': [{ from: 0, price: 0.6666 }],
        'registry.storage': [{ from: 0, price: 0.1 }],
        'functions.exec': [{ from: 0, price: 0.4 }],
        'functions.gbs': [{ from: 0, price: 0.000026 }],
        'appService.P1v3': [{ from: 0, price: 0.155 }],
        'queues.base': [{ from: 0, price: 0.013441 }],
        'queues.ops': [
          { from: 0, price: 0 },
          { from: 13, price: 0.8 },
          { from: 100, price: 0.5 },
        ],
        'events.ops': [{ from: 0, price: 0.6 }],
        'streaming.unit': [{ from: 0, price: 0.03 }],
        'streaming.ingress': [{ from: 0, price: 0.028 }],
        'api.consumption': [{ from: 0, price: 3.5 }],
        'api.standardv2.unit': [{ from: 0, price: 0.9589 }],
        'api.standardv2.calls': [
          { from: 0, price: 0 },
          { from: 50, price: 2.5 },
        ],
        'nat.hour': [{ from: 0, price: 0.045 }],
        'nat.gb': [{ from: 0, price: 0.045 }],
        'vpn.VpnGw1': [{ from: 0, price: 0.19 }],
        'vpn.s2s': [{ from: 0, price: 0.015 }],
        'firewall.hour': [{ from: 0, price: 1.25 }],
        'firewall.gb': [{ from: 0, price: 0.016 }],
        'dns.zone': [
          { from: 0, price: 0.5 },
          { from: 25, price: 0.1 },
        ],
        'dns.queries': [
          { from: 0, price: 0.4 },
          { from: 1000, price: 0.2 },
        ],
        'secrets.ops': [{ from: 0, price: 3 }],
        'cdn.base.standard': [{ from: 0, price: 35 }],
        'cdn.base.premium': [{ from: 0, price: 330 }],
        'cdn.egress.z1': [
          { from: 0, price: 0.0825 },
          { from: 10000, price: 0.065 },
        ],
        'cdn.egress.z3': [{ from: 0, price: 0.11 }],
        'cdn.origin.z1': [{ from: 0, price: 0.02 }],
        'cdn.origin.z3': [{ from: 0, price: 0.125 }],
        'cdn.requests.standard.z1': [{ from: 0, price: 0.9 }],
        'cdn.requests.premium.z1': [{ from: 0, price: 1.5 }],
        'cdn.requests.standard.z3': [{ from: 0, price: 2.2 }],
        'logs.ingest': [{ from: 0, price: 2.3 }],
        'logs.retention': [{ from: 0, price: 0.1 }],
        'warehouse.DW500c': [{ from: 0, price: 7.55 }],
        'warehouse.storage': [{ from: 0, price: 0.0224609375 }],
        'warehouse.serverless.tb': [{ from: 0, price: 5 }],
        'etl.copy': [{ from: 0, price: 0.25 }],
        'etl.dataflow': [{ from: 0, price: 0.27325 }],
        'etl.orchestration': [{ from: 0, price: 1 }],
      },
    },
  },
  aws: {
    'us-east-1': {
      tiers: { standard: 0.1, extended: 0.6 },
      instances: { 'm6i.xlarge': 0.192, 'm6i.2xlarge': 0.384, 'r6i.xlarge': 0.252 },
      instancesWindows: { 'm6i.xlarge': 0.376, 'm6i.2xlarge': 0.752, 'r6i.xlarge': 0.436 },
      reserved: {
        '1yr': { linux: { 'm6i.xlarge': 0.121 }, windows: { 'm6i.xlarge': 0.305 } },
        sp1yr: { linux: { 'm6i.xlarge': 0.14 }, windows: { 'm6i.xlarge': 0.324 } },
      },
      disks: { gp3: 0.08, gp2: 0.1 },
      loadBalancer: 0.0225,
      usage: {
        'objects.standard.storage': [{ from: 0, price: 0.023 }],
        'objects.standard.write': [{ from: 0, price: 0.05 }],
        'objects.standard.read': [{ from: 0, price: 0.004 }],
        'files.standard.storage': [{ from: 0, price: 0.3 }],
        'appGateway.fixed': [{ from: 0, price: 0.0225 }],
        'appGateway.unit': [{ from: 0, price: 0.008 }],
        egress: [{ from: 0, price: 0.09 }],
        'postgresql.instance.db.m6i.xlarge': [{ from: 0, price: 0.356 }],
        'postgresql.reserved.1yr.db.m6i.xlarge': [{ from: 0, price: 0.228 }],
        'postgresql.reserved.3yr.db.m6i.xlarge': [{ from: 0, price: 0.1825 }],
        'redis.reserved.1yr.cache.m6g.large': [{ from: 0, price: 0.102 }],
        'postgresql.storage': [{ from: 0, price: 0.115 }],
        'postgresql.backup': [{ from: 0, price: 0.095 }],
        'redis.cache.m6g.large': [{ from: 0, price: 0.149 }],
        'docdb.instance.db.r6g.large': [{ from: 0, price: 0.26315 }],
        'docdb.iopt.db.r6g.large': [{ from: 0, price: 0.2895 }],
        'docdb.iopt.db.r6g.xlarge': [{ from: 0, price: 0.5789 }],
        'docdb.storage': [{ from: 0, price: 0.1 }],
        'docdb.storage.iopt': [{ from: 0, price: 0.3 }],
        'docdb.io': [{ from: 0, price: 0.2 }],
        'link.hosted.1g': [{ from: 0, price: 0.33 }],
        'link.hosted.2g': [{ from: 0, price: 0.66 }],
        'link.dedicated.1g': [{ from: 0, price: 0.3 }],
        'link.dedicated.10g': [{ from: 0, price: 2.25 }],
        'link.egress': [{ from: 0, price: 0.02 }],
        'backup.snapshot': [{ from: 0, price: 0.05 }],
        'backup.snapshot.archive': [{ from: 0, price: 0.0125 }],
        'broker.single.mq.m7g.large': [{ from: 0, price: 0.2734 }],
        'broker.cluster.mq.m7g.large': [{ from: 0, price: 0.8201 }],
        'broker.cluster.mq.m7g.2xlarge': [{ from: 0, price: 3.2803 }],
        'broker.storage': [{ from: 0, price: 0.1 }],
        'kafka.broker.kafka.m7g.large': [{ from: 0, price: 0.204 }],
        'kafka.broker.kafka.m7g.2xlarge': [{ from: 0, price: 0.816 }],
        'kafka.storage': [{ from: 0, price: 0.1 }],
        'sns.publish': [{ from: 0, price: 0.5 }],
        'sns.http': [{ from: 0, price: 0.6 }],
        'sqlserver.standard.instance.db.m6i.xlarge': [{ from: 0, price: 1.224 }],
        'sqlserver.standard.multiAz.db.m6i.xlarge': [{ from: 0, price: 2.448 }],
        'sqlserver.storage': [{ from: 0, price: 0.115 }],
        'sqlserver.backup': [{ from: 0, price: 0.095 }],
        'nosql.read': [{ from: 0, price: 0.125 }],
        'nosql.write': [{ from: 0, price: 0.625 }],
        'nosql.rcu': [{ from: 0, price: 0.00013 }],
        'nosql.wcu': [{ from: 0, price: 0.00065 }],
        'nosql.storage': [{ from: 0, price: 0.25 }],
        'containers.vcpu': [{ from: 0, price: 0.04048 }],
        'containers.mem': [{ from: 0, price: 0.004445 }],
        'registry.storage': [{ from: 0, price: 0.1 }],
        'functions.exec': [{ from: 0, price: 0.2 }],
        'functions.gbs': [{ from: 0, price: 0.0000166667 }],
        'appRunner.vcpu': [{ from: 0, price: 0.064 }],
        'appRunner.mem': [{ from: 0, price: 0.007 }],
        'queues.ops': [
          { from: 0, price: 0.4 },
          { from: 100000, price: 0.3 },
        ],
        'events.ops': [{ from: 0, price: 1 }],
        'streaming.unit': [{ from: 0, price: 0.015 }],
        'streaming.ingress': [{ from: 0, price: 0.014 }],
        'api.rest': [
          { from: 0, price: 3.5 },
          { from: 333, price: 2.8 },
        ],
        'api.http': [
          { from: 0, price: 1 },
          { from: 300, price: 0.9 },
        ],
        'nat.hour': [{ from: 0, price: 0.045 }],
        'nat.gb': [{ from: 0, price: 0.045 }],
        'vpn.connection': [{ from: 0, price: 0.05 }],
        'firewall.hour': [{ from: 0, price: 0.395 }],
        'firewall.gb': [{ from: 0, price: 0.065 }],
        'dns.zone': [
          { from: 0, price: 0.5 },
          { from: 25, price: 0.1 },
        ],
        'dns.queries': [
          { from: 0, price: 0.4 },
          { from: 1000, price: 0.2 },
        ],
        'secrets.secret': [{ from: 0, price: 0.4 }],
        'secrets.ops': [{ from: 0, price: 5 }],
        'cdn.egress.us': [
          { from: 0, price: 0.085 },
          { from: 10240, price: 0.08 },
        ],
        'cdn.egress.sa': [{ from: 0, price: 0.11 }],
        'cdn.origin.us': [{ from: 0, price: 0.02 }],
        'cdn.origin.sa': [{ from: 0, price: 0.125 }],
        'cdn.requests.us': [{ from: 0, price: 1 }],
        'cdn.requests.sa': [{ from: 0, price: 2.2 }],
        'logs.ingest': [{ from: 0, price: 0.5 }],
        'logs.retention': [{ from: 0, price: 0.03 }],
        'warehouse.node.ra3.4xlarge': [{ from: 0, price: 3.26 }],
        'warehouse.storage': [{ from: 0, price: 0.024 }],
        'warehouse.serverless.rpu': [{ from: 0, price: 0.375 }],
        'etl.glue': [{ from: 0, price: 0.44 }],
        'etl.flex': [{ from: 0, price: 0.29 }],
      },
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
    source: { region: 'eastus', computeDiscount: 0 } as ComputeSide,
    target: { region: 'us-east-1', computeDiscount: 0 } as ComputeSide,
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

type Values = Record<string, string | number>;
type ComputeSide = { region: string; computeDiscount: number; pricing?: 'ondemand' | '1yr' | '3yr' | 'sp1yr' | 'sp3yr' };

export function sampleUsageResource() {
  return {
    name: 'Dados',
    service: 'storage' as const,
    from: 'azure' as const,
    to: 'aws' as const,
    source: { region: 'eastus' },
    target: { region: 'us-east-1' },
    items: [
      { kind: 'objects', name: 'blobs', values: { tier: 'hot', tTier: 'standard', gb: 2000, writesM: 1, readsM: 10 } as Values },
      { kind: 'files', name: 'share', values: { tier: 'hot', tTier: 'standard', gb: 100 } as Values },
    ],
  };
}

export function sampleNetworkResource() {
  return {
    name: 'Rede',
    service: 'network' as const,
    from: 'azure' as const,
    to: 'aws' as const,
    source: { region: 'eastus' },
    target: { region: 'us-east-1' },
    items: [
      { kind: 'appGateway', name: 'gw', values: { count: 1, hours: 730, units: 2, tUnits: 3 } as Values },
      { kind: 'egress', name: 'internet', values: { gb: 1100 } as Values },
    ],
  };
}

export function sampleDatabaseResource() {
  return {
    name: 'Banco',
    service: 'database' as const,
    from: 'azure' as const,
    to: 'aws' as const,
    source: { region: 'eastus' },
    target: { region: 'us-east-1' },
    items: [
      {
        kind: 'postgresql',
        name: 'app',
        values: { sku: 'D4ds_v5', tSku: 'db.m6i.xlarge', ha: 'zone', tHa: 'multi', count: 1, storageGb: 100, backupGb: 50 } as Values,
      },
      { kind: 'redis', name: 'sessoes', values: { sku: 'C3', tSku: 'cache.m6g.large', count: 1 } as Values },
    ],
  };
}

export function sampleSqlNoSqlResource() {
  return {
    name: 'Dados corporativos',
    service: 'database' as const,
    from: 'azure' as const,
    to: 'aws' as const,
    source: { region: 'eastus' },
    target: { region: 'us-east-1' },
    items: [
      {
        kind: 'sqlserver',
        name: 'erp',
        values: { sku: 'vc4', tSku: 'db.m6i.xlarge', edition: 'gp', tEdition: 'standard', ha: 'none', tHa: 'single', count: 1, storageGb: 100, backupGb: 0 } as Values,
      },
      {
        kind: 'nosql',
        name: 'eventos',
        values: { mode: 'serverless', tMode: 'ondemand', readsM: 100, writesM: 20, gb: 50, peak: 2 } as Values,
      },
    ],
  };
}

export function sampleContainersResource() {
  return {
    name: 'Apps',
    service: 'containers' as const,
    from: 'azure' as const,
    to: 'aws' as const,
    source: { region: 'eastus' },
    target: { region: 'us-east-1' },
    items: [
      { kind: 'containerApps', name: 'api', values: { vcpu: 1, memGb: 2, replicas: 2, hours: 730 } as Values },
      { kind: 'registry', name: 'imagens', values: { tier: 'standard', tTier: 'private', gb: 150 } as Values },
      { kind: 'functions', name: 'jobs', values: { invocationsM: 10, durationMs: 200, memoryMb: 2048 } as Values },
      { kind: 'appService', name: 'site', values: { plan: 'P1v3', tPlan: '2vcpu-6gb', count: 2, hours: 730 } as Values },
    ],
  };
}

export function sampleIntegrationResource() {
  return {
    name: 'Integração',
    service: 'integration' as const,
    from: 'azure' as const,
    to: 'aws' as const,
    source: { region: 'eastus' },
    target: { region: 'us-east-1' },
    items: [
      { kind: 'queues', name: 'pedidos', values: { opsM: 50, namespaces: 1 } as Values },
      { kind: 'events', name: 'notificacoes', values: { eventsM: 20 } as Values },
      { kind: 'streaming', name: 'telemetria', values: { units: 2, tUnits: 2, eventsM: 500 } as Values },
      { kind: 'apiGateway', name: 'api', values: { tier: 'consumption', tTier: 'rest', callsM: 30, units: 1 } as Values },
    ],
  };
}

export function sampleOperationsResource() {
  return {
    name: 'Rede e operação',
    service: 'operations' as const,
    from: 'azure' as const,
    to: 'aws' as const,
    source: { region: 'eastus' },
    target: { region: 'us-east-1' },
    items: [
      { kind: 'nat', name: 'saida', values: { count: 2, gb: 1000 } as Values },
      { kind: 'vpn', name: 'matriz', values: { sku: 'VpnGw1', tSku: 'ipsec', connections: 2 } as Values },
      { kind: 'firewall', name: 'borda', values: { count: 1, zones: 2, gb: 2000 } as Values },
      { kind: 'dns', name: 'dominios', values: { zones: 30, queriesM: 100 } as Values },
      { kind: 'secrets', name: 'cofre', values: { secrets: 50, opsM: 1 } as Values },
      { kind: 'logs', name: 'apps', values: { gb: 200, retentionMonths: 3 } as Values },
    ],
  };
}

export function sampleAnalyticsResource() {
  return {
    name: 'Analytics',
    service: 'analytics' as const,
    from: 'azure' as const,
    to: 'aws' as const,
    source: { region: 'eastus' },
    target: { region: 'us-east-1' },
    items: [
      { kind: 'warehouse', name: 'dw', values: { sku: 'DW500c', tSku: 'ra3.4xlarge-4', hours: 730, storageGb: 2048 } as Values },
      { kind: 'etl', name: 'cargas', values: { mode: 'dataflow', tMode: 'glue', runs: 300, minutes: 15, units: 8, tUnits: 2, activities: 3 } as Values },
    ],
  };
}
