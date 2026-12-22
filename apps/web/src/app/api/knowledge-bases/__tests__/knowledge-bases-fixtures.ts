import { POST as uploadDoc } from '../[id]/documents/route';

export const jsonRequest = (body: unknown, method = 'POST') =>
  new Request('http://127.0.0.1/x', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function uploadForm(id: string, filename: string, content: string) {
  const form = new FormData();
  form.append('file', new Blob([content], { type: 'text/plain' }), filename);
  return uploadDoc(new Request(`http://x/api/knowledge-bases/${id}/documents`, {
    method: 'POST',
    body: form,
  }), { params: Promise.resolve({ id }) });
}
