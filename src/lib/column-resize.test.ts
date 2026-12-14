import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BANK_TABLE_COLUMNS,
  DOC_TABLE_COLUMNS,
  clampColumnWidth,
  fitColumnsToContainerWidth,
  getDefaultColumnWidths,
  hasCustomColumnWidths,
  sanitizeStoredColumnWidths,
  scaleAllColumnsPreset,
  scaleWidthsByFactor,
  stepColumnWidth,
  toggleAutoExpandColumnWidth,
} from "./column-resize.ts";

describe("column-resize helpers", () => {
  it("clampColumnWidth respeta minWidth, maxWidth y valores no finitos", () => {
    const spec = DOC_TABLE_COLUMNS.proveedor;
    assert.equal(clampColumnWidth(50, spec), spec.minWidth);
    assert.equal(clampColumnWidth(1200, spec), spec.maxWidth);
    assert.equal(clampColumnWidth(412.6, spec), 413);
    assert.equal(clampColumnWidth(Number.NaN, spec), spec.defaultWidth);
  });

  it("stepColumnWidth amplía y disminuye cada columna sin salir de sus límites", () => {
    const spec = DOC_TABLE_COLUMNS.cufe;
    const wider = stepColumnWidth(spec.defaultWidth, "increase", spec);
    assert.equal(wider, spec.defaultWidth + (spec.step ?? 28));

    const narrower = stepColumnWidth(spec.defaultWidth, "decrease", spec);
    assert.equal(narrower, spec.defaultWidth - (spec.step ?? 28));

    assert.equal(stepColumnWidth(spec.minWidth, "decrease", spec), spec.minWidth);
    assert.equal(stepColumnWidth(spec.maxWidth, "increase", spec), spec.maxWidth);
  });

  it("toggleAutoExpandColumnWidth alterna entre vista ampliada y tamaño estándar", () => {
    const spec = DOC_TABLE_COLUMNS.cufe;
    const expanded = toggleAutoExpandColumnWidth(spec.defaultWidth, spec);
    assert.equal(expanded, spec.autoExpandWidth);

    const restored = toggleAutoExpandColumnWidth(expanded, spec);
    assert.equal(restored, spec.defaultWidth);

    const restoredFromCustom = toggleAutoExpandColumnWidth(spec.minWidth, spec);
    assert.equal(restoredFromCustom, spec.defaultWidth);
  });

  it("scaleAllColumnsPreset y hasCustomColumnWidths detectan personalizaciones", () => {
    const defaults = getDefaultColumnWidths(DOC_TABLE_COLUMNS);
    assert.equal(hasCustomColumnWidths(defaults, DOC_TABLE_COLUMNS), false);

    const compact = scaleAllColumnsPreset(DOC_TABLE_COLUMNS, "compact");
    assert.equal(hasCustomColumnWidths(compact, DOC_TABLE_COLUMNS), true);
    assert.ok(compact.proveedor < defaults.proveedor);

    const wide = scaleAllColumnsPreset(DOC_TABLE_COLUMNS, "wide");
    assert.equal(hasCustomColumnWidths(wide, DOC_TABLE_COLUMNS), true);
    assert.ok(wide.proveedor > defaults.proveedor);

    const normal = scaleAllColumnsPreset(DOC_TABLE_COLUMNS, "normal");
    assert.equal(hasCustomColumnWidths(normal, DOC_TABLE_COLUMNS), false);
  });

  it("fitColumnsToContainerWidth llena el 100% exacto del contenedor sin huecos vacíos y respeta mínimos en móvil", () => {
    const bankDefaults = getDefaultColumnWidths(BANK_TABLE_COLUMNS);
    const fittedBank = fitColumnsToContainerWidth(bankDefaults, BANK_TABLE_COLUMNS, 1600);
    assert.ok(fittedBank.descripcion > bankDefaults.descripcion);
    const bankSum = Object.values(fittedBank).reduce((a, b) => a + b, 0);
    assert.equal(bankSum, 1600, "La tabla bancaria debe llenar exactamente el ancho disponible (1600px)");
    for (const [k, w] of Object.entries(fittedBank)) {
      const spec = BANK_TABLE_COLUMNS[k as keyof typeof BANK_TABLE_COLUMNS];
      assert.ok(w >= spec.minWidth && w <= spec.maxWidth);
    }

    // Tabla DIAN en pantallas típicas (1280px, 1440px, 1640px)
    const docDefaults = getDefaultColumnWidths(DOC_TABLE_COLUMNS);
    for (const width of [1220, 1400, 1600]) {
      const fittedDoc = fitColumnsToContainerWidth(docDefaults, DOC_TABLE_COLUMNS, width);
      const sum = Object.values(fittedDoc).reduce((a, b) => a + b, 0);
      assert.equal(sum, width, `DocTable debe llenar exactamente ${width}px sin dejar hueco vacío a la derecha`);
    }

    // Pantalla móvil estrecha: conserva los mínimos legibles sin aplastar textos
    const mobileDoc = fitColumnsToContainerWidth(docDefaults, DOC_TABLE_COLUMNS, 390);
    for (const [k, w] of Object.entries(mobileDoc)) {
      const spec = DOC_TABLE_COLUMNS[k as keyof typeof DOC_TABLE_COLUMNS];
      assert.equal(w, spec.minWidth);
    }
  });

  it("scaleWidthsByFactor permite ampliar y achicar toda la tabla suavemente dentro de límites", () => {
    const defaults = getDefaultColumnWidths(DOC_TABLE_COLUMNS);
    const zoomedOut = scaleWidthsByFactor(defaults, DOC_TABLE_COLUMNS, 0.9);
    const zoomedIn = scaleWidthsByFactor(defaults, DOC_TABLE_COLUMNS, 1.12);
    assert.ok(zoomedOut.proveedor < defaults.proveedor);
    assert.ok(zoomedIn.proveedor > defaults.proveedor);
  });

  it("sanitizeStoredColumnWidths sanea valores corruptos o fuera de rango", () => {
    const sanitized = sanitizeStoredColumnWidths(
      {
        proveedor: 9999,
        cufe: 20,
        estado: "invalido",
      },
      DOC_TABLE_COLUMNS,
    );
    assert.equal(sanitized.proveedor, DOC_TABLE_COLUMNS.proveedor.maxWidth);
    assert.equal(sanitized.cufe, DOC_TABLE_COLUMNS.cufe.minWidth);
    assert.equal(sanitized.estado, DOC_TABLE_COLUMNS.estado.defaultWidth);
  });
});
