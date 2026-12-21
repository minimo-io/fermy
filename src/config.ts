export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}
export function publicOrigin(): string {
  const raw = process.env.PUBLIC_ORIGIN ?? 'http://localhost:3000';
  const url = new URL(raw);
  if (raw !== url.origin || !['http:', 'https:'].includes(url.protocol)) throw new Error('PUBLIC_ORIGIN must be an HTTP(S) origin without trailing slash');
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') throw new Error('Production requires HTTPS PUBLIC_ORIGIN');
  return url.origin;
}
export function workerConfig() {
  const url = process.env.INFERENCE_WORKER_URL;
  if (!url) return null;
  const token = required('INFERENCE_WORKER_TOKEN');
  if (token.length < 32) throw new Error('Worker token must have at least 32 characters');
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('Invalid worker URL');
  return { url: parsed.href.replace(/\/$/, ''), token };
}
