// Client for the Swadhyay API. This file only sends requests and returns what the API says.
// It holds no RAG logic: retrieval and answering happen on the server.

export type DocumentInfo = { doc_id: string; name: string; chunk_count: number };

export type Source = {
  doc_id: string;
  doc_name: string;
  chunk_id: string;
  text: string;
  score: number;
  page: number | null; // PDF page, null for plain text
  printed_pages: number[] | null; // printed book pages on that PDF page, when the book is marked as two-page spreads
  pdf_url: string | null; // temporary link that opens the PDF at that page
};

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

// ---- Large PDFs (up to 50 MB): the browser posts the file straight to S3 ----

export type PresignResult = {
  upload_id: string;
  url: string;
  fields: Record<string, string>;
  max_bytes: number;
};

export function presignPdf(name: string): Promise<PresignResult> {
  return request<PresignResult>("/uploads/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

// Post the file to the S3 URL the API gave us. S3 checks the fields and the size limit.
export async function postToS3(presign: PresignResult, file: Blob | { uri: string; name: string; type: string }) {
  const form = new FormData();
  // S3 requires the policy fields before the file
  for (const [k, v] of Object.entries(presign.fields)) form.append(k, v);
  form.append("file", file as Blob);
  const response = await fetch(presign.url, { method: "POST", body: form });
  if (!response.ok) {
    throw new ApiError("The PDF could not be uploaded. Check that it is under 50 MB.", response.status);
  }
}

// A scanned PDF is read in the background. The API then answers "processing" with a job to check.
export type Processing = { status: "processing"; job_id: string; upload_id: string; name: string };
export type IngestResult = DocumentInfo | Processing;

export function isProcessing(result: IngestResult): result is Processing {
  return "status" in result;
}

// Ask the API to read the uploaded PDF from S3 and ingest it (or start reading it, for a scan).
export function ingestUpload(uploadId: string, name: string, pagesPerSheet: 1 | 2): Promise<IngestResult> {
  return request<IngestResult>("/documents/from-upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ upload_id: uploadId, name, pages_per_sheet: pagesPerSheet }),
  });
}

// Check a scan's job. Returns the new document when the text is ready, or "processing" again.
export function checkScan(job: Processing, pagesPerSheet: 1 | 2): Promise<IngestResult> {
  const query = `upload_id=${encodeURIComponent(job.upload_id)}&name=${encodeURIComponent(job.name)}&pages_per_sheet=${pagesPerSheet}`;
  return request<IngestResult>(`/documents/ocr/${job.job_id}?${query}`);
}
