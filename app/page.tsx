"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type SubmitEvent,
  type MouseEvent,
} from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { TIPOS_DOCUMENTO } from "./tipos-documento";

// ---------- NIT en localStorage ----------
const CLAVE_NIT = "tipificador-nit";
const EVENTO_NIT = "tipificador-nit-cambio";

function suscribirNit(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(EVENTO_NIT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(EVENTO_NIT, callback);
  };
}

function guardarNit(valor: string | null) {
  if (valor) localStorage.setItem(CLAVE_NIT, valor);
  else localStorage.removeItem(CLAVE_NIT);
  window.dispatchEvent(new Event(EVENTO_NIT));
}

async function cargarPdfjs() {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
  return pdfjs;
}

// ---------- Guardar en carpeta (File System Access API: Chrome / Edge) ----------
type CarpetaConPermiso = FileSystemDirectoryHandle & {
  requestPermission: (opciones: { mode: "readwrite" }) => Promise<PermissionState>;
};
type VentanaConSelector = Window & {
  showDirectoryPicker: (opciones: {
    id?: string;
    mode?: "read" | "readwrite";
    startIn?: "downloads" | "documents" | "desktop";
  }) => Promise<CarpetaConPermiso>;
};

function suscribirNada() {
  return () => {};
}

function descargarArchivo(nombre: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(
    new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" }),
  );
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = nombre;
  enlace.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Grupo = { codigo: string; descripcion: string; paginas: number[] };
// Cada PDF cargado ocupa un tramo de páginas dentro del documento combinado.
type Fuente = { nombre: string; inicio: number; paginas: number };

// Une varios PDF en uno solo, en el orden recibido.
async function unirPdfs(lista: Uint8Array[]) {
  const { PDFDocument } = await import("pdf-lib");
  const combinado = await PDFDocument.create();
  const paginasPorArchivo: number[] = [];
  for (const bytes of lista) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const paginas = await combinado.copyPages(doc, doc.getPageIndices());
    paginas.forEach((pagina) => combinado.addPage(pagina));
    paginasPorArchivo.push(paginas.length);
  }
  return { bytes: await combinado.save(), paginasPorArchivo };
}

export default function Home() {
  const nit = useSyncExternalStore(
    suscribirNit,
    () => localStorage.getItem(CLAVE_NIT) ?? "",
    () => null,
  );
  const [nitInput, setNitInput] = useState("");
  const puedeElegirCarpeta = useSyncExternalStore(
    suscribirNada,
    () => "showDirectoryPicker" in window,
    () => false,
  );
  const carpetaBaseRef = useRef<CarpetaConPermiso | null>(null);
  const [nombreCarpetaBase, setNombreCarpetaBase] = useState("");

  const [archivoBytes, setArchivoBytes] = useState<Uint8Array | null>(null);
  const [fuentes, setFuentes] = useState<Fuente[]>([]);
  const [pdfDocument, setPdfDocument] = useState<PDFDocumentProxy | null>(null);
  const [miniaturas, setMiniaturas] = useState<string[]>([]);
  const [paginaActiva, setPaginaActiva] = useState(1);
  const [seleccionadas, setSeleccionadas] = useState<number[]>([]);
  const [ultimaClic, setUltimaClic] = useState<number | null>(null);
  const [asignaciones, setAsignaciones] = useState<Record<number, string>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");

  const [modalAbierto, setModalAbierto] = useState(false);
  const [prefijo, setPrefijo] = useState("");
  const [numeroFactura, setNumeroFactura] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [resultado, setResultado] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const modoAgregarRef = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tareaCargaRef = useRef<{ destroy: () => Promise<void> } | null>(null);

  const grupos: Grupo[] = TIPOS_DOCUMENTO.map((tipo) => ({
    ...tipo,
    paginas: Object.entries(asignaciones)
      .filter(([, codigo]) => codigo === tipo.codigo)
      .map(([pagina]) => Number(pagina))
      .sort((a, b) => a - b),
  })).filter((grupo) => grupo.paginas.length > 0);

  const totalPaginas = pdfDocument?.numPages ?? 0;
  const paginasSinTipificar = totalPaginas - Object.keys(asignaciones).length;
  const carpeta = `${prefijo}${numeroFactura}`;
  const fuenteActiva = fuentes.find(
    (f) => paginaActiva >= f.inicio && paginaActiva < f.inicio + f.paginas,
  );

  const abrirSelector = (agregar: boolean) => {
    modoAgregarRef.current = agregar;
    fileInputRef.current?.click();
  };

  // Deja la pantalla lista para recibir otro PDF.
  const limpiar = async () => {
    await tareaCargaRef.current?.destroy();
    tareaCargaRef.current = null;
    setPdfDocument(null);
    setArchivoBytes(null);
    setFuentes([]);
    setMiniaturas([]);
    setPaginaActiva(1);
    setSeleccionadas([]);
    setUltimaClic(null);
    setAsignaciones({});
    setError("");
  };

  // ---------- Cargar PDF(s) ----------
  // Con "Agregar PDF" las páginas nuevas van al final y se conserva lo ya tipificado.
  const seleccionarArchivos = async (event: ChangeEvent<HTMLInputElement>) => {
    const archivos = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (archivos.length === 0) return;

    const agregar = modoAgregarRef.current && archivoBytes !== null;
    const bytesPrevios = agregar ? archivoBytes : null;
    const fuentesPrevias = agregar ? fuentes : [];
    const paginasPrevias = agregar ? totalPaginas : 0;

    if (!agregar) await limpiar();
    setResultado("");
    setError("");
    setIsLoading(true);

    let nombreActual = "";
    try {
      const nuevos: Uint8Array[] = [];
      for (const archivo of archivos) {
        nombreActual = archivo.name;
        nuevos.push(new Uint8Array(await archivo.arrayBuffer()));
      }
      nombreActual = "";

      let bytes: Uint8Array;
      let paginasPorArchivo: number[];
      if (!bytesPrevios && nuevos.length === 1) {
        // Un solo archivo: se usa tal cual, sin recomponerlo.
        bytes = nuevos[0];
        paginasPorArchivo = [];
      } else {
        const union = await unirPdfs(bytesPrevios ? [bytesPrevios, ...nuevos] : nuevos);
        bytes = union.bytes;
        paginasPorArchivo = bytesPrevios ? union.paginasPorArchivo.slice(1) : union.paginasPorArchivo;
      }

      const pdfjs = await cargarPdfjs();
      // pdf.js transfiere el buffer al worker, por eso le pasamos una copia.
      const tarea = pdfjs.getDocument({ data: bytes.slice() });
      const documento = await tarea.promise;

      if (paginasPorArchivo.length === 0) paginasPorArchivo = [documento.numPages];
      let inicio = paginasPrevias + 1;
      const nuevasFuentes = archivos.map((archivo, i) => {
        const fuente = { nombre: archivo.name, inicio, paginas: paginasPorArchivo[i] };
        inicio += fuente.paginas;
        return fuente;
      });

      const anterior = tareaCargaRef.current;
      tareaCargaRef.current = tarea;
      setMiniaturas([]);
      setArchivoBytes(bytes);
      setFuentes([...fuentesPrevias, ...nuevasFuentes]);
      setPdfDocument(documento);
      if (agregar) {
        setPaginaActiva(paginasPrevias + 1);
        await anterior?.destroy();
      }
    } catch {
      setError(
        nombreActual
          ? `No se pudo leer el archivo ${nombreActual}.`
          : "No se pudo abrir alguno de los archivos. Comprueba que sean PDF válidos y que no estén protegidos.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  // ---------- Miniaturas (parte inferior) ----------
  useEffect(() => {
    if (!pdfDocument) return;
    let cancelado = false;

    const generar = async () => {
      for (let numero = 1; numero <= pdfDocument.numPages; numero++) {
        if (cancelado) return;
        try {
          const pagina = await pdfDocument.getPage(numero);
          const base = pagina.getViewport({ scale: 1 });
          const viewport = pagina.getViewport({ scale: 160 / base.height });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          await pagina.render({ canvas, viewport }).promise;
          const url = canvas.toDataURL("image/jpeg", 0.7);
          if (!cancelado) setMiniaturas((prev) => [...prev, url]);
        } catch {
          if (!cancelado) setMiniaturas((prev) => [...prev, ""]);
        }
      }
    };

    void generar();
    return () => {
      cancelado = true;
    };
  }, [pdfDocument]);

  // ---------- Página grande (área principal) ----------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!pdfDocument || !canvas) return;

    let cancelado = false;
    let cancelarRender: (() => void) | undefined;

    const renderizar = async () => {
      try {
        const pagina = await pdfDocument.getPage(paginaActiva);
        if (cancelado) return;
        const base = pagina.getViewport({ scale: 1 });
        const anchoDisponible = (canvas.parentElement?.clientWidth ?? base.width) - 32;
        const scale = Math.min(anchoDisponible / base.width, 1.5);
        const viewport = pagina.getViewport({ scale });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const tarea = pagina.render({ canvas, viewport });
        cancelarRender = () => tarea.cancel();
        await tarea.promise;
      } catch {
        // Render cancelado al cambiar de página: no es un error.
      }
    };

    void renderizar();
    return () => {
      cancelado = true;
      cancelarRender?.();
    };
  }, [paginaActiva, pdfDocument]);

  // ---------- Selección y tipificación ----------
  const clicMiniatura = (numero: number, event: MouseEvent) => {
    setPaginaActiva(numero);
    setUltimaClic(numero);

    if (event.shiftKey && ultimaClic !== null) {
      const [desde, hasta] = [Math.min(ultimaClic, numero), Math.max(ultimaClic, numero)];
      const rango = Array.from({ length: hasta - desde + 1 }, (_, i) => desde + i);
      setSeleccionadas((prev) => Array.from(new Set([...prev, ...rango])));
      return;
    }

    setSeleccionadas((prev) =>
      prev.includes(numero) ? prev.filter((p) => p !== numero) : [...prev, numero],
    );
  };

  const asignarTipo = (codigo: string) => {
    if (seleccionadas.length === 0) {
      setError("Selecciona una o varias páginas en la parte inferior antes de elegir el tipo.");
      return;
    }
    setError("");
    setAsignaciones((prev) => {
      const nuevo = { ...prev };
      for (const pagina of seleccionadas) nuevo[pagina] = codigo;
      return nuevo;
    });
    setSeleccionadas([]);
  };

  const quitarTipo = () => {
    setAsignaciones((prev) => {
      const nuevo = { ...prev };
      for (const pagina of seleccionadas) delete nuevo[pagina];
      return nuevo;
    });
    setSeleccionadas([]);
  };

  const seleccionarSinTipificar = () => {
    setSeleccionadas(
      Array.from({ length: totalPaginas }, (_, i) => i + 1).filter((p) => !asignaciones[p]),
    );
  };

  // ---------- Guardar ----------
  const guardar = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!archivoBytes || !nit) return;

    setGuardando(true);
    setError("");
    try {
      // El selector de carpeta debe abrirse primero, mientras dura el clic del usuario.
      const carpetaBase = puedeElegirCarpeta ? await obtenerCarpetaBase() : null;

      const { PDFDocument } = await import("pdf-lib");
      const original = await PDFDocument.load(archivoBytes, { ignoreEncryption: true });
      const archivos: { nombre: string; bytes: Uint8Array }[] = [];

      for (const grupo of grupos) {
        const nuevo = await PDFDocument.create();
        const paginas = await nuevo.copyPages(
          original,
          grupo.paginas.map((p) => p - 1),
        );
        paginas.forEach((pagina) => nuevo.addPage(pagina));
        archivos.push({
          nombre: `${grupo.codigo}_${nit}_${carpeta}.pdf`,
          bytes: await nuevo.save(),
        });
      }

      let mensaje: string;
      if (carpetaBase) {
        // Chrome / Edge: se crea la carpeta PFE001 dentro de la carpeta elegida.
        const destino = await carpetaBase.getDirectoryHandle(carpeta, { create: true });
        for (const archivo of archivos) {
          const handle = await destino.getFileHandle(archivo.nombre, { create: true });
          const escritor = await handle.createWritable();
          await escritor.write(archivo.bytes as Uint8Array<ArrayBuffer>);
          await escritor.close();
        }
        mensaje = `Se guardaron ${archivos.length} archivo(s) en ${carpetaBase.name}/${carpeta}`;
      } else {
        // Firefox / Safari: descarga normal, archivo por archivo (sin carpeta).
        for (const archivo of archivos) {
          descargarArchivo(archivo.nombre, archivo.bytes);
          await new Promise((r) => setTimeout(r, 300));
        }
        mensaje = `Se descargaron ${archivos.length} archivo(s). Este navegador no permite crear la carpeta ${carpeta}; usa Chrome o Edge para eso.`;
      }

      setModalAbierto(false);
      setPrefijo("");
      setNumeroFactura("");
      await limpiar();
      setResultado(mensaje);
    } catch (e) {
      // El usuario cerró el selector de carpeta: no es un error.
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError(e instanceof Error ? e.message : "No se pudieron guardar los archivos.");
    } finally {
      setGuardando(false);
    }
  };

  // Pide la carpeta base (p. ej. Descargas) una vez por sesión y la reutiliza.
  const obtenerCarpetaBase = async () => {
    const actual = carpetaBaseRef.current;
    if (actual && (await actual.requestPermission({ mode: "readwrite" })) === "granted") {
      return actual;
    }
    const elegida = await (window as unknown as VentanaConSelector).showDirectoryPicker({
      id: "tipificador",
      mode: "readwrite",
      startIn: "downloads",
    });
    carpetaBaseRef.current = elegida;
    setNombreCarpetaBase(elegida.name);
    return elegida;
  };

  // ---------- Render ----------
  if (nit === null) return null; // Esperando a leer localStorage en el cliente.

  if (!nit) {
    return (
      <main className="flex h-svh items-center justify-center bg-zinc-100 p-4">
        <form
          className="w-full max-w-sm space-y-4 rounded-xl border border-zinc-200 bg-white p-6 shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (/^\d+$/.test(nitInput.trim())) guardarNit(nitInput.trim());
          }}
        >
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-blue-600">Tipificador</p>
            <h1 className="text-xl font-semibold text-zinc-900">Ingresa el NIT</h1>
            <p className="mt-1 text-sm text-zinc-500">Se usará en el nombre de cada archivo generado.</p>
          </div>
          <input
            className="w-full rounded-lg border border-zinc-300 px-3 py-2 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            inputMode="numeric"
            placeholder="Ej: 900123456"
            value={nitInput}
            onChange={(e) => setNitInput(e.target.value.replace(/\D/g, ""))}
            autoFocus
          />
          <button
            className="w-full rounded-lg bg-blue-600 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            disabled={!nitInput}
          >
            Continuar
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="grid h-svh grid-cols-[18rem_minmax(0,1fr)] gap-3 bg-zinc-100 p-3 text-zinc-900">
      <input
        ref={fileInputRef}
        className="hidden"
        type="file"
        accept=".pdf,application/pdf"
        multiple
        onChange={seleccionarArchivos}
      />

      {/* Barra lateral */}
      <aside className="flex min-h-0 flex-col rounded-xl border border-zinc-200 bg-white">
        <div className="border-b border-zinc-200 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-blue-600">Tipificador</p>
          <div className="mt-1 flex items-center justify-between gap-2">
            <p className="text-sm">
              NIT: <span className="font-semibold">{nit}</span>
            </p>
            <button
              className="text-xs text-zinc-500 underline hover:text-zinc-800"
              onClick={() => {
                setNitInput(nit);
                guardarNit(null);
              }}
            >
              Cambiar
            </button>
          </div>
        </div>

        <p className="px-4 pt-3 text-xs text-zinc-500">
          {seleccionadas.length > 0
            ? `${seleccionadas.length} página(s) seleccionada(s). Elige el tipo:`
            : "Selecciona páginas abajo y luego elige el tipo."}
        </p>

        <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
          {TIPOS_DOCUMENTO.map((tipo) => {
            const cantidad = grupos.find((g) => g.codigo === tipo.codigo)?.paginas.length ?? 0;
            return (
              <li key={tipo.codigo}>
                <button
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => asignarTipo(tipo.codigo)}
                  disabled={!pdfDocument}
                  title={tipo.descripcion}
                >
                  <span className="w-11 shrink-0 rounded bg-zinc-100 py-0.5 text-center font-mono text-xs font-semibold">
                    {tipo.codigo}
                  </span>
                  <span className="flex-1 truncate">{tipo.descripcion}</span>
                  {cantidad > 0 && (
                    <span className="rounded-full bg-blue-600 px-2 text-xs text-white">{cantidad}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        <div className="space-y-2 border-t border-zinc-200 p-3">
          {pdfDocument && (
            <p className="text-xs text-zinc-500">
              {paginasSinTipificar === 0
                ? "Todas las páginas están tipificadas."
                : `${paginasSinTipificar} de ${totalPaginas} página(s) sin tipificar.`}
            </p>
          )}
          <button
            className="w-full rounded-lg bg-blue-600 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            disabled={grupos.length === 0}
            onClick={() => {
              setError("");
              setModalAbierto(true);
            }}
          >
            Guardar
          </button>
        </div>
      </aside>

      <div className="flex min-h-0 flex-col gap-3">
        {/* Área principal */}
        <section className="flex min-h-0 flex-1 flex-col rounded-xl border border-zinc-200 bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2">
            <h2 className="truncate text-sm font-medium">
              {pdfDocument
                ? `${fuenteActiva?.nombre ?? ""}${
                    fuentes.length > 1 ? ` (${fuentes.length} archivos)` : ""
                  } — Página ${paginaActiva} de ${totalPaginas}${
                    asignaciones[paginaActiva] ? ` · ${asignaciones[paginaActiva]}` : ""
                  }`
                : "Área principal"}
            </h2>
            {pdfDocument && (
              <div className="flex shrink-0 gap-2">
                <button
                  className="rounded-lg border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-50 disabled:opacity-50"
                  onClick={() => abrirSelector(true)}
                  disabled={isLoading}
                >
                  Agregar PDF
                </button>
                <button
                  className="rounded-lg border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-50 disabled:opacity-50"
                  onClick={() => abrirSelector(false)}
                  disabled={isLoading}
                >
                  Cambiar PDF
                </button>
              </div>
            )}
          </div>

          {error && (
            <p className="mx-4 mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              {error}
            </p>
          )}
          {resultado && (
            <p className="mx-4 mt-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700" role="status">
              {resultado}
            </p>
          )}

          <div className="min-h-0 flex-1 overflow-auto bg-zinc-50 p-4">
            {isLoading && <p className="text-center text-sm text-zinc-500">Cargando PDF...</p>}
            {!pdfDocument && !isLoading && (
              <div className="flex h-full items-center justify-center">
                <button
                  className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700"
                  onClick={() => abrirSelector(false)}
                >
                  Seleccione uno o varios archivos PDF
                </button>
              </div>
            )}
            {pdfDocument && <canvas ref={canvasRef} className="mx-auto bg-white shadow" />}
          </div>
        </section>

        {/* Parte inferior: todas las páginas */}
        <section className="flex h-60 shrink-0 flex-col rounded-xl border border-zinc-200 bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2">
            <p className="text-xs text-zinc-500">Clic para seleccionar · Shift + clic para un rango</p>
            <div className="flex gap-2">
              <button
                className="rounded-lg border border-zinc-300 px-2 py-1 text-xs hover:bg-zinc-50 disabled:opacity-50"
                onClick={seleccionarSinTipificar}
                disabled={!pdfDocument}
              >
                Seleccionar sin tipificar
              </button>
              <button
                className="rounded-lg border border-zinc-300 px-2 py-1 text-xs hover:bg-zinc-50 disabled:opacity-50"
                onClick={quitarTipo}
                disabled={seleccionadas.length === 0}
              >
                Quitar tipo
              </button>
              <button
                className="rounded-lg border border-zinc-300 px-2 py-1 text-xs hover:bg-zinc-50 disabled:opacity-50"
                onClick={() => setSeleccionadas([])}
                disabled={seleccionadas.length === 0}
              >
                Limpiar selección
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3">
            {Array.from({ length: totalPaginas }, (_, i) => i + 1).map((numero) => {
              const seleccionada = seleccionadas.includes(numero);
              const codigo = asignaciones[numero];
              const inicioDe = fuentes.length > 1 ? fuentes.find((f) => f.inicio === numero) : undefined;
              return (
                <button
                  key={numero}
                  onClick={(e) => clicMiniatura(numero, e)}
                  title={fuentes.find((f) => numero >= f.inicio && numero < f.inicio + f.paginas)?.nombre}
                  className={`relative flex shrink-0 flex-col items-center gap-1 rounded-lg border-2 p-1 ${
                    inicioDe && numero > 1 ? "ml-3 before:absolute before:-left-3.5 before:top-0 before:h-full before:border-l-2 before:border-dashed before:border-zinc-300 " : ""
                  }${
                    seleccionada
                      ? "border-blue-600 bg-blue-50"
                      : numero === paginaActiva
                        ? "border-zinc-400"
                        : "border-transparent hover:border-zinc-300"
                  }`}
                >
                  {miniaturas[numero - 1] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={miniaturas[numero - 1]}
                      alt={`Página ${numero}`}
                      className={`h-40 w-auto border border-zinc-200 ${codigo ? "opacity-60" : ""}`}
                    />
                  ) : (
                    <div className="h-40 w-28 animate-pulse rounded bg-zinc-100" />
                  )}
                  <span className="max-w-28 truncate text-xs text-zinc-600">
                    {numero}
                    {inicioDe && ` · ${inicioDe.nombre}`}
                  </span>
                  {codigo && (
                    <span className="absolute left-2 top-2 rounded bg-green-600 px-1.5 font-mono text-xs font-semibold text-white">
                      {codigo}
                    </span>
                  )}
                  {seleccionada && (
                    <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-xs text-white">
                      ✓
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Modal de guardado */}
      {modalAbierto && (
        <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={guardar}
            className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl"
          >
            <h2 className="text-lg font-semibold">Guardar tipificación</h2>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-sm">
                <span className="text-zinc-600">Prefijo</span>
                <input
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 uppercase outline-none focus:border-blue-500"
                  value={prefijo}
                  onChange={(e) => setPrefijo(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                  placeholder="PFE"
                  autoFocus
                  required
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-zinc-600">Número de factura</span>
                <input
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 outline-none focus:border-blue-500"
                  value={numeroFactura}
                  onChange={(e) => setNumeroFactura(e.target.value.replace(/[^A-Za-z0-9]/g, ""))}
                  placeholder="001"
                  required
                />
              </label>
            </div>

            <div className="rounded-lg bg-zinc-50 p-3 font-mono text-xs text-zinc-700">
              <p className="font-semibold">
                {nombreCarpetaBase || "Descargas"}/{carpeta || "…"}/
              </p>
              {grupos.map((grupo) => (
                <p key={grupo.codigo} className="pl-4">
                  {grupo.codigo}_{nit}_{carpeta || "…"}.pdf{" "}
                  <span className="text-zinc-400">({grupo.paginas.length} pág.)</span>
                </p>
              ))}
            </div>

            {puedeElegirCarpeta ? (
              <div className="flex items-start justify-between gap-2 text-xs text-zinc-500">
                <p>
                  {nombreCarpetaBase
                    ? `La carpeta ${carpeta || "…"} se creará dentro de "${nombreCarpetaBase}".`
                    : 'Al guardar, elige la carpeta "Descargas" y ahí se creará la carpeta de la factura.'}
                </p>
                {nombreCarpetaBase && (
                  <button
                    type="button"
                    className="shrink-0 underline hover:text-zinc-800"
                    onClick={() => {
                      carpetaBaseRef.current = null;
                      setNombreCarpetaBase("");
                    }}
                  >
                    Cambiar carpeta
                  </button>
                )}
              </div>
            ) : (
              <p className="text-xs text-amber-700">
                Este navegador no permite crear carpetas: los PDF se descargarán sueltos. Usa Chrome o
                Edge para guardarlos dentro de la carpeta {carpeta || "de la factura"}.
              </p>
            )}

            {paginasSinTipificar > 0 && (
              <p className="text-xs text-amber-700">
                Hay {paginasSinTipificar} página(s) sin tipificar que no se incluirán.
              </p>
            )}
            {error && <p className="text-sm text-red-700">{error}</p>}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="rounded-lg border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-50"
                onClick={() => setModalAbierto(false)}
                disabled={guardando}
              >
                Cancelar
              </button>
              <button
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                disabled={guardando || !prefijo || !numeroFactura}
              >
                {guardando ? "Guardando..." : "Guardar"}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
