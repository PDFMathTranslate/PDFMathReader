import { localizePairs } from '../i18n/localize';

/** Electron's `advanced.options` and `advanced.choices` labels (en, zh-CN) for Python kernel
 * options; options missing here keep the kernel's own text. */
export const kernelOptionText: Record<
  string,
  { en: { label?: string; help?: string }; zh: { label?: string; help?: string } }
> = {
  debug: {
    en: { label: 'Debug', help: 'Use debug logging.' },
    zh: { label: '调试', help: '使用调试日志。' },
  },
  vfont: {
    en: {
      label: 'Formula font pattern',
      help: 'Regular expression for identifying formula fonts.',
    },
    zh: { label: '公式字体模式', help: '用于识别公式字体的正则表达式。' },
  },
  vchar: {
    en: {
      label: 'Formula character pattern',
      help: 'Regular expression for identifying formula characters.',
    },
    zh: { label: '公式字符模式', help: '用于识别公式字符的正则表达式。' },
  },
  compatible: {
    en: {
      label: 'PDF/A compatibility',
      help: 'Convert the PDF to PDF/A to improve compatibility.',
    },
    zh: { label: 'PDF/A 兼容性', help: '将 PDF 转换为 PDF/A 以提高兼容性。' },
  },
  onnx: {
    en: { label: 'ONNX model path', help: 'Path to a custom ONNX model.' },
    zh: { label: 'ONNX 模型路径', help: '自定义 ONNX 模型的路径。' },
  },
  backend: {
    en: { label: 'ONNX backend', help: 'ONNX Runtime execution provider.' },
    zh: { label: 'ONNX 后端', help: 'ONNX Runtime 执行提供程序。' },
  },
  config: {
    en: { label: 'Config file', help: 'Configuration file path.' },
    zh: { label: '配置文件', help: '配置文件路径。' },
  },
  skip_subset_fonts: {
    en: {
      label: 'Skip font subsetting',
      help: 'Skip font subsetting; this may improve compatibility but increases the output file size.',
    },
    zh: { label: '跳过字体子集化', help: '跳过字体子集化；这可能提高兼容性，但会增大输出文件。' },
  },
  ignore_cache: {
    en: { label: 'Ignore cache', help: 'Ignore the cache and force retranslation.' },
    zh: { label: '忽略缓存', help: '忽略缓存并强制重新翻译。' },
  },
  min_text_length: {
    en: { label: 'Minimum text length', help: 'Minimum text length to translate.' },
    zh: { label: '最小文本长度', help: '需要翻译的最小文本长度。' },
  },
  no_auto_extract_glossary: {
    en: {
      label: 'Disable automatic glossary extraction',
      help: 'Disable automatic glossary extraction.',
    },
    zh: { label: '禁用自动提取术语表', help: '禁用自动提取术语表。' },
  },
  primary_font_family: {
    en: {
      label: 'Primary font family',
      help: 'Override the primary font family for translated text; if unspecified, choose automatically from the original text properties.',
    },
    zh: { label: '主要字体族', help: '覆盖译文使用的主要字体族；未指定时，根据原文属性自动选择。' },
  },
  formular_font_pattern: {
    en: { label: 'Formula font pattern', help: 'Font pattern for identifying formula text.' },
    zh: { label: '公式字体模式', help: '用于识别公式文本的字体模式。' },
  },
  formular_char_pattern: {
    en: {
      label: 'Formula character pattern',
      help: 'Character pattern for identifying formula text.',
    },
    zh: { label: '公式字符模式', help: '用于识别公式文本的字符模式。' },
  },
  split_short_lines: {
    en: { label: 'Split short lines', help: 'Force short lines into separate paragraphs.' },
    zh: { label: '拆分短行', help: '强制将短行拆分为不同段落。' },
  },
  short_line_split_factor: {
    en: { label: 'Short-line split factor', help: 'Threshold factor for splitting short lines.' },
    zh: { label: '短行拆分系数', help: '拆分短行的阈值系数。' },
  },
  skip_clean: {
    en: { label: 'Skip PDF cleaning', help: 'Skip the PDF cleaning step.' },
    zh: { label: '跳过 PDF 清理', help: '跳过 PDF 清理步骤。' },
  },
  disable_rich_text_translate: {
    en: { label: 'Disable rich-text translation', help: 'Disable rich-text translation.' },
    zh: { label: '禁用富文本翻译', help: '禁用富文本翻译。' },
  },
  enhance_compatibility: {
    en: { label: 'Enhance compatibility', help: 'Enable all compatibility enhancement options.' },
    zh: { label: '增强兼容性', help: '启用所有兼容性增强选项。' },
  },
  translate_table_text: {
    en: { label: 'Translate table text', help: 'Translate table text (experimental).' },
    zh: { label: '翻译表格文本', help: '翻译表格文本（实验性）。' },
  },
  skip_scanned_detection: {
    en: { label: 'Skip scanned-page detection', help: 'Skip detection of scanned pages.' },
    zh: { label: '跳过扫描检测', help: '跳过扫描页面检测。' },
  },
  ocr_workaround: {
    en: {
      label: 'OCR workaround',
      help: 'Force translated text to black and add a white background.',
    },
    zh: { label: 'OCR 兼容处理', help: '强制将译文设为黑色并添加白色背景。' },
  },
  auto_enable_ocr_workaround: {
    en: {
      label: 'Automatically enable OCR workaround',
      help: 'Automatically enable the OCR workaround for scanned documents.',
    },
    zh: { label: '自动启用 OCR 兼容处理', help: '自动为扫描文档启用 OCR 兼容处理。' },
  },
  no_merge_alternating_line_numbers: {
    en: {
      label: 'Do not merge alternating line numbers',
      help: 'Handle alternating line numbers and text paragraphs in documents with line numbers.',
    },
    zh: { label: '不合并交替的行号', help: '处理包含行号的文档中的交替行号和文本段落。' },
  },
  no_remove_non_formula_lines: {
    en: {
      label: 'Keep non-formula lines',
      help: 'Control removal of non-formula lines within paragraph areas.',
    },
    zh: { label: '保留非公式行', help: '控制段落区域内非公式行的移除。' },
  },
  non_formula_line_iou_threshold: {
    en: {
      label: 'Non-formula line IoU threshold',
      help: 'IoU threshold for identifying non-formula lines.',
    },
    zh: { label: '非公式行 IoU 阈值', help: '用于识别非公式行的 IoU 阈值。' },
  },
  figure_table_protection_threshold: {
    en: {
      label: 'Figure and table protection threshold',
      help: 'Protection threshold for figures and tables; lines inside them are not processed.',
    },
    zh: { label: '图表保护阈值', help: '图表内的行不会被处理的保护阈值。' },
  },
  skip_formula_offset_calculation: {
    en: {
      label: 'Skip formula offset calculation',
      help: 'Skip formula offset calculation during processing.',
    },
    zh: { label: '跳过公式偏移计算', help: '处理期间跳过公式偏移计算。' },
  },
};

/** Choice labels for `primary_font_family` and `backend`. */
export const kernelChoiceText: Record<string, { en: string; zh: string }> = {
  serif: { en: 'Serif', zh: '衬线体' },
  'sans-serif': { en: 'Sans-serif', zh: '无衬线体' },
  script: { en: 'Script', zh: '手写体' },
  cpu: { en: 'CPU', zh: 'CPU' },
  cuda: { en: 'CUDA', zh: 'CUDA' },
  auto: { en: 'Auto', zh: 'Auto' },
};

/** `kernelOptionText` in the interface language, by option id. */
export const kernelOptionTexts = localizePairs(
  'translation/kernelOptionStrings#options',
  kernelOptionText,
);

/** `kernelChoiceText` in the interface language, by choice. */
export const kernelChoiceTexts = localizePairs(
  'translation/kernelOptionStrings#choices',
  kernelChoiceText,
);
