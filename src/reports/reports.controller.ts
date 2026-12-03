import { Body, Controller, Delete, Get, Header, HttpCode, Param, PayloadTooLargeException, Post, Put, Query, Req, Res, UnsupportedMediaTypeException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { resourceListSchema, resourceSchema, type Resource } from '../calculator/resource.schema.js';
import { ReportExportService } from './report-export.service.js';
import { ReportsService } from './reports.service.js';

const currencyQuery = z.object({
  currency: z.enum(['USD', 'BRL']).default('USD'),
  rate: z.coerce.number().positive().max(1000).default(5.5),
  autoprint: z.enum(['0', '1']).optional(),
});
type CurrencyQuery = z.infer<typeof currencyQuery>;

const templateBody = z.object({ from: z.enum(['azure', 'aws']).default('azure'), region: z.string().min(1).optional() });

const variationQuery = z.object({ days: z.coerce.number().int().min(1).max(3650).default(30) });

const importSchema = z.union([resourceListSchema, z.object({ resources: resourceListSchema })]);

/** Limite da exportação de custos enviada (CSV descompactado pode ser bem maior). */
export const COST_IMPORT_MAX_BYTES = 300 * 1024 * 1024;

/** Lê o corpo bruto (CSV/CSV.gz); o body parser do Nest só trata JSON e formulários. */
async function readRawBody(req: Request, max: number): Promise<Buffer> {
  if (req.body && typeof req.body === 'object' && Object.keys(req.body).length) {
    throw new UnsupportedMediaTypeException('Envie o arquivo como text/csv ou application/gzip, não JSON.');
  }
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > max) throw new PayloadTooLargeException('Arquivo acima de 300 MB.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max) throw new PayloadTooLargeException('Arquivo acima de 300 MB.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const stamp = () => new Date().toISOString().slice(0, 10);

@Controller('api/reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly exporter: ReportExportService,
  ) {}

  @Get('resources')
  list() {
    return this.reports.list();
  }

  @Post('resources')
  add(@Body({ schema: resourceSchema }) resource: Resource) {
    return this.reports.add(resource);
  }

  @Put('resources/:id')
  update(@Param('id') id: string, @Body({ schema: resourceSchema }) resource: Resource) {
    return this.reports.update(id, resource);
  }

  @Post('resources/:id/duplicate')
  duplicate(@Param('id') id: string) {
    return this.reports.duplicate(id);
  }

  @Delete('resources/:id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    await this.reports.remove(id);
  }

  @Delete('resources')
  @HttpCode(204)
  async clear() {
    await this.reports.clear();
  }

  /** Importa um JSON exportado anteriormente (ou uma lista de recursos). */
  @Post('import')
  import(@Body({ schema: importSchema }) body: z.infer<typeof importSchema>) {
    return this.reports.import(Array.isArray(body) ? body : body.resources);
  }

  /** Monta um modelo de arquitetura para a direção/região informadas e adiciona os recursos ao relatório. */
  @Post('templates/:id')
  applyTemplate(@Param('id') id: string, @Body({ schema: templateBody }) body: z.infer<typeof templateBody>) {
    return this.reports.applyTemplate(id, body.from, body.region);
  }

  @Get('summary')
  summary() {
    return this.reports.summary();
  }

  /** Prévia da importação do ambiente atual a partir da exportação de custos (Azure Cost Management / AWS CUR). */
  @Post('cost-import')
  @HttpCode(200)
  async costImport(@Req() req: Request) {
    return this.reports.previewCostImport(await readRawBody(req, COST_IMPORT_MAX_BYTES));
  }

  @Get('variation')
  variation(@Query({ schema: variationQuery }) q: z.infer<typeof variationQuery>) {
    return this.reports.variation(q.days);
  }

  @Get('export.csv')
  async csv(@Query({ schema: currencyQuery }) q: CurrencyQuery, @Res() res: Response) {
    const rep = await this.reports.summary();
    res
      .type('text/csv; charset=utf-8')
      .attachment(`relatorio-migracao-${stamp()}.csv`)
      .send(this.exporter.csv(rep, { code: q.currency, rate: q.rate }));
  }

  @Get('export.json')
  async json(@Query({ schema: currencyQuery }) q: CurrencyQuery, @Res() res: Response) {
    const rep = await this.reports.summary();
    res
      .type('application/json')
      .attachment(`relatorio-migracao-${stamp()}.json`)
      .send(JSON.stringify(this.exporter.json(rep, { code: q.currency, rate: q.rate }), null, 2));
  }

  @Get('print')
  @Header('Content-Type', 'text/html; charset=utf-8')
  async print(@Query({ schema: currencyQuery }) q: CurrencyQuery) {
    const rep = await this.reports.summary();
    return this.exporter.html(rep, { code: q.currency, rate: q.rate }, q.autoprint === '1');
  }
}
