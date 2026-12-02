/** fetch com retentativas e backoff exponencial para erros 5xx/429/rede. */
export async function fetchRetry(url: string, tries = 4): Promise<Response> {
  let err: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
      err = new Error(`HTTP ${res.status} em ${url}`);
      if (res.status < 500 && res.status !== 429) throw err;
    } catch (e) {
      err = e;
    }
    await new Promise((r) => setTimeout(r, 1500 * 2 ** i));
  }
  throw err;
}
