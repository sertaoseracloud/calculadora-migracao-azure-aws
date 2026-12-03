import { ER_GATEWAYS, LINK_DEDICATED_PORTS, LINK_SPEEDS, APP_SERVICE_PLANS, AWS_DB_SKUS, AWS_DOCDB_SKUS, AZURE_DOCDB_TIERS, CDN_AWS_GEOS, CDN_AZURE_ZONES, REDSHIFT_NODES, SYNAPSE_DWU, AWS_REDIS_SKUS, AWS_SQL_SKUS, AZURE_DB_SKUS, AZURE_REDIS_SKUS, MQ_BROKERS, MSK_BROKERS, DB_TERMS, azureDbReservable, azureRedisReservable } from '../catalog/catalog.data.js';
import type { DbSkuDef, Provider } from '../catalog/catalog.types.js';

/** Reservas (`1yr`/`3yr`) e savings plans de compute (`sp1yr`/`sp3yr`). */
export type ReservationTerm = '1yr' | '3yr' | 'sp1yr' | 'sp3yr';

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
  /**
   * Reservas (USD por hora equivalente). Azure: preço total do período ÷ horas, e o Windows soma a diferença de
   * licença do sob demanda (a reserva da Azure cobre só o compute). AWS: Reserved Instance Standard sem pagamento antecipado.
   * Savings plans (`sp1yr`/`sp3yr`): Azure savings plan for compute (Windows com a licença somada) e AWS Compute Savings
   * Plans sem pagamento antecipado.
   */
  reserved?: Partial<Record<ReservationTerm, { linux: Record<string, number>; windows: Record<string, number> }>>;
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
 * Bancos: `{engine}.instance.{sku}` (hora, sem HA), `{engine}.storage` e `{engine}.backup` (GB-mês); cache: `redis.{sku}`.
 * Reservas (hora equivalente, sem HA): `{engine}.reserved.{1yr|3yr}.{sku}` e `redis.reserved.{1yr|3yr}.{sku}`, só nos SKUs
 * que têm reserva publicada (`dbReservable` / `redisReservable`).
 */
function dbKeys(db: DbSkuDef[], redis: DbSkuDef[], dbReservable: (s: DbSkuDef) => boolean, redisReservable: (s: DbSkuDef) => boolean): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const engine of ['postgresql', 'mysql']) {
    for (const s of db) keys[`${engine}.instance.${s.id}`] = 'hora';
    for (const t of DB_TERMS) for (const s of db.filter(dbReservable)) keys[`${engine}.reserved.${t}.${s.id}`] = 'hora';
    keys[`${engine}.storage`] = 'GB-mês';
    keys[`${engine}.backup`] = 'GB-mês';
  }
  for (const s of redis) keys[`redis.${s.id}`] = 'hora';
  for (const t of DB_TERMS) for (const s of redis.filter(redisReservable)) keys[`redis.reserved.${t}.${s.id}`] = 'hora';
  keys['sqlserver.backup'] = 'GB-mês';
  return keys;
}

/**
 * SQL Server e NoSQL.
 * Azure: vCore-hora (compute e licença separados), adicional de redundância de zona por vCore, GB-mês;
 * Cosmos DB: milhão de RU (serverless) e 100 RU/s-hora (provisionado).
 */
const AZURE_EXTRA_KEYS: Record<string, string> = {
  'sqlserver.gp.vcore': 'vCore-hora',
  'sqlserver.gp.license': 'vCore-hora',
  'sqlserver.gp.zone': 'vCore-hora',
  'sqlserver.gp.storage': 'GB-mês',
  'sqlserver.gp.storageZone': 'GB-mês',
  'sqlserver.bc.vcore': 'vCore-hora',
  'sqlserver.bc.license': 'vCore-hora',
  'sqlserver.bc.storage': 'GB-mês',
  'nosql.serverless': 'milhão de RU',
  'nosql.provisioned': '100 RU/s-hora',
  'nosql.storage': 'GB-mês',
  // MongoDB compatível (Azure DocumentDB): nó-hora por tier e GB-mês provisionado
  ...Object.fromEntries(AZURE_DOCDB_TIERS.map((t) => [`docdb.node.${t.id}`, 'nó-hora'])),
  'docdb.storage': 'GB-mês',
  // containers e serverless
  'containers.vcpu': 'vCPU-hora',
  'containers.mem': 'GB-hora',
  'registry.basic': 'dia',
  'registry.standard': 'dia',
  'registry.premium': 'dia',
  'registry.storage': 'GB-mês',
  'functions.exec': 'milhão de execuções',
  'functions.gbs': 'GB-segundo',
  ...Object.fromEntries(APP_SERVICE_PLANS.map((p) => [`appService.${p.id}`, 'hora'])),
  // integração e mensageria
  'queues.base': 'hora por namespace',
  'queues.ops': 'milhão de operações',
  'events.ops': 'milhão de operações',
  'streaming.unit': 'TU-hora',
  'streaming.ingress': 'milhão de eventos',
  'api.consumption': 'milhão de chamadas',
  'api.standardv2.unit': 'unidade-hora',
  'api.standardv2.calls': 'milhão de chamadas',
  // rede, segurança e operação
  'nat.hour': 'hora',
  'nat.gb': 'GB',
  'vpn.VpnGw1': 'hora',
  'vpn.VpnGw2': 'hora',
  'vpn.VpnGw3': 'hora',
  'vpn.s2s': 'conexão-hora',
  // link dedicado (ExpressRoute Standard): circuito por velocidade e plano, saída medida e gateway
  ...Object.fromEntries(LINK_SPEEDS.flatMap((sp) => [[`link.metered.${sp.id}`, 'circuito-mês'], [`link.unlimited.${sp.id}`, 'circuito-mês']])),
  'link.egress': 'GB',
  ...Object.fromEntries(ER_GATEWAYS.map((g) => [`link.gateway.${g}`, 'hora'])),
  // Azure Backup de VMs: instância protegida (unidade de 500 GB) e armazenamento do cofre
  'backup.instance': 'instância protegida-mês',
  'backup.storage.lrs': 'GB-mês',
  'backup.storage.grs': 'GB-mês',
  // Service Bus Premium (unidade de mensageria) e Event Hubs Premium (unidade de processamento)
  'broker.unit': 'unidade-hora',
  'kafka.unit': 'unidade-hora',
  'kafka.storage': 'GB-mês',
  'firewall.hour': 'hora',
  'firewall.gb': 'GB',
  'dns.zone': 'zona-mês',
  'dns.queries': 'milhão de consultas',
  'secrets.ops': 'milhão de operações',
  // CDN (Front Door Standard/Premium): taxa base por perfil e preços por zona de entrega
  'cdn.base.standard': 'perfil-mês',
  'cdn.base.premium': 'perfil-mês',
  ...Object.fromEntries(
    CDN_AZURE_ZONES.flatMap((z) => [
      [`cdn.egress.${z}`, 'GB'],
      [`cdn.origin.${z}`, 'GB'],
      [`cdn.requests.standard.${z}`, 'milhão de requisições'],
      [`cdn.requests.premium.${z}`, 'milhão de requisições'],
    ]),
  ),
  'logs.ingest': 'GB',
  'logs.retention': 'GB-mês',
  // dados e analytics
  ...Object.fromEntries(SYNAPSE_DWU.map((d) => [`warehouse.${d.id}`, 'hora'])),
  'warehouse.storage': 'GB-mês',
  'warehouse.serverless.tb': 'TB processado',
  'etl.copy': 'DIU-hora',
  'etl.dataflow': 'vCore-hora',
  'etl.orchestration': 'mil execuções de atividade',
};

/** RDS for SQL Server: instância Single-AZ e Multi-AZ por edição; DynamoDB on-demand e provisionado. */
function awsExtraKeys(): Record<string, string> {
  const keys: Record<string, string> = { 'sqlserver.storage': 'GB-mês' };
  for (const ed of ['standard', 'enterprise']) {
    for (const s of AWS_SQL_SKUS) {
      // a AWS não oferece SQL Server Enterprise em instâncias de 2 vCPU
      if (ed === 'enterprise' && s.vcpu < 4) continue;
      keys[`sqlserver.${ed}.instance.${s.id}`] = 'hora';
      keys[`sqlserver.${ed}.multiAz.${s.id}`] = 'hora';
    }
  }
  Object.assign(keys, {
    'nosql.read': 'milhão de RRU',
    'nosql.write': 'milhão de WRU',
    'nosql.rcu': 'RCU-hora',
    'nosql.wcu': 'WCU-hora',
    'nosql.storage': 'GB-mês',
    // Amazon DocumentDB: instância-hora (padrão e I/O-Optimized), GB-mês e milhão de I/O (só no padrão)
    ...Object.fromEntries(AWS_DOCDB_SKUS.flatMap((s) => [[`docdb.instance.${s.id}`, 'hora'], [`docdb.iopt.${s.id}`, 'hora']])),
    'docdb.storage': 'GB-mês',
    'docdb.storage.iopt': 'GB-mês',
    'docdb.io': 'milhão de I/O',
    'containers.vcpu': 'vCPU-hora',
    'containers.mem': 'GB-hora',
    'registry.storage': 'GB-mês',
    'functions.exec': 'milhão de execuções',
    'functions.gbs': 'GB-segundo',
    'appRunner.vcpu': 'vCPU-hora',
    'appRunner.mem': 'GB-hora',
    'queues.ops': 'milhão de requisições',
    'events.ops': 'milhão de eventos',
    'streaming.unit': 'shard-hora',
    'streaming.ingress': 'milhão de PUT payload units',
    'api.rest': 'milhão de chamadas',
    'api.http': 'milhão de chamadas',
    'nat.hour': 'hora',
    'nat.gb': 'GB',
    'vpn.connection': 'conexão-hora',
    // Direct Connect: porta hospedada por velocidade, porta dedicada (1/10 Gbps) e saída de dados
    ...Object.fromEntries(LINK_SPEEDS.map((sp) => [`link.hosted.${sp.id}`, 'porta-hora'])),
    ...Object.fromEntries(LINK_DEDICATED_PORTS.map((d) => [`link.dedicated.${d.id}`, 'porta-hora'])),
    'link.egress': 'GB',
    // AWS Backup de EC2: snapshots do EBS (camadas padrão e de arquivamento)
    'backup.snapshot': 'GB-mês',
    'backup.snapshot.archive': 'GB-mês',
    // Amazon MQ for RabbitMQ (instância única ou cluster de 3 nós), MSK provisionado e SNS Standard
    ...Object.fromEntries(MQ_BROKERS.flatMap((b) => [[`broker.single.${b.id}`, 'broker-hora'], [`broker.cluster.${b.id}`, 'cluster-hora']])),
    'broker.storage': 'GB-mês',
    ...Object.fromEntries(MSK_BROKERS.map((b) => [`kafka.broker.${b.id}`, 'broker-hora'])),
    'kafka.storage': 'GB-mês',
    'sns.publish': 'milhão de publicações',
    'sns.http': 'milhão de entregas HTTP/S',
    'firewall.hour': 'endpoint-hora',
    'firewall.gb': 'GB',
    'dns.zone': 'zona-mês',
    'dns.queries': 'milhão de consultas',
    ...Object.fromEntries(
      CDN_AWS_GEOS.flatMap((g) => [
        [`cdn.egress.${g}`, 'GB'],
        [`cdn.origin.${g}`, 'GB'],
        [`cdn.requests.${g}`, 'milhão de requisições'],
      ]),
    ),
    'secrets.secret': 'segredo-mês',
    'secrets.ops': 'milhão de requisições',
    'logs.ingest': 'GB',
    'logs.retention': 'GB-mês',
    ...Object.fromEntries(REDSHIFT_NODES.map((n) => [`warehouse.node.${n}`, 'nó-hora'])),
    'warehouse.storage': 'GB-mês',
    'warehouse.serverless.rpu': 'RPU-hora',
    'etl.glue': 'DPU-hora',
    'etl.flex': 'DPU-hora',
  });
  return keys;
}

/**
 * Chaves de preço dos serviços de uso, com a unidade normalizada.
 * Requisições ficam sempre em USD por 10 mil operações (convenção da Azure).
 */
export const USAGE_PRICE_KEYS: Record<Provider, Record<string, string>> = {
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
    ...dbKeys(AZURE_DB_SKUS, AZURE_REDIS_SKUS, azureDbReservable, azureRedisReservable),
    ...AZURE_EXTRA_KEYS,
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
    ...dbKeys(AWS_DB_SKUS, AWS_REDIS_SKUS, () => true, () => true),
    ...awsExtraKeys(),
  },
};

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
