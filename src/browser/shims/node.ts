// Módulos do Node importados por arquivos compartilhados com o servidor; no navegador não são chamados.
const unavailable = () => {
  throw new Error('Indisponível no navegador.');
};
export const randomUUID = () => crypto.randomUUID();
export const join = (...parts: string[]) => parts.join('/');
export const readFile = unavailable;
export const writeFile = unavailable;
export const mkdir = unavailable;
export const rename = unavailable;
export const stat = unavailable;
export const gunzipSync = unavailable;
export default {};
