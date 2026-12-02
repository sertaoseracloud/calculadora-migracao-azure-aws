import { Injectable, Logger } from '@nestjs/common';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { CATALOG } from '../catalog/catalog.data.js';
import { fetchRetry } from './fetch-retry.js';
import type { RegionPrices } from './pricing.types.js';

export const AWS_BULK = 'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws';

interface AwsProduct {
  productFamily?: string;
  attributes: Record<string, string>;
}
interface AwsOffer {
  version: string;
  products: Record<string, AwsProduct>;
  terms: { OnDemand?: Record<string, Record<string, { priceDimensions: Record<string, { unit: string; pricePerUnit: { USD: string } }> }>> };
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
    const out: { unit: string; usd: number }[] = [];
    for (const [sku, p] of Object.entries(offer.products)) {
      if (p.attributes.regionCode && p.attributes.regionCode !== region) continue;
      if (!predicate(p)) continue;
      for (const t of Object.values(offer.terms.OnDemand?.[sku] ?? {})) {
        for (const pd of Object.values(t.priceDimensions)) out.push({ unit: pd.unit, usd: Number(pd.pricePerUnit.USD) });
      }
    }
    return out;
  }

  async region(region: string): Promise<{ prices: RegionPrices; versions: Record<string, string> }> {
    const r: RegionPrices = { tiers: {}, instances: {}, instancesWindows: {}, disks: {}, loadBalancer: null };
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
      if (!line.includes('"OnDemand"')) continue; // filtro rápido
      const isCompute = line.includes('"Compute Instance"');
      const isStorage = line.includes('"Storage"');
      if (!isCompute && !isStorage) continue;

      const f = parseCsvLine(line);
      if (f[idx.TermType] !== 'OnDemand') continue;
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
          (os === 'Windows' ? r.instancesWindows : r.instances)[type] = Number(f[idx.PricePerUnit]);
        }
      } else if (isStorage && f[idx['Product Family']] === 'Storage') {
        const vol = f[idx['Volume API Name']];
        // ignora variantes multi-AZ (preço dobrado)
        const multiAz = /multi-az/i.test(f[idx.PriceDescription]) || /multi/i.test(f[idx['EBS AZ Configuration']] ?? '');
        if (wantedVol.has(vol) && f[idx.Unit] === 'GB-Mo' && !multiAz) r.disks[vol] = Number(f[idx.PricePerUnit]);
      }
    }
    this.logger.log(`AWS ${region}: ${lines.toLocaleString('pt-BR')} linhas EC2 processadas`);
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
