import { Injectable } from '@nestjs/common';
import { CATALOG } from '../catalog/catalog.data.js';
import type { ReportSummary } from '../calculator/calculator.service.js';
import type { Resource } from '../calculator/resource.schema.js';
import { PriceStore } from '../pricing/price-store.service.js';

export interface Currency {
  code: 'USD' | 'BRL';
  rate: number;
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

@Injectable()
export class ReportExportService {
  constructor(private readonly prices: PriceStore) {}

  private conv(v: number, cur: Currency) {
    return cur.code === 'BRL' ? v * cur.rate : v;
  }

  money(v: number | null, cur: Currency) {
    if (v == null) return 'sem preço';
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: cur.code }).format(this.conv(v, cur));
  }

  private num(v: number | null, cur: Currency) {
    return v == null ? '' : this.conv(v, cur).toFixed(2).replace('.', ',');
  }

  private date(iso: string | null) {
    return iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }) : '—';
  }

  private dir(r: Resource) {
    return `${CATALOG.providers[r.from].short} → ${CATALOG.providers[r.to].short}`;
  }

  private size(r: Resource) {
    if (r.service === 'kubernetes') return `${r.clusters} cluster(s)`;
    if (r.service === 'vm') return `${r.vms.reduce((a, g) => a + Number(g.count), 0)} VM(s)`;
    return `${r.items.length} item(ns)`;
  }

  private curLabel(cur: Currency) {
    return cur.code + (cur.code === 'BRL' ? ` (câmbio ${String(cur.rate).replace('.', ',')})` : '');
  }

  /** CSV com ';' e BOM UTF-8 — abre corretamente no Excel em português. */
  csv(rep: ReportSummary, cur: Currency): string {
    const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const row = (...cols: unknown[]) => cols.map(q).join(';');
    const rows: string[] = [
      row('Relatório de migração Azure ⇄ AWS'),
      row('Gerado em', this.date(rep.generatedAt)),
      row('Preços (APIs oficiais) atualizados em', this.date(rep.pricesUpdatedAt)),
      row('Moeda', this.curLabel(cur)),
      '',
      row('Recurso', 'Direção', 'Componente', 'Origem', 'Qtd. origem', 'Mensal origem', 'Destino', 'Qtd. destino', 'Mensal destino', 'Diferença'),
    ];
    for (const { resource: r, result } of rep.items) {
      for (const l of result.lines) {
        const d = l.source.monthly != null && l.target.monthly != null ? l.target.monthly - l.source.monthly : null;
        rows.push(row(r.name, this.dir(r), l.component, l.source.desc, l.source.qty, this.num(l.source.monthly, cur), l.target.desc, l.target.qty, this.num(l.target.monthly, cur), this.num(d, cur)));
      }
      rows.push(row(r.name, this.dir(r), 'TOTAL DO RECURSO', result.sourceLabel, '', this.num(result.sourceTotal, cur), result.targetLabel, '', this.num(result.targetTotal, cur), this.num(result.diff, cur)));
    }
    rows.push('');
    rows.push(row('TOTAL GERAL (mensal)', '', '', '', '', this.num(rep.sourceTotal, cur), '', '', this.num(rep.targetTotal, cur), this.num(rep.diff, cur)));
    rows.push(row('Diferença anual estimada', '', '', '', '', '', '', '', '', this.num(rep.annualDiff, cur)));
    return '﻿' + rows.join('\r\n');
  }

  json(rep: ReportSummary, cur: Currency) {
    return {
      type: 'calculadora-migracao-azure-aws',
      version: 1,
      currency: cur,
      resources: rep.items.map((i) => i.resource),
      summary: {
        generatedAt: rep.generatedAt,
        pricesUpdatedAt: rep.pricesUpdatedAt,
        priceSources: this.prices.get()?.sources ?? null,
        sourceTotalUSD: rep.sourceTotal,
        targetTotalUSD: rep.targetTotal,
        diffUSD: rep.diff,
        diffPct: rep.diffPct,
        annualDiffUSD: rep.annualDiff,
        items: rep.items.map(({ resource, result }) => ({
          name: resource.name,
          direction: this.dir(resource),
          source: result.sourceLabel,
          target: result.targetLabel,
          sourceMonthlyUSD: result.sourceTotal,
          targetMonthlyUSD: result.targetTotal,
          lines: result.lines,
        })),
      },
    };
  }

  /** Página HTML completa para imprimir / salvar como PDF. */
  html(rep: ReportSummary, cur: Currency, autoprint = false): string {
    const m = (v: number | null) => esc(this.money(v, cur));
    const cls = (d: number) => (d > 0 ? 'up' : d < 0 ? 'down' : '');
    const sign = (d: number) => (d > 0 ? '+' : '');
    let body = `<header><h1>Relatório de migração Azure ⇄ AWS</h1>
      <p>Gerado em ${esc(this.date(rep.generatedAt))} · Preços das APIs oficiais atualizados em ${esc(this.date(rep.pricesUpdatedAt))} · Moeda: ${esc(this.curLabel(cur))}</p></header>`;

    if (!rep.items.length) body += `<p>Nenhum recurso no relatório.</p>`;
    else {
      body += `<section class="summary">
        <div><span>Custo atual (origem)</span><strong>${m(rep.sourceTotal)}</strong><small>por mês</small></div>
        <div><span>Custo após migração</span><strong>${m(rep.targetTotal)}</strong><small>por mês</small></div>
        <div class="${cls(rep.diff)}"><span>Diferença</span><strong>${sign(rep.diff)}${m(rep.diff)}</strong><small>${sign(rep.diffPct)}${esc(rep.diffPct.toLocaleString('pt-BR'))}% · ${sign(rep.annualDiff)}${m(rep.annualDiff)}/ano</small></div>
      </section>`;

      body += `<h2>Resumo por recurso</h2><table><thead><tr><th>Recurso</th><th>Direção</th><th>Origem</th><th>Destino</th><th class="num">Origem/mês</th><th class="num">Destino/mês</th><th class="num">Diferença</th></tr></thead><tbody>`;
      for (const { resource: r, result } of rep.items) {
        body += `<tr><td>${esc(r.name)}</td><td>${esc(this.dir(r))}</td><td>${esc(result.sourceLabel)}</td><td>${esc(result.targetLabel)}</td><td class="num">${m(result.sourceTotal)}</td><td class="num">${m(result.targetTotal)}</td><td class="num ${cls(result.diff)}">${sign(result.diff)}${m(result.diff)}</td></tr>`;
      }
      body += `</tbody><tfoot><tr><td colspan="4">Total mensal</td><td class="num">${m(rep.sourceTotal)}</td><td class="num">${m(rep.targetTotal)}</td><td class="num ${cls(rep.diff)}">${sign(rep.diff)}${m(rep.diff)}</td></tr></tfoot></table>`;

      for (const { resource: r, result } of rep.items) {
        body += `<section class="item"><h2>${esc(r.name)} <small>${esc(this.dir(r))} · ${esc(this.size(r))}</small></h2>
          <table><thead><tr><th>Componente</th><th>${esc(result.sourceLabel)}</th><th class="num">Mensal</th><th>${esc(result.targetLabel)}</th><th class="num">Mensal</th></tr></thead><tbody>`;
        for (const l of result.lines) {
          body += `<tr><td>${esc(l.component)}</td><td>${esc(l.source.desc)}<br><small>${esc(l.source.qty)}</small></td><td class="num">${m(l.source.monthly)}</td><td>${esc(l.target.desc)}<br><small>${esc(l.target.qty)}</small></td><td class="num">${m(l.target.monthly)}</td></tr>`;
        }
        body += `</tbody><tfoot><tr><td>Total</td><td></td><td class="num">${m(result.sourceTotal)}</td><td></td><td class="num">${m(result.targetTotal)}</td></tr></tfoot></table>`;
        if (result.missing.length) body += `<p class="warn">Sem preço oficial para: ${esc(result.missing.join(', '))}</p>`;
        body += `</section>`;
      }
    }
    body += `<p class="note">${esc(CATALOG.meta.note)} Fontes: Azure Retail Prices API e AWS Price List Bulk API.</p>`;

    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Relatório de migração Azure ⇄ AWS</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font: 12px/1.45 "Segoe UI", system-ui, sans-serif; color: #1b2330; max-width: 1000px; margin: 24px auto; padding: 0 16px; }
  h1 { font-size: 20px; margin: 0; } h2 { font-size: 14px; margin: 18px 0 6px; } h2 small { font-weight: 400; color: #5d6b80; }
  header p, small, .note { color: #5d6b80; }
  .summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 14px 0; }
  .summary div { border: 1px solid #e2e7ef; border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; }
  .summary span { font-size: 11px; color: #5d6b80; } .summary strong { font-size: 18px; }
  .up, .up strong { color: #c62828; } .down, .down strong { color: #1e7d3a; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  th, td { text-align: left; padding: 6px; border-bottom: 1px solid #e2e7ef; vertical-align: top; }
  thead th { background: #f4f6fa; font-size: 10px; text-transform: uppercase; color: #5d6b80; }
  tfoot td { font-weight: 700; border-top: 2px solid #e2e7ef; }
  .num { text-align: right; white-space: nowrap; } .item { break-inside: avoid; } .warn { color: #c62828; } .note { font-size: 10px; margin-top: 18px; }
  .toolbar { position: sticky; top: 0; background: #fff; padding: 8px 0; text-align: right; }
  .toolbar button { font: inherit; padding: 6px 14px; border-radius: 8px; border: 1px solid #232f3e; background: #232f3e; color: #fff; cursor: pointer; }
  @media print { .toolbar { display: none; } body { margin: 0; max-width: none; } * { print-color-adjust: exact; -webkit-print-color-adjust: exact; } }
</style></head><body>
<div class="toolbar"><button onclick="window.print()">Imprimir / Salvar PDF</button></div>
${body}
${autoprint ? '<script>window.addEventListener("load",()=>setTimeout(()=>window.print(),300))</script>' : ''}
</body></html>`;
  }
}
