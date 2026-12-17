import { effect, Text, untracked } from 'nsh';
import { backendState } from '../../backend';
import {
  enableFormulaOcr,
  formulaOcrBusy,
  formulaOcrError,
  formulaOcrStatus,
  refreshFormulaOcr,
} from '../../aids/formulaOcr';
import { readingAids } from '../../aids/preferences';
import { at } from '../../aids/strings';
import { Button, Muted, Row, Toggle } from '../controls';

/** Settings › Experimental › Enable formula OCR: the switch, the first-use download's
 * progress, readiness, and Retry after a failed download. */
export function FormulaOcrSection() {
  effect(() => {
    if (backendState().status === 'ready')
      untracked(() => void refreshFormulaOcr().catch(() => {}));
  });
  const status = () => {
    if (!readingAids().formulaOcrEnabled) return '';
    if (formulaOcrBusy() || formulaOcrStatus().downloading) return at('formulaOcrDownload');
    if (formulaOcrStatus().ready) return at('formulaOcrReady');
    return '';
  };
  return (
    <>
      <Row label={at('formulaOcr')}>
        <Toggle
          testID="aids-formula-ocr"
          label={at('formulaOcr')}
          checked={readingAids().formulaOcrEnabled}
          onChange={(checked) => void enableFormulaOcr(checked)}
        />
      </Row>
      <Muted>{at('formulaOcrHint')}</Muted>
      <If when={status()}>
        <Muted testID="aids-formula-ocr-status">{status()}</Muted>
      </If>
      <If when={readingAids().formulaOcrEnabled && formulaOcrError()}>
        <Text style={{ fontSize: 12, color: '#ff3b30' }}>{formulaOcrError()}</Text>
        <Button
          testID="aids-formula-ocr-retry"
          label={at('formulaOcrRetry')}
          onPress={() => void enableFormulaOcr(true)}
        />
      </If>
    </>
  );
}
