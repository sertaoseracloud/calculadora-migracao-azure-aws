import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRICES_FIXTURE } from '../../test/fixtures.js';
import { CalculatorService } from '../calculator/calculator.service.js';
import { resourceSchema, type K8sResource, type UsageResource, type VmResource } from '../calculator/resource.schema.js';
import { PriceStore } from '../pricing/price-store.service.js';
import { calendarMonths, previewCostImport } from './cost-import.js';
import { readCsv, toNumber } from './csv.js';
import { mapInstance, specFromName } from './instance-map.js';

const fixture = (f: string) => readFileSync(join(import.meta.dirname, '../../test/fixtures', f), 'utf8');

describe('importação do ambiente atual', () => {
  let calc: CalculatorService;
  beforeEach(() => {
    const store = new PriceStore();
    store.set(structuredClone(PRICES_FIXTURE));
    calc = new CalculatorService(store);
  });

  describe('CSV', () => {
    it('lê aspas, aspas escapadas, quebras de linha em campos, BOM, CRLF e ponto e vírgula', () => {
      expect([...readCsv('﻿a,b\r\n"x,""y""",2\n"multi\nlinha",3\n')]).toEqual([
        ['a', 'b'],
        ['x,"y"', '2'],
        ['multi\nlinha', '3'],
      ]);
      expect([...readCsv('a;b\n1,5;2\n')]).toEqual([
        ['a', 'b'],
        ['1,5', '2'],
      ]);
      expect([toNumber('1,234.5'), toNumber('1234,5'), toNumber(''), toNumber('abc')]).toEqual([1234.5, 1234.5, 0, 0]);
    });

    it('conta meses do calendário com frações', () => {
      expect(calendarMonths(Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1))).toBeCloseTo(1, 6);
      expect(calendarMonths(Date.UTC(2026, 10, 16), Date.UTC(2027, 0, 1))).toBeCloseTo(1.5, 6);
    });
  });

  describe('instâncias fora do catálogo', () => {
    it('estima a especificação pelo nome', () => {
      expect(specFromName('azure', 'Standard_E8as_v5')).toEqual({ vcpu: 8, mem: 64, cat: 'memory', arch: 'x86' });
      expect(specFromName('azure', 'Standard_D4pds_v5')).toMatchObject({ vcpu: 4, arch: 'arm' });
      expect(specFromName('azure', 'Standard_B2ms')).toMatchObject({ vcpu: 2, mem: 8, cat: 'burstable' });
      expect(specFromName('aws', 'r5.4xlarge')).toEqual({ vcpu: 16, mem: 128, cat: 'memory', arch: 'x86' });
      expect(specFromName('aws', 'c7g.large')).toMatchObject({ vcpu: 2, mem: 4, cat: 'compute', arch: 'arm' });
      expect(specFromName('aws', 'invalido')).toBeNull();
    });

    it('usa a própria instância do catálogo ou a menor que comporta', () => {
      expect(mapInstance('vm', 'azure', 'standard_d4s_v5')).toEqual({ id: 'Standard_D4s_v5', exact: true });
      expect(mapInstance('vm', 'azure', 'Standard_E8as_v5')).toEqual({ id: 'Standard_E8s_v5', exact: false });
      expect(mapInstance('vm', 'aws', 'm5.xlarge')).toEqual({ id: 'm6i.xlarge', exact: false });
      expect(mapInstance('vm', 'aws', 'm7g.2xlarge').id).toBe('m6g.2xlarge');
      // maior que o catálogo: a maior da categoria
      expect(mapInstance('vm', 'aws', 'r6i.32xlarge').id).toBe('r6i.4xlarge');
    });
  });

  it('Azure Cost Management: VMs, AKS, discos, blobs e saída de dados', () => {
    const p = previewCostImport(calc, fixture('azure-cost-details.csv'));
    expect(p).toMatchObject({ provider: 'azure', format: 'azure-cost-details', rows: 20, currency: 'USD', period: { days: 30 } });
    for (const r of p.resources) expect(resourceSchema.safeParse(r).success, r.name).toBe(true);
    expect(p.resources.map((r) => r.service)).toEqual(['vm', 'kubernetes', 'disk', 'storage', 'network']);

    const vm = p.resources[0] as VmResource;
    expect(vm.source.region).toBe('eastus');
    expect(vm.target.region).toBe('us-east-1');
    expect(vm.vms.map((g) => [g.name, g.instance, g.count, g.hours, g.os])).toEqual([
      ['D4s_v5', 'Standard_D4s_v5', 2, 730, 'linux'],
      ['E8as_v5', 'Standard_E8s_v5', 1, 730, 'windows'],
      ['D2s_v5', 'Standard_D2s_v5', 1, 730, 'linux'], // southcentralus, estimado em eastus
    ]);

    const k8s = p.resources[1] as K8sResource;
    expect(k8s).toMatchObject({ clusters: 1, source: { tier: 'standard', loadBalancers: 0 } });
    expect(k8s.nodePools).toEqual([expect.objectContaining({ name: 'nodepool1 · D8s_v5', instance: 'Standard_D8s_v5', count: 3, tCount: 3 })]);

    const disks = (p.resources[2] as UsageResource).items.map((i) => i.values);
    expect(disks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ diskType: 'premium_ssd', sizeGb: 128, count: 2 }),
        expect.objectContaining({ diskType: 'premium_ssd', sizeGb: 1024, count: 1 }),
        expect.objectContaining({ diskType: 'standard_ssd', sizeGb: 128, count: 2 }),
      ]),
    );
    expect((p.resources[3] as UsageResource).items[0].values).toMatchObject({ tier: 'hot', tTier: 'standard', gb: 500, writesM: 1.014, readsM: 5.069 });
    expect((p.resources[4] as UsageResource).items[0].values.gb).toBeCloseTo(300 * (730 / 720), 1);

    expect(p.unmapped.map((u) => u.name)).toEqual(['Cobranças (Purchase)', 'Azure Database for PostgreSQL', 'Load Balancer', 'Bandwidth']);
    expect(p.monthly.mapped).toBeLessThan(p.monthly.total);
    expect(p.notes.join(' ')).toMatch(/southcentralus.*eastus/);
    expect(p.notes.join(' ')).toMatch(/Standard HDD/);
  });

  it('AWS CUR: EC2, nós do EKS por tag, EBS, S3, saída de dados e várias regiões', () => {
    const p = previewCostImport(calc, fixture('aws-cur.csv'));
    expect(p).toMatchObject({ provider: 'aws', format: 'aws-cur', rows: 20, currency: 'USD' });
    for (const r of p.resources) expect(resourceSchema.safeParse(r).success, r.name).toBe(true);

    const vm = p.resources.find((r) => r.service === 'vm' && r.source.region === 'us-east-1') as VmResource;
    expect(vm.target.region).toBe('eastus');
    expect(vm.vms.map((g) => [g.name, g.instance, g.os])).toEqual([
      ['m5.xlarge', 'm6i.xlarge', 'linux'],
      ['m6i.2xlarge', 'm6i.2xlarge', 'windows'],
      ['m6i.large', 'm6i.large', 'linux'], // ap-east-1, estimado em us-east-1
    ]);
    const sa = p.resources.find((r) => r.source.region === 'sa-east-1') as VmResource;
    expect(sa.target.region).toBe('brazilsouth');

    const k8s = p.resources.find((r) => r.service === 'kubernetes') as K8sResource;
    // 720 + 720 + 288 h em 720 h → 2 nós em média
    expect(k8s.nodePools).toEqual([expect.objectContaining({ name: 'ng-1 · c6i.2xlarge', count: 2, instance: 'c6i.2xlarge' })]);
    expect(k8s).toMatchObject({ clusters: 1, source: { tier: 'standard' } });

    const disks = (p.resources.find((r) => r.service === 'disk') as UsageResource).items.map((i) => [i.values.diskType, i.values.sizeGb]);
    expect(disks).toEqual(expect.arrayContaining([['gp2', 500], ['gp3', 200], ['gp3', 100]]));

    const objects = (p.resources.find((r) => r.service === 'storage') as UsageResource).items.map((i) => i.values);
    expect(objects).toEqual([
      expect.objectContaining({ tier: 'standard', tTier: 'hot', gb: 1000, writesM: 2.028, readsM: 10.139 }),
      expect.objectContaining({ tier: 'deep_archive', tTier: 'archive', gb: 5000 }),
    ]);
    expect(p.unmapped.map((u) => u.name)).toEqual(['Amazon Relational Database Service', 'Taxas de Reserved Instances e Savings Plans', 'Impostos']);
    expect(p.notes.join(' ')).toMatch(/io2/);
  });

  it('recursos importados são calculáveis', () => {
    for (const f of ['azure-cost-details.csv', 'aws-cur.csv']) {
      for (const r of previewCostImport(calc, fixture(f)).resources) expect(() => calc.calculate(r)).not.toThrow();
    }
  });

  it('rejeita formatos desconhecidos e arquivo vazio', () => {
    expect(() => previewCostImport(calc, 'nome,valor\nx,1\n')).toThrow(/Formato não reconhecido/);
    expect(() => previewCostImport(calc, '')).toThrow(/vazio/);
  });

  it('CUR 2.0 (colunas line_item_*) e exportação sem datas', () => {
    const csv = [
      'line_item_product_code,line_item_usage_type,line_item_usage_amount,line_item_unblended_cost,line_item_line_item_type,line_item_resource_id,product_instance_type,product_region_code',
      'AmazonEC2,EUC1-BoxUsage:m6i.xlarge,730,140,Usage,i-1,m6i.xlarge,eu-central-1',
    ].join('\n');
    const p = previewCostImport(calc, csv);
    expect(p.format).toBe('aws-cur');
    expect(p.resources[0]).toMatchObject({ service: 'vm', source: { region: 'eu-central-1' }, target: { region: 'germanywestcentral' } });
    expect(p.notes.join(' ')).toMatch(/não traz datas/);
  });
});
