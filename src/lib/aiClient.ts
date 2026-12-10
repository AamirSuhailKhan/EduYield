import { auth } from './firebase';
// Explicit review is mandatory even when the server is configured.
export async function requestAi(path: string, options: RequestInit) {
  if (!auth.currentUser) throw new Error('AI is unavailable in demo mode.');
  if (!window.confirm('Confirm the input contains no names, phone numbers, student details, or other personal information. Continue only with de-identified text.')) throw new Error('AI request cancelled.');
  const token = await auth.currentUser.getIdToken();
  const body = JSON.parse(String(options.body || '{}'));
  return fetch(path, {...options, headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({...body,deidentified:true}),signal:AbortSignal.timeout(30000)});
}
