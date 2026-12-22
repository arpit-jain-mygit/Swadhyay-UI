// Client for the Swadhyay API. This file only sends requests and returns what the API says.
// It holds no RAG logic: retrieval and answering happen on the server.

export type DocumentInfo = { doc_id: string; name: string; chunk_count: number };

export type Source = { doc_id: string; doc_name: string; chunk_id: string; text: string; score: number };

export type AskResult = { answer: string; grounded: boolean; sources: Source[] };

// Base URL comes from the build setting EXPO_PUBLIC_API_URL (see .env.example).
const BASE_URL = (process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, init);
  if (!response.ok) {
    // The API sends {"detail": "..."} for errors; show that text when there is one.
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") message = body.detail;
    } catch {
      // not JSON; keep the generic message
    }
    throw new ApiError(message, response.status);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function listDocuments(): Promise<DocumentInfo[]> {
  return request<DocumentInfo[]>("/documents");
}

export function addTextDocument(name: string, text: string): Promise<DocumentInfo> {
  return request<DocumentInfo>("/documents/text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, text }),
  });
}

// Upload a .txt, .md or .pdf file. `form` is a FormData holding the file under "file".
export function uploadFile(form: FormData): Promise<DocumentInfo> {
  return request<DocumentInfo>("/documents", { method: "POST", body: form });
}

export function deleteDocument(docId: string): Promise<void> {
  return request<void>(`/documents/${docId}`, { method: "DELETE" });
}

export function ask(question: string, topK = 4): Promise<AskResult> {
  return request<AskResult>("/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, top_k: topK }),
  });
}
