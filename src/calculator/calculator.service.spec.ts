import { PRICES_FIXTURE, sampleAnalyticsResource, sampleDatabaseResource, sampleContainersResource, sampleIntegrationResource, sampleNetworkResource, sampleOperationsResource, sampleSqlNoSqlResource, sampleResource, sampleUsageResource, sampleVmResource } from '../../test/fixtures.js';
import { PriceStore } from '../pricing/price-store.service.js';
import { CalculatorService } from './calculator.service.js';
import { CATALOG } from '../catalog/catalog.data.js';
import { TEMPLATES } from '../catalog/templates.data.js';
import { resourceSchema, type K8sResource, type UsageResource, type VmResource } from './resource.schema.js';

describe('CalculatorService', () => {
  let calc: CalculatorService;

  beforeEach(() => {
    const store = new PriceStore();
    store.set(structuredClone(PRICES_FIXTURE));
    calc = new CalculatorService(store);
  });

  it('sugere equivalentes por vCPU/memória/família/arquitetura', () => {
    expect(calc.suggestInstance('kubernetes', 'azure', 'Standard_D4s_v5', 'us-east-1')).toBe('m6i.xlarge');
    expect(calc.suggestInstance('kubernetes', 'azure', 'Standard_E4s_v5', 'us-east-1')).toBe('r6i.xlarge');
    expect(calc.suggestInstance('kubernetes', 'aws', 'm6i.2xlarge', 'eastus')).toBe('Standard_D8s_v5');
    expect(calc.suggestInstance('kubernetes', 'aws', 'm6g.xlarge', 'eastus')).toBe('Standard_D4ps_v5');
  });

  it('mapeia região, camada e disco equivalentes', () => {
    expect(calc.pairRegion('azure', 'brazilsouth')).toBe('sa-east-1');
    expect(calc.pairRegion('aws', 'sa-east-1')).toBe('brazilsouth');
    expect(calc.pairTier('premium')).toBe('extended');
    expect(calc.pairTier('free')).toBe('standard');
    expect(calc.pairDisk('kubernetes', 'aws', 'gp3')).toBe('premium_ssd');
  });

  it('calcula custos mensais item a item (AKS -> EKS)', () => {
    const res = calc.calculate(sampleResource());
    const by = Object.fromEntries(res.lines.map((l) => [l.component, l]));
    expect(by['Control plane'].source.monthly).toBe(146); // 0.10 × 730 × 2
    expect(by['Nós — system'].source.monthly).toBe(840.96); // 0.192 × 730 × 3 × 2
    expect(by['Nós — system'].target.monthly).toBe(840.96);
    expect(by['Disco OS — system'].source.monthly).toBe(120); // 100 GB -> P10 $20 × 3 × 2
    expect(by['Disco OS — system'].target.monthly).toBe(48); // 100 GB × 0.08 × 3 × 2
    expect(by['Load balancer'].source.monthly).toBe(36.5);
    expect(by['Load balancer'].target.monthly).toBe(32.85);
    expect(res.sourceTotal).toBe(1143.46);
    expect(res.targetTotal).toBe(1067.81);
    expect(res.diff).toBe(-75.65);
    expect(res.missing).toEqual([]);
    expect(res.suggestions).toEqual(['m6i.xlarge']);
  });

  it('aplica desconto de compute somente nos nós', () => {
    const r = sampleResource();
    r.target.computeDiscount = 50;
    const res = calc.calculate(r);
    expect(res.lines.find((l) => l.component === 'Nós — system')!.target.monthly).toBe(420.48);
    expect(res.lines.find((l) => l.component === 'Control plane')!.target.monthly).toBe(146);
  });

  it('sinaliza itens sem preço e não os soma', () => {
    const r = sampleResource();
    r.nodePools[0].tInstance = 'c6i.xlarge';
    const res = calc.calculate(r);
    expect(res.missing).toContain('c6i.xlarge');
    expect(res.lines.find((l) => l.component === 'Nós — system')!.target.monthly).toBeNull();
  });

  it('inverte a direção preservando a configuração espelhada', () => {
    const r = calc.swapDirection(sampleResource()) as K8sResource;
    expect(r.from).toBe('aws');
    expect(r.nodePools[0].instance).toBe('m6i.xlarge');
    expect(r.nodePools[0].tInstance).toBe('Standard_D4s_v5');
    const res = calc.calculate(r);
    expect(res.sourceTotal).toBe(1067.81);
    expect(res.targetTotal).toBe(1143.46);
  });

  it('agrega o relatório com diferença anual', () => {
    const rep = calc.buildReport([sampleResource(), sampleResource()]);
    expect(rep.sourceTotal).toBe(2286.92);
    expect(rep.targetTotal).toBe(2135.62);
    expect(rep.annualDiff).toBe(-1815.6);
    expect(rep.pricesUpdatedAt).toBe('2026-12-02T00:00:00Z');
  });

  describe('VMs (Azure VM ⇄ EC2)', () => {
    it('calcula VMs Linux e disco, sem control plane nem load balancer', () => {
      const res = calc.calculate(sampleVmResource('linux'));
      expect(res.lines.map((l) => l.component)).toEqual(['VMs — app', 'Disco OS — app']);
      expect(res.lines[0].source.monthly).toBe(280.32); // 0.192 × 730 × 2
      expect(res.lines[0].target.monthly).toBe(280.32);
      expect(res.lines[1].source.monthly).toBe(40); // P10 $20 × 2
      expect(res.lines[1].target.monthly).toBe(20.48); // 128 GB × 0.08 × 2
      expect(res.sourceTotal).toBe(320.32);
      expect(res.targetTotal).toBe(300.8);
    });

    it('usa o preço de Windows quando o SO é Windows', () => {
      const res = calc.calculate(sampleVmResource('windows'));
      expect(res.lines[0].source.monthly).toBe(548.96); // 0.376 × 730 × 2
      expect(res.lines[0].source.desc).toContain('Windows');
      expect(res.missing).toEqual([]);
    });

    it('sinaliza instância sem preço de Windows', () => {
      const r = sampleVmResource('windows');
      r.vms[0].tInstance = 'm6g.xlarge'; // ARM: sem Windows
      expect(calc.calculate(r).missing).toContain('m6g.xlarge (Windows)');
    });

    it('cria recurso padrão e inverte a direção', () => {
      const d = calc.defaultResource('aws', 'vm') as VmResource;
      expect(d.service).toBe('vm');
      expect(d.vms[0].instance).toBe('m6i.xlarge');
      expect(d.vms[0].tInstance).toBe('Standard_D4s_v5');
      const swapped = calc.swapDirection(sampleVmResource('windows')) as VmResource;
      expect(swapped.from).toBe('aws');
      expect(swapped.vms[0]).toMatchObject({ instance: 'm6i.xlarge', tInstance: 'Standard_D4s_v5', os: 'windows' });
    });
  });

  describe('serviços de uso', () => {
    it('calcula por faixa de volume', () => {
      const tiers = [
        { from: 0, price: 0 },
        { from: 100, price: 0.08 },
        { from: 1000, price: 0.05 },
      ];
      expect(CalculatorService.tiered(50, tiers)).toBe(0);
      expect(CalculatorService.tiered(600, tiers)).toBeCloseTo(40); // 500 × 0.08
      expect(CalculatorService.tiered(1500, tiers)).toBeCloseTo(97); // 900 × 0.08 + 500 × 0.05
    });

    it('calcula objetos (faixas + operações) e arquivos', () => {
      const res = calc.calculate(sampleUsageResource());
      const by = Object.fromEntries(res.lines.map((l) => [l.component, l]));
      expect(by['Armazenamento — blobs'].source.monthly).toBe(30); // 1000 × 0.02 + 1000 × 0.01
      expect(by['Armazenamento — blobs'].target.monthly).toBe(46); // 2000 × 0.023
      expect(by['Escritas — blobs'].source.monthly).toBe(5); // 1 M = 100 × 10 mil × 0.05
      expect(by['Leituras — blobs'].target.monthly).toBe(4); // 10 M = 1000 × 10 mil × 0.004
      expect(by['Armazenamento — share'].source.monthly).toBe(3);
      expect(by['Armazenamento — share'].target.monthly).toBe(30);
      expect(by['Armazenamento — blobs'].target.desc).toBe('S3 Standard');
      expect(res.sourceTotal).toBe(42);
      expect(res.targetTotal).toBe(85); // 46 + 5 + 4 + 30
      expect(res.missing).toEqual([]);
    });

    it('calcula load balancer de aplicação e saída de dados', () => {
      const res = calc.calculate(sampleNetworkResource());
      const by = Object.fromEntries(res.lines.map((l) => [l.component, l]));
      expect(by['Gateway — gw'].source.monthly).toBe(146); // 730 × 0.2
      expect(by['Capacidade — gw'].source.monthly).toBe(11.68); // 730 × 2 CU × 0.008
      expect(by['Capacidade — gw'].target.monthly).toBe(17.52); // 730 × 3 LCU × 0.008
      expect(by['Saída de dados — internet'].source.monthly).toBe(80); // (1100 − 100) × 0.08
      expect(by['Saída de dados — internet'].target.monthly).toBe(99); // 1100 × 0.09
    });

    it('calcula discos avulsos com a mesma regra de faixa/GB dos node pools', () => {
      const r = {
        ...sampleUsageResource(),
        service: 'disk' as const,
        items: [{ kind: 'disk', name: 'dados', values: { diskType: 'premium_ssd', tDiskType: 'gp3', sizeGb: 100, count: 3 } }],
      };
      const res = calc.calculate(r);
      expect(res.lines[0].source.monthly).toBe(60); // P10 $20 × 3
      expect(res.lines[0].target.monthly).toBe(24); // 100 GB × 0.08 × 3
    });

    it('sinaliza preço ausente', () => {
      const r = sampleUsageResource();
      r.items[0].values.tier = 'cool';
      expect(calc.calculate(r).missing).toContain('Azure objects.cool.storage');
    });

    it('cria item padrão com opção equivalente e inverte a direção', () => {
      expect(calc.defaultUsageItem('storage', 'objects', 'azure').values).toMatchObject({ tier: 'hot', tTier: 'standard' });
      expect(calc.defaultUsageItem('storage', 'files', 'aws').values).toMatchObject({ tier: 'standard', tTier: 'hot' });
      const d = calc.defaultResource('aws', 'network') as UsageResource;
      expect(d.items[0].kind).toBe('appGateway');
      const swapped = calc.swapDirection(sampleNetworkResource()) as UsageResource;
      expect(swapped.from).toBe('aws');
      expect(swapped.items[0].values).toMatchObject({ units: 3, tUnits: 2 });
    });
  });

  describe('bancos de dados', () => {
    it('calcula instância, armazenamento e backup com HA em dobro, e Redis por nó', () => {
      const res = calc.calculate(sampleDatabaseResource());
      const by = Object.fromEntries(res.lines.map((l) => [l.component, l]));
      expect(by['Instância — app'].source.monthly).toBe(519.76); // 0.356 × 730 × 2 (HA)
      expect(by['Instância — app'].target.monthly).toBe(519.76); // Multi-AZ
      expect(by['Instância — app'].target.desc).toContain('Multi-AZ');
      expect(by['Armazenamento — app'].source.monthly).toBe(23); // 100 GB × 2 × 0.115
      expect(by['Backup — app'].target.monthly).toBe(4.75); // 50 GB × 0.095
      expect(by['Cache — sessoes'].source.monthly).toBe(328.5); // 0.45 × 730 (primário + réplica)
      expect(by['Cache — sessoes'].target.monthly).toBe(217.54); // 0.149 × 730 × 2 nós
      expect(res.sourceTotal).toBe(876.01);
      expect(res.targetTotal).toBe(765.05);
      expect(res.missing).toEqual([]);
    });

    it('sem HA cobra uma instância e omite backup zerado', () => {
      const r = sampleDatabaseResource();
      Object.assign(r.items[0].values, { ha: 'none', tHa: 'single', backupGb: 0 });
      const res = calc.calculate(r);
      expect(res.lines.find((l) => l.component === 'Instância — app')!.source.monthly).toBe(259.88);
      expect(res.lines.some((l) => l.component.startsWith('Backup'))).toBe(false);
    });

    it('sinaliza SKU sem preço e cria item com o equivalente', () => {
      const r = sampleDatabaseResource();
      r.items[0].kind = 'mysql';
      expect(calc.calculate(r).missing).toContain('Azure mysql.instance.D4ds_v5');
      expect(calc.defaultUsageItem('database', 'postgresql', 'aws').values).toMatchObject({ sku: 'db.m6i.xlarge', tSku: 'D4ds_v5', ha: 'single', tHa: 'none' });
      expect(calc.defaultUsageItem('database', 'redis', 'azure').values).toMatchObject({ sku: 'C3', tSku: 'cache.m6g.large' });
    });
  });

  describe('SQL Server e NoSQL', () => {
    const lineOf = (res: ReturnType<CalculatorService['calculate']>, c: string) => res.lines.find((l) => l.component === c)!;

    it('SQL Server: vCore com licença na Azure e instância com licença na AWS', () => {
      const res = calc.calculate(sampleSqlNoSqlResource());
      expect(lineOf(res, 'Instância — erp').source.monthly).toBe(730); // (0.15 + 0.10) × 4 vCores × 730
      expect(lineOf(res, 'Instância — erp').target.monthly).toBe(893.52); // 1.224 × 730
      expect(lineOf(res, 'Armazenamento — erp').source.monthly).toBe(11.5);
      expect(res.missing).toEqual([]);
    });

    it('SQL Server com HA: adicional de zona na Azure e preço Multi-AZ publicado na AWS', () => {
      const r = sampleSqlNoSqlResource();
      Object.assign(r.items[0].values, { ha: 'zone', tHa: 'multi' });
      const res = calc.calculate(r);
      expect(lineOf(res, 'Instância — erp').source.monthly).toBe(992.8); // (0.15 + 0.10 + 0.09) × 4 × 730
      expect(lineOf(res, 'Instância — erp').target.monthly).toBe(1787.04); // 2.448 × 730
      expect(lineOf(res, 'Armazenamento — erp').source.monthly).toBe(23); // 100 GB × 0.23 (ZRS)
      expect(lineOf(res, 'Armazenamento — erp').target.monthly).toBe(23); // 100 GB × 2 × 0.115
    });

    it('NoSQL serverless ⇄ on-demand pelo volume de operações', () => {
      const res = calc.calculate(sampleSqlNoSqlResource());
      expect(lineOf(res, 'Operações — eventos').source.monthly).toBe(50); // (100 × 1 + 20 × 5) M RU × 0.25
      expect(lineOf(res, 'Operações — eventos').target.monthly).toBe(18.75); // 100 × 0.5 × 0.125 + 20 × 0.625
      expect(lineOf(res, 'Armazenamento — eventos').target.monthly).toBe(12.5);
    });

    it('NoSQL provisionado: mínimo de 400 RU/s na Azure e RCU/WCU no pico na AWS', () => {
      const r = sampleSqlNoSqlResource();
      Object.assign(r.items[1].values, { mode: 'provisioned', tMode: 'provisioned' });
      const res = calc.calculate(r);
      const ops = lineOf(res, 'Operações — eventos');
      expect(ops.source.qty).toContain('400 RU/s');
      expect(ops.source.monthly).toBe(23.36); // 4 × 100 RU/s × 730 × 0.008
      expect(ops.target.qty).toContain('39 RCU + 16 WCU');
      expect(ops.target.monthly).toBe(11.29); // (39 × 0.00013 + 16 × 0.00065) × 730
    });

    it('cria itens com o equivalente e sinaliza preço ausente', () => {
      expect(calc.defaultUsageItem('database', 'sqlserver', 'aws').values).toMatchObject({ sku: 'db.m6i.xlarge', tSku: 'vc4', edition: 'standard', tEdition: 'gp' });
      expect(calc.defaultUsageItem('database', 'nosql', 'azure').values).toMatchObject({ mode: 'serverless', tMode: 'ondemand' });
      const r = sampleSqlNoSqlResource();
      Object.assign(r.items[0].values, { edition: 'bc', tEdition: 'enterprise' });
      expect(calc.calculate(r).missing).toEqual(expect.arrayContaining(['Azure sqlserver.bc.vcore', 'AWS sqlserver.enterprise.instance.db.m6i.xlarge']));
    });
  });

  describe('containers e serverless', () => {
    const by = (r = sampleContainersResource()) => Object.fromEntries(calc.calculate(r).lines.map((l) => [l.component, l]));

    it('Container Apps ⇄ Fargate por vCPU-hora e GB-hora', () => {
      const l = by();
      expect(l['vCPU — api'].source.monthly).toBe(126.14); // 1 vCPU × 2 × 730 × 0.0864
      expect(l['Memória — api'].source.monthly).toBe(31.54); // 2 GB × 2 × 730 × 0.0108
      expect(l['vCPU — api'].target.monthly).toBe(59.1); // × 0.04048
      expect(l['Memória — api'].target.monthly).toBe(12.98); // × 0.004445
    });

    it('Container Registry por dia com GB incluídos ⇄ ECR por GB', () => {
      const l = by();
      expect(l['Registro — imagens'].source.monthly).toBe(20.28); // 0.6666 × 730/24 dias
      expect(l['Registro — imagens'].target.monthly).toBe(0);
      expect(l['Armazenamento — imagens'].source.monthly).toBe(5); // (150 − 100 incluídos) × 0.10
      expect(l['Armazenamento — imagens'].target.monthly).toBe(15); // 150 × 0.10
    });

    it('Functions Flex Consumption ⇄ Lambda por execuções e GB-s', () => {
      const l = by();
      expect(l['Execuções — jobs'].source.monthly).toBe(4); // 10 M × 0.40
      expect(l['Execuções — jobs'].target.monthly).toBe(2); // 10 M × 0.20
      expect(l['Duração — jobs'].source.monthly).toBe(104); // 4 M GB-s × 0.000026
      expect(l['Duração — jobs'].target.monthly).toBe(66.67); // 4 M GB-s × 0.0000166667
      const r = sampleContainersResource();
      r.items[2].values.memoryMb = 1000; // Flex arredonda para 2048 MB; Lambda usa 1000 MB
      const l2 = by(r);
      expect(l2['Duração — jobs'].source.monthly).toBe(104);
      expect(l2['Duração — jobs'].target.monthly).toBe(32.55); // 10 M × 0.2 s × 1000/1024 GB × 0.0000166667
    });

    it('App Service ⇄ App Runner (vCPU + GB por hora) e região sem App Runner', () => {
      const l = by();
      expect(l['Instâncias — site'].source.monthly).toBe(226.3); // 0.155 × 2 × 730
      expect(l['Instâncias — site'].target.monthly).toBe(248.2); // (2 × 0.064 + 6 × 0.007) × 2 × 730
      const r = { ...sampleContainersResource(), target: { region: 'sa-east-1' }, items: [sampleContainersResource().items[3]] };
      expect(calc.calculate(r).missing).toContain('AWS App Runner indisponível em sa-east-1');
    });

    it('cria itens com o equivalente', () => {
      expect(calc.defaultUsageItem('containers', 'appService', 'aws').values).toMatchObject({ plan: '2vcpu-6gb', tPlan: 'P1v3' });
      expect(calc.defaultUsageItem('containers', 'registry', 'aws').values).toMatchObject({ tier: 'private', tTier: 'standard' });
    });
  });

  describe('integração e mensageria', () => {
    const by = (r = sampleIntegrationResource()) => Object.fromEntries(calc.calculate(r).lines.map((l) => [l.component, l]));

    it('filas: taxa base do Service Bus com 13 M incluídos ⇄ SQS por requisição', () => {
      const l = by();
      expect(l['Base — pedidos'].source.monthly).toBe(9.81); // 0.013441 × 730
      expect(l['Base — pedidos'].target.monthly).toBe(0);
      expect(l['Operações — pedidos'].source.monthly).toBe(29.6); // (50 − 13) × 0.80
      expect(l['Operações — pedidos'].target.monthly).toBe(20); // 50 × 0.40
    });

    it('eventos e streaming', () => {
      const l = by();
      expect(l['Eventos — notificacoes'].source.monthly).toBe(12); // 20 × 0.60
      expect(l['Eventos — notificacoes'].target.monthly).toBe(20); // 20 × 1.00
      expect(l['Capacidade — telemetria'].source.monthly).toBe(43.8); // 2 TU × 730 × 0.03
      expect(l['Capacidade — telemetria'].target.monthly).toBe(21.9); // 2 shards × 730 × 0.015
      expect(l['Ingestão — telemetria'].source.monthly).toBe(14); // 500 × 0.028
      expect(l['Ingestão — telemetria'].target.monthly).toBe(7); // 500 × 0.014
    });

    it('API Management ⇄ API Gateway: por chamada e por unidade com chamadas incluídas', () => {
      let l = by();
      expect(l['Chamadas — api'].source.monthly).toBe(105); // 30 × 3.50
      expect(l['Chamadas — api'].target.monthly).toBe(105);
      const r = sampleIntegrationResource();
      Object.assign(r.items[3].values, { tier: 'standardv2', tTier: 'http' });
      l = by(r);
      expect(l['Unidades — api'].source.monthly).toBe(700); // 0.9589 × 730
      expect(l['Chamadas — api'].source.monthly).toBe(0); // dentro dos 50 M incluídos
      expect(l['Chamadas — api'].target.monthly).toBe(30); // HTTP API 30 × 1.00
    });

    it('cria itens com o equivalente', () => {
      expect(calc.defaultUsageItem('integration', 'apiGateway', 'aws').values).toMatchObject({ tier: 'rest', tTier: 'consumption' });
      expect(calc.defaultResource('aws', 'integration').service).toBe('integration');
    });
  });

  describe('rede, segurança e operação', () => {
    const by = (r = sampleOperationsResource()) => Object.fromEntries(calc.calculate(r).lines.map((l) => [l.component, l]));

    it('NAT gateway e firewall', () => {
      const l = by();
      expect(l['Gateways — saida'].source.monthly).toBe(65.7); // 2 × 730 × 0.045
      expect(l['Dados processados — saida'].target.monthly).toBe(45); // 1000 GB × 0.045
      expect(l['Implantação — borda'].source.monthly).toBe(912.5); // 730 × 1.25
      expect(l['Implantação — borda'].target.monthly).toBe(576.7); // 2 endpoints × 730 × 0.395
      expect(l['Dados processados — borda'].source.monthly).toBe(32); // 2000 × 0.016
      expect(l['Dados processados — borda'].target.monthly).toBe(130); // 2000 × 0.065
    });

    it('VPN: gateway da Azure com 10 conexões incluídas ⇄ conexão-hora da AWS', () => {
      const l = by();
      expect(l['Gateway — matriz'].source.monthly).toBe(138.7); // 730 × 0.19
      expect(l['Conexões — matriz'].source.monthly).toBe(0);
      expect(l['Gateway — matriz'].target.monthly).toBe(0);
      expect(l['Conexões — matriz'].target.monthly).toBe(73); // 2 × 730 × 0.05
      const r = sampleOperationsResource();
      r.items[1].values.connections = 12;
      expect(by(r)['Conexões — matriz'].source.monthly).toBe(21.9); // 2 além das 10 × 730 × 0.015
    });

    it('DNS por faixa de zonas, segredos e logs com retenção', () => {
      const l = by();
      expect(l['Zonas — dominios'].source.monthly).toBe(13); // 25 × 0.50 + 5 × 0.10
      expect(l['Consultas — dominios'].target.monthly).toBe(40); // 100 × 0.40
      expect(l['Segredos — cofre'].source.monthly).toBe(0);
      expect(l['Segredos — cofre'].target.monthly).toBe(20); // 50 × 0.40
      expect(l['Operações — cofre'].source.monthly).toBe(3);
      expect(l['Operações — cofre'].target.monthly).toBe(5);
      expect(l['Ingestão — apps'].source.monthly).toBe(460); // 200 × 2.30
      expect(l['Retenção — apps'].source.monthly).toBe(40); // 200 × 2 meses além dos 31 dias × 0.10
      expect(l['Ingestão — apps'].target.monthly).toBe(100); // 200 × 0.50
      expect(l['Retenção — apps'].target.monthly).toBe(18); // 200 × 3 × 0.03
    });

    it('cria itens com o equivalente', () => {
      expect(calc.defaultUsageItem('operations', 'vpn', 'aws').values).toMatchObject({ sku: 'ipsec', tSku: 'VpnGw1' });
    });
  });

  describe('dados e analytics', () => {
    const by = (r = sampleAnalyticsResource()) => Object.fromEntries(calc.calculate(r).lines.map((l) => [l.component, l]));

    it('Synapse por nível de DWU ⇄ Redshift por nó, com armazenamento por GB', () => {
      const l = by();
      expect(l['Computação — dw'].source.monthly).toBe(5511.5); // 7.55 × 730
      expect(l['Computação — dw'].target.monthly).toBe(9519.2); // 4 nós × 730 × 3.26
      expect(l['Armazenamento — dw'].source.monthly).toBe(46); // 2048 GB × 23/1024
      expect(l['Armazenamento — dw'].target.monthly).toBe(49.15); // 2048 × 0.024
      const paused = sampleAnalyticsResource();
      paused.items[0].values.hours = 200;
      expect(by(paused)['Computação — dw'].source.monthly).toBe(1510); // pausado fora das 200 h
    });

    it('Data Factory (vCore-hora + orquestração) ⇄ Glue (DPU-hora)', () => {
      const l = by();
      expect(l['Computação — cargas'].source.monthly).toBe(163.95); // 300 × 0,25 h × 8 vCores × 0.27325
      expect(l['Computação — cargas'].target.monthly).toBe(66); // 300 × 0,25 h × 2 DPU × 0.44
      expect(l['Orquestração — cargas'].source.monthly).toBe(0.9); // 900 atividades × $1/mil
      expect(l['Orquestração — cargas'].target.monthly).toBe(0);
    });

    it('itens padrão usam a unidade de cada provedor e a inversão troca os valores', () => {
      expect(calc.defaultUsageItem('analytics', 'etl', 'azure').values).toMatchObject({ units: 8, tUnits: 2, mode: 'dataflow', tMode: 'glue' });
      expect(calc.defaultUsageItem('analytics', 'etl', 'aws').values).toMatchObject({ units: 2, tUnits: 8 });
      expect(calc.defaultUsageItem('analytics', 'warehouse', 'aws').values).toMatchObject({ sku: 'ra3.4xlarge-4', tSku: 'DW500c' });
      const swapped = calc.swapDirection(sampleAnalyticsResource()) as UsageResource;
      expect(swapped.items[1].values).toMatchObject({ units: 2, tUnits: 8, mode: 'glue', tMode: 'dataflow' });
    });
  });

  describe('preços reservados', () => {
    it('usa a reserva oficial do lado escolhido e mantém o desconto adicional por cima', () => {
      const r = sampleVmResource('linux');
      r.target.pricing = '1yr';
      let res = calc.calculate(r);
      expect(res.lines[0].source.monthly).toBe(280.32); // sob demanda: 0.192 × 730 × 2
      expect(res.lines[0].target.monthly).toBe(176.66); // reserva 1 ano: 0.121 × 730 × 2
      expect(res.lines[0].target.desc).toContain('Reserva 1 ano');
      r.target.computeDiscount = 10;
      res = calc.calculate(r);
      expect(res.lines[0].target.monthly).toBe(158.99); // 176.66 × 0.9
    });

    it('Windows reservado nos dois lados e reserva ausente sinalizada', () => {
      const r = sampleVmResource('windows');
      Object.assign(r.source, { pricing: '1yr' });
      Object.assign(r.target, { pricing: '3yr' });
      const res = calc.calculate(r);
      expect(res.lines[0].source.monthly).toBe(441.65); // 0.3025 × 730 × 2
      expect(res.lines[0].target.monthly).toBeNull();
      expect(res.missing).toContain('m6i.xlarge (Windows) (reserva 3 anos)');
    });

    it('savings plan de compute nos dois lados, Linux e Windows', () => {
      const r = sampleVmResource('linux');
      Object.assign(r.source, { pricing: 'sp1yr' });
      Object.assign(r.target, { pricing: 'sp1yr' });
      let res = calc.calculate(r);
      expect(res.lines[0].source.monthly).toBe(192.28); // 0.1317 × 730 × 2
      expect(res.lines[0].target.monthly).toBe(204.4); // 0.14 × 730 × 2
      expect(res.lines[0].target.desc).toContain('Savings plan 1 ano');
      const w = sampleVmResource('windows');
      Object.assign(w.source, { pricing: 'sp1yr' });
      Object.assign(w.target, { pricing: 'sp3yr' });
      res = calc.calculate(w);
      expect(res.lines[0].source.monthly).toBe(460.92); // 0.3157 × 730 × 2
      expect(res.missing).toContain('m6i.xlarge (Windows) (savings plan 3 anos)');
    });

    it('recursos sem o campo continuam sob demanda e a inversão leva o modelo junto com o lado', () => {
      const r = sampleVmResource('linux');
      expect(calc.calculate(r).lines[0].target.monthly).toBe(280.32);
      r.target.pricing = '1yr';
      const swapped = calc.swapDirection(r) as VmResource;
      expect(swapped.source.pricing).toBe('1yr');
      expect(swapped.target.pricing).toBeUndefined();
    });
  });

  describe('modelos de arquitetura', () => {
    it.each(TEMPLATES.map((t) => t.id))('%s monta recursos válidos nas duas direções', (id) => {
      for (const from of ['azure', 'aws'] as const) {
        const resources = calc.buildTemplate(id, from)!;
        expect(resources.length).toBe(TEMPLATES.find((t) => t.id === id)!.resources.length);
        for (const r of resources) {
          const parsed = resourceSchema.safeParse(r);
          expect(parsed.success, `${id} ${from} ${r.name}: ${parsed.error?.message}`).toBe(true);
          expect(r.from).toBe(from);
          expect(() => calc.calculate(r)).not.toThrow();
        }
      }
    });

    it('aplica ajustes por provedor, opção equivalente no destino e a região escolhida', () => {
      const az = calc.buildTemplate('web-app', 'azure', 'brazilsouth')!;
      const db = az.find((r) => r.service === 'database') as UsageResource;
      expect(db.items[0].values).toMatchObject({ ha: 'zone', tHa: 'multi', storageGb: 256 });
      expect(db.source.region).toBe('brazilsouth');
      expect(db.target.region).toBe('sa-east-1');
      const vm = az.find((r) => r.service === 'vm') as VmResource;
      expect(vm.vms[0]).toMatchObject({ count: 2, tCount: 2 });

      const aws = calc.buildTemplate('web-app', 'aws')!;
      expect((aws.find((r) => r.service === 'database') as UsageResource).items[0].values).toMatchObject({ ha: 'multi', tHa: 'zone' });

      const win = calc.buildTemplate('windows-sql', 'azure')!;
      expect((win[0] as VmResource).vms[0]).toMatchObject({ os: 'windows', count: 4 });
      expect((calc.buildTemplate('microservices', 'azure')![0] as K8sResource).nodePools[0].count).toBe(4);
      expect(calc.buildTemplate('nao-existe', 'azure')).toBeNull();
    });
  });

  it('pares de regiões são simétricos e o destino padrão segue o par', () => {
    for (const [from, to] of [['azure', 'aws'], ['aws', 'azure']] as const) {
      for (const r of CATALOG.regions[from]) {
        const back = CATALOG.regions[to].find((x) => x.id === r.pair);
        expect(back?.pair, `${from} ${r.id}`).toBe(r.id);
        expect(calc.pairRegion(from, r.id)).toBe(r.pair);
      }
    }
    expect(CATALOG.regions.azure).toHaveLength(CATALOG.regions.aws.length);
    const t = calc.buildTemplate('serverless', 'aws', 'ap-northeast-1')!;
    expect(t.every((r) => r.source.region === 'ap-northeast-1' && r.target.region === 'japaneast')).toBe(true);
  });

  describe('CDN', () => {
    const cdn = (values: Record<string, number | string>, from: 'azure' | 'aws' = 'azure') => {
      const r = calc.defaultResource(from, 'network') as UsageResource;
      return calc.calculate({ ...r, items: [{ ...calc.defaultUsageItem('network', 'cdn', from), values: { ...calc.defaultUsageItem('network', 'cdn', from).values, ...values } }] });
    };

    it('Front Door Standard ⇄ CloudFront na América do Norte: taxa base, entrega por faixas, requisições e origem', () => {
      const res = cdn({ gb: 12000, requestsM: 100, originGb: 50, profiles: 1, geo: 'na' });
      const line = (c: string) => res.lines.find((l) => l.component.startsWith(c))!;
      expect(line('Taxa base').source.monthly).toBe(35);
      expect(line('Taxa base').target.monthly).toBe(0);
      // Azure: 10.000 × 0,0825 + 2.000 × 0,065; AWS: 10.240 × 0,085 + 1.760 × 0,08
      expect(line('Dados entregues').source.monthly).toBeCloseTo(825 + 130, 2);
      expect(line('Dados entregues').target.monthly).toBeCloseTo(870.4 + 140.8, 2);
      expect(line('Requisições').source.monthly).toBeCloseTo(90, 2);
      expect(line('Requisições').target.monthly).toBeCloseTo(100, 2);
      expect(line('Borda → origem').source.monthly).toBeCloseTo(1, 2);
      expect(res.missing).toEqual([]);
    });

    it('Premium usa a taxa e as requisições do Premium; a geografia escolhe zona e região de preço', () => {
      const prem = cdn({ tier: 'premium', tTier: 'standard', requestsM: 10 });
      expect(prem.lines.find((l) => l.component.startsWith('Taxa base'))!.source.monthly).toBe(330);
      expect(prem.lines.find((l) => l.component.startsWith('Requisições'))!.source.monthly).toBeCloseTo(15, 2);

      const sa = cdn({ geo: 'sa', gb: 1000, requestsM: 10, originGb: 100 });
      const line = (c: string) => sa.lines.find((l) => l.component.startsWith(c))!;
      expect(line('Dados entregues').source.desc).toMatch(/América do Sul/);
      expect(line('Dados entregues').source.monthly).toBeCloseTo(110, 2);
      expect(line('Dados entregues').target.monthly).toBeCloseTo(110, 2);
      expect(line('Requisições').target.monthly).toBeCloseTo(22, 2);
      expect(line('Borda → origem').target.monthly).toBeCloseTo(12.5, 2);
    });

    it('a geografia é a mesma nos dois lados ao inverter a direção', () => {
      const r = calc.defaultResource('azure', 'network') as UsageResource;
      const item = { ...calc.defaultUsageItem('network', 'cdn', 'azure') };
      item.values = { ...item.values, geo: 'japan', tier: 'premium', tTier: 'standard' };
      const swapped = calc.swapDirection({ ...r, items: [item] }) as UsageResource;
      expect(swapped.items[0].values).toMatchObject({ geo: 'japan', tier: 'standard', tTier: 'premium' });
    });
  });

  describe('MongoDB compatível (DocumentDB)', () => {
    const docdb = (values: Record<string, number | string>) => {
      const r = calc.defaultResource('azure', 'database') as UsageResource;
      const def = calc.defaultUsageItem('database', 'documentdb', 'azure');
      return calc.calculate({ ...r, items: [{ ...def, values: { ...def.values, ...values } }] });
    };

    it('M30 com HA ⇄ db.r6g.large com réplica: 2 nós; disco por nó na Azure e do cluster na AWS; I/O só na AWS', () => {
      const res = docdb({});
      const line = (c: string) => res.lines.find((l) => l.component.startsWith(c))!;
      expect(line('Instância').source.monthly).toBeCloseTo(2 * 730 * 0.28575, 2);
      expect(line('Instância').target.monthly).toBeCloseTo(2 * 730 * 0.26315, 2);
      expect(line('Armazenamento').source.monthly).toBeCloseTo(128 * 2 * 0.115, 2);
      expect(line('Armazenamento').target.monthly).toBeCloseTo(128 * 0.1, 2);
      expect(line('I/O').source.monthly).toBe(0);
      expect(line('I/O').target.monthly).toBeCloseTo(20, 2);
      expect(res.missing).toEqual([]);
    });

    it('I/O-Optimized usa a instância e o GB próprios e não cobra I/O; sem HA é 1 nó', () => {
      const res = docdb({ sku: 'M40', tSku: 'db.r6g.xlarge', ha: 'none', tHa: 'single', tStorageMode: 'iopt' });
      const line = (c: string) => res.lines.find((l) => l.component.startsWith(c))!;
      expect(line('Instância').source.monthly).toBeCloseTo(730 * 0.5715, 2);
      expect(line('Instância').target.monthly).toBeCloseTo(730 * 0.5789, 2);
      expect(line('Armazenamento').source.monthly).toBeCloseTo(128 * 0.115, 2);
      expect(line('Armazenamento').target.monthly).toBeCloseTo(128 * 0.3, 2);
      expect(line('I/O').target.monthly).toBe(0);
      expect(res.missing).toEqual([]);
    });

    it('a equivalência mapeia tier ⇄ instância e inverte com a direção', () => {
      const def = calc.defaultUsageItem('database', 'documentdb', 'azure');
      expect(def.values).toMatchObject({ sku: 'M30', tSku: 'db.r6g.large', storageMode: 'included', tStorageMode: 'standard' });
      const r = calc.defaultResource('azure', 'database') as UsageResource;
      const swapped = calc.swapDirection({ ...r, items: [def] }) as UsageResource;
      expect(swapped.items[0].values).toMatchObject({ sku: 'db.r6g.large', tSku: 'M30', ha: 'replica', tHa: 'zone', storageMode: 'standard', tStorageMode: 'included' });
    });
  });

  describe('Link dedicado (ExpressRoute ⇄ Direct Connect)', () => {
    const link = (values: Record<string, number | string>) => {
      const r = calc.defaultResource('azure', 'operations') as UsageResource;
      const def = calc.defaultUsageItem('operations', 'link', 'azure');
      return calc.calculate({ ...r, items: [{ ...def, values: { ...def.values, ...values } }] });
    };

    it('circuito medido de 1 Gbps ⇄ 2 conexões hospedadas; gateway só na Azure; saída por GB nos dois', () => {
      const res = link({});
      const line = (c: string) => res.lines.find((l) => l.component.startsWith(c))!;
      expect(line('Circuito').source.monthly).toBe(436);
      expect(line('Circuito').target.monthly).toBeCloseTo(2 * 730 * 0.33, 2);
      expect(line('Gateway').source.monthly).toBeCloseTo(730 * 0.361, 2);
      expect(line('Gateway').target.monthly).toBe(0);
      expect(line('Saída de dados').source.monthly).toBeCloseTo(5000 * 0.025, 2);
      expect(line('Saída de dados').target.monthly).toBeCloseTo(5000 * 0.02, 2);
      expect(res.missing).toEqual([]);
    });

    it('plano ilimitado não cobra saída; conexão dedicada usa a menor porta que comporta a velocidade', () => {
      const unl = link({ plan: 'unlimited' });
      expect(unl.lines.find((l) => l.component.startsWith('Circuito'))!.source.monthly).toBe(5700);
      expect(unl.lines.find((l) => l.component.startsWith('Saída'))!.source.monthly).toBe(0);

      const ded = link({ speed: '2g', tPlan: 'dedicated', circuits: 2 });
      const circuit = ded.lines.find((l) => l.component.startsWith('Circuito'))!;
      expect(circuit.source.monthly).toBe(2 * 872);
      expect(circuit.target.desc).toMatch(/porta dedicada de 10 Gbps/);
      expect(circuit.target.monthly).toBeCloseTo(2 * 2 * 730 * 2.25, 2);
      expect(ded.missing).toEqual([]);
    });

    it('a velocidade é a mesma nos dois lados ao inverter a direção', () => {
      const r = calc.defaultResource('azure', 'operations') as UsageResource;
      const def = calc.defaultUsageItem('operations', 'link', 'azure');
      def.values = { ...def.values, speed: '5g', plan: 'unlimited', tPlan: 'dedicated' };
      const swapped = calc.swapDirection({ ...r, items: [def] }) as UsageResource;
      expect(swapped.items[0].values).toMatchObject({ speed: '5g', plan: 'dedicated', tPlan: 'unlimited', gateway: 'dxgw', tGateway: 'ErGw1AZ' });
    });
  });

  describe('Backup de VMs (Azure Backup ⇄ AWS Backup)', () => {
    const backup = (values: Record<string, number | string>) => {
      const r = calc.defaultResource('azure', 'operations') as UsageResource;
      const def = calc.defaultUsageItem('operations', 'backup', 'azure');
      return calc.calculate({ ...r, items: [{ ...def, values: { ...def.values, ...values } }] });
    };

    it('instância protegida por faixa de tamanho na Azure; na AWS só o armazenamento dos snapshots', () => {
      const res = backup({});
      const line = (c: string) => res.lines.find((l) => l.component.startsWith(c))!;
      // 10 VMs de 100 GB = 10 instâncias × US$ 10; GRS 2.000 GB × 0,0448 ⇄ snapshot 2.000 GB × 0,05
      expect(line('Instâncias protegidas').source.monthly).toBe(100);
      expect(line('Instâncias protegidas').target.monthly).toBe(0);
      expect(line('Armazenamento').source.monthly).toBeCloseTo(2000 * 0.0448, 2);
      expect(line('Armazenamento').target.monthly).toBeCloseTo(2000 * 0.05, 2);
      expect(res.missing).toEqual([]);
    });

    it('até 50 GB conta meia instância; acima de 500 GB, uma a cada 500 GB; arquivamento usa o preço próprio', () => {
      const small = backup({ sizeGb: 40, vms: 4 });
      expect(small.lines.find((l) => l.component.startsWith('Instâncias'))!.source.monthly).toBe(20);
      const big = backup({ sizeGb: 1200, vms: 1, storedGb: 1000, tier: 'lrs', tTier: 'archive' });
      const line = (c: string) => big.lines.find((l) => l.component.startsWith(c))!;
      expect(line('Instâncias').source.monthly).toBe(30);
      expect(line('Armazenamento').source.monthly).toBeCloseTo(22.4, 2);
      expect(line('Armazenamento').target.monthly).toBeCloseTo(12.5, 2);
    });
  });
  describe('Mensageria (SNS, Amazon MQ e MSK)', () => {
    const item = (kind: string, values: Record<string, number | string> = {}, from: 'azure' | 'aws' = 'azure') => {
      const r = calc.defaultResource(from, 'integration') as UsageResource;
      const def = calc.defaultUsageItem('integration', kind, from);
      return calc.calculate({ ...r, items: [{ ...def, values: { ...def.values, ...values } }] });
    };
    const line = (res: ReturnType<typeof item>, c: string) => res.lines.find((l) => l.component.startsWith(c))!;

    it('notificações: Event Grid cobra publicação e entrega; SNS não cobra entregas para filas', () => {
      const res = item('notifications');
      // 10 M publicações e 3 assinantes = 30 M entregas; Event Grid 0,6/M ⇄ SNS 0,5/M
      expect(line(res, 'Publicações').source.monthly).toBeCloseTo(6, 2);
      expect(line(res, 'Publicações').target.monthly).toBeCloseTo(5, 2);
      expect(line(res, 'Entregas').source.monthly).toBeCloseTo(18, 2);
      expect(line(res, 'Entregas').target.monthly).toBe(0);
      expect(res.missing).toEqual([]);
      const http = item('notifications', { target: 'http' });
      expect(line(http, 'Entregas').target.monthly).toBeCloseTo(18, 2);
      expect(line(http, 'Entregas').target.desc).toContain('Webhooks HTTP/S');
    });

    it('broker: unidades de mensageria ⇄ cluster RabbitMQ de 3 nós com armazenamento por nó', () => {
      const res = item('broker');
      expect(line(res, 'Capacidade').source.monthly).toBeCloseTo(730 * 0.9275, 2);
      expect(line(res, 'Capacidade').target.monthly).toBeCloseTo(730 * 0.8201, 2);
      expect(line(res, 'Armazenamento').source.monthly).toBe(0);
      expect(line(res, 'Armazenamento').target.monthly).toBeCloseTo(3 * 100 * 0.1, 2);
      expect(res.missing).toEqual([]);
      const big = item('broker', { size: 'mu4', tSize: 'mq.m7g.2xlarge', count: 2 });
      expect(line(big, 'Capacidade').source.monthly).toBeCloseTo(2 * 4 * 730 * 0.9275, 2);
      expect(line(big, 'Capacidade').target.monthly).toBeCloseTo(2 * 730 * 3.2803, 2);
      const single = item('broker', { tDeploy: 'single' });
      expect(line(single, 'Capacidade').target.monthly).toBeCloseTo(730 * 0.2734, 2);
      expect(line(single, 'Armazenamento').target.monthly).toBeCloseTo(10, 2);
    });

    it('kafka: unidades de processamento ⇄ 3 brokers MSK; retenção além de 1 TB por unidade e 3 réplicas', () => {
      const res = item('kafka');
      expect(line(res, 'Capacidade').source.monthly).toBeCloseTo(730 * 1.027, 2);
      expect(line(res, 'Capacidade').target.monthly).toBeCloseTo(3 * 730 * 0.204, 2);
      expect(line(res, 'Armazenamento').source.monthly).toBe(0);
      expect(line(res, 'Armazenamento').target.monthly).toBeCloseTo(3 * 500 * 0.1, 2);
      expect(res.missing).toEqual([]);
      const big = item('kafka', { storageGb: 1500 });
      expect(line(big, 'Armazenamento').source.monthly).toBeCloseTo(476 * 0.1, 2);
    });

    it('padrões espelhados por direção e troca de direção', () => {
      expect(calc.defaultUsageItem('integration', 'kafka', 'aws').values).toMatchObject({ size: 'kafka.m7g.large', tSize: 'pu1' });
      expect(calc.defaultUsageItem('integration', 'broker', 'aws').values).toMatchObject({ size: 'mq.m7g.large', tSize: 'mu1', deploy: 'cluster', tDeploy: 'premium' });
      const r = calc.defaultResource('azure', 'integration') as UsageResource;
      const def = calc.defaultUsageItem('integration', 'broker', 'azure');
      const swapped = calc.swapDirection({ ...r, items: [{ ...def, values: { ...def.values, size: 'mu4', tSize: 'mq.m7g.2xlarge' } }] }) as UsageResource;
      expect(swapped.from).toBe('aws');
      expect(swapped.items[0].values).toMatchObject({ size: 'mq.m7g.2xlarge', tSize: 'mu4', deploy: 'cluster', tDeploy: 'premium' });
      expect(calc.calculate(swapped).missing).toEqual([]);
    });
  });
  describe('Data warehouse serverless (Synapse serverless ⇄ Redshift Serverless)', () => {
    const item = (values: Record<string, number | string> = {}, from: 'azure' | 'aws' = 'azure') => {
      const r = calc.defaultResource(from, 'analytics') as UsageResource;
      const def = calc.defaultUsageItem('analytics', 'serverlessWarehouse', from);
      return calc.calculate({ ...r, items: [{ ...def, values: { ...def.values, ...values } }] });
    };
    const line = (res: ReturnType<typeof item>, c: string) => res.lines.find((l) => l.component.startsWith(c))!;

    it('TB lido na Azure ⇄ RPU-hora ativa na AWS; Data Lake ⇄ managed storage', () => {
      const res = item();
      // 10 TB × 5 ⇄ 8 RPUs × 60 h × 0,375
      expect(line(res, 'Computação').source.monthly).toBe(50);
      expect(line(res, 'Computação').target.monthly).toBe(180);
      // Blob Hot por faixa: 1.000 GB × 0,02 + 24 GB × 0,01 ⇄ 1.024 GB × 0,024
      expect(line(res, 'Armazenamento').source.monthly).toBeCloseTo(20.24, 2);
      expect(line(res, 'Armazenamento').target.monthly).toBeCloseTo(24.58, 2);
      expect(res.missing).toEqual([]);
    });

    it('horas ativas limitadas ao mês e direção AWS → Azure', () => {
      const res = item({ rpu: 32, activeHours: 1000, tbScanned: 2 }, 'aws');
      expect(line(res, 'Computação').source.monthly).toBeCloseTo(32 * 730 * 0.375, 2);
      expect(line(res, 'Computação').target.monthly).toBe(10);
      expect(res.missing).toEqual([]);
    });
  });
  describe('reservas de bancos de dados', () => {
    const item = (kind: string, values: Record<string, number | string> = {}) => {
      const r = calc.defaultResource('azure', 'database') as UsageResource;
      const def = calc.defaultUsageItem('database', kind, 'azure');
      return calc.calculate({ ...r, items: [{ ...def, values: { ...def.values, ...values } }] });
    };
    const line = (res: ReturnType<typeof item>, c: string) => res.lines.find((l) => l.component.startsWith(c))!;

    it('PostgreSQL com reserva por lado (e HA em dobro); padrão continua sob demanda', () => {
      expect(line(item('postgresql'), 'Instância').source.monthly).toBeCloseTo(0.356 * 730, 2);
      const res = item('postgresql', { pricing: '1yr', tPricing: '3yr' });
      expect(line(res, 'Instância').source.monthly).toBeCloseTo(0.2137 * 730, 2);
      expect(line(res, 'Instância').source.desc).toContain('Reserva 1 ano');
      expect(line(res, 'Instância').target.monthly).toBeCloseTo(0.1825 * 730, 2);
      expect(res.missing).toEqual([]);
      const ha = item('postgresql', { pricing: '1yr', ha: 'zone', tHa: 'multi', tPricing: '1yr' });
      expect(line(ha, 'Instância').target.monthly).toBeCloseTo(0.228 * 730 * 2, 2);
    });

    it('tamanho sem reserva cai no sob demanda e avisa; Redis Premium e ElastiCache reservados', () => {
      const b = item('postgresql', { sku: 'B2s', pricing: '1yr' });
      expect(line(b, 'Instância').source.desc).toContain('sem reserva para este tamanho');
      const redis = item('redis', { sku: 'P1', pricing: '1yr', tPricing: '1yr' });
      expect(line(redis, 'Cache').source.monthly).toBeCloseTo(0.3546 * 730, 2);
      expect(line(redis, 'Cache').target.monthly).toBeCloseTo(0.102 * 730 * 2, 2);
      const standard = item('redis', { pricing: '1yr' });
      expect(line(standard, 'Cache').source.desc).toContain('sob demanda');
      expect(line(standard, 'Cache').source.monthly).toBeCloseTo(0.45 * 730, 2);
    });
  });
});
