import process from 'process';
import { Pdf } from 'pdf-native';
import '../App';
import { openFromLibrary } from '../src/session';
import { ANNOTATIONS, annotatedPdf } from './annotated-sample';

/** The app, opening the annotated sample paper from its library, its annotations already saved. Entry of
 * `views-annotations.test.tsx`. */
Pdf.configure(process.dataDir, process.cacheDir);
void Pdf.importBytes('annotated.pdf', annotatedPdf()).then(async (info) => {
  await Pdf.saveAnnotations(info.id, JSON.stringify(ANNOTATIONS));
  await openFromLibrary(info.id);
});
