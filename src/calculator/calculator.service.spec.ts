import { PRICES_FIXTURE, sampleResource } from '../../test/fixtures.js';
import { PriceStore } from '../pricing/price-store.service.js';
import { CalculatorService } from './calculator.service.js';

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
    expect(calc.pairTier('kubernetes', 'premium')).toBe('extended');
    expect(calc.pairTier('kubernetes', 'free')).toBe('standard');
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
    const r = calc.swapDirection(sampleResource());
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
});
