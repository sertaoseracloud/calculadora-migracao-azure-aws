import type { Catalog, DbSkuDef, DiskDef, InstanceDef, OptionDef, Provider, UsageFieldDef } from './catalog.types.js';

/**
 * Especificações e equivalências (SEM preços — eles vêm das APIs oficiais, ver PricingModule).
 * Para adicionar um serviço, inclua uma chave em `services` e ensine os clients de preço a buscá-lo.
 */

const AZURE_INSTANCES: InstanceDef[] = [
  { id: 'Standard_B2s', vcpu: 2, mem: 4, cat: 'burstable', arch: 'x86' },
  { id: 'Standard_B4ms', vcpu: 4, mem: 16, cat: 'burstable', arch: 'x86' },
  { id: 'Standard_D2s_v5', vcpu: 2, mem: 8, cat: 'general', arch: 'x86' },
  { id: 'Standard_D4s_v5', vcpu: 4, mem: 16, cat: 'general', arch: 'x86' },
  { id: 'Standard_D8s_v5', vcpu: 8, mem: 32, cat: 'general', arch: 'x86' },
  { id: 'Standard_D16s_v5', vcpu: 16, mem: 64, cat: 'general', arch: 'x86' },
  { id: 'Standard_D32s_v5', vcpu: 32, mem: 128, cat: 'general', arch: 'x86' },
  { id: 'Standard_D4ps_v5', vcpu: 4, mem: 16, cat: 'general', arch: 'arm' },
  { id: 'Standard_D8ps_v5', vcpu: 8, mem: 32, cat: 'general', arch: 'arm' },
  { id: 'Standard_E2s_v5', vcpu: 2, mem: 16, cat: 'memory', arch: 'x86' },
  { id: 'Standard_E4s_v5', vcpu: 4, mem: 32, cat: 'memory', arch: 'x86' },
  { id: 'Standard_E8s_v5', vcpu: 8, mem: 64, cat: 'memory', arch: 'x86' },
  { id: 'Standard_E16s_v5', vcpu: 16, mem: 128, cat: 'memory', arch: 'x86' },
  { id: 'Standard_F2s_v2', vcpu: 2, mem: 4, cat: 'compute', arch: 'x86' },
  { id: 'Standard_F4s_v2', vcpu: 4, mem: 8, cat: 'compute', arch: 'x86' },
  { id: 'Standard_F8s_v2', vcpu: 8, mem: 16, cat: 'compute', arch: 'x86' },
  { id: 'Standard_F16s_v2', vcpu: 16, mem: 32, cat: 'compute', arch: 'x86' },
];

// Discos Azure são cobrados por faixa de tamanho (P10, E10...), não por GB.
const AZURE_DISKS: DiskDef[] = [
  { id: 'premium_ssd', name: 'Premium SSD (Managed Disk)', prefix: 'P', product: 'Premium SSD Managed Disks', map: 'gp3' },
  { id: 'standard_ssd', name: 'Standard SSD (Managed Disk)', prefix: 'E', product: 'Standard SSD Managed Disks', map: 'gp3' },
];

const AWS_INSTANCES: InstanceDef[] = [
  { id: 't3.medium', vcpu: 2, mem: 4, cat: 'burstable', arch: 'x86' },
  { id: 't3.xlarge', vcpu: 4, mem: 16, cat: 'burstable', arch: 'x86' },
  { id: 'm6i.large', vcpu: 2, mem: 8, cat: 'general', arch: 'x86' },
  { id: 'm6i.xlarge', vcpu: 4, mem: 16, cat: 'general', arch: 'x86' },
  { id: 'm6i.2xlarge', vcpu: 8, mem: 32, cat: 'general', arch: 'x86' },
  { id: 'm6i.4xlarge', vcpu: 16, mem: 64, cat: 'general', arch: 'x86' },
  { id: 'm6i.8xlarge', vcpu: 32, mem: 128, cat: 'general', arch: 'x86' },
  { id: 'm6g.xlarge', vcpu: 4, mem: 16, cat: 'general', arch: 'arm' },
  { id: 'm6g.2xlarge', vcpu: 8, mem: 32, cat: 'general', arch: 'arm' },
  { id: 'r6i.large', vcpu: 2, mem: 16, cat: 'memory', arch: 'x86' },
  { id: 'r6i.xlarge', vcpu: 4, mem: 32, cat: 'memory', arch: 'x86' },
  { id: 'r6i.2xlarge', vcpu: 8, mem: 64, cat: 'memory', arch: 'x86' },
  { id: 'r6i.4xlarge', vcpu: 16, mem: 128, cat: 'memory', arch: 'x86' },
  { id: 'c6i.large', vcpu: 2, mem: 4, cat: 'compute', arch: 'x86' },
  { id: 'c6i.xlarge', vcpu: 4, mem: 8, cat: 'compute', arch: 'x86' },
  { id: 'c6i.2xlarge', vcpu: 8, mem: 16, cat: 'compute', arch: 'x86' },
  { id: 'c6i.4xlarge', vcpu: 16, mem: 32, cat: 'compute', arch: 'x86' },
];

const AWS_DISKS: DiskDef[] = [
  { id: 'gp3', name: 'EBS gp3', map: 'premium_ssd' },
  { id: 'gp2', name: 'EBS gp2', map: 'premium_ssd' },
];

const asOptions = (disks: DiskDef[]): OptionDef[] => disks.map((d) => ({ id: d.id, name: d.name }));
const DISK_MAP = Object.fromEntries([...AZURE_DISKS, ...AWS_DISKS].map((d) => [d.id, d.map]));

// Bancos gerenciados (PostgreSQL / MySQL): Flexible Server ⇄ RDS, mesma vCPU e memória.
// Azure B* têm preço por instância; D/E por vCore (multiplicado por vcpu na coleta).
export const AZURE_DB_SKUS: DbSkuDef[] = [
  { id: 'B1ms', name: 'Burstable B1ms (1 vCore, 2 GB)', vcpu: 1, mem: 2, family: 'B', map: 'db.t3.small' },
  { id: 'B2s', name: 'Burstable B2s (2 vCores, 4 GB)', vcpu: 2, mem: 4, family: 'B', map: 'db.t3.medium' },
  { id: 'B2ms', name: 'Burstable B2ms (2 vCores, 8 GB)', vcpu: 2, mem: 8, family: 'B', map: 'db.t3.large' },
  { id: 'D2ds_v5', name: 'General Purpose D2ds_v5 (2 vCores, 8 GB)', vcpu: 2, mem: 8, family: 'D', map: 'db.m6i.large' },
  { id: 'D4ds_v5', name: 'General Purpose D4ds_v5 (4 vCores, 16 GB)', vcpu: 4, mem: 16, family: 'D', map: 'db.m6i.xlarge' },
  { id: 'D8ds_v5', name: 'General Purpose D8ds_v5 (8 vCores, 32 GB)', vcpu: 8, mem: 32, family: 'D', map: 'db.m6i.2xlarge' },
  { id: 'D16ds_v5', name: 'General Purpose D16ds_v5 (16 vCores, 64 GB)', vcpu: 16, mem: 64, family: 'D', map: 'db.m6i.4xlarge' },
  { id: 'E2ds_v5', name: 'Memory Optimized E2ds_v5 (2 vCores, 16 GB)', vcpu: 2, mem: 16, family: 'E', map: 'db.r6i.large' },
  { id: 'E4ds_v5', name: 'Memory Optimized E4ds_v5 (4 vCores, 32 GB)', vcpu: 4, mem: 32, family: 'E', map: 'db.r6i.xlarge' },
  { id: 'E8ds_v5', name: 'Memory Optimized E8ds_v5 (8 vCores, 64 GB)', vcpu: 8, mem: 64, family: 'E', map: 'db.r6i.2xlarge' },
  { id: 'E16ds_v5', name: 'Memory Optimized E16ds_v5 (16 vCores, 128 GB)', vcpu: 16, mem: 128, family: 'E', map: 'db.r6i.4xlarge' },
];

export const AWS_DB_SKUS: DbSkuDef[] = [
  { id: 'db.t3.small', name: 'db.t3.small (2 vCPU, 2 GB)', vcpu: 2, mem: 2, map: 'B1ms' },
  { id: 'db.t3.medium', name: 'db.t3.medium (2 vCPU, 4 GB)', vcpu: 2, mem: 4, map: 'B2s' },
  { id: 'db.t3.large', name: 'db.t3.large (2 vCPU, 8 GB)', vcpu: 2, mem: 8, map: 'B2ms' },
  { id: 'db.m6i.large', name: 'db.m6i.large (2 vCPU, 8 GB)', vcpu: 2, mem: 8, map: 'D2ds_v5' },
  { id: 'db.m6i.xlarge', name: 'db.m6i.xlarge (4 vCPU, 16 GB)', vcpu: 4, mem: 16, map: 'D4ds_v5' },
  { id: 'db.m6i.2xlarge', name: 'db.m6i.2xlarge (8 vCPU, 32 GB)', vcpu: 8, mem: 32, map: 'D8ds_v5' },
  { id: 'db.m6i.4xlarge', name: 'db.m6i.4xlarge (16 vCPU, 64 GB)', vcpu: 16, mem: 64, map: 'D16ds_v5' },
  { id: 'db.r6i.large', name: 'db.r6i.large (2 vCPU, 16 GB)', vcpu: 2, mem: 16, map: 'E2ds_v5' },
  { id: 'db.r6i.xlarge', name: 'db.r6i.xlarge (4 vCPU, 32 GB)', vcpu: 4, mem: 32, map: 'E4ds_v5' },
  { id: 'db.r6i.2xlarge', name: 'db.r6i.2xlarge (8 vCPU, 64 GB)', vcpu: 8, mem: 64, map: 'E8ds_v5' },
  { id: 'db.r6i.4xlarge', name: 'db.r6i.4xlarge (16 vCPU, 128 GB)', vcpu: 16, mem: 128, map: 'E16ds_v5' },
];

// Cache: Azure Cache for Redis Standard/Premium (preço por cache, já com a réplica) ⇄ ElastiCache Redis (por nó).
// Equivalência pela memória: o menor nó AWS com memória ≥ à do cache Azure.
export const AZURE_REDIS_SKUS: DbSkuDef[] = [
  { id: 'C0', name: 'Standard C0 (250 MB)', vcpu: 0, mem: 0.25, map: 'cache.t4g.micro' },
  { id: 'C1', name: 'Standard C1 (1 GB)', vcpu: 0, mem: 1, map: 'cache.t4g.small' },
  { id: 'C2', name: 'Standard C2 (2,5 GB)', vcpu: 0, mem: 2.5, map: 'cache.t4g.medium' },
  { id: 'C3', name: 'Standard C3 (6 GB)', vcpu: 0, mem: 6, map: 'cache.m6g.large' },
  { id: 'C4', name: 'Standard C4 (13 GB)', vcpu: 0, mem: 13, map: 'cache.r6g.large' },
  { id: 'C5', name: 'Standard C5 (26 GB)', vcpu: 0, mem: 26, map: 'cache.r6g.xlarge' },
  { id: 'C6', name: 'Standard C6 (53 GB)', vcpu: 0, mem: 53, map: 'cache.r6g.4xlarge' },
  { id: 'P1', name: 'Premium P1 (6 GB)', vcpu: 0, mem: 6, map: 'cache.m6g.large' },
  { id: 'P2', name: 'Premium P2 (13 GB)', vcpu: 0, mem: 13, map: 'cache.r6g.large' },
  { id: 'P3', name: 'Premium P3 (26 GB)', vcpu: 0, mem: 26, map: 'cache.r6g.xlarge' },
  { id: 'P4', name: 'Premium P4 (53 GB)', vcpu: 0, mem: 53, map: 'cache.r6g.4xlarge' },
];

export const AWS_REDIS_SKUS: DbSkuDef[] = [
  { id: 'cache.t4g.micro', name: 'cache.t4g.micro (0,5 GB)', vcpu: 2, mem: 0.5, map: 'C0' },
  { id: 'cache.t4g.small', name: 'cache.t4g.small (1,37 GB)', vcpu: 2, mem: 1.37, map: 'C1' },
  { id: 'cache.t4g.medium', name: 'cache.t4g.medium (3,09 GB)', vcpu: 2, mem: 3.09, map: 'C2' },
  { id: 'cache.m6g.large', name: 'cache.m6g.large (6,38 GB)', vcpu: 2, mem: 6.38, map: 'C3' },
  { id: 'cache.r6g.large', name: 'cache.r6g.large (13,07 GB)', vcpu: 2, mem: 13.07, map: 'C4' },
  { id: 'cache.r6g.xlarge', name: 'cache.r6g.xlarge (26,32 GB)', vcpu: 4, mem: 26.32, map: 'C5' },
  { id: 'cache.r6g.2xlarge', name: 'cache.r6g.2xlarge (52,82 GB)', vcpu: 8, mem: 52.82, map: 'C6' },
  { id: 'cache.r6g.4xlarge', name: 'cache.r6g.4xlarge (105,81 GB)', vcpu: 16, mem: 105.81, map: 'C6' },
];

// MongoDB compatível: Azure DocumentDB (antigo Cosmos DB for MongoDB vCore, tier por shard) ⇄ Amazon DocumentDB
// (instância). Equivalência por vCPU; o DocumentDB não tem instância de uso geral, só a família r (memória).
export const AZURE_DOCDB_TIERS: DbSkuDef[] = [
  { id: 'M10', name: 'M10 (1 vCore burstable, 2 GB)', vcpu: 1, mem: 2, map: 'db.t4g.medium' },
  { id: 'M20', name: 'M20 (2 vCores burstable, 4 GB)', vcpu: 2, mem: 4, map: 'db.t4g.medium' },
  { id: 'M25', name: 'M25 (2 vCores burstable, 8 GB)', vcpu: 2, mem: 8, map: 'db.r6g.large' },
  { id: 'M30', name: 'M30 (2 vCores, 8 GB)', vcpu: 2, mem: 8, map: 'db.r6g.large' },
  { id: 'M40', name: 'M40 (4 vCores, 16 GB)', vcpu: 4, mem: 16, map: 'db.r6g.xlarge' },
  { id: 'M50', name: 'M50 (8 vCores, 32 GB)', vcpu: 8, mem: 32, map: 'db.r6g.2xlarge' },
  { id: 'M60', name: 'M60 (16 vCores, 64 GB)', vcpu: 16, mem: 64, map: 'db.r6g.4xlarge' },
  { id: 'M80', name: 'M80 (32 vCores, 128 GB)', vcpu: 32, mem: 128, map: 'db.r6g.8xlarge' },
  { id: 'M200', name: 'M200 (64 vCores, 256 GB)', vcpu: 64, mem: 256, map: 'db.r6g.16xlarge' },
];

/** Medidor da Retail Prices API (skuName) de cada tier: burstable pelo tamanho de VM, os demais pelo "Worker Node". */
export const AZURE_DOCDB_METERS: Record<string, string> = {
  M10: 'B1MS',
  M20: 'B2S',
  M25: 'B2MS',
  M30: 'Worker Node 2 vCore',
  M40: 'Worker Node 4 vCore',
  M50: 'Worker Node 8 vCore',
  M60: 'Worker Node 16 vCore',
  M80: 'Worker Node 32 vCore',
  M200: 'Worker Node 64 vCore',
};

export const AWS_DOCDB_SKUS: DbSkuDef[] = [
  { id: 'db.t4g.medium', name: 'db.t4g.medium (2 vCPU, 4 GB)', vcpu: 2, mem: 4, map: 'M20' },
  { id: 'db.r6g.large', name: 'db.r6g.large (2 vCPU, 16 GB)', vcpu: 2, mem: 16, map: 'M30' },
  { id: 'db.r6g.xlarge', name: 'db.r6g.xlarge (4 vCPU, 32 GB)', vcpu: 4, mem: 32, map: 'M40' },
  { id: 'db.r6g.2xlarge', name: 'db.r6g.2xlarge (8 vCPU, 64 GB)', vcpu: 8, mem: 64, map: 'M50' },
  { id: 'db.r6g.4xlarge', name: 'db.r6g.4xlarge (16 vCPU, 128 GB)', vcpu: 16, mem: 128, map: 'M60' },
  { id: 'db.r6g.8xlarge', name: 'db.r6g.8xlarge (32 vCPU, 256 GB)', vcpu: 32, mem: 256, map: 'M80' },
  { id: 'db.r6g.16xlarge', name: 'db.r6g.16xlarge (64 vCPU, 512 GB)', vcpu: 64, mem: 512, map: 'M200' },
];

// SQL Server: Azure SQL Database (vCore, Gen5, licença incluída) ⇄ RDS for SQL Server (licença incluída).
// Equivalência por vCPU, que é o que a licença do SQL Server conta.
export const AZURE_SQL_SKUS: DbSkuDef[] = [
  { id: 'vc2', name: '2 vCores (Gen5)', vcpu: 2, mem: 10.2, map: 'db.m6i.large' },
  { id: 'vc4', name: '4 vCores (Gen5)', vcpu: 4, mem: 20.4, map: 'db.m6i.xlarge' },
  { id: 'vc8', name: '8 vCores (Gen5)', vcpu: 8, mem: 40.8, map: 'db.m6i.2xlarge' },
  { id: 'vc16', name: '16 vCores (Gen5)', vcpu: 16, mem: 81.6, map: 'db.m6i.4xlarge' },
];

export const AWS_SQL_SKUS: DbSkuDef[] = [
  { id: 'db.m6i.large', name: 'db.m6i.large (2 vCPU, 8 GB)', vcpu: 2, mem: 8, map: 'vc2' },
  { id: 'db.m6i.xlarge', name: 'db.m6i.xlarge (4 vCPU, 16 GB)', vcpu: 4, mem: 16, map: 'vc4' },
  { id: 'db.m6i.2xlarge', name: 'db.m6i.2xlarge (8 vCPU, 32 GB)', vcpu: 8, mem: 32, map: 'vc8' },
  { id: 'db.m6i.4xlarge', name: 'db.m6i.4xlarge (16 vCPU, 64 GB)', vcpu: 16, mem: 64, map: 'vc16' },
  { id: 'db.r6i.large', name: 'db.r6i.large (2 vCPU, 16 GB)', vcpu: 2, mem: 16, map: 'vc2' },
  { id: 'db.r6i.xlarge', name: 'db.r6i.xlarge (4 vCPU, 32 GB)', vcpu: 4, mem: 32, map: 'vc4' },
  { id: 'db.r6i.2xlarge', name: 'db.r6i.2xlarge (8 vCPU, 64 GB)', vcpu: 8, mem: 64, map: 'vc8' },
  { id: 'db.r6i.4xlarge', name: 'db.r6i.4xlarge (16 vCPU, 128 GB)', vcpu: 16, mem: 128, map: 'vc16' },
];

/** Edições: General Purpose ⇄ Standard, Business Critical ⇄ Enterprise. */
export const SQL_EDITIONS: Record<Provider, OptionDef[]> = {
  azure: [
    { id: 'gp', name: 'General Purpose' },
    { id: 'bc', name: 'Business Critical' },
  ],
  aws: [
    { id: 'standard', name: 'Standard Edition' },
    { id: 'enterprise', name: 'Enterprise Edition' },
  ],
};

/**
 * NoSQL: Cosmos DB (API NoSQL) ⇄ DynamoDB, pelo volume de operações.
 * Itens de até 1 KB: leitura = 1 RU (Cosmos) / 0,5 RRU ou RCU (DynamoDB, leitura eventual);
 * escrita = 5 RU (Cosmos, indexação padrão) / 1 WRU ou WCU (DynamoDB).
 */
export const NOSQL_UNITS = { cosmosReadRu: 1, cosmosWriteRu: 5, dynamoRead: 0.5, dynamoWrite: 1, cosmosMinRu: 400 } as const;

// Containers e serverless (Fase 3)

/** Container Registry: GB incluídos em cada camada (o excedente é cobrado por GB-mês). */
export const ACR_INCLUDED_GB: Record<string, number> = { basic: 10, standard: 100, premium: 500 };

/** VPN Gateway VpnGw1–3: conexões site-to-site incluídas no preço do gateway. */
export const VPN_INCLUDED_S2S = 10;

/**
 * CDN: o preço depende de onde o conteúdo é entregue, não da região do recurso.
 * Azure Front Door Standard/Premium cobra por zona (1: América do Norte, Europa, Oriente Médio e África;
 * 2: Ásia-Pacífico e Japão; 3: América do Sul; 4: Austrália e Nova Zelândia; 5: Índia);
 * CloudFront cobra por região de preço (US, EU, SA, JP, AP, AU, IN, ME).
 */
// Mensageria gerenciada: Service Bus Premium (unidades de mensageria) ⇄ Amazon MQ for RabbitMQ (instância do broker).
// Kafka: Event Hubs Premium (unidades de processamento) ⇄ MSK provisionado (3 brokers, um por zona).
// Não há equivalência oficial de capacidade; o par padrão dobra a instância a cada dobra de unidades.
export const BROKER_UNITS: DbSkuDef[] = [
  { id: 'mu1', name: '1 unidade de mensageria', vcpu: 1, mem: 0, map: 'mq.m7g.large' },
  { id: 'mu2', name: '2 unidades de mensageria', vcpu: 2, mem: 0, map: 'mq.m7g.xlarge' },
  { id: 'mu4', name: '4 unidades de mensageria', vcpu: 4, mem: 0, map: 'mq.m7g.2xlarge' },
  { id: 'mu8', name: '8 unidades de mensageria', vcpu: 8, mem: 0, map: 'mq.m7g.4xlarge' },
  { id: 'mu16', name: '16 unidades de mensageria', vcpu: 16, mem: 0, map: 'mq.m7g.8xlarge' },
];
export const MQ_BROKERS: (DbSkuDef & { usage: string })[] = [
  { id: 'mq.m7g.medium', name: 'mq.m7g.medium (1 vCPU, 4 GB)', vcpu: 1, mem: 4, map: 'mu1', usage: 'mq.m7g.medium' },
  { id: 'mq.m7g.large', name: 'mq.m7g.large (2 vCPU, 8 GB)', vcpu: 2, mem: 8, map: 'mu1', usage: 'mq.m7g.large' },
  { id: 'mq.m7g.xlarge', name: 'mq.m7g.xlarge (4 vCPU, 16 GB)', vcpu: 4, mem: 16, map: 'mu2', usage: 'mq.m7g.xlarge' },
  { id: 'mq.m7g.2xlarge', name: 'mq.m7g.2xlarge (8 vCPU, 32 GB)', vcpu: 8, mem: 32, map: 'mu4', usage: 'mq.m7g.2xl' },
  { id: 'mq.m7g.4xlarge', name: 'mq.m7g.4xlarge (16 vCPU, 64 GB)', vcpu: 16, mem: 64, map: 'mu8', usage: 'mq.m7g.4xl' },
  { id: 'mq.m7g.8xlarge', name: 'mq.m7g.8xlarge (32 vCPU, 128 GB)', vcpu: 32, mem: 128, map: 'mu16', usage: 'mq.m7g.8xl' },
];
export const KAFKA_PUS: DbSkuDef[] = [
  { id: 'pu1', name: '1 unidade de processamento', vcpu: 1, mem: 0, map: 'kafka.m7g.large' },
  { id: 'pu2', name: '2 unidades de processamento', vcpu: 2, mem: 0, map: 'kafka.m7g.xlarge' },
  { id: 'pu4', name: '4 unidades de processamento', vcpu: 4, mem: 0, map: 'kafka.m7g.2xlarge' },
  { id: 'pu8', name: '8 unidades de processamento', vcpu: 8, mem: 0, map: 'kafka.m7g.4xlarge' },
  { id: 'pu16', name: '16 unidades de processamento', vcpu: 16, mem: 0, map: 'kafka.m7g.8xlarge' },
];
export const MSK_BROKERS: DbSkuDef[] = [
  { id: 'kafka.m7g.large', name: '3 × kafka.m7g.large (2 vCPU, 8 GB)', vcpu: 2, mem: 8, map: 'pu1' },
  { id: 'kafka.m7g.xlarge', name: '3 × kafka.m7g.xlarge (4 vCPU, 16 GB)', vcpu: 4, mem: 16, map: 'pu2' },
  { id: 'kafka.m7g.2xlarge', name: '3 × kafka.m7g.2xlarge (8 vCPU, 32 GB)', vcpu: 8, mem: 32, map: 'pu4' },
  { id: 'kafka.m7g.4xlarge', name: '3 × kafka.m7g.4xlarge (16 vCPU, 64 GB)', vcpu: 16, mem: 64, map: 'pu8' },
  { id: 'kafka.m7g.8xlarge', name: '3 × kafka.m7g.8xlarge (32 vCPU, 128 GB)', vcpu: 32, mem: 128, map: 'pu16' },
];
/** Brokers por cluster MSK (um por zona de disponibilidade) e fator de replicação dos dados retidos. */
export const MSK_BROKERS_PER_CLUSTER = 3;
/** Armazenamento incluído por unidade de processamento do Event Hubs Premium (GB). */
export const KAFKA_INCLUDED_GB_PER_PU = 1024;

// Link dedicado: ExpressRoute (circuito Standard por velocidade, preço pela zona do local de peering) ⇄ Direct Connect
// (porta hospedada ou dedicada por hora + saída de dados por GB). Supõe o peering na mesma geografia da região.
export const LINK_SPEEDS: { id: string; name: string; azure: string; aws: string; mbps: number }[] = [
  { id: '50m', name: '50 Mbps', azure: '50 Mbps', aws: '50M', mbps: 50 },
  { id: '100m', name: '100 Mbps', azure: '100 Mbps', aws: '100M', mbps: 100 },
  { id: '200m', name: '200 Mbps', azure: '200 Mbps', aws: '200M', mbps: 200 },
  { id: '500m', name: '500 Mbps', azure: '500 Mbps', aws: '500M', mbps: 500 },
  { id: '1g', name: '1 Gbps', azure: '1 Gbps', aws: '1G', mbps: 1000 },
  { id: '2g', name: '2 Gbps', azure: '2 Gbps', aws: '2G', mbps: 2000 },
  { id: '5g', name: '5 Gbps', azure: '5 Gbps', aws: '5G', mbps: 5000 },
  { id: '10g', name: '10 Gbps', azure: '10 Gbps', aws: '10G', mbps: 10000 },
];
/** Portas dedicadas do Direct Connect (a menor que comporta a velocidade escolhida). */
export const LINK_DEDICATED_PORTS: { id: string; aws: string; mbps: number }[] = [
  { id: '1g', aws: '1G', mbps: 1000 },
  { id: '10g', aws: '10G', mbps: 10000 },
];
/** Zona de preço do ExpressRoute dos locais de peering de cada região (Zona 1: América do Norte e Europa; 2: Ásia-Pacífico; 3: Brasil). */
export const ER_ZONE: Record<string, number> = {
  eastus: 1,
  eastus2: 1,
  westus2: 1,
  canadacentral: 1,
  westeurope: 1,
  uksouth: 1,
  germanywestcentral: 1,
  brazilsouth: 3,
  centralindia: 2,
  southeastasia: 2,
  japaneast: 2,
  australiaeast: 2,
};
export const ER_GATEWAYS = ['ErGw1AZ', 'ErGw2AZ', 'ErGw3AZ'];

export const CDN_GEOS: { id: string; name: string; azure: string; aws: string }[] = [
  { id: 'na', name: 'América do Norte', azure: 'z1', aws: 'us' },
  { id: 'eu', name: 'Europa', azure: 'z1', aws: 'eu' },
  { id: 'sa', name: 'América do Sul', azure: 'z3', aws: 'sa' },
  { id: 'asia', name: 'Ásia-Pacífico', azure: 'z2', aws: 'ap' },
  { id: 'japan', name: 'Japão', azure: 'z2', aws: 'jp' },
  { id: 'oceania', name: 'Austrália e Nova Zelândia', azure: 'z4', aws: 'au' },
  { id: 'india', name: 'Índia', azure: 'z5', aws: 'in' },
  { id: 'mea', name: 'Oriente Médio e África', azure: 'z1', aws: 'me' },
];
export const CDN_AZURE_ZONES = ['z1', 'z2', 'z3', 'z4', 'z5'];
export const CDN_AWS_GEOS = ['us', 'eu', 'sa', 'jp', 'ap', 'au', 'in', 'me'];

/** Azure Functions Flex Consumption: tamanhos de memória de instância (MB). */
export const FLEX_MEMORY_MB = [512, 2048, 4096] as const;

/** App Service (Linux) ⇄ App Runner: vCPU e memória de cada plano / configuração. */
export const APP_SERVICE_PLANS: DbSkuDef[] = [
  { id: 'B1', name: 'Basic B1 (1 vCPU, 1,75 GB)', vcpu: 1, mem: 1.75, map: '1vcpu-2gb' },
  { id: 'B2', name: 'Basic B2 (2 vCPU, 3,5 GB)', vcpu: 2, mem: 3.5, map: '2vcpu-4gb' },
  { id: 'B3', name: 'Basic B3 (4 vCPU, 7 GB)', vcpu: 4, mem: 7, map: '4vcpu-8gb' },
  { id: 'S1', name: 'Standard S1 (1 vCPU, 1,75 GB)', vcpu: 1, mem: 1.75, map: '1vcpu-2gb' },
  { id: 'S2', name: 'Standard S2 (2 vCPU, 3,5 GB)', vcpu: 2, mem: 3.5, map: '2vcpu-4gb' },
  { id: 'S3', name: 'Standard S3 (4 vCPU, 7 GB)', vcpu: 4, mem: 7, map: '4vcpu-8gb' },
  { id: 'P0v3', name: 'Premium P0v3 (1 vCPU, 4 GB)', vcpu: 1, mem: 4, map: '1vcpu-4gb' },
  { id: 'P1v3', name: 'Premium P1v3 (2 vCPU, 8 GB)', vcpu: 2, mem: 8, map: '2vcpu-6gb' },
  { id: 'P2v3', name: 'Premium P2v3 (4 vCPU, 16 GB)', vcpu: 4, mem: 16, map: '4vcpu-12gb' },
];

export const APP_RUNNER_CONFIGS: DbSkuDef[] = [
  { id: '1vcpu-2gb', name: '1 vCPU, 2 GB', vcpu: 1, mem: 2, map: 'B1' },
  { id: '1vcpu-4gb', name: '1 vCPU, 4 GB', vcpu: 1, mem: 4, map: 'P0v3' },
  { id: '2vcpu-4gb', name: '2 vCPU, 4 GB', vcpu: 2, mem: 4, map: 'P1v3' },
  { id: '2vcpu-6gb', name: '2 vCPU, 6 GB', vcpu: 2, mem: 6, map: 'P1v3' },
  { id: '4vcpu-8gb', name: '4 vCPU, 8 GB', vcpu: 4, mem: 8, map: 'P2v3' },
  { id: '4vcpu-12gb', name: '4 vCPU, 12 GB', vcpu: 4, mem: 12, map: 'P2v3' },
];

// Dados e analytics (Fase 6)

/**
 * Synapse dedicated SQL pool ⇄ Redshift RA3 provisionado. Não há equivalência oficial entre DWU e nós;
 * o par é escolhido pela memória total (DW100c = 60 GB; o cluster AWS com memória ≥).
 */
export const SYNAPSE_DWU: DbSkuDef[] = [
  { id: 'DW100c', name: 'DW100c (60 GB)', vcpu: 0, mem: 60, map: 'ra3.xlplus-2' },
  { id: 'DW200c', name: 'DW200c (120 GB)', vcpu: 0, mem: 120, map: 'ra3.xlplus-4' },
  { id: 'DW300c', name: 'DW300c (180 GB)', vcpu: 0, mem: 180, map: 'ra3.4xlarge-2' },
  { id: 'DW400c', name: 'DW400c (240 GB)', vcpu: 0, mem: 240, map: 'ra3.4xlarge-3' },
  { id: 'DW500c', name: 'DW500c (300 GB)', vcpu: 0, mem: 300, map: 'ra3.4xlarge-4' },
  { id: 'DW1000c', name: 'DW1000c (600 GB)', vcpu: 0, mem: 600, map: 'ra3.16xlarge-2' },
  { id: 'DW1500c', name: 'DW1500c (900 GB)', vcpu: 0, mem: 900, map: 'ra3.16xlarge-3' },
  { id: 'DW2000c', name: 'DW2000c (1.200 GB)', vcpu: 0, mem: 1200, map: 'ra3.16xlarge-4' },
];

/** Cluster Redshift: id = `{tipo de nó}-{nós}`. */
export interface RedshiftConfig extends DbSkuDef {
  node: string;
  nodes: number;
}

const redshift = (node: string, nodes: number, nodeMem: number, map: string): RedshiftConfig => ({
  id: `${node}-${nodes}`,
  name: `${nodes} × ${node} (${nodes * nodeMem} GB)`,
  node,
  nodes,
  vcpu: 0,
  mem: nodes * nodeMem,
  map,
});

export const REDSHIFT_CONFIGS: RedshiftConfig[] = [
  redshift('ra3.large', 2, 16, 'DW100c'),
  redshift('ra3.xlplus', 2, 32, 'DW100c'),
  redshift('ra3.xlplus', 4, 32, 'DW200c'),
  redshift('ra3.4xlarge', 2, 96, 'DW300c'),
  redshift('ra3.4xlarge', 3, 96, 'DW400c'),
  redshift('ra3.4xlarge', 4, 96, 'DW500c'),
  redshift('ra3.16xlarge', 2, 384, 'DW1000c'),
  redshift('ra3.16xlarge', 3, 384, 'DW1500c'),
  redshift('ra3.16xlarge', 4, 384, 'DW2000c'),
];

export const REDSHIFT_NODES = [...new Set(REDSHIFT_CONFIGS.map((c) => c.node))];

const skuMap = (...lists: DbSkuDef[][]) => Object.fromEntries(lists.flat().map((s) => [s.id, s.map]));
const skuOptions = (skus: DbSkuDef[]): OptionDef[] => skus.map(({ id, name }) => ({ id, name }));

/** Alta disponibilidade: HA com redundância de zona (Azure) ⇄ Multi-AZ (AWS). */
const haField = (): UsageFieldDef => ({
  key: 'ha',
  label: 'Alta disponibilidade',
  type: 'option',
  sides: 'both',
  default: { azure: 'none', aws: 'single' },
  options: {
    azure: [
      { id: 'none', name: 'Sem HA' },
      { id: 'zone', name: 'HA com redundância de zona' },
    ],
    aws: [
      { id: 'single', name: 'Single-AZ' },
      { id: 'multi', name: 'Multi-AZ (uma instância standby)' },
    ],
  },
  map: { none: 'single', zone: 'multi', single: 'none', multi: 'zone' },
});

/** Campos de um banco relacional (iguais para PostgreSQL e MySQL). */
/** Reservas de banco: sob demanda ou reserva de 1/3 anos (Azure Reservations ⇄ RDS/ElastiCache Reserved Instances). */
export const DB_TERMS = ['1yr', '3yr'] as const;
const reservationField = (): UsageFieldDef => ({
  key: 'pricing',
  label: 'Modelo de preço',
  type: 'option',
  sides: 'both',
  default: { azure: 'ondemand', aws: 'ondemand' },
  options: {
    azure: [
      { id: 'ondemand', name: 'Sob demanda' },
      { id: '1yr', name: 'Reserva 1 ano' },
      { id: '3yr', name: 'Reserva 3 anos' },
    ],
    aws: [
      { id: 'ondemand', name: 'Sob demanda' },
      { id: '1yr', name: 'Reserva 1 ano' },
      { id: '3yr', name: 'Reserva 3 anos' },
    ],
  },
  map: { ondemand: 'ondemand', '1yr': '1yr', '3yr': '3yr' },
});
/** SKUs do Azure com reserva publicada: Flexible Server só D/E (Burstable não tem); Redis só Premium. */
export const azureDbReservable = (sku: DbSkuDef) => sku.family === 'D' || sku.family === 'E';
export const azureRedisReservable = (sku: DbSkuDef) => sku.id.startsWith('P');

const dbFields = (): UsageFieldDef[] => [
  {
    key: 'sku',
    label: 'Instância',
    type: 'option',
    sides: 'both',
    default: { azure: 'D4ds_v5', aws: 'db.m6i.xlarge' },
    options: { azure: skuOptions(AZURE_DB_SKUS), aws: skuOptions(AWS_DB_SKUS) },
    map: skuMap(AZURE_DB_SKUS, AWS_DB_SKUS),
  },
  haField(),
  reservationField(),
  { key: 'count', label: 'Servidores', type: 'number', sides: 'shared', default: 1, max: 1000 },
  { key: 'storageGb', label: 'Armazenamento', unit: 'GB', type: 'number', sides: 'shared', default: 128, max: 65536 },
  { key: 'backupGb', label: 'Backup além da franquia', unit: 'GB', type: 'number', sides: 'shared', default: 0 },
];

export const CATALOG: Catalog = {
  meta: {
    hoursPerMonth: 730,
    note:
      'Preços de lista obtidos das APIs oficiais da Azure e da AWS: sob demanda, reserva de 1/3 anos para VMs, nós e bancos (Azure Reservations; AWS Reserved Instances Standard sem pagamento antecipado, ou parcial amortizado quando a AWS não oferece esse prazo sem entrada, como no RDS de 3 anos) ou savings plan de 1/3 anos para VMs e nós (Azure savings plan for compute ⇄ AWS Compute Savings Plans sem pagamento antecipado). No Windows, a reserva e o savings plan da Azure cobrem só o compute: a licença é somada pelo preço sob demanda. A saída de dados só entra quando informada no serviço Rede (a franquia de 100 GB/mês da AWS é por conta e não consta da API de preços). Bancos: backup cobrado só além da franquia gratuita (do tamanho do armazenamento provisionado, nos dois provedores); HA/Multi-AZ dobra instância e armazenamento (no SQL Server usa os preços publicados de cada modo). NoSQL: itens de até 1 KB, leitura eventual no DynamoDB. MongoDB: um shard por cluster; na Azure o armazenamento é provisionado por nó (dobra com HA) e na AWS é do cluster, compartilhado pelas réplicas. Containers e serverless: réplicas ativas o tempo todo, sem requisições do Container Apps nem armazenamento temporário. Integração: eventos de até 64 KB (EventBridge) e 25 KB (Kinesis). Mensageria gerenciada e Kafka: sem equivalência oficial de capacidade (o par padrão é uma aproximação); MSK com 3 brokers por cluster e 3 réplicas dos dados retidos; SNS sem as franquias gratuitas. Logs: retenção de 31 dias incluída no Log Analytics. Link dedicado: ExpressRoute Standard (sem Premium, Local nem Direct) com o peering na geografia da região; Direct Connect com 2 conexões por circuito e preço mais comum entre os locais da região; sem custos do parceiro de conectividade nem cross-connect. Backup de VMs: instância protegida da Azure por faixa de tamanho (até 50 GB = meia instância; depois, uma a cada 500 GB); na AWS só o armazenamento dos snapshots do EBS, sem cópia entre regiões. CDN: preço pela geografia de entrega (zona do Front Door / região de preço do CloudFront), sem a franquia gratuita do CloudFront nem regras extras do Front Door. Data warehouse: par Synapse ⇄ Redshift escolhido pela memória total (não há equivalência oficial). Data warehouse serverless: Synapse cobra por TB lido e o Redshift Serverless por RPU-hora da capacidade base enquanto há consultas (mínimo de 60 s por consulta); os dois modelos não se convertem, então informe os dois volumes. Franquias gratuitas mensais por conta/assinatura não são aplicadas. Não incluem dados processados de load balancer, recuperação de dados de camadas frias, snapshots, impostos nem descontos negociados.',
  },

  pricingModels: [
    { id: 'ondemand', name: 'Sob demanda' },
    { id: '1yr', name: 'Reserva 1 ano' },
    { id: '3yr', name: 'Reserva 3 anos' },
    { id: 'sp1yr', name: 'Savings plan 1 ano' },
    { id: 'sp3yr', name: 'Savings plan 3 anos' },
  ],

  providers: {
    azure: { id: 'azure', name: 'Microsoft Azure', short: 'Azure' },
    aws: { id: 'aws', name: 'Amazon Web Services', short: 'AWS' },
  },

  regions: {
    azure: [
      { id: 'eastus', name: 'East US', pair: 'us-east-1' },
      { id: 'eastus2', name: 'East US 2', pair: 'us-east-2' },
      { id: 'brazilsouth', name: 'Brazil South (São Paulo)', pair: 'sa-east-1' },
      { id: 'westeurope', name: 'West Europe', pair: 'eu-west-1' },
      { id: 'westus2', name: 'West US 2 (Washington)', pair: 'us-west-2' },
      { id: 'canadacentral', name: 'Canada Central (Toronto)', pair: 'ca-central-1' },
      { id: 'uksouth', name: 'UK South (Londres)', pair: 'eu-west-2' },
      { id: 'germanywestcentral', name: 'Germany West Central (Frankfurt)', pair: 'eu-central-1' },
      { id: 'centralindia', name: 'Central India (Pune)', pair: 'ap-south-1' },
      { id: 'southeastasia', name: 'Southeast Asia (Singapura)', pair: 'ap-southeast-1' },
      { id: 'japaneast', name: 'Japan East (Tóquio)', pair: 'ap-northeast-1' },
      { id: 'australiaeast', name: 'Australia East (Sydney)', pair: 'ap-southeast-2' },
    ],
    aws: [
      { id: 'us-east-1', name: 'US East (N. Virginia)', pair: 'eastus' },
      { id: 'us-east-2', name: 'US East (Ohio)', pair: 'eastus2' },
      { id: 'sa-east-1', name: 'South America (São Paulo)', pair: 'brazilsouth', unavailable: ['appRunner.'] },
      { id: 'eu-west-1', name: 'Europe (Ireland)', pair: 'westeurope' },
      { id: 'us-west-2', name: 'US West (Oregon)', pair: 'westus2' },
      { id: 'ca-central-1', name: 'Canada (Central)', pair: 'canadacentral', unavailable: ['appRunner.'] },
      { id: 'eu-west-2', name: 'Europe (London)', pair: 'uksouth' },
      { id: 'eu-central-1', name: 'Europe (Frankfurt)', pair: 'germanywestcentral' },
      { id: 'ap-south-1', name: 'Asia Pacific (Mumbai)', pair: 'centralindia' },
      { id: 'ap-southeast-1', name: 'Asia Pacific (Singapore)', pair: 'southeastasia' },
      { id: 'ap-northeast-1', name: 'Asia Pacific (Tokyo)', pair: 'japaneast' },
      { id: 'ap-southeast-2', name: 'Asia Pacific (Sydney)', pair: 'australiaeast' },
    ],
  },

  azureDiskSizes: { 1: 4, 2: 8, 3: 16, 4: 32, 6: 64, 10: 128, 15: 256, 20: 512, 30: 1024, 40: 2048, 50: 4096, 60: 8192, 70: 16384, 80: 32767 },

  services: {
    kubernetes: {
      id: 'kubernetes',
      kind: 'compute',
      label: 'Kubernetes (AKS ⇄ EKS)',
      azure: {
        name: 'AKS',
        fullName: 'Azure Kubernetes Service',
        tiers: [
          { id: 'free', name: 'Free (sem SLA)' },
          { id: 'standard', name: 'Standard (SLA)' },
          { id: 'premium', name: 'Premium (LTS)' },
        ],
        instances: AZURE_INSTANCES,
        disks: AZURE_DISKS,
        loadBalancer: { name: 'Standard Load Balancer' },
      },
      aws: {
        name: 'EKS',
        fullName: 'Amazon Elastic Kubernetes Service',
        tiers: [
          { id: 'standard', name: 'Standard support' },
          { id: 'extended', name: 'Extended support' },
        ],
        instances: AWS_INSTANCES,
        disks: AWS_DISKS,
        loadBalancer: { name: 'Network Load Balancer' },
      },
      tierMap: { free: 'standard', standard: 'standard', premium: 'extended', extended: 'premium' },
    },

    vm: {
      id: 'vm',
      kind: 'compute',
      label: 'Máquinas virtuais (Azure VM ⇄ EC2)',
      azure: { name: 'Azure VM', fullName: 'Azure Virtual Machines', instances: AZURE_INSTANCES, disks: AZURE_DISKS },
      aws: { name: 'EC2', fullName: 'Amazon Elastic Compute Cloud', instances: AWS_INSTANCES, disks: AWS_DISKS },
      operatingSystems: ['linux', 'windows'],
    },

    disk: {
      id: 'disk',
      kind: 'usage',
      label: 'Discos gerenciados (Managed Disks ⇄ EBS)',
      azure: { name: 'Managed Disks' },
      aws: { name: 'EBS' },
      items: [
        {
          id: 'disk',
          label: 'Discos de dados',
          product: { azure: 'Managed Disks', aws: 'EBS' },
          fields: [
            {
              key: 'diskType',
              label: 'Tipo de disco',
              type: 'option',
              sides: 'both',
              default: { azure: 'premium_ssd', aws: 'gp3' },
              options: { azure: asOptions(AZURE_DISKS), aws: asOptions(AWS_DISKS) },
              map: DISK_MAP,
            },
            { key: 'sizeGb', label: 'Tamanho', unit: 'GB', type: 'number', sides: 'shared', default: 256, max: 65536 },
            { key: 'count', label: 'Quantidade', type: 'number', sides: 'shared', default: 1, max: 10000 },
          ],
        },
      ],
    },

    storage: {
      id: 'storage',
      kind: 'usage',
      label: 'Armazenamento (Blob/Files ⇄ S3/EFS)',
      azure: { name: 'Azure Storage' },
      aws: { name: 'S3 / EFS' },
      items: [
        {
          id: 'objects',
          label: 'Objetos',
          product: { azure: 'Blob Storage', aws: 'S3' },
          fields: [
            {
              key: 'tier',
              label: 'Camada',
              type: 'option',
              sides: 'both',
              default: { azure: 'hot', aws: 'standard' },
              options: {
                azure: [
                  { id: 'hot', name: 'Hot' },
                  { id: 'cool', name: 'Cool' },
                  { id: 'archive', name: 'Archive' },
                ],
                aws: [
                  { id: 'standard', name: 'S3 Standard' },
                  { id: 'standard_ia', name: 'S3 Standard-IA' },
                  { id: 'deep_archive', name: 'S3 Glacier Deep Archive' },
                ],
              },
              map: { hot: 'standard', cool: 'standard_ia', archive: 'deep_archive', standard: 'hot', standard_ia: 'cool', deep_archive: 'archive' },
            },
            { key: 'gb', label: 'Armazenado', unit: 'GB', type: 'number', sides: 'shared', default: 1024 },
            { key: 'writesM', label: 'Escritas', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 1 },
            { key: 'readsM', label: 'Leituras', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 10 },
          ],
        },
        {
          id: 'files',
          label: 'Arquivos compartilhados',
          product: { azure: 'Azure Files', aws: 'EFS' },
          fields: [
            {
              key: 'tier',
              label: 'Camada',
              type: 'option',
              sides: 'both',
              default: { azure: 'hot', aws: 'standard' },
              options: {
                azure: [
                  { id: 'hot', name: 'Hot (pay-as-you-go)' },
                  { id: 'cool', name: 'Cool (pay-as-you-go)' },
                ],
                aws: [
                  { id: 'standard', name: 'EFS Standard' },
                  { id: 'ia', name: 'EFS Infrequent Access' },
                ],
              },
              map: { hot: 'standard', cool: 'ia', standard: 'hot', ia: 'cool' },
            },
            { key: 'gb', label: 'Armazenado', unit: 'GB', type: 'number', sides: 'shared', default: 500 },
          ],
        },
      ],
    },

    network: {
      id: 'network',
      kind: 'usage',
      label: 'Rede (Application Gateway, CDN e saída de dados)',
      azure: { name: 'Azure Networking' },
      aws: { name: 'AWS Networking' },
      items: [
        {
          id: 'appGateway',
          label: 'Load balancer de aplicação',
          product: { azure: 'Application Gateway Standard v2', aws: 'Application Load Balancer' },
          fields: [
            { key: 'count', label: 'Quantidade', type: 'number', sides: 'shared', default: 1, max: 1000 },
            { key: 'hours', label: 'Horas/mês', type: 'number', sides: 'shared', default: 730, max: 730 },
            // Capacity unit (Azure) e LCU (AWS) medem coisas diferentes: um valor por lado
            { key: 'units', label: 'Unidades de capacidade (CU / LCU)', unit: 'média/hora', type: 'number', sides: 'both', default: 2 },
          ],
        },
        {
          id: 'egress',
          label: 'Saída de dados para a internet',
          product: { azure: 'Bandwidth (rede Microsoft)', aws: 'Data Transfer Out' },
          fields: [{ key: 'gb', label: 'Volume', unit: 'GB/mês', type: 'number', sides: 'shared', default: 1000 }],
        },
        {
          id: 'cdn',
          label: 'CDN',
          product: { azure: 'Azure Front Door', aws: 'Amazon CloudFront' },
          fields: [
            {
              key: 'tier',
              label: 'Camada',
              type: 'option',
              sides: 'both',
              default: { azure: 'standard', aws: 'standard' },
              options: {
                azure: [
                  { id: 'standard', name: 'Front Door Standard' },
                  { id: 'premium', name: 'Front Door Premium (WAF gerenciado, Private Link)' },
                ],
                aws: [{ id: 'standard', name: 'CloudFront (pago por uso)' }],
              },
              map: { standard: 'standard', premium: 'standard' },
            },
            { key: 'profiles', label: 'Perfis do Front Door', type: 'number', sides: 'shared', default: 1, max: 100 },
            {
              key: 'geo',
              label: 'Onde o conteúdo é entregue',
              type: 'option',
              sides: 'shared',
              default: { azure: 'na', aws: 'na' },
              options: { azure: CDN_GEOS.map(({ id, name }) => ({ id, name })), aws: CDN_GEOS.map(({ id, name }) => ({ id, name })) },
            },
            { key: 'gb', label: 'Dados entregues', unit: 'GB/mês', type: 'number', sides: 'shared', default: 1000 },
            { key: 'requestsM', label: 'Requisições HTTPS', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 100 },
            { key: 'originGb', label: 'Dados da borda para a origem', unit: 'GB/mês', type: 'number', sides: 'shared', default: 50 },
          ],
        },
      ],
    },

    database: {
      id: 'database',
      kind: 'usage',
      label: 'Bancos de dados (PostgreSQL, MySQL, SQL Server, NoSQL, MongoDB e Redis)',
      azure: { name: 'Azure Database' },
      aws: { name: 'RDS / DynamoDB / DocumentDB / ElastiCache' },
      items: [
        {
          id: 'postgresql',
          label: 'PostgreSQL',
          product: { azure: 'Azure Database for PostgreSQL Flexible Server', aws: 'RDS for PostgreSQL' },
          fields: dbFields(),
        },
        {
          id: 'mysql',
          label: 'MySQL',
          product: { azure: 'Azure Database for MySQL Flexible Server', aws: 'RDS for MySQL' },
          fields: dbFields(),
        },
        {
          id: 'sqlserver',
          label: 'SQL Server',
          product: { azure: 'Azure SQL Database', aws: 'RDS for SQL Server' },
          fields: [
            {
              key: 'sku',
              label: 'Instância',
              type: 'option',
              sides: 'both',
              default: { azure: 'vc4', aws: 'db.m6i.xlarge' },
              options: { azure: skuOptions(AZURE_SQL_SKUS), aws: skuOptions(AWS_SQL_SKUS) },
              map: skuMap(AZURE_SQL_SKUS, AWS_SQL_SKUS),
            },
            {
              key: 'edition',
              label: 'Edição (licença incluída)',
              type: 'option',
              sides: 'both',
              default: { azure: 'gp', aws: 'standard' },
              options: SQL_EDITIONS,
              map: { gp: 'standard', bc: 'enterprise', standard: 'gp', enterprise: 'bc' },
            },
            haField(),
            { key: 'count', label: 'Bancos / instâncias', type: 'number', sides: 'shared', default: 1, max: 1000 },
            { key: 'storageGb', label: 'Armazenamento', unit: 'GB', type: 'number', sides: 'shared', default: 128, max: 65536 },
            { key: 'backupGb', label: 'Backup além da franquia', unit: 'GB', type: 'number', sides: 'shared', default: 0 },
          ],
        },
        {
          id: 'nosql',
          label: 'NoSQL',
          product: { azure: 'Azure Cosmos DB (API NoSQL)', aws: 'DynamoDB' },
          fields: [
            {
              key: 'mode',
              label: 'Modo de capacidade',
              type: 'option',
              sides: 'both',
              default: { azure: 'serverless', aws: 'ondemand' },
              options: {
                azure: [
                  { id: 'serverless', name: 'Serverless (por RU consumida)' },
                  { id: 'provisioned', name: 'Provisionado (RU/s)' },
                ],
                aws: [
                  { id: 'ondemand', name: 'On-demand (por requisição)' },
                  { id: 'provisioned', name: 'Provisionado (RCU/WCU)' },
                ],
              },
              map: { serverless: 'ondemand', ondemand: 'serverless', provisioned: 'provisioned' },
            },
            { key: 'readsM', label: 'Leituras', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 100 },
            { key: 'writesM', label: 'Escritas', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 20 },
            { key: 'gb', label: 'Armazenado', unit: 'GB', type: 'number', sides: 'shared', default: 50 },
            // provisionado: capacidade = média por segundo × pico
            { key: 'peak', label: 'Pico ÷ média (provisionado)', type: 'number', sides: 'shared', default: 2, max: 100 },
          ],
        },
        {
          id: 'redis',
          label: 'Cache Redis',
          product: { azure: 'Azure Cache for Redis', aws: 'ElastiCache for Redis' },
          fields: [
            {
              key: 'sku',
              label: 'Tamanho',
              type: 'option',
              sides: 'both',
              default: { azure: 'C3', aws: 'cache.m6g.large' },
              options: { azure: skuOptions(AZURE_REDIS_SKUS), aws: skuOptions(AWS_REDIS_SKUS) },
              map: skuMap(AZURE_REDIS_SKUS, AWS_REDIS_SKUS),
            },
            reservationField(),
            // Azure Standard/Premium já inclui a réplica; na AWS cada cache vira 2 nós (primário + réplica)
            { key: 'count', label: 'Caches (primário + réplica)', type: 'number', sides: 'shared', default: 1, max: 1000 },
          ],
        },
        {
          id: 'documentdb',
          label: 'MongoDB compatível',
          product: { azure: 'Azure DocumentDB', aws: 'Amazon DocumentDB' },
          fields: [
            {
              key: 'sku',
              label: 'Tier / instância',
              type: 'option',
              sides: 'both',
              default: { azure: 'M30', aws: 'db.r6g.large' },
              options: { azure: skuOptions(AZURE_DOCDB_TIERS), aws: skuOptions(AWS_DOCDB_SKUS) },
              map: skuMap(AZURE_DOCDB_TIERS, AWS_DOCDB_SKUS),
            },
            // HA: réplica do shard em outra zona (Azure) ⇄ réplica de leitura em outra AZ (AWS); nos dois, 2 nós
            {
              key: 'ha',
              label: 'Alta disponibilidade',
              type: 'option',
              sides: 'both',
              default: { azure: 'zone', aws: 'replica' },
              options: {
                azure: [
                  { id: 'none', name: 'Sem HA' },
                  { id: 'zone', name: 'HA (réplica em outra zona)' },
                ],
                aws: [
                  { id: 'single', name: 'Só a instância primária' },
                  { id: 'replica', name: 'Primária + 1 réplica em outra AZ' },
                ],
              },
              map: { none: 'single', zone: 'replica', single: 'none', replica: 'zone' },
            },
            {
              key: 'storageMode',
              label: 'Armazenamento',
              type: 'option',
              sides: 'both',
              default: { azure: 'included', aws: 'standard' },
              options: {
                azure: [{ id: 'included', name: 'Premium SSD v2 (I/O incluído)' }],
                aws: [
                  { id: 'standard', name: 'Padrão (I/O cobrado por milhão)' },
                  { id: 'iopt', name: 'I/O-Optimized (sem cobrança de I/O)' },
                ],
              },
              map: { included: 'standard', standard: 'included', iopt: 'included' },
            },
            { key: 'count', label: 'Clusters', type: 'number', sides: 'shared', default: 1, max: 1000 },
            { key: 'storageGb', label: 'Armazenamento por cluster', unit: 'GB', type: 'number', sides: 'shared', default: 128 },
            { key: 'ioM', label: 'I/O (cobrado só no DocumentDB padrão)', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 100 },
          ],
        },
      ],
    },

    containers: {
      id: 'containers',
      kind: 'usage',
      label: 'Containers e serverless (Container Apps, Functions, App Service ⇄ Fargate, Lambda, App Runner)',
      azure: { name: 'Azure App Platform' },
      aws: { name: 'AWS Containers / Serverless' },
      items: [
        {
          id: 'containerApps',
          label: 'Containers sem cluster',
          product: { azure: 'Azure Container Apps (consumo)', aws: 'Amazon ECS no Fargate' },
          fields: [
            { key: 'vcpu', label: 'vCPU por réplica', type: 'number', sides: 'shared', default: 1, max: 16 },
            { key: 'memGb', label: 'Memória por réplica', unit: 'GB', type: 'number', sides: 'shared', default: 2, max: 120 },
            { key: 'replicas', label: 'Réplicas / tarefas', type: 'number', sides: 'shared', default: 2, max: 10000 },
            { key: 'hours', label: 'Horas/mês', type: 'number', sides: 'shared', default: 730, max: 730 },
          ],
        },
        {
          id: 'registry',
          label: 'Registro de imagens',
          product: { azure: 'Azure Container Registry', aws: 'Amazon ECR' },
          fields: [
            {
              key: 'tier',
              label: 'Camada',
              type: 'option',
              sides: 'both',
              default: { azure: 'standard', aws: 'private' },
              options: {
                azure: [
                  { id: 'basic', name: 'Basic (10 GB incluídos)' },
                  { id: 'standard', name: 'Standard (100 GB incluídos)' },
                  { id: 'premium', name: 'Premium (500 GB incluídos)' },
                ],
                aws: [{ id: 'private', name: 'Repositório privado' }],
              },
              map: { basic: 'private', standard: 'private', premium: 'private', private: 'standard' },
            },
            { key: 'gb', label: 'Imagens armazenadas', unit: 'GB', type: 'number', sides: 'shared', default: 50 },
          ],
        },
        {
          id: 'functions',
          label: 'Funções',
          product: { azure: 'Azure Functions (Flex Consumption)', aws: 'AWS Lambda (x86)' },
          fields: [
            { key: 'invocationsM', label: 'Execuções', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 10 },
            { key: 'durationMs', label: 'Duração média', unit: 'ms', type: 'number', sides: 'shared', default: 200, max: 900000 },
            { key: 'memoryMb', label: 'Memória', unit: 'MB', type: 'number', sides: 'shared', default: 2048, max: 10240 },
          ],
        },
        {
          id: 'appService',
          label: 'Hospedagem de apps',
          product: { azure: 'Azure App Service (Linux)', aws: 'AWS App Runner' },
          fields: [
            {
              key: 'plan',
              label: 'Plano / configuração',
              type: 'option',
              sides: 'both',
              default: { azure: 'P1v3', aws: '2vcpu-6gb' },
              options: { azure: skuOptions(APP_SERVICE_PLANS), aws: skuOptions(APP_RUNNER_CONFIGS) },
              map: skuMap(APP_SERVICE_PLANS, APP_RUNNER_CONFIGS),
            },
            { key: 'count', label: 'Instâncias', type: 'number', sides: 'shared', default: 2, max: 1000 },
            { key: 'hours', label: 'Horas/mês', type: 'number', sides: 'shared', default: 730, max: 730 },
          ],
        },
      ],
    },

    integration: {
      id: 'integration',
      kind: 'usage',
      label: 'Integração e mensageria (Service Bus, Event Grid, Event Hubs, API Management ⇄ SQS, EventBridge, SNS, Kinesis, Amazon MQ, MSK, API Gateway)',
      azure: { name: 'Azure Integration' },
      aws: { name: 'AWS Application Integration' },
      items: [
        {
          id: 'queues',
          label: 'Filas',
          product: { azure: 'Service Bus Standard', aws: 'Amazon SQS Standard' },
          fields: [
            { key: 'opsM', label: 'Operações', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 50 },
            { key: 'namespaces', label: 'Namespaces (Azure)', type: 'number', sides: 'shared', default: 1, max: 1000 },
          ],
        },
        {
          id: 'events',
          label: 'Eventos (pub/sub)',
          product: { azure: 'Event Grid (tópicos)', aws: 'Amazon EventBridge (eventos personalizados)' },
          fields: [{ key: 'eventsM', label: 'Eventos publicados', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 20 }],
        },
        {
          id: 'streaming',
          label: 'Streaming',
          product: { azure: 'Event Hubs Standard', aws: 'Kinesis Data Streams (provisionado)' },
          fields: [
            // 1 throughput unit e 1 shard aceitam a mesma entrada (1 MB/s ou 1.000 eventos/s)
            { key: 'units', label: 'Throughput units / shards', type: 'number', sides: 'both', default: 2, max: 10000 },
            { key: 'eventsM', label: 'Eventos ingeridos', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 500 },
          ],
        },
        {
          id: 'notifications',
          label: 'Notificações (fan-out)',
          product: { azure: 'Event Grid (tópicos)', aws: 'Amazon SNS Standard' },
          fields: [
            { key: 'publishesM', label: 'Mensagens publicadas', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 10 },
            { key: 'subscribers', label: 'Assinantes por mensagem', type: 'number', sides: 'shared', default: 3, max: 1000 },
            {
              key: 'target',
              label: 'Destino das entregas',
              type: 'option',
              sides: 'shared',
              default: { azure: 'queue', aws: 'queue' },
              options: {
                azure: [
                  { id: 'queue', name: 'Filas e funções (Service Bus, Functions)' },
                  { id: 'http', name: 'Webhooks HTTP/S' },
                ],
                aws: [
                  { id: 'queue', name: 'Filas e funções (SQS, Lambda)' },
                  { id: 'http', name: 'Webhooks HTTP/S' },
                ],
              },
            },
          ],
        },
        {
          id: 'broker',
          label: 'Broker de mensagens gerenciado',
          product: { azure: 'Service Bus Premium', aws: 'Amazon MQ for RabbitMQ' },
          fields: [
            {
              key: 'size',
              label: 'Capacidade',
              type: 'option',
              sides: 'both',
              default: { azure: 'mu1', aws: 'mq.m7g.large' },
              options: { azure: skuOptions(BROKER_UNITS), aws: skuOptions(MQ_BROKERS) },
              map: skuMap(BROKER_UNITS, MQ_BROKERS),
            },
            {
              key: 'deploy',
              label: 'Implantação',
              type: 'option',
              sides: 'both',
              default: { azure: 'premium', aws: 'cluster' },
              options: {
                azure: [{ id: 'premium', name: 'Premium (zonas de disponibilidade incluídas)' }],
                aws: [
                  { id: 'single', name: 'Instância única' },
                  { id: 'cluster', name: 'Cluster de 3 nós (multi-AZ)' },
                ],
              },
              map: { premium: 'cluster', single: 'premium', cluster: 'premium' },
            },
            { key: 'count', label: 'Namespaces / brokers', type: 'number', sides: 'shared', default: 1, max: 100 },
            // Service Bus Premium já inclui o armazenamento; no Amazon MQ o volume é cobrado por nó
            { key: 'storageGb', label: 'Armazenamento por broker (AWS)', unit: 'GB', type: 'number', sides: 'shared', default: 100 },
          ],
        },
        {
          id: 'kafka',
          label: 'Kafka gerenciado',
          product: { azure: 'Event Hubs Premium (Kafka)', aws: 'Amazon MSK provisionado' },
          fields: [
            {
              key: 'size',
              label: 'Capacidade',
              type: 'option',
              sides: 'both',
              default: { azure: 'pu1', aws: 'kafka.m7g.large' },
              options: { azure: skuOptions(KAFKA_PUS), aws: skuOptions(MSK_BROKERS) },
              map: skuMap(KAFKA_PUS, MSK_BROKERS),
            },
            { key: 'count', label: 'Namespaces / clusters', type: 'number', sides: 'shared', default: 1, max: 100 },
            // dados retidos sem réplicas: a AWS guarda 3 cópias (uma por broker); a Azure inclui 1 TB por unidade
            { key: 'storageGb', label: 'Dados retidos por cluster', unit: 'GB', type: 'number', sides: 'shared', default: 500 },
          ],
        },
        {
          id: 'apiGateway',
          label: 'API gateway',
          product: { azure: 'API Management', aws: 'Amazon API Gateway' },
          fields: [
            {
              key: 'tier',
              label: 'Camada / tipo',
              type: 'option',
              sides: 'both',
              default: { azure: 'consumption', aws: 'rest' },
              options: {
                azure: [
                  { id: 'consumption', name: 'Consumption (por chamada)' },
                  { id: 'standardv2', name: 'Standard v2 (por unidade)' },
                ],
                aws: [
                  { id: 'rest', name: 'REST API' },
                  { id: 'http', name: 'HTTP API' },
                ],
              },
              map: { consumption: 'rest', standardv2: 'rest', rest: 'consumption', http: 'consumption' },
            },
            { key: 'callsM', label: 'Chamadas', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 30 },
            { key: 'units', label: 'Unidades (Standard v2)', type: 'number', sides: 'shared', default: 1, max: 100 },
          ],
        },
      ],
    },

    operations: {
      id: 'operations',
      kind: 'usage',
      label: 'Rede, segurança e operação (NAT, VPN, link dedicado, backup, firewall, DNS, segredos e logs)',
      azure: { name: 'Azure Networking / Security / Monitor' },
      aws: { name: 'AWS Networking / Security / CloudWatch' },
      items: [
        {
          id: 'nat',
          label: 'NAT gateway',
          product: { azure: 'Azure NAT Gateway', aws: 'AWS NAT Gateway' },
          fields: [
            { key: 'count', label: 'Gateways', type: 'number', sides: 'shared', default: 2, max: 1000 },
            { key: 'gb', label: 'Dados processados', unit: 'GB/mês', type: 'number', sides: 'shared', default: 1000 },
          ],
        },
        {
          id: 'vpn',
          label: 'VPN site-to-site',
          product: { azure: 'Azure VPN Gateway', aws: 'AWS Site-to-Site VPN' },
          fields: [
            {
              key: 'sku',
              label: 'Gateway',
              type: 'option',
              sides: 'both',
              default: { azure: 'VpnGw1', aws: 'ipsec' },
              options: {
                azure: [
                  { id: 'VpnGw1', name: 'VpnGw1 (650 Mbps)' },
                  { id: 'VpnGw2', name: 'VpnGw2 (1 Gbps)' },
                  { id: 'VpnGw3', name: 'VpnGw3 (1,25 Gbps)' },
                ],
                aws: [{ id: 'ipsec', name: 'Conexão VPN (2 túneis IPsec)' }],
              },
              map: { VpnGw1: 'ipsec', VpnGw2: 'ipsec', VpnGw3: 'ipsec', ipsec: 'VpnGw1' },
            },
            { key: 'connections', label: 'Conexões site-to-site', type: 'number', sides: 'shared', default: 2, max: 100 },
          ],
        },
        {
          id: 'link',
          label: 'Link dedicado',
          product: { azure: 'Azure ExpressRoute', aws: 'AWS Direct Connect' },
          fields: [
            {
              key: 'plan',
              label: 'Plano / conexão',
              type: 'option',
              sides: 'both',
              default: { azure: 'metered', aws: 'hosted' },
              options: {
                azure: [
                  { id: 'metered', name: 'Standard — dados medidos (saída por GB)' },
                  { id: 'unlimited', name: 'Standard — dados ilimitados' },
                ],
                aws: [
                  { id: 'hosted', name: 'Conexão hospedada (via parceiro)' },
                  { id: 'dedicated', name: 'Conexão dedicada (porta de 1 ou 10 Gbps)' },
                ],
              },
              map: { metered: 'hosted', unlimited: 'hosted', hosted: 'metered', dedicated: 'metered' },
            },
            {
              key: 'speed',
              label: 'Velocidade',
              type: 'option',
              sides: 'shared',
              default: { azure: '1g', aws: '1g' },
              options: {
                azure: LINK_SPEEDS.map(({ id, name }) => ({ id, name })),
                aws: LINK_SPEEDS.map(({ id, name }) => ({ id, name })),
              },
            },
            // o circuito do ExpressRoute já tem 2 conexões redundantes; no Direct Connect são 2 conexões por circuito
            { key: 'circuits', label: 'Circuitos (redundantes)', type: 'number', sides: 'shared', default: 1, max: 20 },
            {
              key: 'gateway',
              label: 'Gateway na rede virtual',
              type: 'option',
              sides: 'both',
              default: { azure: 'ErGw1AZ', aws: 'dxgw' },
              options: {
                azure: [
                  { id: 'ErGw1AZ', name: 'ErGw1AZ (1 Gbps)' },
                  { id: 'ErGw2AZ', name: 'ErGw2AZ (2 Gbps)' },
                  { id: 'ErGw3AZ', name: 'ErGw3AZ (10 Gbps)' },
                ],
                aws: [{ id: 'dxgw', name: 'Direct Connect Gateway / VGW (sem custo)' }],
              },
              map: { ErGw1AZ: 'dxgw', ErGw2AZ: 'dxgw', ErGw3AZ: 'dxgw', dxgw: 'ErGw1AZ' },
            },
            { key: 'gateways', label: 'Gateways', type: 'number', sides: 'shared', default: 1, max: 100 },
            { key: 'gb', label: 'Saída de dados pelo link', unit: 'GB/mês', type: 'number', sides: 'shared', default: 5000 },
          ],
        },
        {
          id: 'backup',
          label: 'Backup de VMs',
          product: { azure: 'Azure Backup', aws: 'AWS Backup (snapshots do EBS)' },
          fields: [
            {
              key: 'tier',
              label: 'Armazenamento do backup',
              type: 'option',
              sides: 'both',
              default: { azure: 'grs', aws: 'standard' },
              options: {
                azure: [
                  { id: 'lrs', name: 'Cofre Standard LRS' },
                  { id: 'grs', name: 'Cofre Standard GRS (geo-redundante)' },
                ],
                aws: [
                  { id: 'standard', name: 'Snapshot do EBS (camada padrão)' },
                  { id: 'archive', name: 'Snapshot do EBS (camada de arquivamento, mín. 90 dias)' },
                ],
              },
              map: { lrs: 'standard', grs: 'standard', standard: 'lrs', archive: 'lrs' },
            },
            { key: 'vms', label: 'VMs protegidas', type: 'number', sides: 'shared', default: 10, max: 10000 },
            // tamanho usado (dados nos discos, sem o temporário): define as instâncias protegidas da Azure
            { key: 'sizeGb', label: 'Dados por VM', unit: 'GB', type: 'number', sides: 'shared', default: 100 },
            // soma dos pontos de recuperação retidos (depende da retenção e da taxa de mudança)
            { key: 'storedGb', label: 'Armazenamento de backup por VM', unit: 'GB', type: 'number', sides: 'shared', default: 200 },
          ],
        },
        {
          id: 'firewall',
          label: 'Firewall gerenciado',
          product: { azure: 'Azure Firewall Standard', aws: 'AWS Network Firewall' },
          fields: [
            { key: 'count', label: 'Firewalls', type: 'number', sides: 'shared', default: 1, max: 100 },
            // o Network Firewall cobra um endpoint por zona de disponibilidade; o Azure Firewall, a implantação
            { key: 'zones', label: 'Zonas (endpoints na AWS)', type: 'number', sides: 'shared', default: 2, max: 6 },
            { key: 'gb', label: 'Dados processados', unit: 'GB/mês', type: 'number', sides: 'shared', default: 2000 },
          ],
        },
        {
          id: 'dns',
          label: 'DNS público',
          product: { azure: 'Azure DNS', aws: 'Amazon Route 53' },
          fields: [
            { key: 'zones', label: 'Zonas hospedadas', type: 'number', sides: 'shared', default: 5, max: 100000 },
            { key: 'queriesM', label: 'Consultas', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 100 },
          ],
        },
        {
          id: 'secrets',
          label: 'Segredos',
          product: { azure: 'Azure Key Vault Standard', aws: 'AWS Secrets Manager' },
          fields: [
            { key: 'secrets', label: 'Segredos armazenados', type: 'number', sides: 'shared', default: 50, max: 1000000 },
            { key: 'opsM', label: 'Operações', unit: 'milhões/mês', type: 'number', sides: 'shared', default: 1 },
          ],
        },
        {
          id: 'logs',
          label: 'Logs',
          product: { azure: 'Log Analytics (Analytics Logs)', aws: 'CloudWatch Logs (Standard)' },
          fields: [
            { key: 'gb', label: 'Ingestão', unit: 'GB/mês', type: 'number', sides: 'shared', default: 200 },
            { key: 'retentionMonths', label: 'Retenção', unit: 'meses', type: 'number', sides: 'shared', default: 3, max: 144 },
          ],
        },
      ],
    },

    analytics: {
      id: 'analytics',
      kind: 'usage',
      label: 'Dados e analytics (Synapse, Data Factory ⇄ Redshift, Redshift Serverless, Glue)',
      azure: { name: 'Azure Synapse / Data Factory' },
      aws: { name: 'Amazon Redshift / AWS Glue' },
      items: [
        {
          id: 'warehouse',
          label: 'Data warehouse',
          product: { azure: 'Synapse dedicated SQL pool', aws: 'Amazon Redshift RA3' },
          fields: [
            {
              key: 'sku',
              label: 'Capacidade',
              type: 'option',
              sides: 'both',
              default: { azure: 'DW500c', aws: 'ra3.4xlarge-4' },
              options: { azure: skuOptions(SYNAPSE_DWU), aws: skuOptions(REDSHIFT_CONFIGS) },
              map: skuMap(SYNAPSE_DWU, REDSHIFT_CONFIGS),
            },
            // os dois podem ser pausados: só as horas ligadas são cobradas
            { key: 'hours', label: 'Horas ligado/mês', type: 'number', sides: 'shared', default: 730, max: 730 },
            { key: 'storageGb', label: 'Dados armazenados', unit: 'GB', type: 'number', sides: 'shared', default: 2048 },
          ],
        },
        {
          id: 'serverlessWarehouse',
          label: 'Data warehouse serverless',
          product: { azure: 'Synapse serverless SQL pool', aws: 'Amazon Redshift Serverless' },
          fields: [
            // Synapse serverless cobra por TB lido; o Redshift Serverless, por RPU-hora enquanto há consultas
            { key: 'tbScanned', label: 'Dados lidos pelas consultas (Azure)', unit: 'TB/mês', type: 'number', sides: 'shared', default: 10 },
            { key: 'rpu', label: 'Capacidade base (AWS)', unit: 'RPUs', type: 'number', sides: 'shared', default: 8, max: 1024 },
            { key: 'activeHours', label: 'Horas com consultas ativas (AWS)', unit: 'h/mês', type: 'number', sides: 'shared', default: 60, max: 730 },
            // Azure: dados no Data Lake (Blob Hot); AWS: Redshift Managed Storage
            { key: 'storageGb', label: 'Dados armazenados', unit: 'GB', type: 'number', sides: 'shared', default: 1024 },
          ],
        },
        {
          id: 'etl',
          label: 'ETL / orquestração',
          product: { azure: 'Azure Data Factory', aws: 'AWS Glue' },
          fields: [
            {
              key: 'mode',
              label: 'Tipo de execução',
              type: 'option',
              sides: 'both',
              default: { azure: 'dataflow', aws: 'glue' },
              options: {
                azure: [
                  { id: 'copy', name: 'Atividade de cópia (DIU)' },
                  { id: 'dataflow', name: 'Data flow General Purpose (vCores)' },
                ],
                aws: [
                  { id: 'glue', name: 'Glue ETL (Spark, DPU)' },
                  { id: 'flex', name: 'Glue Flex (DPU)' },
                ],
              },
              map: { copy: 'glue', dataflow: 'glue', glue: 'dataflow', flex: 'dataflow' },
            },
            { key: 'runs', label: 'Execuções', unit: 'por mês', type: 'number', sides: 'shared', default: 300 },
            { key: 'minutes', label: 'Duração média', unit: 'minutos', type: 'number', sides: 'shared', default: 15, max: 10080 },
            // 1 DPU = 4 vCPU e 16 GB: um data flow de 8 vCores equivale a 2 DPUs
            { key: 'units', label: 'Capacidade por execução (DIU ou vCores ⇄ DPUs)', type: 'number', sides: 'both', default: { azure: 8, aws: 2 }, max: 1000 },
            { key: 'activities', label: 'Atividades por execução (Azure)', type: 'number', sides: 'shared', default: 3, max: 1000 },
          ],
        },
      ],
    },
  },
};
