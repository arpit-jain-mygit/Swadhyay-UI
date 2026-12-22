import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";

import {
  addTextDocument,
  ApiError,
  ask,
  AskResult,
  deleteDocument,
  DocumentInfo,
  checkScan,
  Source,
  ingestUpload,
  IngestResult,
  isProcessing,
  listDocuments,
  postToS3,
  presignPdf,
  uploadFile,
} from "@/src/api/swadhyay";

// The single screen: documents on top, ask box below.
export default function HomeScreen() {
  const [docs, setDocs] = useState<DocumentInfo[]>([]);
  const [docName, setDocName] = useState("");
  const [docText, setDocText] = useState("");
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<AskResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  // Some books print two book pages on each PDF page. Turn this on for those, so citations show book pages.
  const [twoPagesPerSheet, setTwoPagesPerSheet] = useState(false);

  const refreshDocs = useCallback(async () => {
    try {
      setDocs(await listDocuments());
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);

  useEffect(() => {
    refreshDocs();
  }, [refreshDocs]);

  // Run one API call with a shared busy flag and error message.
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const addText = () =>
    run(async () => {
      // The API accepts at most 5 MB of text. Check the bytes, not the characters:
      // Hindi and Gujarati use 3 bytes per character in UTF-8.
      if (byteLength(docText) > MAX_BYTES) {
        throw new Error("This text is larger than 5 MB. Upload it as a .txt, .md or .pdf file instead.");
      }
      await addTextDocument(docName.trim() || "untitled", docText);
      setDocName("");
      setDocText("");
      await refreshDocs();
    });

  const pickFile = () =>
    run(async () => {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ["text/plain", "text/markdown", "application/pdf"],
        copyToCacheDirectory: true,
      });
      if (picked.canceled) return;
      const asset = picked.assets[0];
      const size = asset.size ?? 0;
      // On web the picker gives a File object; on native it gives a file URI.
      const part = (asset.file ?? { uri: asset.uri, name: asset.name, type: asset.mimeType ?? "application/octet-stream" }) as Blob;

      if (asset.name.toLowerCase().endsWith(".pdf")) {
        // Every PDF goes to S3, then the API ingests it page by page and keeps a copy for page links.
        if (size > MAX_PDF_BYTES) {
          throw new Error(`${asset.name} is larger than 50 MB. Choose a smaller file.`);
        }
        const pagesPerSheet = twoPagesPerSheet ? 2 : 1;
        const presign = await presignPdf(asset.name);
        await postToS3(presign, part);
        const started = await ingestUpload(presign.upload_id, asset.name, pagesPerSheet);
        if (isProcessing(started)) {
          // A scan takes a while to read. Keep checking the same job, every few seconds, up to about 10 minutes.
          // The "still processing" reply has no job fields, so always check with `started`.
          let finished: IngestResult = started;
          for (let tries = 0; tries < 200; tries++) {
            setProgress(`Reading the scanned pages in ${asset.name}...`);
            await sleep(3000);
            finished = await checkScan(started, pagesPerSheet);
            if (!isProcessing(finished)) break;
          }
          if (isProcessing(finished)) {
            throw new Error("Reading the scan is taking too long. Check the document list later.");
          }
        }
      } else {
        if (size > MAX_BYTES) {
          throw new Error(`${asset.name} is larger than 5 MB. Upload a PDF (up to 50 MB) or a smaller file.`);
        }
        const form = new FormData();
        if (asset.file) {
          form.append("file", asset.file, asset.name);
        } else {
          form.append("file", part);
        }
        await uploadFile(form);
      }
      setProgress(null);
      await refreshDocs();
    });

  const removeDoc = (docId: string) =>
    run(async () => {
      await deleteDocument(docId);
      await refreshDocs();
    });

  const askQuestion = () =>
    run(async () => {
      setResult(await ask(question.trim()));
    });

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.heading}>Documents</Text>

      {docs.length === 0 ? (
        <Text style={styles.muted}>No documents yet.</Text>
      ) : (
        docs.map((d) => (
          <View key={d.doc_id} style={styles.row}>
            <Text style={styles.rowText}>
              {d.name} ({d.chunk_count} chunks)
            </Text>
            <Pressable onPress={() => removeDoc(d.doc_id)} disabled={busy}>
              <Text style={styles.danger}>Delete</Text>
            </Pressable>
          </View>
        ))
      )}

      <Pressable style={styles.sheetToggle} onPress={() => setTwoPagesPerSheet(!twoPagesPerSheet)} disabled={busy}>
        <Text style={styles.sheetToggleText}>
          {twoPagesPerSheet ? "☑" : "☐"} Each PDF page has two book pages (for PDFs)
        </Text>
      </Pressable>

      <Pressable style={styles.button} onPress={pickFile} disabled={busy}>
        <Text style={styles.buttonText}>Upload .txt, .md or .pdf</Text>
      </Pressable>

      <Text style={styles.subheading}>Or paste text</Text>
      <TextInput style={styles.input} placeholder="Name" value={docName} onChangeText={setDocName} />
      <TextInput
        style={[styles.input, styles.multiline]}
        placeholder="Document text"
        value={docText}
        onChangeText={setDocText}
        multiline
      />
      <Pressable style={styles.button} onPress={addText} disabled={busy || !docText.trim()}>
        <Text style={styles.buttonText}>Add text</Text>
      </Pressable>

      <Text style={styles.heading}>Ask</Text>
      <TextInput style={styles.input} placeholder="Your question" value={question} onChangeText={setQuestion} />
      <Pressable style={styles.button} onPress={askQuestion} disabled={busy || !question.trim()}>
        <Text style={styles.buttonText}>Ask</Text>
      </Pressable>

      {busy ? <ActivityIndicator style={styles.spacer} /> : null}
      {progress ? <Text style={styles.muted}>{progress}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {result ? (
        <View style={styles.answer}>
          <Text style={styles.answerText}>{result.answer}</Text>
          {result.grounded
            ? result.sources.map((s, i) => <SourceCard key={s.chunk_id} source={s} number={i + 1} />)
            : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

// One source: its document and page, a link to that page, and the passage behind a toggle.
function SourceCard({ source: s, number }: { source: Source; number: number }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.sourceBox}>
      <Text style={styles.sourceTitle}>
        [{number}] {s.doc_name}
        {s.printed_pages ? `, book page ${s.printed_pages.join("–")}` : s.page ? `, page ${s.page}` : ""}
      </Text>
      {s.pdf_url ? (
        <Pressable onPress={() => Linking.openURL(s.pdf_url as string)}>
          <Text style={styles.link}>Open PDF page {s.page}</Text>
        </Pressable>
      ) : null}
      <Pressable onPress={() => setOpen(!open)}>
        <Text style={styles.toggle}>{open ? "Hide passage" : "Show passage"}</Text>
      </Pressable>
      {open ? <Text style={styles.source}>{s.text}</Text> : null}
    </View>
  );
}

// Largest document the API accepts (5 MB). Lambda also rejects any request body over 6 MB.
const MAX_BYTES = 5 * 1024 * 1024;
// PDFs can be larger: they go to S3 directly (see presignPdf / postToS3)
const MAX_PDF_BYTES = 50 * 1024 * 1024;

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function messageOf(e: unknown): string {
  if (e instanceof ApiError && e.status === 413) {
    return "This document is too large. The limit is 5 MB.";
  }
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong";
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 10, maxWidth: 720, width: "100%", alignSelf: "center" },
  heading: { fontSize: 20, fontWeight: "600", marginTop: 12 },
  subheading: { fontSize: 15, fontWeight: "500", marginTop: 8 },
  muted: { color: "#666" },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  rowText: { flexShrink: 1 },
  danger: { color: "#b00020" },
  input: { borderWidth: 1, borderColor: "#bbb", borderRadius: 6, padding: 10, backgroundColor: "#fff" },
  multiline: { minHeight: 100, textAlignVertical: "top" },
  button: { backgroundColor: "#1f4e79", padding: 12, borderRadius: 6, alignItems: "center" },
  buttonText: { color: "#fff", fontWeight: "600" },
  spacer: { marginVertical: 8 },
  error: { color: "#b00020" },
  answer: { borderWidth: 1, borderColor: "#ddd", borderRadius: 8, padding: 12, gap: 8, backgroundColor: "#fafafa" },
  answerText: { fontSize: 16 },
  source: { color: "#444", fontSize: 13 },
  sourceBox: { marginTop: 8 },
  sourceTitle: { fontWeight: "600", fontSize: 13 },
  link: { color: "#1a56db", fontSize: 13, textDecorationLine: "underline", marginVertical: 2 },
  toggle: { color: "#666", fontSize: 12, marginVertical: 2 },
  sheetToggle: { marginVertical: 6 },
  sheetToggleText: { color: "#333", fontSize: 13 },
});
