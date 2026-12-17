import type { Component } from 'nsh';
import { AnnotationLayer } from '../annotations/AnnotationLayer';
import { TranslationLayer } from '../translation/TranslationLayer';
import type { PageLayerProps } from './types';

/** Drawn over every page image, in this order (later ones on top). */
export const pageLayers: Component<PageLayerProps>[] = [TranslationLayer, AnnotationLayer];
