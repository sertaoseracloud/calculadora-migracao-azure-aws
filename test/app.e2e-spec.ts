import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { PRICES_FIXTURE, sampleAnalyticsResource, sampleDatabaseResource, sampleContainersResource, sampleIntegrationResource, sampleNetworkResource, sampleOperationsResource, sampleSqlNoSqlResource, sampleResource, sampleUsageResource, sampleVmResource } from './fixtures.js';

describe('API (e2e)', () => {
  let app: INestApplication;
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'calc-e2e-'));
    process.env.DATA_DIR = dir;
    process.env.PRICES_REFRESH_ON_BOOT = 'false';
    const { AppModule } = await import('../src/app.module.js');
    const { PriceStore } = await import('../src/pricing/price-store.service.js');
    // NestFactory (e não Test.createTestingModule): o ServeStaticModule escolhe o loader
    // na compilação, e o TestingModule ainda não tem o adaptador HTTP nesse momento.
    app = await NestFactory.create(AppModule, { logger: false });
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
    app.get(PriceStore).set(structuredClone(PRICES_FIXTURE));
  });

  afterAll(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('GET /api/catalog', async () => {
    const res = await request(app.getHttpServer()).get('/api/catalog').expect(200);
    expect(res.body.services.kubernetes.azure.name).toBe('AKS');
  });

  it('GET /api/prices/status', async () => {
    const res = await request(app.getHttpServer()).get('/api/prices/status').expect(200);
    expect(res.body.generatedAt).toBe(PRICES_FIXTURE.generatedAt);
    expect(res.body.schedule.cron).toBe('30 7 * * *');
  });

  it('POST /api/calculator/calculate', async () => {
    const res = await request(app.getHttpServer()).post('/api/calculator/calculate').send(sampleResource()).expect(200);
    expect(res.body.sourceTotal).toBe(1143.46);
    expect(res.body.targetTotal).toBe(1067.81);
  });

  it('rejeita recurso inválido com 400', async () => {
    const bad = { ...sampleResource(), to: 'azure' };
    await request(app.getHttpServer()).post('/api/calculator/calculate').send(bad).expect(400);
    await request(app.getHttpServer()).post('/api/calculator/calculate').send({ service: 'x' }).expect(400);
    const wrongRegion = sampleResource();
    wrongRegion.source.region = 'us-east-1'; // região AWS numa origem Azure
    await request(app.getHttpServer()).post('/api/calculator/calculate').send(wrongRegion).expect(400);
    const wrongInstance = sampleResource();
    wrongInstance.nodePools[0].tInstance = 'Standard_D4s_v5'; // VM Azure num destino AWS
    await request(app.getHttpServer()).post('/api/calculator/calculate').send(wrongInstance).expect(400);
  });

  it('GET /api/calculator/suggest e /default', async () => {
    const s = await request(app.getHttpServer())
      .get('/api/calculator/suggest')
      .query({ from: 'azure', instance: 'Standard_E4s_v5', targetRegion: 'us-east-1' })
      .expect(200);
    expect(s.body.instance).toBe('r6i.xlarge');
    const d = await request(app.getHttpServer()).get('/api/calculator/default?from=aws').expect(200);
    expect(d.body.from).toBe('aws');
    expect(d.body.target.region).toBe('eastus');
  });

  it('CRUD do relatório e exportações', async () => {
    const http = app.getHttpServer();
    const created = await request(http).post('/api/reports/resources').send(sampleResource()).expect(201);
    const id = created.body.id;
    expect(id).toBeTruthy();

    await request(http).post(`/api/reports/resources/${id}/duplicate`).expect(201);
    let sum = await request(http).get('/api/reports/summary').expect(200);
    expect(sum.body.items).toHaveLength(2);
    expect(sum.body.sourceTotal).toBe(2286.92);

    await request(http).put(`/api/reports/resources/${id}`).send({ ...sampleResource(), name: 'Editado', clusters: 1 }).expect(200);

    const csv = await request(http).get('/api/reports/export.csv?currency=BRL&rate=5.5').expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('"Editado"');
    expect(csv.text).toContain('BRL (câmbio 5,5)');

    const json = await request(http).get('/api/reports/export.json').expect(200);
    const parsed = JSON.parse(json.text);
    expect(parsed.resources).toHaveLength(2);

    const html = await request(http).get('/api/reports/print').expect(200);
    expect(html.headers['content-type']).toContain('text/html');
    expect(html.text).toContain('Relatório de migração');

    await request(http).delete(`/api/reports/resources/${id}`).expect(204);
    await request(http).delete('/api/reports/resources/nao-existe').expect(404);

    const imported = await request(http).post('/api/reports/import').send(parsed).expect(201);
    expect(imported.body.imported).toBe(2);
    sum = await request(http).get('/api/reports/summary').expect(200);
    expect(sum.body.items).toHaveLength(3);

    await request(http).delete('/api/reports/resources').expect(204);
    sum = await request(http).get('/api/reports/summary').expect(200);
    expect(sum.body.items).toHaveLength(0);
  });

  it('serve o frontend em /', async () => {
    const res = await request(app.getHttpServer()).get('/').expect(200);
    expect(res.text).toContain('Calculadora de Migração');
  });

  it('calcula VMs e aceita VMs no relatório', async () => {
    const http = app.getHttpServer();
    const calc = await request(http).post('/api/calculator/calculate').send(sampleVmResource('windows')).expect(200);
    expect(calc.body.sourceTotal).toBe(588.96);
    const d = await request(http).get('/api/calculator/default?from=azure&service=vm').expect(200);
    expect(d.body.vms).toHaveLength(1);
    const s = await request(http)
      .get('/api/calculator/suggest')
      .query({ service: 'vm', from: 'aws', instance: 'r6i.xlarge', targetRegion: 'eastus', os: 'windows' })
      .expect(200);
    expect(s.body.instance).toBe('Standard_E4s_v5');

    // sistema operacional fora de linux/windows é rejeitado
    await request(http).post('/api/calculator/calculate').send({ ...sampleVmResource(), vms: [{ ...sampleVmResource().vms[0], os: 'mac' }] }).expect(400);

    await request(http).post('/api/reports/resources').send(sampleVmResource('windows')).expect(201);
    const csv = await request(http).get('/api/reports/export.csv').expect(200);
    expect(csv.text).toContain('VMs — app');
    const html = await request(http).get('/api/reports/print').expect(200);
    expect(html.text).toContain('2 VM(s)');
    await request(http).delete('/api/reports/resources').expect(204);
  });

  it('calcula serviços de uso e valida os valores contra o catálogo', async () => {
    const http = app.getHttpServer();
    const res = await request(http).post('/api/calculator/calculate').send(sampleUsageResource()).expect(200);
    expect(res.body.targetTotal).toBe(85);

    // números chegam como texto do formulário e são normalizados
    const asText = sampleNetworkResource();
    (asText.items[1].values as Record<string, unknown>).gb = '1100';
    const net = await request(http).post('/api/calculator/calculate').send(asText).expect(200);
    expect(net.body.lines.at(-1).source.monthly).toBe(80);

    const badTier = sampleUsageResource();
    badTier.items[0].values.tTier = 'hot'; // camada Azure no destino AWS
    await request(http).post('/api/calculator/calculate').send(badTier).expect(400);
    const badKind = { ...sampleUsageResource(), items: [{ kind: 'appGateway', name: 'x', values: {} }] };
    await request(http).post('/api/calculator/calculate').send(badKind).expect(400);
    const negative = sampleNetworkResource();
    negative.items[1].values.gb = -1;
    await request(http).post('/api/calculator/calculate').send(negative).expect(400);

    const item = await request(http).get('/api/calculator/item').query({ service: 'storage', kind: 'files', from: 'azure' }).expect(200);
    expect(item.body.values).toMatchObject({ tier: 'hot', tTier: 'standard', gb: 500 });
    const def = await request(http).get('/api/calculator/default?from=azure&service=disk').expect(200);
    expect(def.body.items[0].values).toMatchObject({ diskType: 'premium_ssd', tDiskType: 'gp3' });

    await request(http).post('/api/reports/resources').send(sampleUsageResource()).expect(201);
    const csv = await request(http).get('/api/reports/export.csv').expect(200);
    expect(csv.text).toContain('Armazenamento — blobs');
    await request(http).delete('/api/reports/resources').expect(204);
  });

  it('calcula bancos de dados e valida SKU e HA por provedor', async () => {
    const http = app.getHttpServer();
    const res = await request(http).post('/api/calculator/calculate').send(sampleDatabaseResource()).expect(200);
    expect(res.body.targetTotal).toBe(765.05);
    const wrongSku = sampleDatabaseResource();
    wrongSku.items[0].values.tSku = 'D4ds_v5'; // SKU Azure no destino AWS
    await request(http).post('/api/calculator/calculate').send(wrongSku).expect(400);
    const wrongHa = sampleDatabaseResource();
    wrongHa.items[0].values.ha = 'multi'; // opção AWS na origem Azure
    await request(http).post('/api/calculator/calculate').send(wrongHa).expect(400);
    const d = await request(http).get('/api/calculator/default?from=aws&service=database').expect(200);
    expect(d.body.items[0]).toMatchObject({ kind: 'postgresql', values: { sku: 'db.m6i.xlarge', tSku: 'D4ds_v5' } });
  });

  it('calcula SQL Server e NoSQL e valida edição e modo por provedor', async () => {
    const http = app.getHttpServer();
    const res = await request(http).post('/api/calculator/calculate').send(sampleSqlNoSqlResource()).expect(200);
    expect(res.body.sourceTotal).toBe(804); // 730 + 11.5 + 50 + 12.5
    const wrongEdition = sampleSqlNoSqlResource();
    wrongEdition.items[0].values.tEdition = 'gp'; // edição Azure no destino AWS
    await request(http).post('/api/calculator/calculate').send(wrongEdition).expect(400);
    const wrongMode = sampleSqlNoSqlResource();
    wrongMode.items[1].values.mode = 'ondemand'; // modo AWS na origem Azure
    await request(http).post('/api/calculator/calculate').send(wrongMode).expect(400);
  });

  it('calcula containers e serverless e valida o plano por provedor', async () => {
    const http = app.getHttpServer();
    const res = await request(http).post('/api/calculator/calculate').send(sampleContainersResource()).expect(200);
    expect(res.body.missing).toEqual([]);
    const wrongPlan = sampleContainersResource();
    wrongPlan.items[3].values.tPlan = 'P1v3'; // plano Azure no destino AWS
    await request(http).post('/api/calculator/calculate').send(wrongPlan).expect(400);
    const d = await request(http).get('/api/calculator/default?from=aws&service=containers').expect(200);
    expect(d.body.items[0].kind).toBe('containerApps');
  });

  it('calcula integração e mensageria e valida a camada por provedor', async () => {
    const http = app.getHttpServer();
    const res = await request(http).post('/api/calculator/calculate').send(sampleIntegrationResource()).expect(200);
    expect(res.body.targetTotal).toBe(173.9); // 0 + 20 + 20 + 21.9 + 7 + 0 + 105
    const wrong = sampleIntegrationResource();
    wrong.items[3].values.tier = 'rest'; // tipo AWS na origem Azure
    await request(http).post('/api/calculator/calculate').send(wrong).expect(400);
  });

  it('calcula rede, segurança e operação e valida o gateway por provedor', async () => {
    const http = app.getHttpServer();
    const res = await request(http).post('/api/calculator/calculate').send(sampleOperationsResource()).expect(200);
    expect(res.body.missing).toEqual([]);
    const wrong = sampleOperationsResource();
    wrong.items[1].values.tSku = 'VpnGw2'; // gateway Azure no destino AWS
    await request(http).post('/api/calculator/calculate').send(wrong).expect(400);
  });

  it('calcula dados e analytics e valida a capacidade por provedor', async () => {
    const http = app.getHttpServer();
    const res = await request(http).post('/api/calculator/calculate').send(sampleAnalyticsResource()).expect(200);
    expect(res.body.missing).toEqual([]);
    const wrong = sampleAnalyticsResource();
    wrong.items[0].values.tSku = 'DW500c'; // nível Azure no destino AWS
    await request(http).post('/api/calculator/calculate').send(wrong).expect(400);
  });

  it('aceita o modelo de preço por lado e rejeita valores fora da lista', async () => {
    const http = app.getHttpServer();
    const r = { ...sampleVmResource('linux'), target: { ...sampleVmResource('linux').target, pricing: '1yr' } };
    const res = await request(http).post('/api/calculator/calculate').send(r).expect(200);
    expect(res.body.targetTotal).toBe(197.14); // 176.66 + 20.48 do disco
    const cat = await request(http).get('/api/catalog').expect(200);
    expect(cat.body.pricingModels.map((m: { id: string }) => m.id)).toEqual(['ondemand', '1yr', '3yr', 'sp1yr', 'sp3yr']);
    await request(http).post('/api/calculator/calculate').send({ ...r, target: { ...r.target, pricing: '5yr' } }).expect(400);
  });

  it('lista modelos de arquitetura e adiciona um ao relatório', async () => {
    const http = app.getHttpServer();
    const list = await request(http).get('/api/calculator/templates').expect(200);
    expect(list.body.map((t: { id: string }) => t.id)).toContain('web-app');
    expect(list.body.find((t: { id: string }) => t.id === 'web-app').services).toContain('Bancos de dados');

    const r = await request(http).post('/api/reports/templates/web-app').send({ from: 'aws', region: 'us-east-2' }).expect(201);
    expect(r.body.imported).toBe(5);
    const sum = await request(http).get('/api/reports/summary').expect(200);
    expect(sum.body.items).toHaveLength(5);
    expect(sum.body.items.every((i: { resource: { target: { region: string } } }) => i.resource.target.region === 'eastus2')).toBe(true);

    await request(http).post('/api/reports/templates/nao-existe').send({ from: 'azure' }).expect(404);
    await request(http).post('/api/reports/templates/web-app').send({ from: 'gcp' }).expect(400);
    await request(http).delete('/api/reports/resources').expect(204);
  });

  it('histórico de preços e variação do relatório', async () => {
    const http = app.getHttpServer();
    // sem histórico: sem referência para comparar
    expect((await request(http).get('/api/reports/variation').expect(200)).body.baselineAt).toBeNull();

    // coleta anterior (01/11) com a D4s_v5 mais barata
    const history = {
      version: 1,
      entries: [
        {
          generatedAt: PRICES_FIXTURE.generatedAt,
          previousAt: '2026-11-01T00:00:00Z',
          changes: [{ provider: 'azure', region: 'eastus', path: ['instances', 'Standard_D4s_v5'], from: 0.18, to: 0.192 }],
        },
      ],
    };
    await writeFile(join(dir, 'price-history.json'), JSON.stringify(history));

    const h = await request(http).get('/api/prices/history?days=60').expect(200);
    expect(h.body).toMatchObject({ collections: 1, total: 1, oldestAt: '2026-11-01T00:00:00Z' });
    expect(h.body.changes[0]).toMatchObject({ provider: 'azure', label: 'Standard_D4s_v5 (Linux)', unit: 'hora', from: 0.18, to: 0.192, pct: 6.67 });
    expect((await request(http).get('/api/prices/history?days=60&provider=aws').expect(200)).body.total).toBe(0);
    await request(http).get('/api/prices/history?days=0').expect(400);

    await request(http).post('/api/reports/resources').send(sampleVmResource()).expect(201);
    const v = await request(http).get('/api/reports/variation?days=30').expect(200);
    expect(v.body.baselineAt).toBe('2026-11-01T00:00:00Z');
    expect(v.body.source.diff).toBeCloseTo(2 * 730 * 0.012, 2);
    expect(v.body.target.diff).toBe(0);
    expect(v.body.items).toHaveLength(1);
    await request(http).delete('/api/reports/resources').expect(204);
  });

  it('importa o ambiente atual a partir da exportação de custos', async () => {
    const http = app.getHttpServer();
    const csv = readFileSync(join(import.meta.dirname, 'fixtures', 'aws-cur.csv'));

    const p = await request(http).post('/api/reports/cost-import').set('Content-Type', 'text/csv').send(csv.toString('utf8')).expect(200);
    expect(p.body).toMatchObject({ provider: 'aws', format: 'aws-cur', rows: 20 });
    expect(p.body.resources.length).toBeGreaterThan(3);

    // CSV.gz dá o mesmo resultado
    const gz = await request(http).post('/api/reports/cost-import').set('Content-Type', 'application/gzip').send(gzipSync(csv)).expect(200);
    expect(gz.body.monthly).toEqual(p.body.monthly);

    await request(http).post('/api/reports/cost-import').set('Content-Type', 'text/csv').send('a,b\n1,2\n').expect(400);
    await request(http).post('/api/reports/cost-import').set('Content-Type', 'text/csv').send('').expect(400);
    await request(http).post('/api/reports/cost-import').send({ csv: 'x' }).expect(415);

    // a prévia não grava; a importação usa o endpoint existente
    expect((await request(http).get('/api/reports/resources').expect(200)).body).toHaveLength(0);
    const imp = await request(http).post('/api/reports/import').send({ resources: p.body.resources }).expect(201);
    expect(imp.body.imported).toBe(p.body.resources.length);
    const sum = await request(http).get('/api/reports/summary').expect(200);
    expect(sum.body.sourceTotal).toBeGreaterThan(0);
    await request(http).delete('/api/reports/resources').expect(204);
  });
});
