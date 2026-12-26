const TIMEOUT_MS = 10_000;

/** A failure that is safe to show to the person asking. */
export class SourceError extends Error {}

/** GET a JSON document. Redirects are refused, so headers never reach another site. */
export async function getJson(url, { source, headers = {}, fetch = globalThis.fetch }) {
  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json', ...headers },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // The original error can hold request details, so it is not passed on.
    throw new SourceError(`${source} could not be reached. Nothing was checked.`);
  }
  if (response.status === 429) throw new SourceError(`${source} says there were too many requests. Wait a little, then try again.`);
  if (response.status === 401 || response.status === 403) throw new SourceError(`${source} refused the email or key, or blocked this server. Nothing was checked.`);
  if (!response.ok) throw new SourceError(`${source} is unavailable (HTTP ${response.status}). Nothing was checked.`);
  try {
    return await response.json();
  } catch {
    throw new SourceError(`${source} is unavailable: it sent a page instead of data. Nothing was checked.`);
  }
}
