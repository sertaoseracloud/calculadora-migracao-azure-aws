/*
 * Frontend da calculadora. Consome a API NestJS (/api/*) ou, no site estático (GitHub Pages), a mesma API
 * empacotada para o navegador em js/static-api.js, com o relatório no localStorage.
 */
(async function () {
  const DRAFT_KEY = 'calc-migracao-draft-v2';
  const PREF_KEY = 'calc-migracao-prefs-v2';
  const STALE_HOURS = 36;

  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const staticApi = window.CALC_STATIC ? await import('./static-api.js').then((m) => m.createStaticApi('data')) : null;

  async function api(path, opts = {}) {
    if (staticApi) return staticApi.request(opts.method || 'GET', path, opts.body);
    const res = await fetch(path, {
      ...opts,
      headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data && data.message ? (Array.isArray(data.message) ? data.message.join('; ') : data.message) : `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return data;
  }

  const state = {
    templates: [],
    catalog: null,
    prices: null,
    status: null,
    draft: null,
    result: null,
    report: [],
    summary: null,
    variation: null,
    history: null,
    costImport: null,
    editingId: null,
    currency: { code: 'USD', rate: 5.5 },
  };

  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY));
    if (p && p.currency) state.currency = p.currency;
  } catch {}

  function saveLocal() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ draft: state.draft, editingId: state.editingId }));
      localStorage.setItem(PREF_KEY, JSON.stringify({ currency: state.currency }));
    } catch {}
  }

  const conv = (v) => (state.currency.code === 'BRL' ? v * state.currency.rate : v);
  const money = (v) =>
    v == null ? 'sem preço' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: state.currency.code }).format(conv(v));
  const unitMoney = (v) =>
    v == null
      ? 'sem preço'
      : new Intl.NumberFormat('pt-BR', {
          style: 'currency',
          currency: state.currency.code,
          // preços muito pequenos (GB-s, RCU-hora) precisam de mais casas para não aparecerem como 0,00
          ...(v !== 0 && Math.abs(conv(v)) < 0.01 ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: 4 }),
        }).format(conv(v));
  const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
  const svc = () => state.catalog.services[state.draft.service];
  const provShort = (p) => state.catalog.providers[p].short;
  const dirLabel = (r) => `${provShort(r.from)} → ${provShort(r.to)}`;
  const regionPrices = (prov, reg) => (state.prices && state.prices[prov] && state.prices[prov][reg]) || null;
  const instPrice = (prov, reg, id, os) => {
    const r = regionPrices(prov, reg);
    const table = r && (os === 'windows' ? r.instancesWindows : r.instances);
    return table && table[id] != null ? table[id] : null;
  };
  const isVm = (d = state.draft) => d.service === 'vm';
  const isK8s = (d = state.draft) => d.service === 'kubernetes';
  const isUsage = (d = state.draft) => state.catalog.services[d.service].kind === 'usage';
  const targetKey = (key) => 't' + key[0].toUpperCase() + key.slice(1);
  const groupsKey = (d = state.draft) => (isUsage(d) ? 'items' : isVm(d) ? 'vms' : 'nodePools');
  const groups = (d = state.draft) => d[groupsKey(d)];
  const sizeLabel = (r) =>
    isUsage(r)
      ? `${r.items.length} item(ns)`
      : isVm(r)
      ? `${r.vms.reduce((a, g) => a + Number(g.count), 0)} VM(s) · ${r.vms.length} grupo(s)`
      : `${r.clusters} cluster(s) · ${r.nodePools.length} node pool(s)`;
  const tierPrice = (prov, reg, id) => {
    const r = regionPrices(prov, reg);
    return r && r.tiers[id] != null ? r.tiers[id] : null;
  };
  const pairRegion = (prov, reg) => (state.catalog.regions[prov].find((r) => r.id === reg) || {}).pair;
  const pairDisk = (prov, disk) => (svc()[prov].disks.find((d) => d.id === disk) || {}).map;

  function options(list, selected, labelFn) {
    return list
      .map((o) => `<option value="${esc(o.id)}"${o.id === selected ? ' selected' : ''}>${esc(labelFn ? labelFn(o) : o.name)}</option>`)
      .join('');
  }
  const instanceLabel = (prov, reg, os) => (i) => {
    const p = instPrice(prov, reg, i.id, os);
    return `${i.id} — ${i.vcpu} vCPU / ${i.mem} GiB${i.arch === 'arm' ? ' (ARM)' : ''} — ${p == null ? 'sem preço' : unitMoney(p) + '/h'}`;
  };

  function toast(msg, isError) {
    const t = document.createElement('div');
    t.className = 'toast' + (isError ? ' error' : '');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => {
      t.classList.remove('show');
      setTimeout(() => t.remove(), 300);
    }, isError ? 4500 : 2200);
  }

  async function loadStatus() {
    try {
      state.status = await api('/api/prices/status');
    } catch {
      state.status = null;
    }
    renderPriceStatus();
    if (state.status && state.status.refreshing) {
      setTimeout(async () => {
        await loadStatus();
        if (!state.status.refreshing) {
          await loadPrices();
          renderConfig();
          recalc();
          loadSummary();
          toast('Preços atualizados.');
        }
      }, 10000);
    }
  }

  async function loadPrices() {
    try {
      state.prices = await api('/api/prices');
    } catch {
      state.prices = null;
    }
  }

  function renderPriceStatus() {
    const el = $('priceStatus');
    const s = state.status;
    const refreshBtn = staticApi ? '' : `<button type="button" class="btn small" id="refreshPrices"${s && s.refreshing ? ' disabled' : ''}>${s && s.refreshing ? 'Atualizando…' : 'Atualizar agora'}</button>`;
    if (!s || !s.generatedAt) {
      el.className = 'price-status error';
      el.innerHTML = `<span class="dot"></span> ${s && s.refreshing ? 'Coletando preços das APIs oficiais (pode levar alguns minutos)…' : 'Preços ainda não coletados.'} ${refreshBtn}`;
    } else {
      const stale = s.ageHours > STALE_HOURS;
      el.className = `price-status ${stale ? 'warn' : 'ok'}`;
      const warns = s.warnings || [];
      el.innerHTML =
        `<span class="dot"></span> Preços oficiais (${esc(s.sources.azure.name)} · ${esc(s.sources.aws.name)}) atualizados em <b>${esc(fmtDate(s.generatedAt))}</b>` +
        (stale ? ` — <b>desatualizado</b>` : '') +
        (s.schedule && s.schedule.nextRun ? ` · próxima atualização automática: ${esc(fmtDate(s.schedule.nextRun))}` : '') +
        (s.lastRun && s.lastRun.ok === false ? ` · <b>última tentativa falhou</b>: ${esc(s.lastRun.error)}` : '') +
        ` ${refreshBtn}` +
        (warns.length ? ` <details><summary>${warns.length} aviso(s)</summary><ul>${warns.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : '');
    }
    if (staticApi) return;
    $('refreshPrices').addEventListener('click', async () => {
      try {
        await api('/api/prices/refresh', { method: 'POST' });
        toast('Atualização iniciada — leva alguns minutos.');
        loadStatus();
      } catch (e) {
        toast('Não foi possível atualizar: ' + e.message, true);
      }
    });
  }

  function renderConfig() {
    const d = state.draft;
    const s = svc();
    const { from, to } = d;
    $('resName').value = d.name;
    $('service').value = d.service;
    const usage = isUsage(d);
    document.querySelectorAll('.k8s-only').forEach((el) => el.classList.toggle('hidden', !isK8s(d)));
    document.querySelectorAll('.compute-only').forEach((el) => el.classList.toggle('hidden', usage));
    $('poolsTitle').textContent = usage ? '2. Itens' : isVm(d) ? '2. Máquinas virtuais' : '2. Node pools';
    $('addPool').textContent = usage ? '+ Adicionar' : isVm(d) ? '+ Adicionar grupo de VMs' : '+ Adicionar node pool';
    $('addKind').classList.toggle('hidden', !usage);
    if (usage) $('addKind').innerHTML = options(s.items, null, (k) => k.label);
    $('poolsHint').classList.toggle('hidden', usage);
    $('resName').placeholder = usage ? 'ex.: Dados do ERP' : isVm(d) ? 'ex.: Servidores de aplicação' : 'ex.: Cluster produção';
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.dir === from));
    const sideName = (p) => (s[p].name.startsWith(provShort(p)) ? s[p].name : `${provShort(p)} ${s[p].name}`);
    $('srcPill').textContent = `Origem · ${sideName(from)}`;
    $('tgtPill').textContent = `Destino · ${sideName(to)}`;
    $('srcPill').className = `pill ${from}`;
    $('tgtPill').className = `pill ${to}`;
    $('srcRegion').innerHTML = options(state.catalog.regions[from], d.source.region, (r) => `${r.name} (${r.id})`);
    $('tgtRegion').innerHTML = options(state.catalog.regions[to], d.target.region, (r) => `${r.name} (${r.id})`);
    if (isK8s(d)) {
      $('clusters').value = d.clusters;
      const tierLabel = (prov, reg) => (t) => `${t.name} — ${tierPrice(prov, reg, t.id) == null ? 'sem preço' : unitMoney(tierPrice(prov, reg, t.id)) + '/h'}`;
      $('srcTier').innerHTML = options(s[from].tiers, d.source.tier, tierLabel(from, d.source.region));
      $('tgtTier').innerHTML = options(s[to].tiers, d.target.tier, tierLabel(to, d.target.region));
      $('srcLb').value = d.source.loadBalancers;
      $('tgtLb').value = d.target.loadBalancers;
    }
    if (!usage) {
      $('srcDisc').value = d.source.computeDiscount;
      $('tgtDisc').value = d.target.computeDiscount;
      $('srcPricing').innerHTML = options(state.catalog.pricingModels, d.source.pricing || 'ondemand', (m) => m.name);
      $('tgtPricing').innerHTML = options(state.catalog.pricingModels, d.target.pricing || 'ondemand', (m) => m.name);
    }
    renderPools();
    renderEditState();
    describeTemplate();
  }

  function suggestHtml(i) {
    const p = groups()[i];
    const sug = state.result && state.result.suggestions ? state.result.suggestions[i] : null;
    if (!sug || sug === p.tInstance) return sug ? `<span class="tag ok">✓ sugestão automática</span>` : '';
    return `<span class="tag">Sugerido: ${esc(sug)}</span> <button type="button" class="link" data-act="suggest">usar sugestão</button>`;
  }

  /** Formulário genérico de itens de uso, gerado a partir das definições do catálogo. */
  function renderUsageItems() {
    const d = state.draft;
    const { from, to } = d;
    const defs = svc().items;
    const field = (item, f, provider, key) => {
      const v = item.values[key];
      const unit = f.unit ? ` (${esc(f.unit)})` : '';
      if (f.type === 'option') {
        return `<label class="wide">${esc(f.label)} <select data-v="${esc(key)}">${options(f.options[provider], v)}</select></label>`;
      }
      return `<label>${esc(f.label)}${unit} <input type="number" min="0"${f.max != null ? ` max="${f.max}"` : ''} step="any" data-v="${esc(key)}" value="${esc(v)}" /></label>`;
    };
    $('pools').innerHTML = d.items
      .map((item, i) => {
        const def = defs.find((k) => k.id === item.kind);
        const src = def.fields.map((f) => field(item, f, from, f.key)).join('');
        const tgt = def.fields.filter((f) => f.sides === 'both').map((f) => field(item, f, to, targetKey(f.key))).join('');
        const shared = def.fields.filter((f) => f.sides === 'shared').map((f) => f.label.toLowerCase());
        return `
      <div class="pool" data-i="${i}">
        <div class="pool-head">
          <input class="pool-name" data-f="name" value="${esc(item.name)}" aria-label="Nome do item" />
          <span class="tag">${esc(def.label)}</span>
          ${d.items.length > 1 ? `<button type="button" class="btn icon" data-act="remove" title="Remover item">✕</button>` : ''}
        </div>
        <div class="pool-grid">
          <div class="pool-side src">
            <span class="side-title ${from}">${esc(provShort(from))} · ${esc(def.product[from])}</span>
            ${src}
          </div>
          <div class="pool-arrow">→</div>
          <div class="pool-side tgt">
            <span class="side-title ${to}">${esc(provShort(to))} · ${esc(def.product[to])}</span>
            ${tgt}
            ${shared.length ? `<p class="hint wide">Mesmos valores da origem: ${esc(shared.join(', '))}.</p>` : ''}
          </div>
        </div>
      </div>`;
      })
      .join('');
  }

  function renderPools() {
    if (isUsage()) return renderUsageItems();
    const d = state.draft;
    const s = svc();
    const { from, to } = d;
    const vm = isVm(d);
    const countLabel = vm ? 'VMs' : 'Nós';
    const groupName = vm ? 'grupo de VMs' : 'node pool';
    const list = groups(d);
    const osOptions = (os) =>
      `<label class="wide">Sistema operacional <select data-f="os">${options(
        [
          { id: 'linux', name: 'Linux' },
          { id: 'windows', name: 'Windows (licença incluída)' },
        ],
        os,
      )}</select></label>`;
    $('pools').innerHTML = list
      .map(
        (p, i) => `
      <div class="pool" data-i="${i}">
        <div class="pool-head">
          <input class="pool-name" data-f="name" value="${esc(p.name)}" aria-label="Nome do ${groupName}" />
          ${list.length > 1 ? `<button type="button" class="btn icon" data-act="remove" title="Remover ${groupName}">✕</button>` : ''}
        </div>
        <div class="pool-grid">
          <div class="pool-side src">
            <span class="side-title ${from}">${esc(provShort(from))}</span>
            ${vm ? osOptions(p.os) : ''}
            <label class="wide">Instância <select data-f="instance">${options(s[from].instances, p.instance, instanceLabel(from, d.source.region, p.os))}</select></label>
            <label>${countLabel} <input type="number" min="0" step="1" data-f="count" value="${esc(p.count)}" /></label>
            <label>Horas/mês <input type="number" min="0" max="${state.catalog.meta.hoursPerMonth}" step="1" data-f="hours" value="${esc(p.hours)}" /></label>
            <label>Disco OS <select data-f="diskType">${options(s[from].disks, p.diskType)}</select></label>
            <label>Tamanho (GB) <input type="number" min="0" step="1" data-f="diskGb" value="${esc(p.diskGb)}" /></label>
          </div>
          <div class="pool-arrow">→</div>
          <div class="pool-side tgt">
            <span class="side-title ${to}">${esc(provShort(to))}</span>
            <label class="wide">Instância equivalente <select data-f="tInstance">${options(s[to].instances, p.tInstance, instanceLabel(to, d.target.region, p.os))}</select></label>
            <div class="suggest wide">${suggestHtml(i)}</div>
            <label>${countLabel} <input type="number" min="0" step="1" data-f="tCount" value="${esc(p.tCount)}" /></label>
            <label>Disco OS <select data-f="tDiskType">${options(s[to].disks, p.tDiskType)}</select></label>
          </div>
        </div>
      </div>`,
      )
      .join('');
  }

  let calcTimer = null;
  let calcSeq = 0;
  function recalc(immediate) {
    saveLocal();
    clearTimeout(calcTimer);
    calcTimer = setTimeout(doCalc, immediate ? 0 : 150);
  }
  async function doCalc() {
    const seq = ++calcSeq;
    try {
      const result = await api('/api/calculator/calculate', { method: 'POST', body: state.draft });
      if (seq !== calcSeq) return; // resposta antiga
      state.result = result;
      renderResult();
      document.querySelectorAll('.pool').forEach((el) => {
        const box = el.querySelector('.suggest');
        if (box) box.innerHTML = suggestHtml(Number(el.dataset.i));
      });
      $('calcError').classList.add('hidden');
    } catch (e) {
      if (seq !== calcSeq) return;
      $('calcError').textContent = 'Erro no cálculo: ' + e.message;
      $('calcError').classList.remove('hidden');
    }
  }

  function renderResult() {
    const res = state.result;
    if (!res) return;
    $('totSrcLabel').textContent = `Origem · ${res.sourceLabel}`;
    $('totTgtLabel').textContent = `Destino · ${res.targetLabel}`;
    $('totSrc').textContent = money(res.sourceTotal);
    $('totTgt').textContent = money(res.targetTotal);
    const sign = res.diff > 0 ? '+' : '';
    $('totDiff').textContent = sign + money(res.diff);
    $('totDiffPct').textContent = `${sign}${res.diffPct.toLocaleString('pt-BR')}% · ${sign}${money(res.diff * 12)}/ano`;
    const box = document.querySelector('.total.diff');
    box.classList.toggle('up', res.diff > 0);
    box.classList.toggle('down', res.diff < 0);
    $('thSrc').textContent = res.sourceLabel;
    $('thTgt').textContent = res.targetLabel;
    const cell = (side) =>
      `<td><div>${esc(side.desc)}</div><small>${esc(side.qty)}${side.unit != null ? ` · ${esc(unitMoney(side.unit))}${esc(side.unitLabel)}` : ''}</small></td>
       <td class="num ${side.monthly == null ? 'missing' : ''}">${esc(money(side.monthly))}</td>`;
    $('breakdown').innerHTML =
      res.lines.map((l) => `<tr><th scope="row">${esc(l.component)}</th>${cell(l.source)}${cell(l.target)}</tr>`).join('') +
      (res.missing.length
        ? `<tr class="warn-row"><td colspan="5">⚠ Sem preço oficial na região para: ${esc(res.missing.join(', '))}. Esses itens não entram no total.</td></tr>`
        : '');
  }

  async function loadSummary() {
    try {
      [state.summary, state.variation] = await Promise.all([
        api('/api/reports/summary'),
        api(`/api/reports/variation?days=${$('histDays').value}`).catch(() => null),
      ]);
      state.report = state.summary.items.map((i) => i.resource);
    } catch (e) {
      toast('Erro ao carregar relatório: ' + e.message, true);
    }
    renderReport();
  }

  const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
  const pctLabel = (p) => `${p > 0 ? '+' : ''}${p.toLocaleString('pt-BR')}%`;

  // Quanto o relatório mudou só por variação de preço desde a coleta de referência
  function renderVariation() {
    const el = $('reportVariation');
    const v = state.variation;
    const items = state.summary ? state.summary.items : [];
    if (!items.length || !v || !v.baselineAt) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    const part = (label, s) =>
      `${label} <b class="${s.diff > 0 ? 'up' : s.diff < 0 ? 'down' : ''}">${s.diff > 0 ? '+' : ''}${esc(money(s.diff))} (${pctLabel(s.pct)})</b>`;
    el.innerHTML = v.items.length
      ? `Variação de preço desde a coleta de ${esc(fmtDay(v.baselineAt))}: ${part('origem', v.source)} · ${part('destino', v.target)} · ` +
        `${v.items.length} recurso(s) afetado(s): ${v.items.map((i) => esc(i.name)).join(', ')}.`
      : `Sem variação de preço nos recursos do relatório desde a coleta de ${esc(fmtDay(v.baselineAt))}.`;
  }

  async function loadHistory() {
    const q = new URLSearchParams({ days: $('histDays').value });
    if ($('histProvider').value) q.set('provider', $('histProvider').value);
    if ($('histRegion').value) q.set('region', $('histRegion').value);
    try {
      state.history = await api(`/api/prices/history?${q}`);
    } catch (e) {
      state.history = null;
      toast('Erro ao carregar histórico: ' + e.message, true);
    }
    renderHistory();
  }

  function renderHistory() {
    const h = state.history;
    if (!h) {
      $('histSummary').textContent = '';
      $('histBody').innerHTML = '';
      return;
    }
    const since = h.oldestAt ? ` Histórico disponível desde ${fmtDay(h.oldestAt)}.` : '';
    $('histSummary').textContent =
      `${h.collections} coleta(s) no período, ${h.total} mudança(s) de preço` +
      (h.total > h.changes.length ? ` (mostrando as ${h.changes.length} mais recentes)` : '') +
      `.${since} Cada coleta diária grava só os preços que mudaram.`;
    const regionName = (p, id) => (state.catalog.regions[p].find((r) => r.id === id) || { name: id }).name;
    $('histBody').innerHTML = h.changes.length
      ? h.changes
          .map(
            (c) => `<tr>
        <td>${esc(fmtDate(c.generatedAt))}</td>
        <td>${esc(provShort(c.provider))}</td>
        <td>${esc(regionName(c.provider, c.region))}</td>
        <td>${esc(c.label)}</td>
        <td class="num">${esc(money(c.from))}<small>/${esc(c.unit)}</small></td>
        <td class="num">${esc(money(c.to))}<small>/${esc(c.unit)}</small></td>
        <td class="num ${c.to > c.from ? 'up' : 'down'}">${c.pct == null ? '—' : esc(pctLabel(c.pct))}</td>
      </tr>`,
          )
          .join('')
      : `<tr><td colspan="7" class="empty">Nenhuma mudança de preço no período: os preços oficiais seguem iguais.</td></tr>`;
  }

  function fillHistoryRegions() {
    const p = $('histProvider').value;
    const regs = p ? state.catalog.regions[p] : [];
    $('histRegion').innerHTML = `<option value="">Todas</option>` + regs.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');
    $('histRegion').disabled = !p;
  }
  $('histProvider').addEventListener('change', () => {
    fillHistoryRegions();
    loadHistory();
  });
  $('histRegion').addEventListener('change', loadHistory);
  $('histDays').addEventListener('change', () => {
    loadHistory();
    loadSummary();
  });

  async function exportReport(kind) {
    if (!staticApi) {
      const q = new URLSearchParams({ currency: state.currency.code, rate: String(state.currency.rate) });
      if (kind === 'print') return window.open(`/api/reports/print?${q}&autoprint=1`, '_blank');
      return (window.location.href = `/api/reports/export.${kind}?${q}`);
    }
    const win = kind === 'print' ? window.open('', '_blank') : null;
    const file = await staticApi.exportReport(kind, state.currency);
    if (win) {
      win.document.write(file.content);
      win.document.close();
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([file.content], { type: file.type }));
    a.download = file.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function renderReport() {
    const rep = state.summary;
    const items = rep ? rep.items : [];
    $('reportEmpty').classList.toggle('hidden', items.length > 0);
    ['exportCsv', 'exportJson', 'printBtn', 'clearReport'].forEach((id) => ($(id).disabled = !items.length));
    if (!items.length) {
      $('reportBody').innerHTML = '';
      $('reportFoot').innerHTML = '';
      renderVariation();
      return;
    }
    const cls = (d) => (d > 0 ? 'up' : d < 0 ? 'down' : '');
    const sign = (d) => (d > 0 ? '+' : '');
    $('reportBody').innerHTML = items
      .map(
        ({ resource: r, result }) => `
      <tr class="${state.editingId === r.id ? 'editing' : ''}">
        <td><b>${esc(r.name)}</b><br><small>${esc(sizeLabel(r))}</small></td>
        <td>${esc(dirLabel(r))}</td>
        <td>${esc(result.sourceLabel)}</td>
        <td>${esc(result.targetLabel)}</td>
        <td class="num">${esc(money(result.sourceTotal))}</td>
        <td class="num">${esc(money(result.targetTotal))}</td>
        <td class="num ${cls(result.diff)}">${sign(result.diff)}${esc(money(result.diff))}<br><small>${sign(result.diffPct)}${result.diffPct.toLocaleString('pt-BR')}%</small></td>
        <td class="row-actions">
          <button type="button" class="btn small" data-edit="${esc(r.id)}">Editar</button>
          <button type="button" class="btn small ghost" data-dup="${esc(r.id)}">Duplicar</button>
          <button type="button" class="btn small danger" data-del="${esc(r.id)}">Remover</button>
        </td>
      </tr>`,
      )
      .join('');
    $('reportFoot').innerHTML = `
      <tr>
        <td colspan="4">Total mensal (${items.length} recurso(s))</td>
        <td class="num">${esc(money(rep.sourceTotal))}</td>
        <td class="num">${esc(money(rep.targetTotal))}</td>
        <td class="num ${cls(rep.diff)}">${sign(rep.diff)}${esc(money(rep.diff))}<br><small>${sign(rep.annualDiff)}${esc(money(rep.annualDiff))}/ano</small></td>
        <td></td>
      </tr>`;
    renderVariation();
  }

  function renderEditState() {
    const editing = !!state.editingId;
    $('editBadge').classList.toggle('hidden', !editing);
    $('cancelEdit').classList.toggle('hidden', !editing);
    $('saveBtn').textContent = editing ? 'Salvar alterações no relatório' : 'Adicionar ao relatório';
  }

  function renderCurrency() {
    $('currency').value = state.currency.code;
    $('rate').value = state.currency.rate;
    $('rateWrap').classList.toggle('hidden', state.currency.code !== 'BRL');
  }

  async function newDraft(from, service) {
    const q = new URLSearchParams({ from: from || 'azure', service: service || (state.draft ? state.draft.service : 'kubernetes') });
    state.draft = await api(`/api/calculator/default?${q}`);
    state.editingId = null;
    renderConfig();
    recalc(true);
  }

  $('resName').addEventListener('input', (e) => {
    state.draft.name = e.target.value;
    saveLocal();
  });
  $('service').addEventListener('change', (e) => newDraft(state.draft.from, e.target.value).then(renderReport));
  $('clusters').addEventListener('input', (e) => {
    state.draft.clusters = e.target.value;
    recalc();
  });

  document.querySelectorAll('.seg-btn').forEach((b) =>
    b.addEventListener('click', async () => {
      if (b.dataset.dir === state.draft.from) return;
      try {
        state.draft = await api('/api/calculator/swap', { method: 'POST', body: state.draft });
        renderConfig();
        recalc(true);
      } catch (e) {
        toast(e.message, true);
      }
    }),
  );

  $('srcRegion').addEventListener('change', (e) => {
    state.draft.source.region = e.target.value;
    state.draft.target.region = pairRegion(state.draft.from, e.target.value) || state.draft.target.region;
    renderConfig();
    recalc(true);
  });
  $('tgtRegion').addEventListener('change', (e) => {
    state.draft.target.region = e.target.value;
    renderConfig();
    recalc(true);
  });
  $('srcTier').addEventListener('change', (e) => {
    state.draft.source.tier = e.target.value;
    state.draft.target.tier = svc().tierMap[e.target.value] || state.draft.target.tier;
    renderConfig();
    recalc(true);
  });
  $('tgtTier').addEventListener('change', (e) => {
    state.draft.target.tier = e.target.value;
    recalc(true);
  });
  [
    ['srcPricing', 'source'],
    ['tgtPricing', 'target'],
  ].forEach(([id, side]) =>
    $(id).addEventListener('change', (e) => {
      state.draft[side].pricing = e.target.value;
      recalc(true);
    }),
  );
  [
    ['srcLb', 'source', 'loadBalancers'],
    ['tgtLb', 'target', 'loadBalancers'],
    ['srcDisc', 'source', 'computeDiscount'],
    ['tgtDisc', 'target', 'computeDiscount'],
  ].forEach(([id, side, field]) =>
    $(id).addEventListener('input', (e) => {
      state.draft[side][field] = e.target.value;
      if (id === 'srcLb') {
        state.draft.target.loadBalancers = e.target.value;
        $('tgtLb').value = e.target.value;
      }
      recalc();
    }),
  );

  async function suggestFor(p) {
    const d = state.draft;
    const q = new URLSearchParams({ service: d.service, from: d.from, instance: p.instance, targetRegion: d.target.region, os: p.os || 'linux' });
    return (await api(`/api/calculator/suggest?${q}`)).instance;
  }

  $('addPool').addEventListener('click', async () => {
    const d = state.draft;
    if (isUsage(d)) {
      const q = new URLSearchParams({ service: d.service, kind: $('addKind').value, from: d.from });
      d.items.push(await api(`/api/calculator/item?${q}`));
      renderPools();
      recalc(true);
      return;
    }
    const list = groups(d);
    const pool = { ...list[list.length - 1], name: `${isVm(d) ? 'grupo' : 'user'}${list.length}` };
    pool.tInstance = await suggestFor(pool);
    list.push(pool);
    renderPools();
    recalc(true);
  });

  function onUsageEdit(e, wrap) {
    const el = e.target;
    const item = state.draft.items[Number(wrap.dataset.i)];
    if (el.dataset.f === 'name') {
      item.name = el.value;
      return recalc();
    }
    const key = el.dataset.v;
    if (!key) return;
    item.values[key] = el.value; // números são normalizados pela validação da API
    // Opção da origem trocada: o destino acompanha com a opção equivalente
    const def = svc().items.find((k) => k.id === item.kind);
    const f = def.fields.find((x) => x.key === key);
    if (f && f.type === 'option' && f.sides === 'both' && f.map && f.map[el.value]) {
      item.values[targetKey(key)] = f.map[el.value];
      renderPools();
    }
    recalc(e.type === 'change');
  }

  async function onPoolEdit(e) {
    const el = e.target;
    const wrap = el.closest('.pool');
    if (wrap && isUsage()) return onUsageEdit(e, wrap);
    const f = el.dataset.f;
    if (!f || !wrap) return;
    const p = groups()[Number(wrap.dataset.i)];
    p[f] = el.value;
    if ((f === 'instance' || f === 'os') && e.type === 'change') {
      p.tInstance = await suggestFor(p);
      renderPools();
    } else if (f === 'diskType' && e.type === 'change') {
      p.tDiskType = pairDisk(state.draft.from, p.diskType) || p.tDiskType;
      renderPools();
    } else if (f === 'count' && e.type === 'input') {
      p.tCount = p.count; // espelha por padrão; pode ser ajustado no destino
      const t = wrap.querySelector('[data-f="tCount"]');
      if (t) t.value = p.count;
    }
    recalc(e.type === 'change');
  }
  $('pools').addEventListener('input', (e) => {
    if (e.target.tagName !== 'SELECT') onPoolEdit(e);
  });
  $('pools').addEventListener('change', (e) => {
    if (e.target.tagName === 'SELECT') onPoolEdit(e);
  });
  $('pools').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const i = Number(btn.closest('.pool').dataset.i);
    const d = state.draft;
    if (btn.dataset.act === 'remove') groups(d).splice(i, 1);
    if (btn.dataset.act === 'suggest' && state.result) groups(d)[i].tInstance = state.result.suggestions[i];
    renderPools();
    recalc(true);
  });

  $('saveBtn').addEventListener('click', async () => {
    const body = { ...state.draft, name: state.draft.name.trim() || `Recurso ${state.report.length + 1}` };
    try {
      if (state.editingId) await api(`/api/reports/resources/${encodeURIComponent(state.editingId)}`, { method: 'PUT', body });
      else await api('/api/reports/resources', { method: 'POST', body });
      toast('Recurso salvo no relatório.');
      const from = state.draft.from;
      await loadSummary();
      await newDraft(from);
      state.draft.name = `${isUsage() ? svc().label.split(' (')[0] : isVm() ? 'VMs' : 'Cluster'} ${state.report.length + 1}`;
      $('resName').value = state.draft.name;
      saveLocal();
    } catch (e) {
      toast('Não foi possível salvar: ' + e.message, true);
    }
  });

  $('resetBtn').addEventListener('click', () => newDraft(state.draft.from).then(renderReport));
  $('cancelEdit').addEventListener('click', () => newDraft(state.draft.from).then(renderReport));

  $('reportBody').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.edit) {
        const r = state.report.find((x) => x.id === b.dataset.edit);
        state.draft = JSON.parse(JSON.stringify(r));
        state.editingId = r.id;
        renderConfig();
        renderReport();
        recalc(true);
        document.querySelector('.config').scrollIntoView({ behavior: 'smooth' });
      } else if (b.dataset.dup) {
        await api(`/api/reports/resources/${encodeURIComponent(b.dataset.dup)}/duplicate`, { method: 'POST' });
        await loadSummary();
      } else if (b.dataset.del) {
        const r = state.report.find((x) => x.id === b.dataset.del);
        if (!confirm(`Remover "${r.name}" do relatório?`)) return;
        await api(`/api/reports/resources/${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' });
        if (state.editingId === b.dataset.del) {
          state.editingId = null;
          renderEditState();
        }
        await loadSummary();
      }
    } catch (err) {
      toast(err.message, true);
    }
  });

  $('exportCsv').addEventListener('click', () => exportReport('csv').catch((e) => toast('Não foi possível exportar: ' + e.message, true)));
  $('exportJson').addEventListener('click', () => exportReport('json').catch((e) => toast('Não foi possível exportar: ' + e.message, true)));
  $('printBtn').addEventListener('click', () => exportReport('print').catch((e) => toast('Não foi possível exportar: ' + e.message, true)));
  $('importJson').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const r = await api('/api/reports/import', { method: 'POST', body: data });
      await loadSummary();
      toast(`${r.imported} recurso(s) importado(s).`);
    } catch (err) {
      toast('Não foi possível importar: ' + err.message, true);
    }
  });
  // Importação do ambiente atual: exportação de custos da Azure (Cost Management) ou da AWS (CUR)
  const FORMAT_NAME = { 'azure-cost-details': 'Azure Cost Management (custos detalhados)', 'aws-cur': 'AWS Cost and Usage Report' };
  const exportMoney = (v, code) => {
    try {
      return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: code || 'USD' }).format(v);
    } catch {
      return `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${code}`;
    }
  };
  function renderCostImport() {
    const el = $('costImport');
    const p = state.costImport;
    if (!p) {
      el.classList.add('hidden');
      el.innerHTML = '';
      return;
    }
    el.classList.remove('hidden');
    const pct = p.monthly.total ? Math.round((p.monthly.mapped / p.monthly.total) * 100) : 0;
    const utcDay = (t) => new Date(t).toLocaleDateString('pt-BR', { timeZone: 'UTC' });
    const period = p.period.start ? `${utcDay(p.period.start)} a ${utcDay(Date.parse(p.period.end) - 1)} (${p.period.days.toLocaleString('pt-BR')} dias)` : 'período não informado';
    const resources = p.resources.length
      ? `<ul>${p.resources.map((r) => `<li><b>${esc(r.name)}</b> <span class="muted">· ${esc(sizeLabel(r))} · ${esc(dirLabel(r))}</span></li>`).join('')}</ul>`
      : '<p class="muted">Nenhum recurso reconhecido nesta exportação.</p>';
    const unmapped = p.unmapped.length
      ? `<ul>${p.unmapped.slice(0, 12).map((u) => `<li>${esc(u.name)}: ${esc(exportMoney(u.monthly, p.currency))}/mês</li>`).join('')}${p.unmapped.length > 12 ? `<li class="muted">+ ${p.unmapped.length - 12} categoria(s)</li>` : ''}</ul>`
      : '<p class="muted">Tudo foi reconhecido.</p>';
    el.innerHTML = `
      <h3>Ambiente atual — ${esc(FORMAT_NAME[p.format] || p.format)}</h3>
      <p>${esc(p.rows.toLocaleString('pt-BR'))} linha(s) · ${esc(period)} · custo mensal na exportação: <b>${esc(exportMoney(p.monthly.total, p.currency))}</b>,
        dos quais <b>${esc(exportMoney(p.monthly.mapped, p.currency))}</b> (${pct}%) viraram recursos da calculadora.</p>
      <div class="cols">
        <div><b>Recursos que serão adicionados (${p.resources.length})</b>${resources}</div>
        <div><b>Custos não mapeados</b> <span class="muted">(fora da estimativa; adicione manualmente se quiser)</span>${unmapped}</div>
      </div>
      ${p.notes.length ? `<p class="muted">${p.notes.map(esc).join(' ')}</p>` : ''}
      <p class="muted">Os recursos usam preços de lista sob demanda da calculadora; descontos, reservas e Savings Plans da fatura não são considerados. Confira quantidades e instâncias antes de decidir.</p>
      <div class="btn-row">
        <button type="button" class="btn primary" id="costImportAdd"${p.resources.length ? '' : ' disabled'}>Adicionar ${p.resources.length} recurso(s) ao relatório</button>
        <button type="button" class="btn ghost" id="costImportCancel">Descartar</button>
      </div>`;
    $('costImportCancel').addEventListener('click', () => {
      state.costImport = null;
      renderCostImport();
    });
    $('costImportAdd').addEventListener('click', async () => {
      try {
        const r = await api('/api/reports/import', { method: 'POST', body: { resources: p.resources } });
        state.costImport = null;
        renderCostImport();
        await loadSummary();
        toast(`${r.imported} recurso(s) do ambiente atual adicionados ao relatório.`);
      } catch (err) {
        toast('Não foi possível adicionar: ' + err.message, true);
      }
    });
  }
  async function uploadCosts(file) {
    const res = await fetch('/api/reports/cost-import', {
      method: 'POST',
      headers: { 'Content-Type': /\.gz$/i.test(file.name) ? 'application/gzip' : 'text/csv' },
      body: file,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error((data && data.message) || `HTTP ${res.status}`);
    return data;
  }
  $('importCosts').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    toast(`Lendo ${file.name}…`);
    try {
      state.costImport = staticApi ? await staticApi.costImport(file) : await uploadCosts(file);
      renderCostImport();
      $('costImport').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      toast('Não foi possível ler a exportação: ' + err.message, true);
    }
  });

  // Modelos de arquitetura: montados na direção e na região de origem do formulário
  function describeTemplate() {
    if (!state.templates.length) return;
    const t = state.templates.find((x) => x.id === $('templateSel').value);
    const d = state.draft;
    $('templateDesc').textContent = t
      ? `${t.description} Serviços: ${t.services.join(', ')}. Será montado como ${dirLabel(d)}, a partir de ${d.source.region}.`
      : '';
  }
  $('templateSel').addEventListener('change', describeTemplate);
  $('applyTemplate').addEventListener('click', async () => {
    const id = $('templateSel').value;
    if (!id) return;
    try {
      const r = await api(`/api/reports/templates/${encodeURIComponent(id)}`, {
        method: 'POST',
        body: { from: state.draft.from, region: state.draft.source.region },
      });
      await loadSummary();
      toast(`${r.imported} recurso(s) do modelo adicionados ao relatório.`);
    } catch (err) {
      toast('Não foi possível adicionar o modelo: ' + err.message, true);
    }
  });

  $('clearReport').addEventListener('click', async () => {
    if (!confirm('Remover todos os recursos do relatório?')) return;
    await api('/api/reports/resources', { method: 'DELETE' });
    state.editingId = null;
    renderEditState();
    await loadSummary();
  });

  $('currency').addEventListener('change', (e) => {
    state.currency.code = e.target.value;
    renderCurrency();
    renderConfig();
    renderResult();
    renderReport();
    renderHistory();
    saveLocal();
  });
  $('rate').addEventListener('input', (e) => {
    state.currency.rate = Number(e.target.value) || 0;
    renderConfig();
    renderResult();
    renderReport();
    renderHistory();
    saveLocal();
  });

  try {
    [state.catalog, state.templates] = await Promise.all([api('/api/catalog'), api('/api/calculator/templates'), loadPrices()]);
  } catch (e) {
    document.querySelector('main').innerHTML = `<p class="card">Não foi possível conectar à API: ${esc(e.message)}</p>`;
    return;
  }
  $('service').innerHTML = options(Object.values(state.catalog.services), null, (s) => s.label);
  fillHistoryRegions();
  loadHistory();
  $('templateSel').innerHTML = options(state.templates, state.templates[0]?.id, (t) => `${t.name} (${t.resources} recursos)`);
  $('disclaimer').textContent =
    state.catalog.meta.note + ' Confira valores finais nas calculadoras oficiais (azure.microsoft.com/pricing/calculator e calculator.aws).';

  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY));
    if (saved && saved.draft) {
      state.draft = saved.draft;
      state.editingId = saved.editingId || null;
    }
  } catch {}
  renderCurrency();
  if (state.draft) {
    renderConfig();
    recalc(true);
  } else await newDraft('azure');
  loadStatus();
  loadSummary();
})();
