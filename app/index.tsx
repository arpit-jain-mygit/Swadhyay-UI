import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";

import {
  addTextDocument,
  ApiError,
  ask,
  AskResult,
  deleteDocument,
  DocumentInfo,
  listDocuments,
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
    }
  }

  const addText = () =>
    run(async () => {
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
      const form = new FormData();
      // On web the picker gives a File object; on native it gives a file URI.
      if (asset.file) {
        form.append("file", asset.file, asset.name);
      } else {
        form.append("file", { uri: asset.uri, name: asset.name, type: asset.mimeType ?? "application/octet-stream" } as unknown as Blob);
      }
      await uploadFile(form);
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
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {result ? (
        <View style={styles.answer}>
          <Text style={styles.answerText}>{result.answer}</Text>
          {result.grounded
            ? result.sources.map((s) => (
                <Text key={s.chunk_id} style={styles.source}>
                  {s.doc_name}: {s.text}
                </Text>
              ))
            : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

function messageOf(e: unknown): string {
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
});
