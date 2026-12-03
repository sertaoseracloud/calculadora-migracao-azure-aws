// Substitui @nestjs/common no pacote do navegador: só o que os serviços reutilizados usam.
export const Injectable = () => (target: unknown) => target;
export class Logger {
  constructor(private readonly context = '') {}
  log(msg: string) {
    console.info(`[${this.context}] ${msg}`);
  }
  warn(msg: string) {
    console.warn(`[${this.context}] ${msg}`);
  }
  error(msg: string) {
    console.error(`[${this.context}] ${msg}`);
  }
}
export class HttpException extends Error {}
export class BadRequestException extends HttpException {}
export class NotFoundException extends HttpException {}
