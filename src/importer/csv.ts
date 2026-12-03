/**
 * Leitor de CSV (RFC 4180) em streaming sobre uma string: aspas, aspas escapadas ("") e quebras de linha
 * dentro de campos (o AdditionalInfo da Azure é um JSON com vírgulas e aspas). Detecta `,` ou `;` pelo cabeçalho.
 */
export function* readCsv(text: string): Generator<string[]> {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // BOM
  const firstLine = text.slice(0, text.indexOf('\n') >>> 0 || text.length);
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else field += c;
      i++;
      continue;
    }
    if (c === '"' && field === '') quoted = true;
    else if (c === sep) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') yield row;
      row = [];
      if (c === '\r' && text[i + 1] === '\n') i++;
    } else field += c;
    i++;
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') yield row;
  }
}

/** Nome de coluna normalizado: `lineItem/UsageType`, `line_item_usage_type` e `LineItemUsageType` viram `lineitemusagetype`. */
export const normalizeHeader = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Registros como objetos com chaves normalizadas. */
export function* readRecords(text: string): Generator<Record<string, string>> {
  let header: string[] | null = null;
  for (const row of readCsv(text)) {
    if (!header) {
      header = row.map(normalizeHeader);
      continue;
    }
    const rec: Record<string, string> = {};
    for (let j = 0; j < header.length; j++) rec[header[j]] = row[j] ?? '';
    yield rec;
  }
}

/** Primeira coluna presente (já normalizada) com valor. */
export const pick = (rec: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) {
    const v = rec[k];
    if (v != null && v !== '') return v;
  }
  return '';
};

/** Número de CSV: aceita "1234.5", "1,234.5" e "1234,5" (vírgula decimal). */
export function toNumber(v: string): number {
  if (!v) return 0;
  let s = v.trim();
  if (/^-?[\d.]+,\d+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

/** Data de exportação: ISO, AAAA-MM-DD ou MM/DD/AAAA (formato da Azure EA). */
export function toDate(v: string): number | null {
  if (!v) return null;
  const us = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const t = us ? Date.UTC(Number(us[3]), Number(us[1]) - 1, Number(us[2])) : Date.parse(v);
  return Number.isFinite(t) ? t : null;
}
