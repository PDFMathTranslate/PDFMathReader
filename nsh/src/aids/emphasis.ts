import { joinLogicalRuns, type PositionedRun, splitLogicalRanges, type TextRange } from './text';

/** The words and phrases information emphasis marks, by category. A deliberately small
 * reading aid: it matches words, it never infers claims (Electron's `information-emphasis.mjs`). */
export const IMPORTANT_INFORMATION_KEYWORDS = {
  results: [
    'result',
    'results',
    'finding',
    'findings',
    'outcome',
    'outcomes',
    'evidence',
    'significant',
    'significantly',
    'insignificant',
    'nonsignificant',
    'non-significant',
    'statistical significance',
    'statistically significant',
    'not statistically significant',
    'null result',
    'null results',
    'effect size',
    'effect sizes',
    'robust',
    'robustness',
    '结果',
    '結果',
    '研究结果',
    '研究結果',
    '研究发现',
    '研究發現',
    '证据',
    '證據',
    '显著',
    '顯著',
    '不显著',
    '不顯著',
    '统计显著',
    '統計顯著',
    '统计显著性',
    '統計顯著性',
    '效应量',
    '效應量',
    '稳健',
    '穩健',
  ],
  ordinals: [
    'first',
    'second',
    'third',
    'fourth',
    'fifth',
    'sixth',
    'seventh',
    'eighth',
    'ninth',
    'tenth',
    'firstly',
    'secondly',
    'thirdly',
    'fourthly',
    'finally',
    '首先',
    '其次',
    '再次',
    '最后',
    '最後',
    '第一',
    '第二',
    '第三',
    '第四',
    '第五',
    '第六',
    '第七',
    '第八',
    '第九',
    '第十',
  ],
  logic: [
    'however',
    'therefore',
    'thus',
    'hence',
    'consequently',
    'nevertheless',
    'nonetheless',
    'although',
    'whereas',
    'because',
    'despite',
    'conversely',
    'moreover',
    'furthermore',
    'in contrast',
    'by contrast',
    'in addition',
    'as a result',
    'on the other hand',
    '然而',
    '但是',
    '因此',
    '因而',
    '所以',
    '由此',
    '从而',
    '從而',
    '不过',
    '不過',
    '尽管',
    '儘管',
    '虽然',
    '雖然',
    '因为',
    '因為',
    '由于',
    '由於',
    '相反',
    '此外',
    '进一步',
    '進一步',
    '一方面',
    '另一方面',
    '与此同时',
    '與此同時',
  ],
  discovery: [
    'support',
    'supports',
    'supported',
    'supporting',
    'do not support',
    'does not support',
    'falsify',
    'falsifies',
    'falsified',
    'falsifying',
    'falsification',
    'refute',
    'refutes',
    'refuted',
    'refuting',
    'reject',
    'rejects',
    'rejected',
    'rejecting',
    'suggest',
    'suggests',
    'suggested',
    'suggesting',
    'indicate',
    'indicates',
    'indicated',
    'indicating',
    'demonstrate',
    'demonstrates',
    'demonstrated',
    'demonstrating',
    'reveal',
    'reveals',
    'revealed',
    'revealing',
    'discover',
    'discovers',
    'discovered',
    'discovering',
    'find',
    'finds',
    'found',
    'show',
    'shows',
    'showed',
    'shown',
    'showing',
    'confirm',
    'confirms',
    'confirmed',
    'confirming',
    'corroborate',
    'corroborates',
    'corroborated',
    'contradict',
    'contradicts',
    'contradicted',
    'contradicting',
    'observe',
    'observes',
    'observed',
    'observing',
    'establish',
    'establishes',
    'established',
    '支持',
    '不支持',
    '证伪',
    '證偽',
    '反对',
    '反對',
    '反驳',
    '反駁',
    '否定',
    '拒绝',
    '拒絕',
    '表明',
    '显示',
    '顯示',
    '提示',
    '说明',
    '說明',
    '证明',
    '證明',
    '证实',
    '證實',
    '验证',
    '驗證',
    '发现',
    '發現',
    '揭示',
    '观察到',
    '觀察到',
    '印证',
    '印證',
  ],
  comparison: [
    'higher',
    'lower',
    'greater',
    'smaller',
    'larger',
    'better',
    'worse',
    'stronger',
    'weaker',
    'increase',
    'increases',
    'increased',
    'increasing',
    'decrease',
    'decreases',
    'decreased',
    'decreasing',
    'reduce',
    'reduces',
    'reduced',
    'reducing',
    'reduction',
    'improve',
    'improves',
    'improved',
    'improvement',
    'similar',
    'similarly',
    'different',
    'difference',
    'differences',
    'equivalent',
    'compared with',
    'compared to',
    'relative to',
    'greater than',
    'less than',
    'no difference',
    'more likely',
    'less likely',
    'at least',
    'at most',
    '相比',
    '相较',
    '相較',
    '相对于',
    '相對於',
    '高于',
    '高於',
    '低于',
    '低於',
    '大于',
    '大於',
    '小于',
    '小於',
    '更多',
    '更少',
    '更高',
    '更低',
    '更强',
    '更強',
    '更弱',
    '增加',
    '增大',
    '上升',
    '减少',
    '減少',
    '下降',
    '降低',
    '改善',
    '提高',
    '优于',
    '優於',
    '劣于',
    '劣於',
    '相似',
    '不同',
    '差异',
    '差異',
    '无差异',
    '無差異',
    '没有差异',
    '沒有差異',
    '更可能',
    '更不可能',
    '至少',
    '至多',
  ],
} as const;

export type InformationCategory = keyof typeof IMPORTANT_INFORMATION_KEYWORDS;

/** The settings' four groups: research findings (results and comparisons), ordinals, key
 * verbs (discovery) and logical connectives. `false` turns a group off. */
export interface InformationGroups {
  research?: boolean;
  ordinals?: boolean;
  verbs?: boolean;
  logic?: boolean;
}

const GROUP_OF: Record<InformationCategory, keyof InformationGroups> = {
  results: 'research',
  comparison: 'research',
  ordinals: 'ordinals',
  discovery: 'verbs',
  logic: 'logic',
};

const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patterns = (Object.keys(IMPORTANT_INFORMATION_KEYWORDS) as InformationCategory[])
  .flatMap((category) =>
    IMPORTANT_INFORMATION_KEYWORDS[category].map((word) => ({
      word,
      category,
      english: /^[a-z]/i.test(word),
    })),
  )
  .sort((a, b) => b.word.length - a.word.length)
  .map((entry) => ({
    ...entry,
    pattern: new RegExp(escaped(entry.word).replace(/ /g, '\\s+'), 'giu'),
  }));
const wordCharacter = (character: string | undefined) =>
  !!character && /[\p{L}\p{N}_]/u.test(character);

export interface InformationRange extends TextRange {
  category: InformationCategory;
}

/** The keywords of `text`, longest phrase first where they overlap. English words match only
 * whole. */
export function importantInformationRanges(
  text: string,
  groups?: InformationGroups,
): InformationRange[] {
  if (!text) return [];
  const matches: InformationRange[] = [];
  for (const entry of patterns) {
    if (groups?.[GROUP_OF[entry.category]] === false) continue;
    entry.pattern.lastIndex = 0;
    for (const match of text.matchAll(entry.pattern)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (entry.english && (wordCharacter(text[start - 1]) || wordCharacter(text[end]))) continue;
      matches.push({ start, end, category: entry.category });
    }
  }
  matches.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const selected: InformationRange[] = [];
  for (const match of matches)
    if (!selected.length || match.start >= selected[selected.length - 1].end) selected.push(match);
  return selected;
}

/** Keywords in each of a page's positioned runs. */
export function informationRunRanges(runs: PositionedRun[], groups?: InformationGroups) {
  const { logical, parts } = joinLogicalRuns(runs);
  return splitLogicalRanges(importantInformationRanges(logical, groups), parts);
}

/** A box in page points. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Boxes with touching boxes of the same line joined; distant ones stay apart. */
export function mergeInformationRects(rects: Box[]): Box[] {
  const merged: Box[] = [];
  for (const rect of [...rects].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const existing = merged.find(
      (r) =>
        Math.min(r.y + r.height, rect.y + rect.height) - Math.max(r.y, rect.y) >=
          Math.min(r.height, rect.height) * 0.6 &&
        rect.x <= r.x + r.width + 1 &&
        rect.x + rect.width >= r.x - 1,
    );
    if (!existing) {
      merged.push({ ...rect });
      continue;
    }
    const right = Math.max(existing.x + existing.width, rect.x + rect.width);
    const bottom = Math.max(existing.y + existing.height, rect.y + rect.height);
    existing.x = Math.min(existing.x, rect.x);
    existing.y = Math.min(existing.y, rect.y);
    existing.width = right - existing.x;
    existing.height = bottom - existing.y;
  }
  return merged;
}
