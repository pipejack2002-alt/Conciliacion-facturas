import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  clampColumnWidth,
  clearColumnWidthsFromStorage,
  fitColumnsToContainerWidth,
  getDefaultColumnWidths,
  hasCustomColumnWidths,
  hasStoredColumnWidths,
  loadColumnWidthsFromStorage,
  saveColumnWidthsToStorage,
  scaleAllColumnsPreset,
  scaleWidthsByFactor,
  stepColumnWidth,
  toggleAutoExpandColumnWidth,
  type ColumnResizeSpec,
} from "@/lib/column-resize";

export interface UseColumnWidthsOptions {
  containerRef?: RefObject<HTMLElement | null>;
  /** Ancho fijo reservado fuera de las columnas redimensionables (ej. checkbox 40px) */
  reservedWidth?: number;
  /** Desactivar autoajuste automático en vistas compactas si se desea */
  enableAutoFit?: boolean;
}

export function useColumnWidths<K extends string>(
  storageKey: string,
  specs: Record<K, ColumnResizeSpec>,
  options?: UseColumnWidthsOptions,
) {
  const containerRef = options?.containerRef;
  const reservedWidth = options?.reservedWidth ?? 0;
  const enableAutoFit = options?.enableAutoFit ?? true;

  const [manualWidths, setManualWidths] = useState<Record<K, number>>(() =>
    loadColumnWidthsFromStorage(storageKey, specs),
  );
  const [isAutoFit, setIsAutoFit] = useState<boolean>(
    () => enableAutoFit && !hasStoredColumnWidths(storageKey),
  );
  const [containerWidth, setContainerWidth] = useState<number>(0);

  // Sincronizar con localStorage tras hidratación en cliente
  useEffect(() => {
    const stored = hasStoredColumnWidths(storageKey);
    setManualWidths(loadColumnWidthsFromStorage(storageKey, specs));
    setIsAutoFit(enableAutoFit && !stored);
  }, [storageKey, specs, enableAutoFit]);

  // Observar dinámicamente el ancho real del contenedor para autoadaptación fluida
  useEffect(() => {
    if (!containerRef) return;
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const w = Math.floor(el.clientWidth);
      if (w > 0) {
        setContainerWidth((prev) => (Math.abs(prev - w) >= 2 ? w : prev));
      }
    };

    measure();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => measure());
      ro.observe(el);
    }
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [containerRef]);

  // Anchos efectivos: cuando autoFit está activo y conocemos el ancho del contenedor,
  // se distribuye exactamente el 100% del ancho disponible sin dejar espacios muertos.
  const effectiveWidths = useMemo<Record<K, number>>(() => {
    if (isAutoFit && enableAutoFit && containerWidth > 280) {
      const usable = Math.max(240, containerWidth - reservedWidth);
      return fitColumnsToContainerWidth(getDefaultColumnWidths(specs), specs, usable);
    }
    return manualWidths;
  }, [isAutoFit, enableAutoFit, containerWidth, reservedWidth, specs, manualWidths]);

  // Referencia viva a los anchos visibles para anclar suavemente el primer arrastre manual
  const effectiveRef = useRef(effectiveWidths);
  effectiveRef.current = effectiveWidths;

  const setColumnWidth = useCallback(
    (key: K, nextWidth: number) => {
      const clamped = clampColumnWidth(nextWidth, specs[key]);
      setIsAutoFit(false);
      setManualWidths((prev) => {
        const base = isAutoFit ? effectiveRef.current : prev;
        if (base[key] === clamped) return base;
        const next = { ...base, [key]: clamped };
        saveColumnWidthsToStorage(storageKey, next);
        return next;
      });
    },
    [storageKey, specs, isAutoFit],
  );

  const nudgeColumnWidth = useCallback(
    (key: K, direction: "increase" | "decrease") => {
      setIsAutoFit(false);
      setManualWidths((prev) => {
        const base = isAutoFit ? effectiveRef.current : prev;
        const current = base[key] ?? specs[key].defaultWidth;
        const updated = stepColumnWidth(current, direction, specs[key]);
        if (updated === current) return base;
        const next = { ...base, [key]: updated };
        saveColumnWidthsToStorage(storageKey, next);
        return next;
      });
    },
    [storageKey, specs, isAutoFit],
  );

  const stepAllColumns = useCallback(
    (direction: "increase" | "decrease") => {
      const factor = direction === "increase" ? 1.1 : 0.9;
      setIsAutoFit(false);
      setManualWidths((prev) => {
        const base = isAutoFit ? effectiveRef.current : prev;
        const next = scaleWidthsByFactor(base, specs, factor);
        saveColumnWidthsToStorage(storageKey, next);
        return next;
      });
    },
    [storageKey, specs, isAutoFit],
  );

  const toggleColumnAutoExpand = useCallback(
    (key: K) => {
      setIsAutoFit(false);
      setManualWidths((prev) => {
        const base = isAutoFit ? effectiveRef.current : prev;
        const current = base[key] ?? specs[key].defaultWidth;
        const updated = toggleAutoExpandColumnWidth(current, specs[key]);
        const next = { ...base, [key]: updated };
        saveColumnWidthsToStorage(storageKey, next);
        return next;
      });
    },
    [storageKey, specs, isAutoFit],
  );

  const resetColumnWidth = useCallback(
    (key: K) => {
      setManualWidths((prev) => {
        const base = isAutoFit ? effectiveRef.current : prev;
        const def = specs[key].defaultWidth;
        if (base[key] === def) return base;
        const next = { ...base, [key]: def };
        if (hasCustomColumnWidths(next, specs)) {
          saveColumnWidthsToStorage(storageKey, next);
        } else {
          clearColumnWidthsFromStorage(storageKey);
          if (enableAutoFit) setIsAutoFit(true);
        }
        return next;
      });
    },
    [storageKey, specs, isAutoFit, enableAutoFit],
  );

  const resetAllWidths = useCallback(() => {
    const defaults = getDefaultColumnWidths(specs);
    setManualWidths(defaults);
    clearColumnWidthsFromStorage(storageKey);
    setIsAutoFit(enableAutoFit);
  }, [storageKey, specs, enableAutoFit]);

  const applyPreset = useCallback(
    (preset: "compact" | "normal" | "wide") => {
      if (preset === "normal") {
        const defaults = getDefaultColumnWidths(specs);
        setManualWidths(defaults);
        clearColumnWidthsFromStorage(storageKey);
        setIsAutoFit(enableAutoFit);
        return;
      }
      const next = scaleAllColumnsPreset(specs, preset);
      setIsAutoFit(false);
      setManualWidths(next);
      saveColumnWidthsToStorage(storageKey, next);
    },
    [storageKey, specs, enableAutoFit],
  );

  const fitToContainer = useCallback(
    (availableWidth?: number) => {
      clearColumnWidthsFromStorage(storageKey);
      if (enableAutoFit && containerRef) {
        setIsAutoFit(true);
        const w = availableWidth ?? Math.floor((containerRef.current?.clientWidth || 0) - reservedWidth);
        if (w > 240) {
          setManualWidths(fitColumnsToContainerWidth(getDefaultColumnWidths(specs), specs, w));
        }
        return;
      }
      const target = availableWidth ?? Math.floor((containerRef?.current?.clientWidth || 0) - reservedWidth);
      if (target > 240) {
        setIsAutoFit(false);
        setManualWidths((prev) => {
          const next = fitColumnsToContainerWidth(prev, specs, target);
          saveColumnWidthsToStorage(storageKey, next);
          return next;
        });
      }
    },
    [storageKey, specs, enableAutoFit, containerRef, reservedWidth],
  );

  const totalColumnsWidth = useMemo(() => {
    return (Object.keys(specs) as K[]).reduce(
      (sum, key) => sum + (effectiveWidths[key] ?? specs[key].defaultWidth),
      0,
    );
  }, [effectiveWidths, specs]);

  const isCustomized = useMemo(
    () => !isAutoFit && hasCustomColumnWidths(manualWidths, specs),
    [isAutoFit, manualWidths, specs],
  );

  return {
    widths: effectiveWidths,
    totalColumnsWidth,
    containerWidth,
    isAutoFit,
    isCustomized,
    setColumnWidth,
    nudgeColumnWidth,
    stepAllColumns,
    toggleColumnAutoExpand,
    resetColumnWidth,
    resetAllWidths,
    applyPreset,
    fitToContainer,
  };
}
