import { useState, useMemo } from "react";
import {
  X,
  Users,
  CheckCircle2,
  FileSpreadsheet,
  Printer,
  DollarSign,
  Briefcase,
  Calculator,
  Building,
  Maximize2,
  Minimize2,
  AlertTriangle,
} from "lucide-react";
import * as XLSX from "xlsx";
import { formatMoney } from "@/lib/format";
import type { ConciliacionResult, MovLine } from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  result: ConciliacionResult;
  movLines?: MovLine[];
}

export function NominaAuditModal({ open, onClose, result, movLines = [] }: Props) {
  const [isMaximized, setIsMaximized] = useState(false);
  // Exoneración Art. 114-1 E.T. (Sociedades y asimiladas exoneradas de Salud 8.5%, SENA 2% e ICBF 3% por trabajadores < 10 SMMLV)
  const [exoneradoArt114, setExoneradoArt114] = useState(true);

  const { company, periodLabel, rows } = result;

  const audit = useMemo(() => {
    const sourceMovs: Array<Pick<MovLine, "cuenta" | "descripcion" | "nombre" | "debito" | "credito">> =
      movLines.length > 0 ? movLines : (result.orphans || []);

    let sueldosLibros = 0;
    let horasExtrasLibros = 0;
    let auxTransporteLibros = 0;
    let otrosDevengadosLibros = 0;
    let prestacionesCausadasLibros = 0;
    let seguridadSocialEmpleadorLibros = 0;
    let pasivoSalariosPorPagar = 0;
    let deducciones2370_2380 = 0;
    let reteFuenteSalarios236505 = 0;

    for (const m of sourceMovs) {
      const c = (m.cuenta || "").trim();
      const d = `${m.descripcion || ""} ${m.nombre || ""}`.toLowerCase();
      const deb = m.debito || 0;
      const cred = m.credito || 0;

      // Subcuentas PUC Clase 5105 / 5205 / 7205 (Gastos y Costos de Personal)
      if (/^(5105|5205|7205|7305)/.test(c)) {
        const suffix = c.slice(4, 6);
        const netGasto = Math.max(0, deb - cred);
        if (suffix === "06" || suffix === "03" || suffix === "12") {
          sueldosLibros += netGasto;
        } else if (suffix === "15" || suffix === "18") {
          horasExtrasLibros += netGasto;
        } else if (suffix === "27") {
          auxTransporteLibros += netGasto;
        } else if (suffix === "30" || suffix === "33" || suffix === "36" || suffix === "39" || suffix === "42") {
          prestacionesCausadasLibros += netGasto;
        } else if (suffix === "68" || suffix === "69" || suffix === "70" || suffix === "72" || suffix === "75" || suffix === "78") {
          seguridadSocialEmpleadorLibros += netGasto;
        } else {
          otrosDevengadosLibros += netGasto;
        }
      } else if (c.startsWith("2505")) {
        pasivoSalariosPorPagar += Math.max(0, cred);
      } else if (c.startsWith("237005") || c.startsWith("238030")) {
        deducciones2370_2380 += Math.max(0, cred);
      } else if (c.startsWith("236505") || (c.startsWith("2365") && /salario|laboral|sueldo/i.test(d))) {
        reteFuenteSalarios236505 += Math.max(0, cred - deb);
      }
    }

    const totalDevengadoLibros =
      sueldosLibros + horasExtrasLibros + auxTransporteLibros + otrosDevengadosLibros;

    // Documentos de Nómina Electrónica (NE) y Notas de Ajuste (NA) en reporte DIAN
    const nominaDocs = rows.filter(
      (r) =>
        /n[oó]mina/i.test(r.tipo) ||
        /^NE[-0-9]/i.test(r.numero) ||
        /^NA[-0-9]/i.test(r.numero),
    );
    const notasAjuste = nominaDocs.filter((r) => /eliminar|reemplazar|ajuste/i.test(r.tipo) || /^NA/i.test(r.numero));
    const nominasIndividuales = nominaDocs.filter((r) => !notasAjuste.includes(r));

    const totalDevengadoDian = Math.max(
      0,
      nominasIndividuales.reduce((s, r) => s + r.totalDian, 0) -
        notasAjuste.reduce((s, r) => s + r.totalDian, 0),
    );

    const hasRealData = totalDevengadoLibros > 0 || totalDevengadoDian > 0;
    const baseDevengadaReferencia = totalDevengadoLibros > 0 ? totalDevengadoLibros : totalDevengadoDian;

    // Si solo viene el total de DIAN sin subcuentas contables desglosadas, usamos la base sin inventar montos cuando es 0
    const ibcSalarial =
      sueldosLibros + horasExtrasLibros > 0
        ? sueldosLibros + horasExtrasLibros + otrosDevengadosLibros
        : Math.max(0, baseDevengadaReferencia - auxTransporteLibros);

    // Deducciones legales trabajador (4% Salud + 4% Pensión sobre IBC sin auxilio de transporte)
    const dedSalud4 = ibcSalarial * 0.04;
    const dedPension4 = ibcSalarial * 0.04;
    const totalDeduccionesTrabajador = dedSalud4 + dedPension4 + reteFuenteSalarios236505;
    const netoEstimadoBancos =
      pasivoSalariosPorPagar > 0
        ? pasivoSalariosPorPagar
        : Math.max(0, baseDevengadaReferencia - totalDeduccionesTrabajador);

    // Aportes y provisiones empleador (con o sin exoneración Art. 114-1 E.T.)
    const segSaludEmpleador = exoneradoArt114 ? 0 : ibcSalarial * 0.085;
    const segPension12 = ibcSalarial * 0.12;
    const segArl = ibcSalarial * 0.01044;
    const parafiscalesCcf4 = ibcSalarial * 0.04;
    const parafiscalesSenaIcbf5 = exoneradoArt114 ? 0 : ibcSalarial * 0.05;

    // Base de Cesantías y Prima incluye Auxilio de Transporte UNA sola vez (Art. 253 CST)
    const basePrestacional = ibcSalarial + auxTransporteLibros;
    const provCesantias = basePrestacional * (1 / 12);
    const provInteresesCesantias = provCesantias * 0.12;
    const provPrima = basePrestacional * (1 / 12);
    const provVacaciones = ibcSalarial * (1 / 24);

    const totalCargasTeoricas =
      segSaludEmpleador +
      segPension12 +
      segArl +
      parafiscalesCcf4 +
      parafiscalesSenaIcbf5 +
      provCesantias +
      provInteresesCesantias +
      provPrima +
      provVacaciones;

    const totalCargasContabilizadas = prestacionesCausadasLibros + seguridadSocialEmpleadorLibros;
    const diferenciaDianVsLibros = totalDevengadoLibros - totalDevengadoDian;

    return {
      hasRealData,
      nominaDocsCount: nominasIndividuales.length,
      sueldosLibros,
      horasExtrasLibros,
      auxTransporteLibros,
      otrosDevengadosLibros,
      totalDevengadoLibros,
      totalDevengadoDian,
      diferenciaDianVsLibros,
      ibcSalarial,
      dedSalud4,
      dedPension4,
      reteFuenteSalarios236505,
      deducciones2370_2380,
      totalDeduccionesTrabajador,
      netoEstimadoBancos,
      segSaludEmpleador,
      segPension12,
      segArl,
      parafiscalesCcf4,
      parafiscalesSenaIcbf5,
      provCesantias,
      provInteresesCesantias,
      provPrima,
      provVacaciones,
      prestacionesCausadasLibros,
      seguridadSocialEmpleadorLibros,
      totalCargasContabilizadas,
      totalCargasTeoricas,
      baseDevengadaReferencia,
    };
  }, [movLines, result.orphans, rows, exoneradoArt114]);

  if (!open) return null;

  function exportNominaExcel() {
    const wb = XLSX.utils.book_new();
    const resumenData = [
      ["CONCILIACIÓN Y AUDITORÍA DE NÓMINA ELECTRÓNICA VS. CONTABILIDAD (PUC 5105/5205/7205)"],
      ["Empresa:", company.nombre, "NIT:", company.nit],
      ["Período:", periodLabel || "Actual", "Régimen Art. 114-1 E.T.:", exoneradoArt114 ? "Exonerado" : "No Exonerado"],
      [],
      ["1. CRUCE NÓMINA ELECTRÓNICA DIAN VS. LIBROS", "VALOR (COP)", "OBSERVACIÓN"],
      ["Devengados Contabilizados en Libros (5105/5205/7205)", Math.round(audit.totalDevengadoLibros), "Saldos reales auxiliar"],
      ["Nómina Electrónica Transmitida en DIAN (NE - NA)", Math.round(audit.totalDevengadoDian), `${audit.nominaDocsCount} documentos NE`],
      ["Diferencia (Libros vs. Nómina Electrónica DIAN)", Math.round(audit.diferenciaDianVsLibros), audit.diferenciaDianVsLibros > 0 ? "Verificar soporte NE Art. 616-1 ET" : "Cuadrado"],
      [],
      ["2. DESGLOSE DE DEVENGADOS EN CONTABILIDAD", "VALOR (COP)", "SUBCUENTA PUC"],
      ["Sueldos y Salarios Ordinarios", Math.round(audit.sueldosLibros), "510506 / 520506 / 720506"],
      ["Horas Extras y Recargos", Math.round(audit.horasExtrasLibros), "510515 / 510518"],
      ["Auxilio de Transporte", Math.round(audit.auxTransporteLibros), "510527"],
      ["Otros Devengados / Auxilios / Bonificaciones", Math.round(audit.otrosDevengadosLibros), "5105xx"],
      [],
      ["3. CARGAS PRESTACIONALES Y SEGURIDAD SOCIAL EMPLEADOR", "TEÓRICO LEGAL (COP)", "CAUSADO EN LIBROS (COP)"],
      ["Salud Empleador (8.5% o $0 si Art. 114-1 ET)", Math.round(audit.segSaludEmpleador), ""],
      ["Pensión Empleador (12%)", Math.round(audit.segPension12), ""],
      ["ARL Estimada (1.044%) + Caja Compensación (4%) + SENA/ICBF", Math.round(audit.segArl + audit.parafiscalesCcf4 + audit.parafiscalesSenaIcbf5), Math.round(audit.seguridadSocialEmpleadorLibros)],
      ["Provisiones Prestaciones Sociales (Cesantías, Int., Prima, Vacaciones)", Math.round(audit.provCesantias + audit.provInteresesCesantias + audit.provPrima + audit.provVacaciones), Math.round(audit.prestacionesCausadasLibros)],
    ];

    const ws = XLSX.utils.aoa_to_sheet(resumenData);
    ws["!cols"] = [{ wch: 56 }, { wch: 24 }, { wch: 28 }];
    XLSX.utils.book_append_sheet(wb, ws, "Auditoria_Nomina_Real");

    const cleanNit = (company.nit || "EMP").replace(/\D/g, "");
    XLSX.writeFile(wb, `Auditoria_Nomina_Electronica_${cleanNit}.xlsx`);
  }

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm animate-in fade-in duration-200 ${
        isMaximized ? "p-1 sm:p-2" : "p-3 sm:p-6"
      }`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`relative flex flex-col w-full transition-all duration-200 overflow-hidden rounded-2xl border border-line bg-bg-surface shadow-2xl ${
          isMaximized
            ? "h-[98vh] max-w-[99vw]"
            : "max-h-[95vh] max-w-5xl xl:max-w-6xl 2xl:max-w-7xl"
        }`}
      >
        {/* Header */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4 bg-bg-elevated">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal/10 text-teal">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-ink">
                Auditoría de Nómina Electrónica vs. Libros (PUC 5105 / 5205 / 7205)
              </h2>
              <p className="text-xs text-ink-muted">
                {company.nombre} (NIT: {company.nit}) · Cifras reales del auxiliar sin estimaciones ficticias
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-teal/30 bg-teal-soft/30 px-2.5 py-1.5 text-xs font-semibold text-teal cursor-pointer select-none">
              <input
                type="checkbox"
                checked={exoneradoArt114}
                onChange={(e) => setExoneradoArt114(e.target.checked)}
                className="size-3.5 accent-teal cursor-pointer"
              />
              <span>Exonerado Art. 114-1 E.T.</span>
            </label>
            <button
              type="button"
              onClick={exportNominaExcel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-elevated px-3 py-2 text-xs font-semibold text-ink hover:border-line-strong hover:bg-teal-soft/30 hover:text-teal transition cursor-pointer"
            >
              <FileSpreadsheet className="size-4 text-ok" />
              Excel Nómina
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-elevated px-3 py-2 text-xs font-semibold text-ink hover:border-line-strong transition cursor-pointer"
            >
              <Printer className="size-4" />
              Imprimir
            </button>
            <button
              type="button"
              onClick={() => setIsMaximized((prev) => !prev)}
              className="rounded-lg p-2 text-ink-muted hover:bg-bg-subtle hover:text-ink transition cursor-pointer"
            >
              {isMaximized ? <Minimize2 className="size-4.5" /> : <Maximize2 className="size-4.5" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-2 text-ink-muted hover:bg-bg-subtle hover:text-ink transition cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 [scrollbar-width:thin]">
          {!audit.hasRealData && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle className="size-5 shrink-0 text-amber-600 mt-0.5" />
              <div>
                <p className="font-bold text-sm">No se detectaron cuentas de nómina (5105/5205/7205) ni documentos NE en este archivo</p>
                <p className="mt-0.5 opacity-90">
                  Para auditar tu nómina contra la DIAN, asegúrate de subir el auxiliar general que incluya las cuentas de gastos de personal (`5105`/`5205`/`7205`) y/o el reporte DIAN con documentos de Nómina Electrónica (`NE`).
                </p>
              </div>
            </div>
          )}

          {/* Top KPI Cards: Libros vs DIAN vs Neto */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-line bg-bg-elevated p-4">
              <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted flex items-center gap-1.5">
                <Briefcase className="size-3.5 text-teal" /> Devengado en Libros
              </span>
              <p className="mt-2 text-2xl font-bold text-ink font-mono">{formatMoney(audit.totalDevengadoLibros)}</p>
              <p className="mt-1 text-[11px] text-ink-muted">Saldos cuentas 5105 / 5205 / 7205</p>
            </div>

            <div className="rounded-xl border border-line bg-bg-elevated p-4">
              <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted flex items-center gap-1.5">
                <CheckCircle2 className="size-3.5 text-blue-500" /> Nómina DIAN (NE)
              </span>
              <p className="mt-2 text-2xl font-bold text-ink font-mono">{formatMoney(audit.totalDevengadoDian)}</p>
              <p className="mt-1 text-[11px] text-ink-muted">{audit.nominaDocsCount} documentos NE transmitidos</p>
            </div>

            <div className="rounded-xl border border-line bg-bg-elevated p-4">
              <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted flex items-center gap-1.5">
                <Calculator className="size-3.5 text-rose-500" /> Diferencia Libros vs DIAN
              </span>
              <p className="mt-2 text-2xl font-bold text-rose-600 dark:text-rose-400 font-mono">
                {formatMoney(audit.diferenciaDianVsLibros)}
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">
                {audit.diferenciaDianVsLibros > 0 ? "Gasto sin soporte NE en este reporte" : "Soportado"}
              </p>
            </div>

            <div className="rounded-xl border border-line bg-bg-elevated p-4">
              <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted flex items-center gap-1.5">
                <DollarSign className="size-3.5 text-ok" /> Neto / Pasivo 2505
              </span>
              <p className="mt-2 text-2xl font-bold text-ok font-mono">{formatMoney(audit.netoEstimadoBancos)}</p>
              <p className="mt-1 text-[11px] text-ink-muted">Salarios por pagar / giro bancario</p>
            </div>
          </div>

          {/* Detailed Breakdown Tables */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-xl border border-line bg-bg-elevated p-4">
              <h3 className="font-bold text-sm text-ink mb-3 flex items-center gap-2">
                <Users className="size-4 text-teal" /> Devengados Reales (PUC) & Deducciones Ley
              </h3>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1.5 border-b border-line">
                  <span className="text-ink-muted">Sueldos y Salarios (510506 / 520506)</span>
                  <span className="font-mono font-medium text-ink">{formatMoney(audit.sueldosLibros)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-line">
                  <span className="text-ink-muted">Horas Extras y Recargos (510515 / 18)</span>
                  <span className="font-mono font-medium text-ink">{formatMoney(audit.horasExtrasLibros)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-line">
                  <span className="text-ink-muted">Auxilio de Transporte (510527)</span>
                  <span className="font-mono font-medium text-ink">{formatMoney(audit.auxTransporteLibros)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-line">
                  <span className="text-ink-muted">Otros Conceptos Salariales / Auxilios</span>
                  <span className="font-mono font-medium text-ink">{formatMoney(audit.otrosDevengadosLibros)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-line text-rose-600 dark:text-rose-400">
                  <span>(-) Aporte Salud Trabajador (4% sobre IBC)</span>
                  <span className="font-mono font-medium">-{formatMoney(audit.dedSalud4)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-line text-rose-600 dark:text-rose-400">
                  <span>(-) Aporte Pensión Trabajador (4% sobre IBC)</span>
                  <span className="font-mono font-medium">-{formatMoney(audit.dedPension4)}</span>
                </div>
                {audit.reteFuenteSalarios236505 > 0 && (
                  <div className="flex justify-between py-1.5 border-b border-line text-rose-600 dark:text-rose-400">
                    <span>(-) ReteFuente Salarios en Libros (236505)</span>
                    <span className="font-mono font-medium">-{formatMoney(audit.reteFuenteSalarios236505)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-2 text-sm font-bold text-ok">
                  <span>Neto Estimado / Causado en 2505</span>
                  <span className="font-mono">{formatMoney(audit.netoEstimadoBancos)}</span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-line bg-bg-elevated p-4">
              <h3 className="font-bold text-sm text-ink mb-3 flex items-center gap-2">
                <Building className="size-4 text-teal" /> Seguridad Social y Prestaciones Empleador
              </h3>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1.5 border-b border-line">
                  <span className="text-ink-muted">
                    Salud Empleador {exoneradoArt114 ? "(Exonerado Art. 114-1 E.T.)" : "(8.5%)"}
                  </span>
                  <span className="font-mono font-medium text-ink">{formatMoney(audit.segSaludEmpleador)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-line">
                  <span className="text-ink-muted">Aporte Pensión Empleador (12%)</span>
                  <span className="font-mono font-medium text-ink">{formatMoney(audit.segPension12)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-line">
                  <span className="text-ink-muted">ARL + Caja Compensación (4%) + SENA/ICBF</span>
                  <span className="font-mono font-medium text-ink">
                    {formatMoney(audit.segArl + audit.parafiscalesCcf4 + audit.parafiscalesSenaIcbf5)}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-line">
                  <span className="text-ink-muted">Provisión Cesantías (8.33%) + Intereses (1%)</span>
                  <span className="font-mono font-medium text-ink">
                    {formatMoney(audit.provCesantias + audit.provInteresesCesantias)}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-line">
                  <span className="text-ink-muted">Provisión Prima (8.33%) + Vacaciones (4.17%)</span>
                  <span className="font-mono font-medium text-ink">
                    {formatMoney(audit.provPrima + audit.provVacaciones)}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-line text-teal font-semibold">
                  <span>Causado Real en Libros (510530–78)</span>
                  <span className="font-mono">{formatMoney(audit.totalCargasContabilizadas)}</span>
                </div>
                <div className="flex justify-between pt-2 text-sm font-bold text-teal">
                  <span>Carga Prestacional y Parafiscal Teórica</span>
                  <span className="font-mono">{formatMoney(audit.totalCargasTeoricas)}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-teal/20 bg-teal/5 p-4 flex items-start gap-3">
            <CheckCircle2 className="size-5 text-teal shrink-0 mt-0.5" />
            <div className="text-xs text-ink-muted space-y-1">
              <p className="font-bold text-ink">Control de Deducibilidad Fiscal (Art. 107, 108, 114-1 y 616-1 E.T.)</p>
              <p>
                Los gastos de nómina requieren transmisión oportuna del Documento Soporte de Nómina Electrónica (`NE`) dentro de los primeros 10 días hábiles del mes siguiente y pago de aportes en Planilla PILA para ser deducibles en Renta.
              </p>
            </div>
          </div>
        </div>

        <div className="no-print border-t border-line bg-bg-subtle/50 px-6 py-3 text-right">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-line bg-bg-elevated px-4 py-2 text-sm font-medium text-ink hover:border-line-strong transition cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
