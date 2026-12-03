import { useCallback, useEffect, useMemo, useState } from "react";
import {
  clampColumnWidth,
  clearColumnWidthsFromStorage,
  fitColumnsToContainerWidth,
  getDefaultColumnWidths,
  hasCustomColumnWidths,
  loadColumnWidthsFromStorage,
  saveColumnWidthsToStorage,
  scaleAllColumnsPreset,
  stepColumnWidth,
  toggleAutoExpandColumnWidth,
  type ColumnResizeSpec,
} from "@/lib/column-resize";

export function useColumnWidths<K extends string>(
  storageKey: string,
  specs: Record<K, ColumnResizeSpec>,
) {
  const [widths, setWidths] = useState<Record<K, number>>(() =>
    loadColumnWidthsFromStorage(storageKey, specs),
  );

  // Sincronizar con localStorage en cliente tras hidratación
  useEffect(() => {
    setWidths(loadColumnWidthsFromStorage(storageKey, specs));
  }, [storageKey, specs]);

  const setColumnWidth = useCallback(
    (key: K, nextWidth: number) => {
      setWidths((prev) => {
        const clamped = clampColumnWidth(nextWidth, specs[key]);
        if (prev[key] === clamped) return prev;
        const next = { ...prev, [key]: clamped };
        saveColumnWidthsToStorage(storageKey, next);
        return next;
      });
    },
    [storageKey, specs],
  );

  const nudgeColumnWidth = useCallback(
    (key: K, direction: "increase" | "decrease") => {
      setWidths((prev) => {
        const current = prev[key] ?? specs[key].defaultWidth;
        const updated = stepColumnWidth(current, direction, specs[key]);
        if (updated === current) return prev;
        const next = { ...prev, [key]: updated };
        saveColumnWidthsToStorage(storageKey, next);
        return next;
      });
    },
    [storageKey, specs],
  );

  const toggleColumnAutoExpand = useCallback(
    (key: K) => {
      setWidths((prev) => {
        const current = prev[key] ?? specs[key].defaultWidth;
        const updated = toggleAutoExpandColumnWidth(current, specs[key]);
        const next = { ...prev, [key]: updated };
        saveColumnWidthsToStorage(storageKey, next);
        return next;
      });
    },
    [storageKey, specs],
  );

  const resetColumnWidth = useCallback(
    (key: K) => {
      setWidths((prev) => {
        const def = specs[key].defaultWidth;
        if (prev[key] === def) return prev;
        const next = { ...prev, [key]: def };
        if (hasCustomColumnWidths(next, specs)) {
          saveColumnWidthsToStorage(storageKey, next);
        } else {
          clearColumnWidthsFromStorage(storageKey);
        }
        return next;
      });
    },
    [storageKey, specs],
  );

  const resetAllWidths = useCallback(() => {
    const defaults = getDefaultColumnWidths(specs);
    setWidths(defaults);
    clearColumnWidthsFromStorage(storageKey);
  }, [storageKey, specs]);

  const applyPreset = useCallback(
    (preset: "compact" | "normal" | "wide") => {
      const next = scaleAllColumnsPreset(specs, preset);
      setWidths(next);
      if (preset === "normal") {
        clearColumnWidthsFromStorage(storageKey);
      } else {
        saveColumnWidthsToStorage(storageKey, next);
      }
    },
    [storageKey, specs],
  );

  const fitToContainer = useCallback(
    (availableWidth: number) => {
      setWidths((prev) => {
        const next = fitColumnsToContainerWidth(prev, specs, availableWidth);
        saveColumnWidthsToStorage(storageKey, next);
        return next;
      });
    },
    [storageKey, specs],
  );

  const totalColumnsWidth = useMemo(() => {
    return (Object.keys(specs) as K[]).reduce(
      (sum, key) => sum + (widths[key] ?? specs[key].defaultWidth),
      0,
    );
  }, [widths, specs]);

  const isCustomized = useMemo(
    () => hasCustomColumnWidths(widths, specs),
    [widths, specs],
  );

  return {
    widths,
    totalColumnsWidth,
    isCustomized,
    setColumnWidth,
    nudgeColumnWidth,
    toggleColumnAutoExpand,
    resetColumnWidth,
    resetAllWidths,
    applyPreset,
    fitToContainer,
  };
}
