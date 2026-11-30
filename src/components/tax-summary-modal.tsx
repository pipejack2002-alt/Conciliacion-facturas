import { useMemo, useState } from "react";
import {
  X,
  FileText,
  CheckCircle2,
  Percent,
  Receipt,
  ArrowUpRight,
  ArrowDownLeft,
  Maximize2,
  Minimize2,
  AlertTriangle,
  ShieldCheck,
  FileSpreadsheet,
  Printer,
  Users,
  Scale,
} from "lucide-react";
import * as XLSX from "xlsx";
import { formatMoney } from "@/lib/format";
import { isContado } from "@/lib/tax-insights";
import { auditarTercerosExogena } from "@/lib/nit-validator";
import type { ConciliacionResult, MovLine } from "@/lib/types";
import { cn } from "@/lib/cn";

interface Props {
  open: boolean;
  onClose: () => void;
  result: ConciliacionResult;
  movLines?: MovLine[];
}

const isCreditNoteType = (tipo: string) => /nota\s*(?:de\s*)?cr[eé]dito/i.test(tipo || "");

export function TaxSummaryModal({ open, onClose, result, movLines = [] }: Props) {
  const [isMaximized, setIsMaximized] = useState(false);
  const [activeSection, setActiveSection] = useState<"f300_f350" | "cruce_libros" | "exogena_nits">("f300_f350");

  const { rows, company, periodLabel } = result;

  // 1. Separar Facturas Recibidas vs Notas Crédito Recibidas (Devoluciones en compras)
  const todosRecibidos = useMemo(
    () =>
      rows.filter(
        (r) =>
          r.grupo === "Recibido" &&
          r.estado !== "no_aplica" &&
          r.estado !== "solo_siigo" &&
          r.totalDian > 0,
      ),
    [rows],
  );

  const facturasRecibidas = useMemo(
    () => todosRecibidos.filter((r) => !isCreditNoteType(r.tipo)),
    [todosRecibidos],
  );
  const ncRecibidas = useMemo(
    () => todosRecibidos.filter((r) => isCreditNoteType(r.tipo)),
    [todosRecibidos],
  );

  const totalIvaBrutoCompras = facturasRecibidas.reduce((s, r) => s + (r.iva || 0), 0);
  const totalIvaDevolucionesCompras = ncRecibidas.reduce((s, r) => s + (r.iva || 0), 0);
  const totalIvaNetoRecibidas = Math.max(0, totalIvaBrutoCompras - totalIvaDevolucionesCompras);

  const totalIncCompras = facturasRecibidas.reduce((s, r) => s + (r.inc || 0), 0);
  const totalBaseBrutaRecibidas = facturasRecibidas.reduce(
    (s, r) => s + Math.max(0, r.totalDian - (r.iva || 0) - (r.inc || 0)),
    0,
  );
  const totalBaseDevolucionesCompras = ncRecibidas.reduce(
    (s, r) => s + Math.max(0, r.totalDian - (r.iva || 0) - (r.inc || 0)),
    0,
  );
  const totalBaseNetaRecibidas = Math.max(0, totalBaseBrutaRecibidas - totalBaseDevolucionesCompras);
  const totalFacturadoNetoDian = Math.max(
    0,
    facturasRecibidas.reduce((s, r) => s + r.totalDian, 0) -
      ncRecibidas.reduce((s, r) => s + r.totalDian, 0),
  );

  // Separación de IVA causado en libros vs IVA en riesgo
  const recibidasCausadas = facturasRecibidas.filter(
    (r) => r.estado === "conciliado" || r.estado === "totalizado" || r.estado === "cruce_nc",
  );
  const recibidasPendientes = facturasRecibidas.filter(
    (r) => r.estado === "pendiente" || r.estado === "posible_typo" || r.estado === "diferencia",
  );
  const ivaSoportadoLibros = recibidasCausadas.reduce((s, r) => s + (r.iva || 0), 0);
  const ivaEnRiesgoPendiente = recibidasPendientes.reduce((s, r) => s + (r.iva || 0), 0);

  // Clasificación por tarifa de IVA para el Formulario 300 DIAN
  let baseGravada19 = 0;
  let ivaGravado19 = 0;
  let baseGravada5 = 0;
  let ivaGravado5 = 0;
  let baseExcluida = 0;

  for (const r of facturasRecibidas) {
    const iva = r.iva || 0;
    const inc = r.inc || 0;
    const base = Math.max(0, r.totalDian - iva - inc);
    if (iva <= 0) {
      baseExcluida += r.totalDian;
    } else {
      const rate = base > 0 ? iva / base : 0.19;
      if (rate <= 0.08) {
        baseGravada5 += base;
        ivaGravado5 += iva;
      } else {
        baseGravada19 += base;
        ivaGravado19 += iva;
      }
    }
  }

  // 2. Facturas Emitidas vs Notas Crédito Emitidas (Devoluciones en ventas)
  const todosEmitidos = useMemo(
    () => rows.filter((r) => r.grupo === "Emitido" && r.estado !== "no_aplica" && r.totalDian > 0),
    [rows],
  );
  const facturasEmitidas = todosEmitidos.filter((r) => !isCreditNoteType(r.tipo));
  const ncEmitidas = todosEmitidos.filter((r) => isCreditNoteType(r.tipo));

  const ivaGeneradoBruto = facturasEmitidas.reduce((s, r) => s + (r.iva || 0), 0);
  const ivaDevolucionesVentas = ncEmitidas.reduce((s, r) => s + (r.iva || 0), 0);
  const totalIvaEmitidas = Math.max(0, ivaGeneradoBruto - ivaDevolucionesVentas);
  const totalBaseEmitidas = Math.max(
    0,
    facturasEmitidas.reduce((s, r) => s + Math.max(0, r.totalDian - (r.iva || 0)), 0) -
      ncEmitidas.reduce((s, r) => s + Math.max(0, r.totalDian - (r.iva || 0)), 0),
  );

  // 3. Diagnóstico Art. 771-2 E.T. y Eventos RADIAN Reales (030–034)
  const pendientesContado = recibidasPendientes.filter((r) => isContado(r) || r.radianStatus === "exento_contado");
  const pendientesCreditoConAcuse = recibidasPendientes.filter(
    (r) => !isContado(r) && r.radianStatus === "aceptada",
  );
  const pendientesCreditoSinAcuse = recibidasPendientes.filter(
    (r) => !isContado(r) && r.radianStatus !== "aceptada" && r.radianStatus !== "exento_contado",
  );
  const reclamadasRadian = todosRecibidos.filter((r) => r.radianStatus === "reclamada");

  const montoPendienteContado = pendientesContado.reduce((s, r) => s + r.totalDian, 0);
  const montoCreditoConAcuse = pendientesCreditoConAcuse.reduce((s, r) => s + r.totalDian, 0);
  const montoRiesgoRadian = pendientesCreditoSinAcuse.reduce((s, r) => s + r.totalDian, 0);

  // 4. Cruce Real contra Auxiliar Contable (Cuentas 2408, 2365, 2367, 2368)
  const taxLedgerAudit = useMemo(() => {
    let ivaDescontable2408Libros = 0;
    let ivaGenerado2408Libros = 0;
    let reteIva2367Libros = 0;
    let reteIca2368Libros = 0;

    const reteFuenteConcepts: Record<string, { label: string; valor: number; docs: number }> = {
      salarios: { label: "Salarios y Pagos Laborales (236505)", valor: 0, docs: 0 },
      honorarios: { label: "Honorarios y Comisiones (236515 / 236520)", valor: 0, docs: 0 },
      servicios: { label: "Servicios Generales y Transporte (236525)", valor: 0, docs: 0 },
      arrendamientos: { label: "Arrendamientos Muebles/Inmuebles (236530)", valor: 0, docs: 0 },
      compras: { label: "Compras y Suministros (236540)", valor: 0, docs: 0 },
      otros: { label: "Otras Retenciones / Autorretenciones (2365xx)", valor: 0, docs: 0 },
    };

    for (const m of movLines) {
      const cta = (m.cuenta || "").trim();
      const desc = `${m.cuentaNombre || ""} ${m.descripcion || ""}`.toLowerCase();
      if (cta.startsWith("2408")) {
        // En compras el IVA descontable va al Débito; en ventas el IVA generado va al Crédito
        if (m.debito > 0 && !/generado|venta/i.test(desc)) {
          ivaDescontable2408Libros += m.debito;
        }
        if (m.credito > 0 && (/generado|venta/i.test(desc) || !/descontable|compra/i.test(desc))) {
          ivaGenerado2408Libros += m.credito;
        }
      } else if (cta.startsWith("2367")) {
        reteIva2367Libros += Math.max(0, m.credito - m.debito);
      } else if (cta.startsWith("2368")) {
        reteIca2368Libros += Math.max(0, m.credito - m.debito);
      } else if (cta.startsWith("2365")) {
        const netRet = Math.max(0, m.credito - m.debito);
        if (netRet <= 0) continue;
        if (cta.startsWith("236505") || /salario|laboral|sueldo/i.test(desc)) {
          reteFuenteConcepts.salarios.valor += netRet;
          reteFuenteConcepts.salarios.docs++;
        } else if (cta.startsWith("236515") || cta.startsWith("236520") || /honorario|comisi/i.test(desc)) {
          reteFuenteConcepts.honorarios.valor += netRet;
          reteFuenteConcepts.honorarios.docs++;
        } else if (cta.startsWith("236525") || /servicio|transporte|flete/i.test(desc)) {
          reteFuenteConcepts.servicios.valor += netRet;
          reteFuenteConcepts.servicios.docs++;
        } else if (cta.startsWith("236530") || /arrendamiento|alquiler/i.test(desc)) {
          reteFuenteConcepts.arrendamientos.valor += netRet;
          reteFuenteConcepts.arrendamientos.docs++;
        } else if (cta.startsWith("236540") || /compra/i.test(desc)) {
          reteFuenteConcepts.compras.valor += netRet;
          reteFuenteConcepts.compras.docs++;
        } else {
          reteFuenteConcepts.otros.valor += netRet;
          reteFuenteConcepts.otros.docs++;
        }
      }
    }

    const totalReteFuente2365 = Object.values(reteFuenteConcepts).reduce((s, c) => s + c.valor, 0);

    return {
      hasLedgerData: movLines.length > 0,
      ivaDescontable2408Libros,
      ivaGenerado2408Libros,
      reteIva2367Libros,
      reteIca2368Libros,
      reteFuenteConcepts,
      totalReteFuente2365,
    };
  }, [movLines]);

  // 5. Pre-validador de Terceros y Exógena (Módulo 11 DIAN)
  const nitIssues = useMemo(() => auditarTercerosExogena(movLines), [movLines]);

  const baseGravadaTotal = Math.max(0, baseGravada19 + baseGravada5 - totalBaseDevolucionesCompras);
  const estReteFuenteCompras =
    taxLedgerAudit.totalReteFuente2365 > 0
      ? taxLedgerAudit.totalReteFuente2365
      : baseGravadaTotal * 0.025;

  if (!open) return null;

  function exportBorradorTributarioExcel() {
    const wb = XLSX.utils.book_new();
    const sheetData = [
      ["SIMULADOR Y AUDITORÍA DE IMPUESTOS DIAN (FORMULARIO 300 IVA / FORMULARIO 350 RETEFUENTE)"],
      ["Empresa:", company.nombre || "Empresa Auditada", "NIT:", company.nit || "S/N"],
      ["Período:", periodLabel || "Actual", "Fecha de emisión:", new Date().toLocaleDateString("es-CO")],
      [],
      ["1. BORRADOR FORMULARIO 300 (DECLARACIÓN DE IVA)", "BASE GRAVABLE (COP)", "IVA (COP)"],
      ["Compras nacionales gravadas a tarifa del 5%", Math.round(baseGravada5), Math.round(ivaGravado5)],
      ["Compras nacionales gravadas a tarifa general (19%)", Math.round(baseGravada19), Math.round(ivaGravado19)],
      ["Compras excluidas, exentas o con Impoconsumo (0% IVA)", Math.round(baseExcluida), 0],
      ["(-) Menos: Devoluciones en compras (Notas Crédito recibidas)", Math.round(totalBaseDevolucionesCompras), Math.round(totalIvaDevolucionesCompras)],
      ["TOTAL COMPRAS NETAS Y DESCONTABLE DIAN", Math.round(totalBaseNetaRecibidas), Math.round(totalIvaNetoRecibidas)],
      ["Ingresos netos por ventas emitidas en DIAN (menos Notas Crédito)", Math.round(totalBaseEmitidas), Math.round(totalIvaEmitidas)],
      [],
      ["2. CRUCE CUENTA 2408 EN LIBROS VS. DIAN", "REGISTROS", "VALOR IVA (COP)"],
      ["IVA Descontable soportado en facturas conciliadas", recibidasCausadas.length, Math.round(ivaSoportadoLibros)],
      ["IVA Descontable contabilizado en cuenta 2408 (Auxiliar)", movLines.length, Math.round(taxLedgerAudit.ivaDescontable2408Libros)],
      ["IVA por recuperar en facturas pendientes de causar", recibidasPendientes.length, Math.round(ivaEnRiesgoPendiente)],
      [],
      ["3. CONTROL NORMATIVO ART. 771-2 E.T. Y EVENTOS RADIAN REALES", "FACTURAS", "MONTO TOTAL (COP)"],
      ["Facturas de Contado pendientes (Exentas de eventos RADIAN)", pendientesContado.length, Math.round(montoPendienteContado)],
      ["Facturas a Crédito con eventos RADIAN verificados", pendientesCreditoConAcuse.length, Math.round(montoCreditoConAcuse)],
      ["Facturas a Crédito sin eventos RADIAN detectados (En riesgo)", pendientesCreditoSinAcuse.length, Math.round(montoRiesgoRadian)],
      ["Facturas con Reclamo formal 031 en RADIAN", reclamadasRadian.length, Math.round(reclamadasRadian.reduce((s, r) => s + r.totalDian, 0))],
      [],
      ["4. RETENCIONES CONTABILIZADAS EN LIBROS (FORMULARIO 350 - PUC 2365/2367/2368)", "DOCUMENTOS", "VALOR RETENIDO (COP)"],
      ...Object.values(taxLedgerAudit.reteFuenteConcepts).map((c) => [c.label, c.docs, Math.round(c.valor)]),
      ["TOTAL RETENCIÓN EN LA FUENTE (2365)", "", Math.round(taxLedgerAudit.totalReteFuente2365)],
      ["Retención de IVA practicada (2367)", "", Math.round(taxLedgerAudit.reteIva2367Libros)],
      ["Retención de ICA practicada (2368)", "", Math.round(taxLedgerAudit.reteIca2368Libros)],
    ];

    const ws = XLSX.utils.aoa_to_sheet(sheetData);
    ws["!cols"] = [{ wch: 64 }, { wch: 22 }, { wch: 24 }];
    XLSX.utils.book_append_sheet(wb, ws, "Borrador_F300_F350");

    if (nitIssues.length > 0) {
      const wsNits = XLSX.utils.json_to_sheet(
        nitIssues.map((it) => ({
          "NIT en Libros": it.nitOriginal,
          "Dígito Esperado (Mód. 11)": it.dvEsperado ?? "N/A",
          "Tercero en Libros": it.nombreEnLibros,
          "Hallazgo Exógena": it.detalle,
          "Comprobantes": it.comprobantesEjemplo.join(", "),
        })),
      );
      wsNits["!cols"] = [{ wch: 18 }, { wch: 22 }, { wch: 36 }, { wch: 56 }, { wch: 24 }];
      XLSX.utils.book_append_sheet(wb, wsNits, "Prevalidador_Exogena_NIT");
    }

    const cleanNit = (company.nit || "EMP").replace(/\D/g, "");
    XLSX.writeFile(wb, `Borrador_Tributario_DIAN_F300_F350_${cleanNit}.xlsx`);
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
              <Percent className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-ink">
                Auditoría Tributaria · F300 (IVA), F350 (Retenciones) & Pre-Exógena
              </h2>
              <p className="text-xs text-ink-muted">
                {company.nombre} (NIT: {company.nit}) · {periodLabel || "Período actual"} · Control Art. 771-2 E.T.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={exportBorradorTributarioExcel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-3 py-2 text-xs font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer shadow-2xs"
            >
              <FileSpreadsheet className="size-4 text-ok" />
              <span className="hidden sm:inline">Exportar Excel</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-3 py-2 text-xs font-semibold text-ink hover:border-line-strong transition cursor-pointer shadow-2xs"
            >
              <Printer className="size-4" />
              <span className="hidden sm:inline">Imprimir</span>
            </button>
            <button
              type="button"
              onClick={() => setIsMaximized((prev) => !prev)}
              className="rounded-lg p-2 text-ink-muted hover:bg-bg-subtle hover:text-ink transition cursor-pointer"
              title={isMaximized ? "Restaurar tamaño normal" : "Maximizar a pantalla completa"}
            >
              {isMaximized ? <Minimize2 className="size-4.5" /> : <Maximize2 className="size-4.5" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-2 text-ink-muted hover:bg-bg-subtle hover:text-ink transition cursor-pointer"
              title="Cerrar"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Sub-navegación interna */}
        <div className="no-print flex flex-wrap items-center gap-1.5 border-b border-line bg-bg-subtle/50 px-6 py-2.5 text-xs">
          <button
            type="button"
            onClick={() => setActiveSection("f300_f350")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-bold transition cursor-pointer",
              activeSection === "f300_f350"
                ? "bg-teal text-white shadow-2xs"
                : "text-ink-muted hover:bg-bg-surface hover:text-ink",
            )}
          >
            <Receipt className="size-3.5" />
            <span>Formulario 300 & RADIAN</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSection("cruce_libros")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-bold transition cursor-pointer",
              activeSection === "cruce_libros"
                ? "bg-teal text-white shadow-2xs"
                : "text-ink-muted hover:bg-bg-surface hover:text-ink",
            )}
          >
            <Scale className="size-3.5" />
            <span>Cruce Cuentas 2408 / 2365 (F350)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSection("exogena_nits")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-bold transition cursor-pointer",
              activeSection === "exogena_nits"
                ? "bg-teal text-white shadow-2xs"
                : "text-ink-muted hover:bg-bg-surface hover:text-ink",
            )}
          >
            <Users className="size-3.5" />
            <span>Pre-Validador NITs Exógena</span>
            {nitIssues.length > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-black text-white">
                {nitIssues.length}
              </span>
            )}
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 [scrollbar-width:thin]">
          {/* Top KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                  <ArrowDownLeft className="h-4 w-4" /> IVA Neto Compras DIAN
                </span>
                <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  {facturasRecibidas.length} fact{ncRecibidas.length ? ` - ${ncRecibidas.length} NC` : ""}
                </span>
              </div>
              <p className="mt-2 font-mono text-2xl font-black text-ink">
                {formatMoney(totalIvaNetoRecibidas)}
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                Descontando {formatMoney(totalIvaDevolucionesCompras)} por Notas Crédito.
              </p>
            </div>

            <div className="rounded-xl border border-teal/30 bg-teal-soft/20 p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-teal">
                  <CheckCircle2 className="h-4 w-4" /> IVA Soportado Libros
                </span>
                <span className="rounded bg-teal/20 px-2 py-0.5 text-[11px] font-bold text-teal">
                  {recibidasCausadas.length} causadas
                </span>
              </div>
              <p className="mt-2 font-mono text-2xl font-black text-teal">
                {formatMoney(ivaSoportadoLibros)}
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                Cuenta 2408 auxiliar: {formatMoney(taxLedgerAudit.ivaDescontable2408Libros)}.
              </p>
            </div>

            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="h-4 w-4" /> IVA por Recuperar
                </span>
                <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                  {recibidasPendientes.length} en cola
                </span>
              </div>
              <p className="mt-2 font-mono text-2xl font-black text-amber-700 dark:text-amber-400">
                {formatMoney(ivaEnRiesgoPendiente)}
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                IVA en facturas DIAN pendientes de registrar en el ERP.
              </p>
            </div>

            <div className="rounded-xl border border-blue-500/30 bg-blue-500/5 p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                  <ArrowUpRight className="h-4 w-4" /> IVA Neto Ventas
                </span>
                <span className="rounded bg-blue-500/20 px-2 py-0.5 text-[11px] font-bold text-blue-700 dark:text-blue-300">
                  {facturasEmitidas.length} fact{ncEmitidas.length ? ` - ${ncEmitidas.length} NC` : ""}
                </span>
              </div>
              <p className="mt-2 font-mono text-2xl font-black text-ink">
                {formatMoney(totalIvaEmitidas)}
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                Base neta emitida: {formatMoney(totalBaseEmitidas)}.
              </p>
            </div>
          </div>

          {activeSection === "f300_f350" && (
            <>
              <div className="rounded-xl border border-line bg-bg-elevated p-5">
                <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
                  <div className="flex items-center gap-2">
                    <Receipt className="h-4 w-4 text-teal" />
                    <h3 className="text-sm font-bold uppercase tracking-wider text-ink">
                      Borrador Depurado · Formulario 300 (IVA con Devoluciones NC)
                    </h3>
                  </div>
                  <span className="text-xs font-mono text-ink-muted">Cifras en Pesos (COP)</span>
                </div>

                <div className="mt-4 divide-y divide-line text-sm">
                  <div className="flex justify-between py-2.5">
                    <span className="text-ink-muted">
                      Compras nacionales de bienes y servicios gravados a tarifa del 5%
                    </span>
                    <span className="font-mono font-semibold text-ink">{formatMoney(baseGravada5)}</span>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <span className="text-ink-muted">
                      Compras nacionales de bienes y servicios gravados a tarifa general (19%)
                    </span>
                    <span className="font-mono font-semibold text-ink">{formatMoney(baseGravada19)}</span>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <span className="text-ink-muted">
                      Compras excluidas, exentas o no gravadas con IVA (0%)
                    </span>
                    <span className="font-mono font-semibold text-ink">{formatMoney(baseExcluida)}</span>
                  </div>
                  {totalIncCompras > 0 && (
                    <div className="flex justify-between py-2.5">
                      <span className="text-ink-muted">
                        Impuesto Nacional al Consumo (INC 8% — mayor valor del costo Art. 512-1 E.T.)
                      </span>
                      <span className="font-mono font-semibold text-ink">{formatMoney(totalIncCompras)}</span>
                    </div>
                  )}
                  {ncRecibidas.length > 0 && (
                    <div className="flex justify-between py-2.5 text-rose-600 dark:text-rose-400">
                      <span>
                        (-) Menos: Devoluciones y anulaciones en compras ({ncRecibidas.length} Notas Crédito)
                      </span>
                      <span className="font-mono font-semibold">
                        -{formatMoney(totalBaseDevolucionesCompras)} (IVA: -{formatMoney(totalIvaDevolucionesCompras)})
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between py-2.5 bg-bg-subtle/40 px-2 rounded">
                    <span className="font-bold text-ink">
                      Total Compras y Adquisiciones Netas del Período
                    </span>
                    <span className="font-mono font-black text-ink">
                      {formatMoney(totalFacturadoNetoDian)}
                    </span>
                  </div>
                  <div className="flex justify-between py-3 bg-teal-soft/30 px-3 rounded-lg font-bold border border-teal/30 mt-2">
                    <span className="text-teal">
                      TOTAL IMPUESTO DESCONTABLE NETO EN DIAN (19% + 5% - NC)
                    </span>
                    <span className="font-mono text-base text-teal">
                      {formatMoney(totalIvaNetoRecibidas)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-line bg-bg-elevated p-5">
                  <div className="flex items-center gap-2 border-b border-line pb-3">
                    <ShieldCheck className="h-4 w-4 text-teal" />
                    <h3 className="text-sm font-bold uppercase tracking-wider text-ink">
                      Semáforo Art. 771-2 E.T. & Eventos RADIAN (030–034)
                    </h3>
                  </div>
                  <div className="mt-3 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                      <div>
                        <p className="font-bold text-emerald-800 dark:text-emerald-300">
                          Contado Exentas + Crédito con Acuse ({pendientesContado.length + pendientesCreditoConAcuse.length})
                        </p>
                        <p className="text-ink-muted mt-0.5">
                          Cumplen requisitos fiscales. Deducibles al causar en libros.
                        </p>
                      </div>
                      <span className="font-mono text-sm font-black text-emerald-700 dark:text-emerald-400">
                        {formatMoney(montoPendienteContado + montoCreditoConAcuse)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
                      <div>
                        <p className="font-bold text-rose-800 dark:text-rose-300">
                          Facturas a Crédito sin Acuses Completos ({pendientesCreditoSinAcuse.length})
                        </p>
                        <p className="text-ink-muted mt-0.5">
                          Requieren los eventos 030 / 032 en DIAN para deducibilidad en Renta e IVA.
                        </p>
                      </div>
                      <span className="font-mono text-sm font-black text-rose-700 dark:text-rose-400">
                        {formatMoney(montoRiesgoRadian)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-line bg-bg-elevated p-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 border-b border-line pb-3">
                      <FileText className="h-4 w-4 text-amber-500" />
                      <h3 className="text-sm font-bold uppercase tracking-wider text-ink">
                        Resumen Formulario 350 (Retención en la Fuente)
                      </h3>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 text-sm">
                      <div className="rounded-lg border border-line bg-bg-surface p-3">
                        <p className="text-xs text-ink-muted">Base Gravable Neta:</p>
                        <p className="mt-1 font-mono text-lg font-bold text-ink">{formatMoney(baseGravadaTotal)}</p>
                      </div>
                      <div className="rounded-lg border border-line bg-bg-surface p-3">
                        <p className="text-xs text-ink-muted">
                          {taxLedgerAudit.totalReteFuente2365 > 0
                            ? "ReteFuente Real en Cuenta 2365:"
                            : "ReteFuente Estimada (Ref. 2.5%):"}
                        </p>
                        <p className="mt-1 font-mono text-lg font-bold text-amber-600 dark:text-amber-400">
                          {formatMoney(estReteFuenteCompras)}
                        </p>
                      </div>
                    </div>
                  </div>

                  <p className="mt-3 text-[11px] text-ink-muted leading-relaxed">
                    Abre la pestaña superior <strong>Cruce Cuentas 2408 / 2365 (F350)</strong> para ver el desglose exacto por concepto contable practicado en tu libro auxiliar.
                  </p>
                </div>
              </div>
            </>
          )}

          {activeSection === "cruce_libros" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="rounded-xl border border-line bg-bg-elevated p-5 space-y-3">
                <h3 className="text-sm font-bold uppercase tracking-wider text-ink border-b border-line pb-2.5">
                  Auditoría Cuenta 2408 (IVA Libros vs. DIAN)
                </h3>
                <div className="divide-y divide-line text-xs">
                  <div className="flex justify-between py-2.5">
                    <span className="text-ink-muted">IVA Neto Descontable según DIAN</span>
                    <span className="font-mono font-bold text-ink">{formatMoney(totalIvaNetoRecibidas)}</span>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <span className="text-ink-muted">IVA Descontable en Cuenta 2408 (Auxiliar)</span>
                    <span className="font-mono font-bold text-teal">
                      {formatMoney(taxLedgerAudit.ivaDescontable2408Libros)}
                    </span>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <span className="font-bold text-ink">Diferencia (DIAN vs. Cuenta 2408)</span>
                    <span className="font-mono font-black text-amber-600 dark:text-amber-400">
                      {formatMoney(totalIvaNetoRecibidas - taxLedgerAudit.ivaDescontable2408Libros)}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-ink-muted">
                  Si el IVA en cuenta 2408 es mayor que el IVA en DIAN, revisa si se descontó IVA sobre gastos sin factura electrónica. Si es menor, puede haber facturas pendientes o IVA llevado como mayor valor del gasto.
                </p>
              </div>

              <div className="rounded-xl border border-line bg-bg-elevated p-5 space-y-3">
                <h3 className="text-sm font-bold uppercase tracking-wider text-ink border-b border-line pb-2.5">
                  Retenciones Practicadas en Auxiliar (PUC 2365 / 2367 / 2368)
                </h3>
                <div className="divide-y divide-line text-xs">
                  {Object.values(taxLedgerAudit.reteFuenteConcepts).map((c) => (
                    <div key={c.label} className="flex justify-between py-2">
                      <span className="text-ink-muted">
                        {c.label} {c.docs > 0 ? `(${c.docs})` : ""}
                      </span>
                      <span className="font-mono font-semibold text-ink">{formatMoney(c.valor)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between py-2.5 font-bold text-teal">
                    <span>Total ReteFuente Cuenta 2365 (F350)</span>
                    <span className="font-mono">{formatMoney(taxLedgerAudit.totalReteFuente2365)}</span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-ink-muted">ReteIVA Practicado (Cuenta 2367)</span>
                    <span className="font-mono font-semibold text-ink">
                      {formatMoney(taxLedgerAudit.reteIva2367Libros)}
                    </span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-ink-muted">ReteICA Municipal (Cuenta 2368)</span>
                    <span className="font-mono font-semibold text-ink">
                      {formatMoney(taxLedgerAudit.reteIca2368Libros)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeSection === "exogena_nits" && (
            <div className="rounded-xl border border-line bg-bg-elevated p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
                <div>
                  <h3 className="text-sm font-bold uppercase tracking-wider text-ink">
                    Pre-Validador de Terceros y Módulo 11 DIAN (Información Exógena Art. 651 E.T.)
                  </h3>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Detecta NITs creados en el software contable con dígito de verificación erróneo o longitud atípica antes del reporte de Medios Magnéticos.
                  </p>
                </div>
              </div>

              {nitIssues.length === 0 ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-6 text-center text-xs">
                  <CheckCircle2 className="mx-auto size-8 text-emerald-600 mb-2" />
                  <p className="font-bold text-sm text-ink">
                    ¡Todos los NITs verificados cumplen validación Módulo 11!
                  </p>
                  <p className="text-ink-muted mt-1">
                    No se encontraron inconsistencias de dígito de verificación en los terceros del libro auxiliar cargado.
                  </p>
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-line text-xs">
                  {nitIssues.map((issue) => (
                    <div key={issue.nitOriginal} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                            {issue.nitOriginal}
                          </span>
                          <span className="font-bold text-ink">{issue.nombreEnLibros}</span>
                        </div>
                        <p className="text-ink-muted mt-0.5">{issue.detalle}</p>
                      </div>
                      {issue.dvEsperado !== null && (
                        <span className="shrink-0 rounded-lg bg-teal-soft px-2.5 py-1 font-mono text-[11px] font-bold text-teal">
                          Corregir a: {issue.nitBase}-{issue.dvEsperado}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="no-print flex items-center justify-between border-t border-line px-6 py-3.5 bg-bg-elevated">
          <span className="text-xs text-ink-muted">
            Calculado sobre {facturasRecibidas.length} facturas recibidas, {ncRecibidas.length} NC recibidas y {todosEmitidos.length} docs emitidos
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-teal px-5 py-2 text-sm font-semibold text-white shadow hover:bg-teal-deep transition cursor-pointer"
          >
            Cerrar Simulador Fiscal
          </button>
        </div>
      </div>
    </div>
  );
}
