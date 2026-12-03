import { Injectable, Logger } from '@nestjs/common';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { LINK_DEDICATED_PORTS, LINK_SPEEDS, AWS_DB_SKUS, AWS_DOCDB_SKUS, AWS_REDIS_SKUS, AWS_SQL_SKUS, CATALOG, CDN_AWS_GEOS, DB_TERMS, MQ_BROKERS, MSK_BROKERS, REDSHIFT_NODES } from '../catalog/catalog.data.js';
import { fetchRetry } from './fetch-retry.js';
import type { PriceTier, RegionPrices } from './pricing.types.js';

export const AWS_BULK = 'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws';
const AWS_SP = 'https://pricing.us-east-1.amazonaws.com/savingsPlan/v1.0/aws/AWSComputeSavingsPlan/current/region_index.json';

interface AwsProduct {
  productFamily?: string;
  attributes: Record<string, string>;
}
interface AwsOffer {
  version: string;
  products: Record<string, AwsProduct>;
  terms: {
    OnDemand?: Record<
      string,
      Record<string, { priceDimensions: Record<string, { unit: string; beginRange?: string; description?: string; pricePerUnit: { USD: string } }> }>
    >;
    Reserved?: Record<
      string,
      Record<string, { termAttributes: Record<string, string>; priceDimensions: Record<string, { unit: string; pricePerUnit: { USD: string } }> }>
    >;
  };
}

/**
 * AWS Price List Bulk API (pública, sem autenticação).
 * https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/using-ppslong.html
 */
@Injectable()
export class AwsPricingClient {
  private readonly logger = new Logger(AwsPricingClient.name);
  private readonly compute = CATALOG.services.vm.aws;

  private async offer(service: string, region: string): Promise<AwsOffer> {
    return (await (await fetchRetry(`${AWS_BULK}/${service}/current/${region}/index.json`)).json()) as AwsOffer;
  }

  private onDemand(offer: AwsOffer, region: string, predicate: (p: AwsProduct) => boolean) {
    const out: { unit: string; usd: number; from: number; description: string }[] = [];
    for (const [sku, p] of Object.entries(offer.products)) {
      if (p.attributes.regionCode && p.attributes.regionCode !== region) continue;
      if (!predicate(p)) continue;
      for (const t of Object.values(offer.terms.OnDemand?.[sku] ?? {})) {
        for (const pd of Object.values(t.priceDimensions)) {
          out.push({ unit: pd.unit, usd: Number(pd.pricePerUnit.USD), from: Number(pd.beginRange ?? 0), description: pd.description ?? '' });
        }
      }
    }
    return out;
  }

  /**
   * Compute Savings Plans sem pagamento antecipado (1 e 3 anos) para as instâncias do catálogo, Linux e Windows com
   * licença incluída. O arquivo regional (~450 MB, JSON indentado) é lido em streaming, linha a linha: a descrição abre
   * cada plano e cada taxa traz o tipo de uso, a operação e o preço, nessa ordem.
   */
  private async savingsPlans(region: string, r: RegionPrices, wanted: Set<string>, versions: Record<string, string>) {
    const index = (await (await fetchRetry(AWS_SP)).json()) as { regions: { regionCode: string; versionUrl: string }[] };
    const entry = index.regions.find((x) => x.regionCode === region);
    if (!entry) return;
    versions.AWSComputeSavingsPlan = entry.versionUrl.split('/').at(-3) ?? '';
    const res = await fetchRetry(new URL(entry.versionUrl, AWS_SP).href);
    const rl = createInterface({ input: Readable.fromWeb(res.body as NodeReadableStream), crlfDelay: Infinity });
    const value = (line: string) => /:\s*"([^"]*)"/.exec(line)?.[1] ?? '';
    let term: 'sp1yr' | 'sp3yr' | null = null;
    let usage = '';
    let operation = '';
    for await (const raw of rl) {
      const line = raw.trimStart();
      if (line.startsWith('"description"')) {
        const m = /"([13]) year No Upfront Compute Savings Plan"/.exec(line);
        term = m ? (m[1] === '1' ? 'sp1yr' : 'sp3yr') : null;
      } else if (!term) {
        continue;
      } else if (line.startsWith('"discountedUsageType"')) {
        usage = value(line);
      } else if (line.startsWith('"discountedOperation"')) {
        operation = value(line);
      } else if (line.startsWith('"price"')) {
        // Linux = RunInstances; Windows com licença incluída = RunInstances:0002; só tenancy compartilhada (BoxUsage)
        const type = /^(?:[A-Z0-9]+-)?BoxUsage:(.+)$/.exec(usage)?.[1];
        const os = operation === 'RunInstances' ? 'linux' : operation === 'RunInstances:0002' ? 'windows' : null;
        if (type && os && wanted.has(type)) ((r.reserved ??= {})[term] ??= { linux: {}, windows: {} })[os][type] = Number(value(line));
        usage = operation = '';
      }
    }
  }

  /**
   * Reserva Standard por prazo (USD por hora equivalente): sem pagamento antecipado quando existe; senão, parcial com a
   * entrada amortizada nas horas do período (o RDS não vende 3 anos sem entrada).
   */
  private reserved(offer: AwsOffer, region: string, predicate: (p: AwsProduct) => boolean) {
    const out: Partial<Record<'1yr' | '3yr', { usd: number; from: number }[]>> = {};
    const best: Partial<Record<'1yr' | '3yr', { usd: number; rank: number }>> = {};
    for (const [sku, p] of Object.entries(offer.products)) {
      if (p.attributes.regionCode && p.attributes.regionCode !== region) continue;
      if (!predicate(p)) continue;
      for (const t of Object.values(offer.terms.Reserved?.[sku] ?? {})) {
        const lease = t.termAttributes.LeaseContractLength;
        if ((lease !== '1yr' && lease !== '3yr') || (t.termAttributes.OfferingClass ?? 'standard') !== 'standard') continue;
        const rank = { 'No Upfront': 1, 'Partial Upfront': 2 }[t.termAttributes.PurchaseOption];
        if (!rank || (best[lease] && best[lease]!.rank <= rank)) continue;
        const dims = Object.values(t.priceDimensions);
        const hourly = Number(dims.find((d) => d.unit === 'Hrs')?.pricePerUnit.USD ?? 0);
        const upfront = Number(dims.find((d) => d.unit === 'Quantity')?.pricePerUnit.USD ?? 0);
        const years = lease === '1yr' ? 1 : 3;
        best[lease] = { usd: Math.round((hourly + upfront / (years * 8760)) * 1e6) / 1e6, rank };
      }
    }
    for (const lease of ['1yr', '3yr'] as const) if (best[lease]) out[lease] = [{ usd: best[lease]!.usd, from: 0 }];
    return out;
  }

  /** Serviços de uso (armazenamento e rede). Chaves em USAGE_PRICE_KEYS.aws; requisições em USD por 10 mil. */
  private async usage(region: string, elb: AwsOffer, versions: Record<string, string>): Promise<Record<string, PriceTier[]>> {
    const u: Record<string, PriceTier[]> = {};
    const ut = (p: AwsProduct) => p.attributes.usagetype ?? '';
    // `mult` muda a unidade (ex.: por requisição → por milhão): o início da faixa vai para a mesma unidade
    const tiers = (rows: { usd: number; from: number }[], mult = 1): PriceTier[] =>
      [...new Map(rows.map((r) => [r.from / mult, Math.round(r.usd * mult * 1e12) / 1e12]))]
        .map(([from, price]) => ({ from, price }))
        .sort((a, b) => a.from - b.from);
    const set = (key: string, rows: { usd: number; from: number }[], mult = 1) => {
      if (rows.length) u[key] = tiers(rows, mult);
    };
    const PER_10K = 10_000;

    const s3 = await this.offer('AmazonS3', region);
    versions.AmazonS3 = s3.version;
    const storage = (volumeType: string) =>
      this.onDemand(s3, region, (p) => p.productFamily === 'Storage' && p.attributes.volumeType === volumeType);
    const requests = (group: string, usage: RegExp) =>
      this.onDemand(s3, region, (p) => p.productFamily === 'API Request' && p.attributes.group === group && usage.test(ut(p)));
    set('objects.standard.storage', storage('Standard'));
    set('objects.standard.write', requests('S3-API-Tier1', /Requests-Tier1$/), PER_10K);
    set('objects.standard.read', requests('S3-API-Tier2', /Requests-Tier2$/), PER_10K);
    set('objects.standard_ia.storage', storage('Standard - Infrequent Access'));
    set('objects.standard_ia.write', requests('S3-API-SIA-Tier1', /Requests-SIA-Tier1$/), PER_10K);
    set('objects.standard_ia.read', requests('S3-API-SIA-Tier2', /Requests-SIA-Tier2$/), PER_10K);

    // Deep Archive tem oferta própria; "leitura" = pedido de restauração padrão
    const gda = await this.offer('AmazonS3GlacierDeepArchive', region);
    versions.AmazonS3GlacierDeepArchive = gda.version;
    set('objects.deep_archive.storage', this.onDemand(gda, region, (p) => /TimedStorage-GDA-ByteHrs$/.test(ut(p))));
    const gdaReq = (re: RegExp) => this.onDemand(gda, region, (p) => /Requests-GDA-Tier\d$/.test(ut(p))).filter((r) => re.test(r.description));
    set('objects.deep_archive.write', gdaReq(/ PutObject requests to Glacier Deep Archive/).slice(0, 1), PER_10K);
    set('objects.deep_archive.read', gdaReq(/ Standard requests to Glacier Deep Archive/).slice(0, 1), PER_10K);

    const efs = await this.offer('AmazonEFS', region);
    versions.AmazonEFS = efs.version;
    set('files.standard.storage', this.onDemand(efs, region, (p) => p.productFamily === 'Storage' && /(^|-)TimedStorage-ByteHrs$/.test(ut(p))));
    set('files.ia.storage', this.onDemand(efs, region, (p) => p.productFamily === 'Storage' && /(^|-)IATimedStorage-ByteHrs$/.test(ut(p))));

    const alb = (re: RegExp) =>
      this.onDemand(elb, region, (p) => p.productFamily === 'Load Balancer-Application' && re.test(ut(p)) && !/Outposts|TS-|Reserved/.test(ut(p)));
    set('appGateway.fixed', alb(/LoadBalancerUsage$/));
    set('appGateway.unit', alb(/LCUUsage$/));

    // Saída para a internet; a franquia de 100 GB/mês é por conta e não aparece aqui
    const dt = await this.offer('AWSDataTransfer', region);
    versions.AWSDataTransfer = dt.version;
    set(
      'egress',
      this.onDemand(
        dt,
        region,
        (p) => p.attributes.fromRegionCode === region && p.attributes.toLocation === 'External' && p.attributes.transferType === 'AWS Outbound',
      ),
    );

    // RDS: instância Single-AZ (Multi-AZ custa o dobro, aplicado no cálculo), gp3 e backup além da franquia
    const rds = await this.offer('AmazonRDS', region);
    versions.AmazonRDS = rds.version;
    for (const [key, engine] of [['postgresql', 'PostgreSQL'], ['mysql', 'MySQL']] as const) {
      // o arquivo regional também traz Local Zones e Outposts
      const of = (p: AwsProduct) => p.attributes.databaseEngine === engine && (p.attributes.locationType ?? 'AWS Region') === 'AWS Region';
      for (const s of AWS_DB_SKUS) {
        const instance = (p: AwsProduct) =>
          p.productFamily === 'Database Instance' &&
          of(p) &&
          p.attributes.instanceType === s.id &&
          p.attributes.deploymentOption === 'Single-AZ' &&
          /(^|-)InstanceUsage:/.test(ut(p));
        set(`${key}.instance.${s.id}`, this.onDemand(rds, region, instance));
        const ri = this.reserved(rds, region, instance);
        for (const term of DB_TERMS) set(`${key}.reserved.${term}.${s.id}`, ri[term] ?? []);
      }
      set(
        `${key}.storage`,
        this.onDemand(rds, region, (p) => p.productFamily === 'Database Storage' && of(p) && /(^|-)RDS:GP3-Storage$/.test(ut(p))),
      );
      set(
        `${key}.backup`,
        this.onDemand(rds, region, (p) => p.productFamily === 'Storage Snapshot' && of(p) && /(^|-)RDS:ChargedBackupUsage$/.test(ut(p))),
      );
    }

    // RDS for SQL Server com licença incluída: Single-AZ e Multi-AZ (o Multi-AZ não é exatamente o dobro)
    const sql = (p: AwsProduct) =>
      p.attributes.databaseEngine === 'SQL Server' &&
      p.attributes.licenseModel === 'License included' &&
      (p.attributes.locationType ?? 'AWS Region') === 'AWS Region';
    for (const [key, edition] of [['standard', 'Standard'], ['enterprise', 'Enterprise']] as const) {
      for (const s of AWS_SQL_SKUS) {
        const instance = (deployment: string, usage: RegExp) =>
          this.onDemand(
            rds,
            region,
            (p) =>
              p.productFamily === 'Database Instance' &&
              sql(p) &&
              p.attributes.databaseEdition === edition &&
              p.attributes.instanceType === s.id &&
              p.attributes.deploymentOption === deployment &&
              usage.test(ut(p)),
          );
        set(`sqlserver.${key}.instance.${s.id}`, instance('Single-AZ', /(^|-)InstanceUsage:/));
        set(`sqlserver.${key}.multiAz.${s.id}`, instance('Multi-AZ', /(^|-)MirrorUsage:/));
      }
    }
    set(
      'sqlserver.storage',
      this.onDemand(
        rds,
        region,
        (p) => p.productFamily === 'Database Storage' && p.attributes.databaseEngine === 'SQL Server' && /(^|-)RDS:GP3-Storage$/.test(ut(p)),
      ).slice(0, 1),
    );
    set(
      'sqlserver.backup',
      this.onDemand(
        rds,
        region,
        (p) => p.productFamily === 'Storage Snapshot' && p.attributes.databaseEngine === 'SQL Server' && /(^|-)RDS:ChargedBackupUsage$/.test(ut(p)),
      ).slice(0, 1),
    );

    // DynamoDB classe Standard; franquias gratuitas por conta (faixa inicial) são descartadas
    const ddb = await this.offer('AmazonDynamoDB', region);
    versions.AmazonDynamoDB = ddb.version;
    const paid = (re: RegExp) => {
      // exclui a classe Standard-IA ("IA-") e as variantes replicadas
      const rows = this.onDemand(ddb, region, (p) => re.test(ut(p)) && !/(^|-)IA-|Repl/.test(ut(p)));
      const last = rows.sort((a, b) => b.from - a.from)[0];
      return last ? [{ ...last, from: 0 }] : [];
    };
    set('nosql.read', paid(/(^|-)ReadRequestUnits$/), 1e6);
    set('nosql.write', paid(/(^|-)WriteRequestUnits$/), 1e6);
    set('nosql.rcu', paid(/(^|-)ReadCapacityUnit-Hrs$/));
    set('nosql.wcu', paid(/(^|-)WriteCapacityUnit-Hrs$/));
    set('nosql.storage', paid(/(^|-)TimedStorage-ByteHrs$/));

    // Amazon DocumentDB: instância (padrão e I/O-Optimized), armazenamento e I/O (exclui elastic clusters e serverless)
    const doc = await this.offer('AmazonDocDB', region);
    versions.AmazonDocDB = doc.version;
    for (const s of AWS_DOCDB_SKUS) {
      const inst = (re: RegExp) =>
        this.onDemand(doc, region, (p) => p.productFamily === 'Database Instance' && p.attributes.instanceType === s.id && re.test(ut(p)));
      set(`docdb.instance.${s.id}`, inst(/(^|-)InstanceUsage:/));
      set(`docdb.iopt.${s.id}`, inst(/(^|-)InstanceUsageIOOptimized:/));
    }
    set('docdb.storage', this.onDemand(doc, region, (p) => p.productFamily === 'Database Storage' && /(^|-)StorageUsage$/.test(ut(p)) && !/Elastic|IO-Optimized/.test(ut(p))));
    set('docdb.storage.iopt', this.onDemand(doc, region, (p) => p.productFamily === 'Database Storage' && /(^|-)IO-OptimizedStorageUsage$/.test(ut(p))));
    set('docdb.io', this.onDemand(doc, region, (p) => p.productFamily === 'System Operation' && /(^|-)StorageIOUsage$/.test(ut(p))), 1e6);

    // Fargate (Linux x86): vCPU-hora e GB-hora
    const ecs = await this.offer('AmazonECS', region);
    versions.AmazonECS = ecs.version;
    set('containers.vcpu', this.onDemand(ecs, region, (p) => /(^|-)Fargate-vCPU-Hours:perCPU$/.test(ut(p))));
    set('containers.mem', this.onDemand(ecs, region, (p) => /(^|-)Fargate-GB-Hours$/.test(ut(p))));

    const ecr = await this.offer('AmazonECR', region);
    versions.AmazonECR = ecr.version;
    set('registry.storage', this.onDemand(ecr, region, (p) => /(^|-)TimedStorage-ByteHrs$/.test(ut(p))));

    // Lambda x86: requisições por milhão e GB-segundo com faixas de volume
    const lambda = await this.offer('AWSLambda', region);
    versions.AWSLambda = lambda.version;
    set('functions.exec', this.onDemand(lambda, region, (p) => /^([A-Z0-9]+-)?Request$/.test(ut(p))), 1e6);
    set('functions.gbs', this.onDemand(lambda, region, (p) => /^([A-Z0-9]+-)?Lambda-GB-Second$/.test(ut(p))));

    // App Runner não existe em todas as regiões (ver `unavailable` no catálogo)
    const noAppRunner = CATALOG.regions.aws.find((r) => r.id === region)?.unavailable?.includes('appRunner.');
    if (!noAppRunner) {
      const ar = await this.offer('AWSAppRunner', region);
      versions.AWSAppRunner = ar.version;
      set('appRunner.vcpu', this.onDemand(ar, region, (p) => /(^|-)AppRunner-vCPU-hours$/.test(ut(p))));
      set('appRunner.mem', this.onDemand(ar, region, (p) => /(^|-)AppRunner-GB-hours$/.test(ut(p))));
    }

    // Integração: SQS Standard, EventBridge (eventos personalizados), Kinesis provisionado e API Gateway
    const sqs = await this.offer('AWSQueueService', region);
    versions.AWSQueueService = sqs.version;
    // o tipo de uso varia por região: "Requests-RBP" (us-east-1) ou "USE2-Requests-Tier1"
    set('queues.ops', this.onDemand(sqs, region, (p) => /(^|-)Requests-(RBP|Tier1)$/.test(ut(p)) && p.attributes.queueType === 'Standard'), 1e6);
    const evb = await this.offer('AWSEvents', region);
    versions.AWSEvents = evb.version;
    set('events.ops', this.onDemand(evb, region, (p) => /(^|-)Event-64K-Chunks$/.test(ut(p)) && p.attributes.eventType === 'Custom Event'), 1e6);
    const kin = await this.offer('AmazonKinesis', region);
    versions.AmazonKinesis = kin.version;
    set('streaming.unit', this.onDemand(kin, region, (p) => /(^|-)Storage-ShardHour$/.test(ut(p))));
    set('streaming.ingress', this.onDemand(kin, region, (p) => /(^|-)PutRequestPayloadUnits$/.test(ut(p))), 1e6);
    // descarta a franquia gratuita mensal (faixa de preço zero) e cobra desde a primeira unidade
    const noFree = (rows: { usd: number; from: number }[]) => rows.filter((r) => r.usd > 0).map((r) => ({ ...r, from: 0 }));
    const sns = await this.offer('AmazonSNS', region);
    versions.AmazonSNS = sns.version;
    set('sns.publish', noFree(this.onDemand(sns, region, (p) => /(^|-)Requests-Tier1$/.test(ut(p)))), 1e6);
    set('sns.http', noFree(this.onDemand(sns, region, (p) => /(^|-)DeliveryAttempts-HTTP$/.test(ut(p)))), 1e6);
    /** tipo de uso exato, com ou sem o prefixo da região (ex.: USE1-Kafka.m7g.large) */
    const isUsage = (usage: string, name: string) => usage === name || usage.endsWith(`-${name}`);
    // Amazon MQ for RabbitMQ: o tipo de uso abrevia os tamanhos maiores (mq.m7g.2xl)
    const mq = await this.offer('AmazonMQ', region);
    versions.AmazonMQ = mq.version;
    for (const b of MQ_BROKERS) {
      const usage = (kind: string) => (p: AwsProduct) => isUsage(ut(p), `RabbitMQ-${kind}-InstanceUsage:${b.usage}`);
      set(`broker.single.${b.id}`, this.onDemand(mq, region, usage('Single')));
      set(`broker.cluster.${b.id}`, this.onDemand(mq, region, usage('3')));
    }
    set('broker.storage', this.onDemand(mq, region, (p) => /(^|-)TimedStorage-RabbitMQ-ByteHrs$/.test(ut(p))));
    const msk = await this.offer('AmazonMSK', region);
    versions.AmazonMSK = msk.version;
    for (const b of MSK_BROKERS) {
      set(`kafka.broker.${b.id}`, this.onDemand(msk, region, (p) => isUsage(ut(p), b.id.replace(/^kafka/, 'Kafka'))));
    }
    set('kafka.storage', this.onDemand(msk, region, (p) => /(^|-)Kafka\.Storage\.GP2$/.test(ut(p))));
    const apigw = await this.offer('AmazonApiGateway', region);
    versions.AmazonApiGateway = apigw.version;
    set('api.rest', this.onDemand(apigw, region, (p) => /(^|-)ApiGatewayRequest$/.test(ut(p))), 1e6);
    set('api.http', this.onDemand(apigw, region, (p) => /(^|-)ApiGatewayHttpRequest$/.test(ut(p))), 1e6);

    // Rede, segurança e operação (o NAT Gateway vem do CSV do EC2, mais abaixo)
    const vpc = await this.offer('AmazonVPC', region);
    versions.AmazonVPC = vpc.version;
    set('vpn.connection', this.onDemand(vpc, region, (p) => /(^|-)VPN-Usage-Hours:ipsec\.1$/.test(ut(p))));
    // Direct Connect: preço mais comum entre os locais da região (porta) e saída para os locais da própria região
    const dx = await this.offer('AWSDirectConnect', region);
    versions.AWSDirectConnect = dx.version;
    const mode = (rows: { usd: number; from: number }[]) => {
      const count = new Map<number, number>();
      for (const r of rows) count.set(r.usd, (count.get(r.usd) ?? 0) + 1);
      const best = [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
      return best ? [{ usd: best[0], from: 0 }] : [];
    };
    const port = (suffix: string) =>
      mode(this.onDemand(dx, region, (p) => p.productFamily === 'Direct Connect' && !!p.attributes.directConnectLocation && ut(p).endsWith(`-${suffix}`)));
    for (const sp of LINK_SPEEDS) set(`link.hosted.${sp.id}`, port(`HCPortUsage:${sp.aws}`));
    for (const d of LINK_DEDICATED_PORTS) set(`link.dedicated.${d.id}`, port(`PortUsage:${d.aws}`));
    const out = (type: string) =>
      this.onDemand(dx, region, (p) => p.productFamily === 'Data Transfer' && p.attributes.transferType === type && /-DataXfer-Out$/.test(ut(p)));
    const intra = mode(out('IntraRegion Outbound'));
    const inter = out('InterRegion Outbound').sort((a, b) => a.usd - b.usd).slice(0, 1).map((r) => ({ ...r, from: 0 }));
    set('link.egress', intra.length ? intra : inter);
    const nfw = await this.offer('AWSNetworkFirewall', region);
    versions.AWSNetworkFirewall = nfw.version;
    set('firewall.hour', this.onDemand(nfw, region, (p) => /^([A-Z0-9]+-)?Endpoint-Hour$/.test(ut(p))));
    set('firewall.gb', this.onDemand(nfw, region, (p) => /^([A-Z0-9]+-)?Traffic-GB-Processed$/.test(ut(p))));
    // Route 53 tem preço global (oferta sem região)
    const r53 = (await (await fetchRetry(`${AWS_BULK}/AmazonRoute53/current/index.json`)).json()) as AwsOffer;
    versions.AmazonRoute53 = r53.version;
    set('dns.zone', this.onDemand(r53, region, (p) => ut(p) === 'HostedZone'));
    set('dns.queries', this.onDemand(r53, region, (p) => ut(p) === 'DNS-Queries'), 1e6);

    // CloudFront: oferta global, preço por região de preço da borda (US, EU, SA, JP, AP, AU, IN, ME)
    const cf = (await (await fetchRetry(`${AWS_BULK}/AmazonCloudFront/current/index.json`)).json()) as AwsOffer;
    versions.AmazonCloudFront = cf.version;
    for (const g of CDN_AWS_GEOS) {
      const geo = g.toUpperCase();
      set(`cdn.egress.${g}`, this.onDemand(cf, region, (p) => ut(p) === `${geo}-DataTransfer-Out-Bytes`));
      set(`cdn.origin.${g}`, this.onDemand(cf, region, (p) => ut(p) === `${geo}-DataTransfer-Out-OBytes`));
      set(`cdn.requests.${g}`, this.onDemand(cf, region, (p) => ut(p) === `${geo}-Requests-Tier2-HTTPS`), 1e6);
    }
    const sm = await this.offer('AWSSecretsManager', region);
    versions.AWSSecretsManager = sm.version;
    set('secrets.secret', this.onDemand(sm, region, (p) => /(^|-)AWSSecretsManager-Secrets?$/.test(ut(p))));
    set('secrets.ops', this.onDemand(sm, region, (p) => /(^|-)AWSSecretsManager-?APIRequests?$/.test(ut(p))), 1e6);
    const cw = await this.offer('AmazonCloudWatch', region);
    versions.AmazonCloudWatch = cw.version;
    set('logs.ingest', this.onDemand(cw, region, (p) => /(^|-)DataProcessing-Bytes$/.test(ut(p)) && p.attributes.group === 'Ingested Logs').slice(0, 1));
    set(
      'logs.retention',
      this.onDemand(cw, region, (p) => p.productFamily === 'Storage Snapshot' && /^([A-Z0-9]+-)?TimedStorage-ByteHrs$/.test(ut(p)) && !/^Global-/.test(ut(p))).slice(0, 1),
    );

    // Dados e analytics: Redshift RA3 provisionado (nó-hora + managed storage), Redshift Serverless e Glue
    const rs = await this.offer('AmazonRedshift', region);
    versions.AmazonRedshift = rs.version;
    for (const node of REDSHIFT_NODES) {
      set(`warehouse.node.${node}`, this.onDemand(rs, region, (p) => p.productFamily === 'Compute Instance' && ut(p).endsWith(`Node:${node}`)));
    }
    set('warehouse.storage', this.onDemand(rs, region, (p) => /(^|-)RMS:ra3\./.test(ut(p))).slice(0, 1));
    // Redshift Serverless sob demanda (exclui as reservas de capacidade "-CR-")
    set('warehouse.serverless.rpu', this.onDemand(rs, region, (p) => /(^|-)Redshift:ServerlessUsage$/.test(ut(p))));
    const glue = await this.offer('AWSGlue', region);
    versions.AWSGlue = glue.version;
    set('etl.glue', this.onDemand(glue, region, (p) => /(^|-)ETL-DPU-Hour$/.test(ut(p))));
    set('etl.flex', this.onDemand(glue, region, (p) => /(^|-)ETL-Flex-DPU-Hour$/.test(ut(p))));

    // ElastiCache Redis OSS por nó (exclui extended support e variantes)
    const ec = await this.offer('AmazonElastiCache', region);
    versions.AmazonElastiCache = ec.version;
    for (const s of AWS_REDIS_SKUS) {
      const node = (p: AwsProduct) =>
        p.productFamily === 'Cache Instance' &&
        p.attributes.cacheEngine === 'Redis' &&
        (p.attributes.locationType ?? 'AWS Region') === 'AWS Region' &&
        p.attributes.instanceType === s.id &&
        /(^|-)NodeUsage:/.test(ut(p)) &&
        !/ExtendedSupport|SyncDurability/.test(ut(p));
      set(`redis.${s.id}`, this.onDemand(ec, region, node));
      const ri = this.reserved(ec, region, node);
      for (const term of DB_TERMS) set(`redis.reserved.${term}.${s.id}`, ri[term] ?? []);
    }
    return u;
  }

  async region(region: string): Promise<{ prices: RegionPrices; versions: Record<string, string> }> {
    const r: RegionPrices = { tiers: {}, instances: {}, instancesWindows: {}, disks: {}, loadBalancer: null, usage: {} };
    const versions: Record<string, string> = {};
    const ut = (p: AwsProduct) => p.attributes.usagetype ?? '';

    // EKS — extended support é cobrado ADICIONALMENTE ao preço por cluster
    const eks = await this.offer('AmazonEKS', region);
    versions.AmazonEKS = eks.version;
    const perCluster = this.onDemand(eks, region, (p) => /AmazonEKS-Hours:perCluster$/.test(ut(p)) && !/Outposts/.test(ut(p)))[0];
    const extended = this.onDemand(eks, region, (p) => /AmazonEKS-Hours:extendedSupport$/.test(ut(p)))[0];
    if (perCluster) r.tiers.standard = perCluster.usd;
    if (perCluster && extended) r.tiers.extended = Math.round((perCluster.usd + extended.usd) * 1e6) / 1e6;

    const elb = await this.offer('AWSELB', region);
    versions.AWSELB = elb.version;
    const nlb = this.onDemand(
      elb,
      region,
      (p) => p.productFamily === 'Load Balancer-Network' && /LoadBalancerUsage$/.test(ut(p)) && !/TS-LoadBalancerUsage$/.test(ut(p)),
    )[0];
    if (nlb) r.loadBalancer = nlb.usd;

    r.usage = await this.usage(region, elb, versions);

    // EC2 + EBS — CSV regional grande (~200–300 MB) processado em streaming
    const wanted = new Set(this.compute.instances.map((i) => i.id));
    const wantedVol = new Set(this.compute.disks.map((d) => d.id));
    const res = await fetchRetry(`${AWS_BULK}/AmazonEC2/current/${region}/index.csv`);
    const rl = createInterface({ input: Readable.fromWeb(res.body as NodeReadableStream), crlfDelay: Infinity });
    let idx: Record<string, number> | null = null;
    let lines = 0;
    for await (const line of rl) {
      lines++;
      if (!idx) {
        if (line.startsWith('"Version"')) versions.AmazonEC2 = parseCsvLine(line)[1];
        if (line.startsWith('"SKU"')) {
          const map: Record<string, number> = {};
          parseCsvLine(line).forEach((h, i) => (map[h] = i));
          idx = map;
        }
        continue;
      }
      const isReserved = line.includes('"Reserved"');
      if (!line.includes('"OnDemand"') && !isReserved) continue; // filtro rápido
      const isCompute = line.includes('"Compute Instance"');
      const isStorage = line.includes('"Storage"');
      const isNat = line.includes('"NAT Gateway"');
      const isSnapshot = line.includes('"Storage Snapshot"');
      if (!isCompute && !isStorage && !isNat && !isSnapshot) continue;

      const f = parseCsvLine(line);
      const term = f[idx.TermType];
      if (term !== 'OnDemand' && term !== 'Reserved') continue;
      // reservas: só instâncias, Standard sem pagamento antecipado (preço por hora)
      if (term === 'Reserved' && !(isCompute && f[idx.OfferingClass] === 'standard' && f[idx.PurchaseOption] === 'No Upfront')) continue;
      // O CSV regional inclui Local Zones / Wavelength / Outposts: só a região em si
      if (f[idx['Location Type']] !== 'AWS Region' || f[idx['Region Code']] !== region) continue;

      if (isCompute && f[idx['Product Family']] === 'Compute Instance') {
        const type = f[idx['Instance Type']];
        const os = f[idx['Operating System']];
        if (
          wanted.has(type) &&
          (os === 'Linux' || os === 'Windows') &&
          f[idx.Tenancy] === 'Shared' &&
          f[idx['Pre Installed S/W']] === 'NA' &&
          f[idx.CapacityStatus] === 'Used' &&
          // Windows com licença incluída também aparece como 'No License required'
          f[idx['License Model']] === 'No License required' &&
          f[idx.Unit] === 'Hrs'
        ) {
          const price = Number(f[idx.PricePerUnit]);
          if (term === 'OnDemand') (os === 'Windows' ? r.instancesWindows : r.instances)[type] = price;
          else {
            const lease = f[idx.LeaseContractLength] === '1yr' ? '1yr' : f[idx.LeaseContractLength] === '3yr' ? '3yr' : null;
            if (lease) ((r.reserved ??= {})[lease] ??= { linux: {}, windows: {} })[os === 'Windows' ? 'windows' : 'linux'][type] = price;
          }
        }
      } else if (isStorage && f[idx['Product Family']] === 'Storage') {
        const vol = f[idx['Volume API Name']];
        // ignora variantes multi-AZ (preço dobrado)
        const multiAz = /multi-az/i.test(f[idx.PriceDescription]) || /multi/i.test(f[idx['EBS AZ Configuration']] ?? '');
        if (wantedVol.has(vol) && f[idx.Unit] === 'GB-Mo' && !multiAz) r.disks[vol] = Number(f[idx.PricePerUnit]);
      } else if (isNat && f[idx['Product Family']] === 'NAT Gateway') {
        // NAT Gateway padrão (exclui o regional e o de banda provisionada)
        const usage = f[idx.usageType] ?? '';
        const price = [{ from: 0, price: Number(f[idx.PricePerUnit]) }];
        if (/(^|-)NatGateway-Hours$/.test(usage)) r.usage['nat.hour'] = price;
        if (/(^|-)NatGateway-Bytes$/.test(usage)) r.usage['nat.gb'] = price;
      } else if (isSnapshot && f[idx['Product Family']] === 'Storage Snapshot') {
        // snapshots do EBS (é como o AWS Backup cobra o backup de EC2): camada padrão e de arquivamento
        const usage = f[idx.usageType] ?? '';
        const price = [{ from: 0, price: Number(f[idx.PricePerUnit]) }];
        if (/(^|-)EBS:SnapshotUsage$/.test(usage)) r.usage['backup.snapshot'] = price;
        if (/(^|-)EBS:SnapshotArchiveStorage$/.test(usage)) r.usage['backup.snapshot.archive'] = price;
      }
    }
    this.logger.log(`AWS ${region}: ${lines.toLocaleString('pt-BR')} linhas EC2 processadas`);
    await this.savingsPlans(region, r, wanted, versions);
    return { prices: r, versions };
  }
}

/** Parser de uma linha CSV com aspas e "" escapado. */
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}
