import process from 'process';
import { Pdf } from 'pdf-native';
import '../App';
import { openFromLibrary } from '../src/session';
import { nativeAnnotatedPdf } from './native-annotated-sample';

/** The app, opening a paper with another reader's highlights and note, which its import takes
 * over. Entry of `annotation-import-gui.test.tsx`. */
Pdf.configure(process.dataDir, process.cacheDir);
void Pdf.importBytes('native.pdf', nativeAnnotatedPdf()).then((info) => openFromLibrary(info.id));
