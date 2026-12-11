import { auth } from './firebase';

// Explicit operator de-identification confirmation is mandatory before calling AI.
export async function requestAi(path: string, options: RequestInit, confirmedDeidentified = false) {
  if (!auth.currentUser) throw new Error('AI is unavailable in demo mode.');
  if (!confirmedDeidentified) {
    throw new Error('Confirm that the input contains no student or parent personal data before requesting AI.');
  }
  const token = await auth.currentUser.getIdToken();
  const body = JSON.parse(String(options.body || '{}'));
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...body, deidentified: true }),
    signal: AbortSignal.timeout(30000),
  });
  return res;
}

export async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`Server returned a non-JSON response (${res.status}).`);
  }
}
