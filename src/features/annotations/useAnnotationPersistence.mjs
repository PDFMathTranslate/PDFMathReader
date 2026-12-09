import { ref, onBeforeUnmount } from 'vue';
import { t } from '../../i18n/index.mjs';

export function useAnnotationPersistence(notifyCopy) {
  const annotations = ref([]),
    annotationKey = ref(''),
    annotationNativeRefs = ref([]),
    annotationToast = ref(null);
  let annotationToastTimer,
    annotationWrites = Promise.resolve(),
    pendingAnnotationWrites = new Map(),
    latestAnnotationWrite,
    latestAnnotationSnapshot,
    latestAnnotationBarrier,
    annotationFlush;
  const annotationSaved = new Set();
  const observedAnnotationWrites = new WeakSet();
  function annotationNotice(value) {
    clearTimeout(annotationToastTimer);
    annotationToast.value = value;
    annotationToastTimer = setTimeout(() => (annotationToast.value = null), 3000);
  }
  async function persistAnnotations({ key, annotations, nativeRefs }) {
    if (window.previewAnnotations)
      await window.previewAnnotations.save({ key, annotations, nativeRefs });
    else localStorage.setItem('annotations:' + key, JSON.stringify(annotations));
    if (!annotationSaved.has(key)) {
      annotationSaved.add(key);
      notifyCopy(
        window.previewAnnotations
          ? t('annotations.autoSaved')
          : t('annotations.autoSavedToBrowser'),
      );
    }
  }
  function enqueueAnnotationWrite(snapshot) {
    const pending = pendingAnnotationWrites.get(snapshot.key);
    if (pending) {
      pending.snapshot = snapshot;
      return { write: pending.write, barrier: annotationWrites };
    }
    const task = { snapshot };
    const write = annotationWrites.then(() => {
      pendingAnnotationWrites.delete(snapshot.key);
      return persistAnnotations(task.snapshot);
    });
    pendingAnnotationWrites.set(snapshot.key, task);
    task.write = write;
    annotationWrites = write.catch(() => {});
    return { write, barrier: annotationWrites };
  }
  function observeAnnotationWrite(write) {
    if (observedAnnotationWrites.has(write)) return;
    observedAnnotationWrites.add(write);
    void write.catch(reportAnnotationFailure);
  }
  function reportAnnotationFailure(error) {
    notifyCopy(t('annotations.saveFailed', { error: error.message }), 5000);
  }
  function saveAnnotations(value) {
    annotations.value = value;
    const snapshot = {
      key: annotationKey.value,
      nativeRefs: [...annotationNativeRefs.value],
      annotations: JSON.parse(JSON.stringify(value)).map((a) => {
        delete a.animateUntil;
        return a;
      }),
    };
    const { write, barrier } = enqueueAnnotationWrite(snapshot);
    latestAnnotationSnapshot = snapshot;
    latestAnnotationWrite = write;
    latestAnnotationBarrier = barrier;
    observeAnnotationWrite(write);
  }
  async function flushLatestAnnotations() {
    while (latestAnnotationWrite) {
      const write = latestAnnotationWrite,
        barrier = latestAnnotationBarrier;
      try {
        await barrier;
        await write;
      } catch {
        if (latestAnnotationWrite !== write) continue;
        const retry = enqueueAnnotationWrite(latestAnnotationSnapshot);
        latestAnnotationWrite = retry.write;
        latestAnnotationBarrier = retry.barrier;
        observeAnnotationWrite(retry.write);
        try {
          await retry.barrier;
          await retry.write;
        } catch (retryError) {
          if (latestAnnotationWrite !== retry.write) continue;
          throw retryError;
        }
        if (latestAnnotationWrite !== retry.write) continue;
      }
      if (latestAnnotationWrite === write) return;
    }
  }
  function flushAnnotations() {
    if (!annotationFlush)
      annotationFlush = flushLatestAnnotations().finally(() => (annotationFlush = null));
    return annotationFlush;
  }

  onBeforeUnmount(() => clearTimeout(annotationToastTimer));
  return {
    annotations,
    annotationKey,
    annotationNativeRefs,
    annotationToast,
    annotationNotice,
    saveAnnotations,
    flushAnnotations,
  };
}
