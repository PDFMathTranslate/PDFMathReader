import process from 'process';
import { mount, signal, Text, untracked, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { errorMessage } from '../src/backend';
import { addAnnotation, loadAnnotations } from '../src/annotations/state';
import { setCompanionSharing } from '../src/companion/companion';
import { companionDocumentsSettled } from '../src/companion/documents';
import { library, loadLibrary } from '../src/library';
import { closeDocument, currentDocument, notice, openFromLibrary } from '../src/session';
import { samplePdf } from './sample-pdf';

const shown = signal<string[]>([]);
const done = signal(false);
const push = (line: string) => shown.update((list) => [...list, line]);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function until<T>(name: string, read: () => Promise<T | null | undefined | false>) {
  for (let tries = 0; tries < 200; tries++) {
    const value = await read();
    if (value) return value;
    await wait(100);
  }
  throw new Error(`${name} never happened`);
}

/** Companion documents for real: `backend/companion.mjs` shares the library on port 8891, and a
 * stub iPad speaking Electron's companion protocol opens a document, which then does not open
 * here, annotates it and hands it back, finds it held while this Mac shows it, and gets this
 * Mac's annotation once the tab lets it go. Results are lines for `companion-documents.test.tsx`
 * (`--target macos`: the headless host starts no processes). */
async function probe(): Promise<void> {
  if (!process.dataDir) {
    push('skipped:the headless host starts no processes; run with --target macos');
    done.set(true);
    return;
  }
  try {
    Pdf.configure(process.dataDir, process.cacheDir);
    await loadLibrary();
    const info = await Pdf.importBytes(
      'Shared paper.pdf',
      samplePdf([['Page 1 line 1.'], ['Page 2 line 1.']]),
    );
    await openFromLibrary(info.id);
    closeDocument();
    const on = await setCompanionSharing(true);
    const port = /:(\d+)$/.exec(on.addresses[0] ?? '')?.[1] ?? '';
    const ipad = async (path: string, method = 'GET', body?: unknown) => {
      const response = await fetch(`http://127.0.0.1:${port}/companion/v1${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${on.pairingCode}`,
          'X-PDFMathReader-Device-Name': 'Test iPad',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: (await response.json()) as Record<string, any> };
    };
    const listed = await until('the listing', async () => {
      const { body } = await ipad('/documents');
      return (body.documents as { id: string; title: string; pageCount: number }[])?.find(
        (item) => item.id === info.id,
      );
    });
    push(`listed:${listed.title}:${listed.pageCount}`);

    const session = { deviceID: 'ipad-1', deviceName: 'Test iPad', sessionID: 'ipad-session-1' };
    const opened = await ipad(`/documents/${info.id}/session`, 'POST', session);
    push(`ipad-open:${opened.status}`);
    await openFromLibrary(info.id);
    await companionDocumentsSettled();
    push(`mac-open-while-held:${currentDocument()?.id ?? 'none'}:${notice() ?? ''}`);

    const highlight = {
      id: 'ipad-highlight',
      page: 2,
      kind: 'comment',
      origin: 'source',
      text: 'Page 2 line 1.',
      comment: 'Written on the iPad',
      color: '#FFFF00',
      rects: [{ x: 72, y: 52, width: 90, height: 14 }],
      createdAt: '2026-12-18T00:00:00.000Z',
    };
    const snapshot = opened.body;
    const saved = await ipad(`/documents/${info.id}/session/ipad-session-1`, 'PUT', {
      requestID: 'request-1',
      revision: snapshot.revision,
      pdf: snapshot.pdf,
      sha256: snapshot.sha256,
      byteCount: snapshot.byteCount,
      pageCount: snapshot.pageCount,
      release: true,
      annotations: [highlight],
      quickLinks: [],
    });
    push(`ipad-save:${saved.status}`);
    const adopted = await until('the takeover', async () => {
      const items = JSON.parse(await Pdf.annotations(info.id)) as { id: string; page: number }[];
      return items.find((item) => item.id === 'ipad-highlight');
    });
    push(`adopted:${adopted.page}`);

    notice.set(null);
    await openFromLibrary(info.id);
    await companionDocumentsSettled();
    push(`mac-open:${currentDocument()?.id === info.id}`);
    const refused = await ipad(`/documents/${info.id}/session`, 'POST', {
      ...session,
      sessionID: 'ipad-session-2',
    });
    push(`ipad-refused:${refused.status}:${refused.body.code}:${refused.body.deviceName}`);
    await loadAnnotations(info.id);
    addAnnotation(info.id, {
      page: 0,
      text: 'Page 1 line 1.',
      color: '#00FF00',
      rects: [{ x: 72, y: 52, width: 90, height: 14 }],
    });
    closeDocument();
    await companionDocumentsSettled();
    const reopened = await until('the iPad’s turn', async () => {
      const answer = await ipad(`/documents/${info.id}/session`, 'POST', {
        ...session,
        sessionID: 'ipad-session-3',
      });
      return answer.status === 200 ? answer.body : null;
    });
    const marks = (reopened.annotations as { id: string; page: number; color: string }[])
      .map((item) => `${item.page}${item.color}`)
      .sort();
    push(`ipad-reopen:${marks.join(',')}`);
    push(`library:${untracked(library).filter((entry) => entry.id === info.id).length}`);

    const edited = samplePdf([['Edited on the iPad.'], ['Page 2 line 1.']]);
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', edited))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    let binary = '';
    for (const byte of edited) binary += String.fromCharCode(byte);
    const replaced = await ipad(`/documents/${info.id}/session/ipad-session-3`, 'PUT', {
      requestID: 'request-2',
      revision: reopened.revision,
      pdf: btoa(binary),
      sha256: hash,
      byteCount: edited.length,
      pageCount: 2,
      release: true,
      annotations: reopened.annotations,
      quickLinks: [],
    });
    push(`ipad-edit:${replaced.status}`);
    const entry = await until('the edited PDF', async () =>
      untracked(library).find(
        (item) => item.id !== info.id && item.title.startsWith('Shared paper'),
      ),
    );
    const carried = JSON.parse(await Pdf.annotations(entry.id)) as unknown[];
    const text = (await Pdf.pageText(entry.id, 0)).text.trim();
    push(
      `edited:${untracked(library).some((item) => item.id === info.id)}:${carried.length}:${text}`,
    );
    await setCompanionSharing(false);
  } catch (error) {
    push(`error:${errorMessage(error)}`);
  }
  done.set(true);
}

void probe();

mount(() => (
  <Window id="main" title="Companion documents" defaultSize={{ width: 720, height: 360 }}>
    <View
      testID={done() ? 'documents-ready' : 'documents-running'}
      style={{ flex: 1, padding: 16, gap: 4 }}
    >
      <Each of={shown()}>{(line) => <Text>{line()}</Text>}</Each>
    </View>
  </Window>
));
