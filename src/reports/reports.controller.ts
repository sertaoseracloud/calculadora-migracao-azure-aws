import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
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
