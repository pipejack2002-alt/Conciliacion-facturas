import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { formatMoneyExact } from "@/lib/format";
import {
  conciliarBancos,
  extractLibroBancos,
  getAvailableBankAccounts,
  getBankExecutiveBreakdown,
  type BankExtractItem,
  type BankConciliacionResult,
  type DetectedBankAccount,
} from "@/lib/conciliar-bancos";
import { parseBankExtractFile, type ParsedBankExtractResult } from "@/lib/parse-bank-extract";
import { readWorkbook, parseMovSheet } from "@/lib/parse-excel";
import { useConciliacion } from "@/lib/store";
import type { MovLine } from "@/lib/types";
import confetti from "canvas-confetti";
import { exportConciliacionBancariaXlsx, exportAsientoAjusteBancario } from "@/lib/export-bancos-excel";
import { buildDemoConciliacionBancariaData } from "@/lib/demo-data";
import { ConciliacionUniversalBancosView } from "./conciliacion-universal-bancos";
import { BankHeaderBanner } from "./bancos/bank-header-banner";
import { BankUploadCards } from "./bancos/bank-upload-cards";
import { BankSummaryCards } from "./bancos/bank-summary-cards";
import { BankPendingMovements } from "./bancos/bank-pending-movements";
import { BankExecutiveCards } from "./bancos/bank-executive-cards";
import { BankTable } from "./bancos/bank-table";
import { ActaBancariaModal } from "./bancos/acta-bancaria-modal";
import {
  STORAGE_MODO_BANCO_KEY,
  getInitialModoVista,
} from "@/lib/tab-persistence";
import {
  getInitialBankSessionSync,
  loadStoredBankSession,
  saveStoredBankSession,
  clearStoredBankSession,
} from "@/lib/bank-cache";

export function ConciliacionBancariaView({ movLines }: { movLines: MovLine[] }) {
  // Selector de Modo: Homologados (Caja Social, Credicorp, Banistmo) vs Universal (Cualquier Banco)
  const [modoVista, setModoVistaState] = useState<"homologado" | "universal">(getInitialModoVista);

  const setModoVista = useCallback((m: "homologado" | "universal") => {
    setModoVistaState(m);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(STORAGE_MODO_BANCO_KEY, m);
        const url = new URL(window.location.href);
        url.searchParams.set("modo_banco", m);
        window.history.replaceState(null, "", url.toString());
      } catch {
        // Silently ignore
      }
    }
  }, []);

  // Sesión inicial recuperada síncronamente (evita parpadeo o pérdida en F5)
  const initialBankSession = useMemo(() => getInitialBankSessionSync(), []);

  // Control de modo demo vs plantilla en blanco
  const [isDemoMode, setIsDemoMode] = useState<boolean>(() => initialBankSession?.isDemoMode ?? false);

  // Estado de extracto bancario cargado
  const [extractoMeta, setExtractoMeta] = useState<ParsedBankExtractResult | null>(() => initialBankSession?.extractoMeta ?? null);
  const [extractoItems, setExtractoItems] = useState<BankExtractItem[]>(() => initialBankSession?.extractoItems ?? []);
  const [selectedSubAccount, setSelectedSubAccount] = useState<string>(() => initialBankSession?.selectedSubAccount ?? "default");
  const [extractoFileName, setExtractoFileName] = useState<string>(() => initialBankSession?.extractoFileName ?? "");
  const [isExtractoLoading, setIsExtractoLoading] = useState<boolean>(false);

  // Estado de libros contables
  const [customMovLines, setCustomMovLines] = useState<MovLine[] | null>(() => initialBankSession?.customMovLines ?? null);
  const [customMovFileName, setCustomMovFileName] = useState<string>(() => initialBankSession?.customMovFileName ?? "");
  const [isMovLoading, setIsMovLoading] = useState<boolean>(false);
  const [isMovimientosVaciados, setIsMovimientosVaciados] = useState<boolean>(false);
  const [universalClearTrigger, setUniversalClearTrigger] = useState<number>(0);
  const [hasUniversalData, setHasUniversalData] = useState<boolean>(false);

  // Saldos iniciales
  const [saldoInicialExtracto, setSaldoInicialExtracto] = useState<number>(() => initialBankSession?.saldoInicialExtracto ?? 0);
  const [saldoInicialLibros, setSaldoInicialLibros] = useState<number>(() => initialBankSession?.saldoInicialLibros ?? 0);
  const [saldoLibrosIndependiente, setSaldoLibrosIndependiente] = useState<boolean>(() =>
    Boolean(
      initialBankSession &&
      Math.abs((initialBankSession.saldoInicialLibros ?? 0) - (initialBankSession.saldoInicialExtracto ?? 0)) > 0.01,
    ),
  );
  const [saldoInputStr, setSaldoInputStr] = useState<string>(() =>
    formatMoneyExact(initialBankSession?.saldoInicialExtracto ?? 0).replace("$", "").trim()
  );
  const [saldoLibrosInputStr, setSaldoLibrosInputStr] = useState<string>(() =>
    formatMoneyExact(initialBankSession?.saldoInicialLibros ?? initialBankSession?.saldoInicialExtracto ?? 0)
      .replace("$", "")
      .trim()
  );

  // Filtros de tabla
  const [tabFilter, setTabFilter] = useState<"todas" | "conciliado" | "banco_pend" | "transito">(
    () => initialBankSession?.tabFilter ?? "todas"
  );

  // Modal de Acta Oficial de Conciliación Bancaria
  const [actaModalOpen, setActaModalOpen] = useState<boolean>(false);

  const fileInputExtractoRef = useRef<HTMLInputElement>(null);
  const fileInputMovRef = useRef<HTMLInputElement>(null);
  const hasTriggeredConfettiRef = useRef<boolean>(false);
  const isVaciarRef = useRef<boolean>(false);
  const autoSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Cuenta contable seleccionada para la conciliación
  const [cuentaSeleccionada, setCuentaSeleccionada] = useState<string>(
    () => initialBankSession?.cuentaSeleccionada ?? "todas"
  );
  const lastAutoDetectedKeyRef = useRef<string>("");

  const handleVaciarBancos = useCallback(() => {
    isVaciarRef.current = true;
    if (autoSaveTimeoutRef.current) {
      clearTimeout(autoSaveTimeoutRef.current);
      autoSaveTimeoutRef.current = null;
    }
    void clearStoredBankSession();
    setIsDemoMode(false);
    setExtractoItems([]);
    setExtractoMeta(null);
    setExtractoFileName("");
    setCustomMovLines([]);
    setIsMovimientosVaciados(true);
    setCustomMovFileName("");
    setSaldoInicialExtracto(0);
    setSaldoInicialLibros(0);
    setSaldoLibrosIndependiente(false);
    setSaldoInputStr("0,00");
    setSaldoLibrosInputStr("0,00");
    setCuentaSeleccionada("todas");
    hasTriggeredConfettiRef.current = false;
    lastAutoDetectedKeyRef.current = "";

    // Resetear valores en el DOM de los inputs tipo file para permitir re-selección inmediata del mismo archivo
    if (fileInputExtractoRef.current) {
      fileInputExtractoRef.current.value = "";
    }
    if (fileInputMovRef.current) {
      fileInputMovRef.current.value = "";
    }
  }, []);

  const handleReactivarSesionMov = useCallback(() => {
    setIsMovimientosVaciados(false);
    setCustomMovLines(null);
    setCustomMovFileName("");
  }, []);

  const handleCargarDemo = useCallback(() => {
    const demo = buildDemoConciliacionBancariaData();
    const totalDebitos = demo.extracto.reduce((s, r) => s + r.debito, 0);
    const totalCreditos = demo.extracto.reduce((s, r) => s + r.credito, 0);
    setIsMovimientosVaciados(false);
    setIsDemoMode(true);
    setExtractoItems(demo.extracto);
    setExtractoMeta({
      bancoId: "bancolombia",
      bancoNombre: demo.bancoNombre,
      numeroCuenta: demo.numeroCuenta,
      periodo: demo.periodo,
      saldoInicial: demo.saldoInicialExtracto,
      saldoFinal: demo.saldoFinalExtracto,
      totalDebitos,
      totalCreditos,
      items: demo.extracto,
    });
    setExtractoFileName(demo.extractFileName);
    setCustomMovLines(demo.libros);
    setCustomMovFileName("Auxiliar_Bancos_Marzo2026_Demo.xlsx");
    setCuentaSeleccionada(demo.cuentaContable);
    setSaldoInicialExtracto(demo.saldoInicialExtracto);
    setSaldoInicialLibros(demo.saldoInicialLibros);
    setSaldoInputStr(formatMoneyExact(demo.saldoInicialExtracto).replace("$", "").trim());
  }, []);

  // Hidratar datos de banco desde IndexedDB si la sesión en IndexedDB contiene datos más completos
  useEffect(() => {
    let active = true;
    void loadStoredBankSession().then((stored) => {
      if (!active || !stored) return;
      if (stored.customMovLines && stored.customMovLines.length > 0) {
        setCustomMovLines((prev) => (!prev || stored.customMovLines!.length > prev.length ? stored.customMovLines : prev));
      }
      if (stored.extractoItems && stored.extractoItems.length > 0) {
        setExtractoItems((prev) => (prev.length === 0 ? stored.extractoItems : prev));
      }
      if (stored.extractoMeta) {
        setExtractoMeta((prev) => prev || stored.extractoMeta);
      }
      if (stored.extractoFileName) {
        setExtractoFileName((prev) => prev || stored.extractoFileName);
      }
      if (stored.customMovFileName) {
        setCustomMovFileName((prev) => prev || stored.customMovFileName);
      }
      if (stored.extractoMeta?.saldoInicial !== undefined && stored.extractoMeta.saldoInicial > 0) {
        setSaldoInicialExtracto((prev) => (prev === 0 || prev === 20 ? stored.extractoMeta!.saldoInicial : prev));
        setSaldoInicialLibros((prev) => (prev === 0 || prev === 20 ? stored.extractoMeta!.saldoInicial : prev));
      } else if (stored.saldoInicialExtracto !== undefined && stored.saldoInicialExtracto !== 0) {
        setSaldoInicialExtracto((prev) => (prev === 0 ? stored.saldoInicialExtracto : prev));
        setSaldoInicialLibros((prev) => (prev === 0 ? stored.saldoInicialLibros : prev));
      }
      if (stored.cuentaSeleccionada && stored.cuentaSeleccionada !== "todas") {
        setCuentaSeleccionada((prev) => (prev === "todas" ? stored.cuentaSeleccionada : prev));
      }
      if (stored.isDemoMode !== undefined) {
        setIsDemoMode((prev) => prev || stored.isDemoMode);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Auto-guardado debounced de sesión bancaria
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    if (isVaciarRef.current) {
      isVaciarRef.current = false;
      return;
    }

    if (
      extractoItems.length > 0 ||
      (customMovLines && customMovLines.length > 0) ||
      isDemoMode ||
      extractoFileName ||
      customMovFileName
    ) {
      if (autoSaveTimeoutRef.current) {
        clearTimeout(autoSaveTimeoutRef.current);
      }
      autoSaveTimeoutRef.current = setTimeout(() => {
        void saveStoredBankSession({
          extractoItems,
          extractoMeta,
          extractoFileName,
          selectedSubAccount,
          customMovLines,
          customMovFileName,
          saldoInicialExtracto,
          saldoInicialLibros,
          cuentaSeleccionada,
          isDemoMode,
          tabFilter,
        });
      }, 350);
      return () => {
        if (autoSaveTimeoutRef.current) {
          clearTimeout(autoSaveTimeoutRef.current);
        }
      };
    }
  }, [
    extractoItems,
    extractoMeta,
    extractoFileName,
    selectedSubAccount,
    customMovLines,
    customMovFileName,
    saldoInicialExtracto,
    saldoInicialLibros,
    cuentaSeleccionada,
    isDemoMode,
    tabFilter,
  ]);

  // Movimientos contables efectivos: si se vació explícitamente, retorna arreglo vacío
  const effectiveMovLines = useMemo(() => {
    if (isMovimientosVaciados) return [];
    if (customMovLines && customMovLines.length > 0) return customMovLines;
    if (customMovLines && customMovLines.length === 0) return [];
    if (movLines && movLines.length > 0) return movLines;
    return [];
  }, [isMovimientosVaciados, customMovLines, movLines]);

  // Cuentas de tesorería y bancos detectadas en libros
  const availableAccounts: DetectedBankAccount[] = useMemo(() => {
    return getAvailableBankAccounts(effectiveMovLines);
  }, [effectiveMovLines]);

  useEffect(() => {
    setSaldoInputStr(formatMoneyExact(saldoInicialExtracto).replace("$", "").trim());
  }, [saldoInicialExtracto]);

  useEffect(() => {
    setSaldoLibrosInputStr(formatMoneyExact(saldoInicialLibros).replace("$", "").trim());
  }, [saldoInicialLibros]);

  const parseMoneyInput = (val: string): number => {
    const clean = val.replace(/\$/g, "").replace(/\s/g, "").trim();
    const isNeg = clean.startsWith("-");
    const absStr = isNeg ? clean.slice(1).trim() : clean;
    let num = 0;
    if (absStr.includes(",") && absStr.includes(".")) {
      num = parseFloat(absStr.replace(/\./g, "").replace(",", ".")) || 0;
    } else if (absStr.includes(",")) {
      num = parseFloat(absStr.replace(",", ".")) || 0;
    } else {
      num = parseFloat(absStr) || 0;
    }
    return isNeg ? -num : num;
  };

  const handleSaldoChange = useCallback(
    (val: string) => {
      setSaldoInputStr(val);
      const num = parseMoneyInput(val);
      setSaldoInicialExtracto(num);
      if (!saldoLibrosIndependiente) {
        setSaldoInicialLibros(num);
      }
    },
    [saldoLibrosIndependiente],
  );

  const handleSaldoBlur = useCallback(() => {
    setSaldoInputStr(formatMoneyExact(saldoInicialExtracto).replace("$", "").trim());
  }, [saldoInicialExtracto]);

  const handleSaldoLibrosChange = useCallback((val: string) => {
    setSaldoLibrosInputStr(val);
    setSaldoLibrosIndependiente(true);
    setSaldoInicialLibros(parseMoneyInput(val));
  }, []);

  const handleSaldoLibrosBlur = useCallback(() => {
    setSaldoLibrosInputStr(formatMoneyExact(saldoInicialLibros).replace("$", "").trim());
  }, [saldoInicialLibros]);

  // Auto-seleccionar cuenta contable inteligente SOLO cuando se carga un nuevo extracto
  useEffect(() => {
    if (!extractoMeta || availableAccounts.length === 0) return;

    const currentKey = `${extractoMeta.bancoId || ""}_${extractoMeta.numeroCuenta || ""}_${extractoMeta.periodo || ""}_${extractoMeta.items?.length || 0}`;
    if (lastAutoDetectedKeyRef.current === currentKey) return;
    lastAutoDetectedKeyRef.current = currentKey;

    // Si el usuario ya tiene una cuenta seleccionada que no es "todas", respetarla
    if (cuentaSeleccionada !== "todas") return;

    if (extractoMeta.bancoId === "banco_caja_social") {
      const matchBcsc = availableAccounts.find(
        (a) =>
          a.cuenta.startsWith("11100512") ||
          /bcsc|colmena|caja\s*social/i.test(a.cuentaNombre)
      );
      if (matchBcsc) {
        setCuentaSeleccionada(matchBcsc.cuenta);
        return;
      }
    }

    if (extractoMeta.bancoId === "credicorp") {
      const credAccounts = availableAccounts.filter(
        (a) =>
          a.cuenta.startsWith("12503511") ||
          a.cuenta.startsWith("12450541") ||
          a.cuenta.startsWith("1144") ||
          a.cuenta.startsWith("1125") ||
          /credicorp|correval|fonval|serfinco|fic\b|cartera\s*colectiva|fondo.*inversi/i.test(a.cuentaNombre)
      );
      if (credAccounts.length > 0) {
        if (selectedSubAccount === "alta_liquidez") {
          const matchAlta = credAccounts.find((a) => a.cuenta.startsWith("12503511"));
          setCuentaSeleccionada(matchAlta ? matchAlta.cuenta : credAccounts[0].cuenta);
        } else if (selectedSubAccount === "vista") {
          const matchVista = credAccounts.find((a) => a.cuenta.startsWith("12450541") || a.cuenta.startsWith("1144"));
          setCuentaSeleccionada(matchVista ? matchVista.cuenta : credAccounts[0].cuenta);
        } else if (credAccounts.length > 1) {
          setCuentaSeleccionada("credicorp_all");
        } else {
          setCuentaSeleccionada(credAccounts[0].cuenta);
        }
        return;
      }
    }

    if (extractoMeta.bancoId === "banistmo") {
      const matchBan = availableAccounts.find(
        (a) => /banistmo|panam[aá]/i.test(a.cuentaNombre)
      );
      if (matchBan) {
        setCuentaSeleccionada(matchBan.cuenta);
        return;
      }
    }

    const bankMatchers: Partial<Record<string, RegExp>> = {
      bancolombia: /bancolombia/i,
      davivienda: /davivienda/i,
      banco_bogota: /bogot[aá]/i,
      bbva: /\bbbva\b/i,
      occidente: /occidente/i,
      av_villas: /av\s*villas/i,
      colpatria: /colpatria|scotiabank/i,
      itau: /\bita[uú]\b/i,
      nequi: /\bnequi\b/i,
    };
    const rx = bankMatchers[extractoMeta.bancoId];
    if (rx) {
      const matchAccount = availableAccounts.find((a) => rx.test(a.cuentaNombre));
      if (matchAccount) {
        setCuentaSeleccionada(matchAccount.cuenta);
        return;
      }
    }

    if (availableAccounts.length === 1) {
      setCuentaSeleccionada(availableAccounts[0].cuenta);
    }
  }, [extractoMeta, availableAccounts, cuentaSeleccionada, selectedSubAccount]);

  // Actualizar items de extracto SOLO cuando cambia explícitamente la subcuenta seleccionada por el usuario
  const prevSubAccountRef = useRef<string>(selectedSubAccount);
  useEffect(() => {
    if (!extractoMeta) return;
    if (prevSubAccountRef.current === selectedSubAccount) return;
    prevSubAccountRef.current = selectedSubAccount;

    if (extractoMeta.cuentasDisponibles && extractoMeta.cuentasDisponibles.length > 0) {
      const chosen =
        extractoMeta.cuentasDisponibles.find((c) => c.id === selectedSubAccount) ||
        extractoMeta.cuentasDisponibles[0];

      setExtractoItems(chosen.items);
      if (chosen.saldoInicial !== undefined) {
        setSaldoInicialExtracto(chosen.saldoInicial);
        setSaldoInicialLibros(chosen.saldoInicial);
      }

      // Sincronizar cuenta contable automáticamente si es Credicorp
      if (extractoMeta.bancoId === "credicorp") {
        const credAccounts = availableAccounts.filter(
          (a) =>
            a.cuenta.startsWith("12503511") ||
            a.cuenta.startsWith("12450541") ||
            a.cuenta.startsWith("1144") ||
            a.cuenta.startsWith("1125") ||
            /credicorp|correval|fonval|serfinco|fic\b|cartera\s*colectiva|fondo.*inversi/i.test(a.cuentaNombre)
        );
        if (credAccounts.length === 1) {
          setCuentaSeleccionada(credAccounts[0].cuenta);
        } else if (credAccounts.length > 1) {
          if (chosen.id === "consolidado") {
            setCuentaSeleccionada("credicorp_all");
          } else if (chosen.id === "alta_liquidez") {
            const matchAlta = credAccounts.find((a) => a.cuenta.startsWith("12503511"));
            if (matchAlta) setCuentaSeleccionada(matchAlta.cuenta);
          } else if (chosen.id === "vista") {
            const matchVista = credAccounts.find((a) => a.cuenta.startsWith("12450541") || a.cuenta.startsWith("1144"));
            if (matchVista) setCuentaSeleccionada(matchVista.cuenta);
          }
        }
      }
    } else {
      setExtractoItems(extractoMeta.items);
      if (extractoMeta.saldoInicial !== undefined) {
        setSaldoInicialExtracto(extractoMeta.saldoInicial);
        setSaldoInicialLibros(extractoMeta.saldoInicial);
      }
    }
  }, [extractoMeta, selectedSubAccount, availableAccounts]);

  // Filtrar movimientos de libros por la cuenta seleccionada
  const librosBancos = useMemo(() => {
    return extractLibroBancos(
      effectiveMovLines,
      cuentaSeleccionada === "todas" ? undefined : cuentaSeleccionada
    );
  }, [effectiveMovLines, cuentaSeleccionada]);

  // Libros efectivos: si no hay libros en sesión, proveer demostración solo si isDemoMode está activo
  const librosEfectivos = useMemo(() => {
    if (librosBancos.length > 0) return librosBancos;
    if (!isDemoMode) return [];
    return [
      {
        cuenta: "11100501",
        cuentaNombre: "BANCOLOMBIA CORRIENTE",
        comprobante: "RC 001 4012",
        fecha: "2026-07-02",
        nit: "900555666",
        nombre: "CLIENTE COMERCIAL S.A.S.",
        descripcion: "ABONO TRANSFERENCIA CLIENTE FACT 4012",
        cruce: "TRANS-4012",
        debito: 12500000,
        credito: 0,
        observacion: "",
      },
      {
        cuenta: "11100501",
        cuentaNombre: "BANCOLOMBIA CORRIENTE",
        comprobante: "CE 002 8842",
        fecha: "2026-07-05",
        nit: "800111222",
        nombre: "PROVEEDOR INDUSTRIAL S.A.S.",
        descripcion: "PAGO PROVEEDOR SUMINISTROS TRANS-8842",
        cruce: "TRANS-8842",
        debito: 0,
        credito: 4500000,
        observacion: "",
      },
      {
        cuenta: "11100501",
        cuentaNombre: "BANCOLOMBIA CORRIENTE",
        comprobante: "CH 003 5510",
        fecha: "2026-07-20",
        nit: "900333222",
        nombre: "INMOBILIARIA DEL VALLE",
        descripcion: "PAGO ARRENDAMIENTO OFICINA CH-5510",
        cruce: "5510",
        debito: 0,
        credito: 3200000,
        observacion: "",
      },
      {
        cuenta: "11100501",
        cuentaNombre: "BANCOLOMBIA CORRIENTE",
        comprobante: "EG 001 9912",
        fecha: "2026-07-29",
        nit: "800333444",
        nombre: "PAPELERIA Y SUMINISTROS",
        descripcion: "CHEQUE 9912 GIRADO PENDIENTE COBRO",
        cruce: "9912",
        debito: 0,
        credito: 1450000,
        observacion: "",
      },
    ];
  }, [librosBancos, isDemoMode]);

  // Ejecución del motor de conciliación bancaria
  const concilResult: BankConciliacionResult = useMemo(() => {
    return conciliarBancos(
      extractoItems,
      librosEfectivos,
      saldoInicialExtracto,
      saldoInicialLibros
    );
  }, [extractoItems, librosEfectivos, saldoInicialExtracto, saldoInicialLibros]);

  // Desglose ejecutivo de conceptos bancarios (GMF 4x1000, Comisiones, Rendimientos, Lotes ACH)
  const executiveBreakdown = useMemo(() => {
    return getBankExecutiveBreakdown(concilResult.rows);
  }, [concilResult.rows]);

  // Conteos por estado para los tabs
  const tabCounts = useMemo(() => ({
    todas: concilResult.rows.length,
    conciliado: concilResult.summary.totalConciliados,
    banco_pend: concilResult.rows.filter(
      (r) => r.estado === "nota_debito_banco" || r.estado === "nota_credito_banco"
    ).length,
    transito: concilResult.rows.filter(
      (r) => r.estado === "partida_en_transito_libros"
    ).length,
  }), [concilResult.rows, concilResult.summary.totalConciliados]);

  // Manejador de carga de archivo de Extracto Bancario
  async function handleUploadExtracto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsExtractoLoading(true);
    setExtractoFileName(file.name);

    try {
      const parsed = await parseBankExtractFile(file);
      setExtractoMeta(parsed);
      setIsMovimientosVaciados(false);

      if (parsed.cuentasDisponibles && parsed.cuentasDisponibles.length > 0) {
        setSelectedSubAccount(parsed.cuentasDisponibles[0].id);
        setExtractoItems(parsed.cuentasDisponibles[0].items);
        if (parsed.cuentasDisponibles[0].saldoInicial !== undefined) {
          setSaldoInicialExtracto(parsed.cuentasDisponibles[0].saldoInicial);
          setSaldoInicialLibros(parsed.cuentasDisponibles[0].saldoInicial);
        }
      } else {
        setExtractoItems(parsed.items);
        if (parsed.saldoInicial !== undefined) {
          setSaldoInicialExtracto(parsed.saldoInicial);
          setSaldoInicialLibros(parsed.saldoInicial);
        }
      }
      setIsDemoMode(false);
    } catch (err: any) {
      console.error("Error al procesar extracto bancario:", err);
      useConciliacion.getState().flash(err.message || "Error al procesar el archivo del extracto bancario.");
    } finally {
      setIsExtractoLoading(false);
      if (fileInputExtractoRef.current) fileInputExtractoRef.current.value = "";
      if (e.target) e.target.value = "";
    }
  }

  // Manejador de carga de archivo de Movimiento Contable (Excel)
  async function handleUploadMov(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsMovLoading(true);
    setCustomMovFileName(file.name);

    try {
      const wb = await readWorkbook(file);
      const parsed = parseMovSheet(wb);

      if (parsed.length > 0) {
        setCustomMovLines(parsed);
        setIsMovimientosVaciados(false);
        setIsDemoMode(false);
      } else {
        useConciliacion.getState().flash("No se detectaron movimientos contables en el archivo Excel seleccionado.");
      }
    } catch (err: any) {
      console.error("Error al procesar libro contable:", err);
      useConciliacion.getState().flash("No se pudo leer el archivo Excel de movimientos contables.");
    } finally {
      setIsMovLoading(false);
      if (fileInputMovRef.current) fileInputMovRef.current.value = "";
      if (e.target) e.target.value = "";
    }
  }

  // Efecto visual de celebración cuando la conciliación cuadra al 100%
  useEffect(() => {
    if (
      concilResult.summary.cuadrado &&
      extractoItems.length > 0 &&
      librosEfectivos.length > 0 &&
      !hasTriggeredConfettiRef.current
    ) {
      hasTriggeredConfettiRef.current = true;
      try {
        confetti({
          particleCount: 55,
          spread: 65,
          origin: { y: 0.65 },
          colors: ["#0F766E", "#14B8A6", "#10B981", "#F59E0B"],
        });
      } catch {
        // Silently ignore if canvas not supported
      }
    } else if (!concilResult.summary.cuadrado) {
      hasTriggeredConfettiRef.current = false;
    }
  }, [concilResult.summary.cuadrado, extractoItems.length, librosEfectivos.length]);

  // Exportar Estado Oficial de Conciliación Bancaria a Excel Prémium
  const exportarConciliacionBancaria = useCallback(() => {
    exportConciliacionBancariaXlsx(
      concilResult,
      {
        bancoNombre: extractoMeta?.bancoNombre || (isDemoMode ? "Banco de Demostración" : "Entidad Bancaria"),
        numeroCuenta: extractoMeta?.numeroCuenta || "",
        periodo: extractoMeta?.periodo || "",
        cuentaContable: cuentaSeleccionada,
      },
      effectiveMovLines
    );
  }, [concilResult, extractoMeta, isDemoMode, cuentaSeleccionada, effectiveMovLines]);

  if (modoVista === "universal") {
    return (
      <div className="mx-auto w-full max-w-[1600px] space-y-6 px-4 py-2 sm:px-6 lg:px-8 animate-in fade-in duration-200">
        <BankHeaderBanner
          modoVista={modoVista}
          onSetModoVista={setModoVista}
          hasData={hasUniversalData}
          onVaciar={() => {
            handleVaciarBancos();
            setUniversalClearTrigger((c) => c + 1);
          }}
          isDemoMode={isDemoMode}
          canLoadDemo={false}
          onCargarDemo={handleCargarDemo}
          canExport={false}
          onExportarExcel={exportarConciliacionBancaria}
        />
        <ConciliacionUniversalBancosView
          movLines={effectiveMovLines}
          externalClearTrigger={universalClearTrigger}
          onVaciar={handleVaciarBancos}
          onHasDataChange={setHasUniversalData}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-6 px-4 py-2 sm:px-6 lg:px-8 animate-in fade-in duration-200">
      {/* 1. Header Banner & Modos */}
      <BankHeaderBanner
        modoVista={modoVista}
        onSetModoVista={setModoVista}
        hasData={extractoItems.length > 0 || effectiveMovLines.length > 0 || isDemoMode}
        onVaciar={handleVaciarBancos}
        isDemoMode={isDemoMode}
        canLoadDemo={extractoItems.length === 0}
        onCargarDemo={handleCargarDemo}
        canExport={concilResult.rows.length > 0}
        onExportarExcel={exportarConciliacionBancaria}
        onGenerarActa={() => setActaModalOpen(true)}
        onExportarAsientoAjuste={() =>
          exportAsientoAjusteBancario(
            concilResult.rows,
            extractoMeta?.bancoNombre || (isDemoMode ? "Bancolombia" : "Banco"),
            cuentaSeleccionada,
            effectiveMovLines
          )
        }
        hasUnrecordedNotes={Boolean(
          concilResult.summary.notasDebitoNoRegistradas || concilResult.summary.notasCreditoNoRegistradas
        )}
      />

      {/* 2. Zona Dual de Carga de Archivos */}
      <BankUploadCards
        extractoMeta={extractoMeta}
        extractoItemsCount={extractoItems.length}
        selectedSubAccount={selectedSubAccount}
        onSelectSubAccount={setSelectedSubAccount}
        isExtractoLoading={isExtractoLoading}
        extractoFileName={extractoFileName}
        fileInputExtractoRef={fileInputExtractoRef}
        onUploadExtracto={handleUploadExtracto}
        effectiveMovLinesCount={effectiveMovLines.length}
        availableAccounts={availableAccounts}
        cuentaSeleccionada={cuentaSeleccionada}
        onSelectCuenta={setCuentaSeleccionada}
        librosEfectivosCount={librosEfectivos.length}
        librosBancosCount={librosBancos.length}
        isMovLoading={isMovLoading}
        customMovFileName={customMovFileName}
        hasSessionMovLines={Boolean(movLines && movLines.length > 0 && !customMovLines && !isMovimientosVaciados)}
        isMovimientosVaciados={isMovimientosVaciados}
        movLinesCount={movLines?.length || 0}
        onReactivarSesionMov={handleReactivarSesionMov}
        fileInputMovRef={fileInputMovRef}
        onUploadMov={handleUploadMov}
      />

      {/* 3. Tarjeta de Resumen Aritmético y Estado de Cuadre */}
      <BankSummaryCards
        extractoItemsCount={extractoItems.length}
        summary={concilResult.summary}
        librosEfectivosCount={librosEfectivos.length}
        saldoInputStr={saldoInputStr}
        onSaldoChange={handleSaldoChange}
        onSaldoBlur={handleSaldoBlur}
        saldoLibrosInputStr={saldoLibrosInputStr}
        onSaldoLibrosChange={handleSaldoLibrosChange}
        onSaldoLibrosBlur={handleSaldoLibrosBlur}
      />

      {/* 4. Franja Ejecutiva de Conceptos Bancarios (GMF, Comisiones, Rendimientos, Lotes ACH) */}
      <BankExecutiveCards breakdown={executiveBreakdown} />

      {/* 5. Movimientos Pendientes de Registro Contable (Partidas Conciliatorias) */}
      <BankPendingMovements
        rows={concilResult.rows}
        summary={concilResult.summary}
        cuentaContable={cuentaSeleccionada}
        bancoNombre={extractoMeta?.bancoNombre || (isDemoMode ? "Banco de Demostración" : "Banco")}
        allMovLines={effectiveMovLines}
      />

      {/* 6. Tabla Detallada con Pestañas, Búsqueda Debounced, Asiento Contable y Paginación */}
      <BankTable
        rows={concilResult.rows}
        tabFilter={tabFilter}
        onSetTabFilter={setTabFilter}
        counts={tabCounts}
        extractoItemsCount={extractoItems.length}
        effectiveMovLinesCount={effectiveMovLines.length}
        onCargarDemo={handleCargarDemo}
        allMovLines={effectiveMovLines}
        cuentaContable={cuentaSeleccionada}
        bancoNombre={extractoMeta?.bancoNombre || (isDemoMode ? "Banco de Demostración" : "Banco")}
      />

      {/* 7. Modal de Acta Oficial Imprimible de Conciliación Bancaria NIIF */}
      <ActaBancariaModal
        open={actaModalOpen}
        onClose={() => setActaModalOpen(false)}
        result={concilResult}
        bancoNombre={extractoMeta?.bancoNombre || (isDemoMode ? "Banco de Demostración" : "Entidad Financiera")}
        numeroCuenta={extractoMeta?.numeroCuenta || ""}
        periodo={extractoMeta?.periodo || ""}
        cuentaContable={cuentaSeleccionada === "todas" ? "Todas las cuentas de tesorería" : cuentaSeleccionada}
        onExportExcel={exportarConciliacionBancaria}
      />
    </div>
  );
}
