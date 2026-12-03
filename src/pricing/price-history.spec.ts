import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRICES_FIXTURE } from '../../test/fixtures.js';
import { describePath, diffPrices, flattenRegion, PriceHistoryStore, pricesAt, snapshots, type PriceHistory } from './price-history.js';
import type { PriceData } from './pricing.types.js';

/** Coleta seguinte à do fixture, com algumas mudanças de preço e um preço novo. */
function nextCollection(): PriceData {
  const next = structuredClone(PRICES_FIXTURE);
  next.generatedAt = '2026-12-03T00:00:00Z';
  const az = next.azure.eastus;
  az.instances.Standard_D4s_v5 = 0.2;
  az.reserved!['1yr']!.linux.Standard_D4s_v5 = 0.12;
  (az.disks.premium_ssd as { tier: string; monthly: number }[])[1].monthly = 21;
  az.usage['objects.hot.storage'][1].price = 0.009;
  az.instances['Standard_NEW'] = 1; // preço novo: não é variação
  next.aws['us-east-1'].loadBalancer = 0.03;
  return next;
}

describe('histórico de preços', () => {
  it('detecta só mudanças de valores existentes, com o caminho de cada preço', () => {
    const changes = diffPrices(PRICES_FIXTURE, nextCollection());
    const paths = changes.map((c) => `${c.provider}:${c.region}:${c.path.join('/')}`).sort();
    expect(paths).toEqual([
      'aws:us-east-1:loadBalancer',
      'azure:eastus:disks/premium_ssd/P10',
      'azure:eastus:instances/Standard_D4s_v5',
      'azure:eastus:reserved/1yr/linux/Standard_D4s_v5',
      'azure:eastus:usage/objects.hot.storage/1000',
    ]);
    expect(changes.find((c) => c.path[0] === 'instances')).toMatchObject({ from: 0.192, to: 0.2 });
  });

  it('ignora regiões mantidas da coleta anterior por falha', () => {
    const next = nextCollection();
    next.azure.eastus.stale = true;
    expect(diffPrices(PRICES_FIXTURE, next).every((c) => c.provider === 'aws')).toBe(true);
  });

  it('reconstrói os preços de uma coleta passada a partir do snapshot atual', () => {
    const next = nextCollection();
    const history: PriceHistory = {
      version: 1,
      entries: [{ generatedAt: next.generatedAt, previousAt: PRICES_FIXTURE.generatedAt, changes: diffPrices(PRICES_FIXTURE, next) }],
    };
    expect(snapshots(history, next)).toEqual([PRICES_FIXTURE.generatedAt, next.generatedAt]);

    const past = pricesAt(next, history, PRICES_FIXTURE.generatedAt);
    expect(past.generatedAt).toBe(PRICES_FIXTURE.generatedAt);
    const before = flattenRegion(PRICES_FIXTURE.azure.eastus);
    for (const [k, v] of flattenRegion(past.azure.eastus)) if (before.has(k)) expect(v, k).toBe(before.get(k));
    expect(past.aws['us-east-1'].loadBalancer).toBe(PRICES_FIXTURE.aws['us-east-1'].loadBalancer);
    // o snapshot atual não é alterado
    expect(next.azure.eastus.instances.Standard_D4s_v5).toBe(0.2);
    // depois da última coleta, nada muda
    expect(pricesAt(next, history, '2027-01-01T00:00:00Z').azure.eastus.instances.Standard_D4s_v5).toBe(0.2);
  });

  it('descreve cada caminho com nome e unidade', () => {
    expect(describePath('azure', ['instances', 'Standard_D4s_v5'])).toEqual({ label: 'Standard_D4s_v5 (Linux)', unit: 'hora' });
    expect(describePath('aws', ['reserved', '3yr', 'windows', 'm6i.xlarge']).label).toBe('m6i.xlarge (Windows, reserva 3 anos)');
    expect(describePath('azure', ['disks', 'premium_ssd', 'P10'])).toEqual({ label: 'Disco premium_ssd P10', unit: 'mês' });
    expect(describePath('aws', ['disks', 'gp3']).unit).toBe('GB-mês');
    expect(describePath('azure', ['usage', 'objects.hot.storage', '1000'])).toEqual({
      label: 'objects.hot.storage (a partir de 1.000)',
      unit: 'GB-mês',
    });
  });

  describe('arquivo', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'calc-hist-'));
      process.env.DATA_DIR = dir;
    });
    afterEach(async () => {
      delete process.env.DATA_DIR;
      await rm(dir, { recursive: true, force: true });
    });

    it('grava cada coleta, inclusive sem mudanças, e ignora coletas fora de ordem', async () => {
      const store = new PriceHistoryStore();
      expect((await store.get()).entries).toEqual([]);
      const next = nextCollection();
      expect((await store.record(PRICES_FIXTURE, next))?.changes).toHaveLength(5);
      const same = { ...structuredClone(next), generatedAt: '2026-12-04T00:00:00Z' };
      expect((await store.record(next, same))?.changes).toEqual([]);
      expect(await store.record(same, next)).toBeNull();
      expect(await store.record(null, next)).toBeNull();
      // relido do disco por outra instância
      const entries = (await new PriceHistoryStore().get()).entries;
      expect(entries.map((e) => e.generatedAt)).toEqual([next.generatedAt, same.generatedAt]);
    });
  });
});
