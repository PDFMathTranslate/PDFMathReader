import type { Component } from 'nsh';
import { FormulaOcrLayer } from '../aids/FormulaOcrLayer';
import { OriginalEmphasisLayer } from '../aids/OriginalEmphasisLayer';
import { ParagraphBoundariesLayer } from '../aids/ParagraphBoundariesLayer';
import { AnnotationLayer } from '../annotations/AnnotationLayer';
import { LinkLayer } from '../navigation/LinkLayer';
import { QuickLinkLayer } from '../navigation/QuickLinkLayer';
import { SearchLayer } from '../search/SearchLayer';
import { MathPageLayer } from '../translation/MathPageLayer';
import { TranslationLayer } from '../translation/TranslationLayer';
import type { PageLayerProps } from './types';

/** Drawn over every page image, in this order (later ones on top). */
export const pageLayers: Component<PageLayerProps>[] = [
  OriginalEmphasisLayer,
  MathPageLayer,
  TranslationLayer,
  ParagraphBoundariesLayer,
  SearchLayer,
  AnnotationLayer,
  LinkLayer,
  QuickLinkLayer,
  FormulaOcrLayer,
];
