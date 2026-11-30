/**
 * Puente Directo Conciliador TributoApp <-> Extensión DIAN v3.0.0
 * Conecta la aplicación web (conciliacion.tributoapp.me / localhost) con el
 * Service Worker de la extensión para descargar y desbloquear facturas DIAN
 * directamente desde el reporte Excel DIAN en 1 clic.
 */
(function () {
  if (window.__tributoappExtBridgeInstalled) return;
  window.__tributoappExtBridgeInstalled = true;

  const chromeApi = globalThis.chrome;
  const EXT_VERSION = "3.0.0";

  function announceReady() {
    try {
      window.postMessage(
        {
          source: "tributoapp-ext-bridge",
          type: "EXT_BRIDGE_READY",
          version: EXT_VERSION,
        },
        "*",
      );
    } catch {}
  }

  // Escuchar peticiones desde la App React
  window.addEventListener("message", function (event) {
    if (event.source !== window || !event.data || event.data.source !== "tributoapp-webapp") {
      return;
    }

    const data = event.data;

    if (data.type === "PING_EXT_BRIDGE") {
      announceReady();
      return;
    }

    if (data.type === "DIRECT_FETCH_DIAN_CUFE" && chromeApi && chromeApi.runtime && chromeApi.runtime.sendMessage) {
      const requestId = data.requestId || "";
      try {
        chromeApi.runtime.sendMessage(
          {
            type: "DIRECT_FETCH_DIAN_CUFE",
            cufe: data.cufe || "",
            nitReceptor: data.nitReceptor || "",
            nitEmisor: data.nitEmisor || "",
            docNumero: data.docNumero || "",
            filename: data.filename || "",
          },
          function (resp) {
            const runtimeErr =
              chromeApi.runtime && chromeApi.runtime.lastError
                ? chromeApi.runtime.lastError.message
                : null;
            window.postMessage(
              {
                source: "tributoapp-ext-bridge",
                type: "DIRECT_FETCH_DIAN_CUFE_RESULT",
                requestId: requestId,
                ok: Boolean(resp && resp.ok && !runtimeErr),
                base64: (resp && resp.base64) || "",
                filename: (resp && resp.filename) || data.filename || "",
                unlocked: Boolean(resp && resp.unlocked),
                wasEncrypted: Boolean(resp && resp.wasEncrypted),
                passwordUsed: (resp && resp.passwordUsed) || "",
                needsInteractiveSession: Boolean(!resp || resp.needsInteractiveSession || runtimeErr),
                error: runtimeErr || (resp && resp.error) || "",
              },
              "*",
            );
          },
        );
      } catch (err) {
        window.postMessage(
          {
            source: "tributoapp-ext-bridge",
            type: "DIRECT_FETCH_DIAN_CUFE_RESULT",
            requestId: requestId,
            ok: false,
            needsInteractiveSession: true,
            error: String((err && err.message) || err),
          },
          "*",
        );
      }
    }
  });

  // Escuchar entregas en tiempo real desde background.js (cuando se desbloquea en pestaña DIAN)
  if (chromeApi && chromeApi.runtime && chromeApi.runtime.onMessage) {
    chromeApi.runtime.onMessage.addListener(function (msg) {
      if (!msg) return;
      if (msg.type === "DELIVER_UNLOCKED_PDF_TO_APP" && msg.base64) {
        window.postMessage(
          {
            source: "tributoapp-ext-bridge",
            type: "DELIVER_UNLOCKED_PDF_TO_APP",
            base64: msg.base64,
            filename: msg.filename || "Factura_SIN_CLAVE.pdf",
            cufe: msg.cufe || "",
            passwordUsed: msg.password || "",
            wasEncrypted: Boolean(msg.wasEncrypted),
          },
          "*",
        );
      }
    });
  }

  announceReady();
  setTimeout(announceReady, 400);
  setTimeout(announceReady, 1500);
})();
