import { signal } from 'nsh';

/** The reader shows pages one under another, or the gallery of page thumbnails. */
export type ViewMode = 'pages' | 'gallery';

export const viewMode = signal<ViewMode>('pages');
