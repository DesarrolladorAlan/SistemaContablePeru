import React, { useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { BookKey } from '../types';
import { BOOK_DISPLAY_LABELS, REQUERIMIENTOS_LIBRO } from '../lib/requerimientosLibro';
import { btnSecondary, PageHeader } from '../components/UiPrimitives';

const POSTGRES_DDL_SNIPPET = `-- LibrosPE — Esquema DDL PostgreSQL Multi-RUC (archivo completo en /database/schema.sql)
-- Normas: R.S. 286-2009/SUNAT (PLE), R.S. 112-2021/SUNAT (SIRE), D.L. 1532 (SSCO), Art. 76 LIR

CREATE TABLE contribuyentes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ruc CHAR(11) NOT NULL UNIQUE,
  razon_social VARCHAR(200) NOT NULL,
  regimen_tributario VARCHAR(10) NOT NULL, -- RG | RMT | RER | NRUS
  sire_habilitado BOOLEAN NOT NULL DEFAULT TRUE,
  fecha_incorporacion_sire DATE,
  formato_diario CHAR(6) NOT NULL DEFAULT '050100',
  usuario_sol_enc TEXT,      -- AES-256-GCM (nunca texto plano)
  clave_sol_enc TEXT,        -- AES-256-GCM (nunca texto plano)
  client_id_enc TEXT,
  client_secret_enc TEXT
);

-- Tablas aisladas por contribuyente_id:
--   planes_contables, comprobantes_ventas, comprobantes_compras,
--   comprobantes_no_domiciliados, asientos_contables, movimientos_caja_bancos,
--   propuestas_rce, logs_integracion_sunat, constancias_exportacion
-- Padrón global local:
--   padron_ssco (ruc, razon_social, numero_resolucion, fecha_publicacion, politica_accion)`;

const ORCHESTRATOR_STEPS = [
  ['01', 'chequearSuficiencia(ruc, período)', 'Evalúa cada comprobante del período contra la tabla requerimientos_libro.'],
  ['02', 'Bloqueo normativo estricto', 'Si falta cualquier campo obligatorio SUNAT (no derivable), detiene la generación sin inventar datos.'],
  ['03', 'derivarAsientos(ruc, período)', 'Genera asientos de Diario y movimientos de Caja/Bancos con IDs deterministas (idempotentes) y trazabilidad (sourceType, sourceId, sourceField).'],
  ['04', 'generarDiario() (050100 / 050200)', 'Construye el archivo del Libro Diario y verifica partida doble (Debe = Haber ± 0.01).'],
  ['05', 'generarMayor() (060100)', 'Deriva el Mayor 100% desde el Diario y valida Saldo Inicial + Debe − Haber = Saldo Final.'],
  ['06', 'generarCajaBancos() (010100 / 010200)', 'Separa movimientos de efectivo y bancos, valida medios de pago y alerta sobregiros en cuentas 10x.'],
  ['07', 'generarVentas / Compras / NoDom', 'Genera RVIE (140400/140100), RCE (080400/080100) y Anexo 9 (080500) evitando duplicar compras marcadas isNonResident.'],
  ['08', 'conciliar()', 'Cruza totales de RVIE (70x / 40111), RCE (60x-63x / 1673) y Anexo 9 (6323) contra el Libro Diario en PEN.'],
  ['09', 'exportarTXT()', 'Emite archivos de 33 caracteres base separados por palote (|), codificación UTF-8/ASCII, checksum SHA-256 y control anti-duplicidad SIRE.'],
  ['10', 'Constancias versionadas', 'Registra cada exportación en exportLogs (append-only) con versión incremental y batchId sin duplicar asientos contables.'],
];

const SOURCE_LABELS: Record<string, string> = {
  comprobante: 'Comprobante',
  calculo: 'Cálculo automático',
  aprendizaje: 'Aprendizaje / Default',
  faltante: 'Faltante',
};

export function DocumentationView() {
  const [bookFilter, setBookFilter] = useState<'TODOS' | BookKey>('TODOS');
  const filteredReqs =
    bookFilter === 'TODOS'
      ? REQUERIMIENTOS_LIBRO
      : REQUERIMIENTOS_LIBRO.filter((r) => r.libro === bookFilter);

  function downloadDdl() {
    const blob = new Blob([POSTGRES_DDL_SNIPPET], { type: 'text/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'librospe_schema.sql';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Documentación y normativa SUNAT"
        description="Referencia técnica de estructuras TXT, nomenclatura exacta de 33 caracteres, esquema relacional PostgreSQL y bases legales aplicadas."
      />

      <section className="bg-white border border-[#E2E6EC] rounded-lg p-5">
        <h2 className="font-display text-base font-semibold text-[#0F172A] mb-3">
          01. Matriz de libros electrónicos y regla anti-duplicidad
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                <th className="py-2.5 pr-4">Libro</th>
                <th className="py-2.5 pr-4">Código PLE histórico</th>
                <th className="py-2.5 pr-4">Código SIRE</th>
                <th className="py-2.5 pr-4">Periodicidad</th>
                <th className="py-2.5">Normativa</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-xs">
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#0F172A]">Registro de Ventas e Ingresos</td>
                <td className="py-2.5 pr-4 font-mono">140100 (bloqueado en SIRE)</td>
                <td className="py-2.5 pr-4 font-mono">140400 · RVIE</td>
                <td className="py-2.5 pr-4">Mensual</td>
                <td className="py-2.5">R.S. 112-2021/SUNAT</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#0F172A]">Registro de Compras</td>
                <td className="py-2.5 pr-4 font-mono">080100 (bloqueado en SIRE)</td>
                <td className="py-2.5 pr-4 font-mono">080400 · RCE</td>
                <td className="py-2.5 pr-4">Mensual</td>
                <td className="py-2.5">R.S. 040-2022/SUNAT · D.L. 1532</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#0F172A]">Compras – No Domiciliados</td>
                <td className="py-2.5 pr-4 font-mono">080200 (histórico)</td>
                <td className="py-2.5 pr-4 font-mono">080500 · Anexo 9</td>
                <td className="py-2.5 pr-4">Mensual</td>
                <td className="py-2.5">Art. 76° LIR</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#0F172A]">Libro Diario</td>
                <td className="py-2.5 pr-4 font-mono">050100 (5.1) / 050200 (5.3)</td>
                <td className="py-2.5 pr-4 text-[#64748B]">Vía PLE</td>
                <td className="py-2.5 pr-4">Mensual</td>
                <td className="py-2.5">R.S. 286-2009/SUNAT</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#0F172A]">Libro Mayor</td>
                <td className="py-2.5 pr-4 font-mono">060100 (6.1)</td>
                <td className="py-2.5 pr-4 text-[#64748B]">Vía PLE</td>
                <td className="py-2.5 pr-4">Mensual</td>
                <td className="py-2.5">R.S. 286-2009/SUNAT</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#0F172A]">Caja y Bancos</td>
                <td className="py-2.5 pr-4 font-mono">010100 (Caja) / 010200 (Bancos)</td>
                <td className="py-2.5 pr-4 text-[#64748B]">Vía PLE</td>
                <td className="py-2.5 pr-4">Mensual</td>
                <td className="py-2.5">R.S. 286-2009/SUNAT</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-white border border-[#E2E6EC] rounded-lg p-5">
        <h2 className="font-display text-base font-semibold text-[#0F172A] mb-2">
          02. Nomenclatura de 33 caracteres exactos
        </h2>
        <p className="text-sm text-[#64748B] mb-3">
          Ejemplo válido: <span className="font-mono font-semibold text-[#0F172A]">LE2012345678920260100050100001111.TXT</span>
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3 text-xs font-mono">
          {[
            ['LE', '2 chars · Prefijo fijo'],
            ['RUC', '11 chars · Contribuyente'],
            ['AAAA', '4 chars · Ejercicio'],
            ['MM', '2 chars · Mes (01-12)'],
            ['00', '2 chars · Día fijo'],
            ['LLLLLL', '6 chars · Código libro'],
            ['00', '2 chars · Oportunidad'],
            ['O', '1 char · Operatividad (1)'],
            ['C', '1 char · Contenido (1/0)'],
            ['M / 1', '2 chars · Moneda + PLE'],
          ].map(([seg, desc]) => (
            <div key={seg + desc} className="border border-[#E2E6EC] rounded-md p-2.5 bg-[#F8FAFC]">
              <div className="font-semibold text-[#144587]">{seg}</div>
              <div className="font-sans text-[#64748B] mt-0.5">{desc}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-white border border-[#E2E6EC] rounded-lg p-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              03. Esquema DDL PostgreSQL de referencia
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              El archivo completo con todas las tablas, claves foráneas e índices se encuentra en <span className="font-mono">/database/schema.sql</span>.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(POSTGRES_DDL_SNIPPET)}
              className={btnSecondary}
            >
              <Copy className="w-3.5 h-3.5" />
              Copiar
            </button>
            <button type="button" onClick={downloadDdl} className={btnSecondary}>
              <Download className="w-3.5 h-3.5" />
              Descargar SQL
            </button>
          </div>
        </div>
        <pre className="bg-[#0F172A] text-slate-100 rounded-md p-4 text-xs font-mono overflow-x-auto leading-relaxed">
          {POSTGRES_DDL_SNIPPET}
        </pre>
      </section>

      <section className="bg-white border border-[#E2E6EC] rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              04. Tabla requerimientos_libro (mapa de suficiencia y derivación)
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Principio rector: no se digitan libros, se derivan. Esta tabla gobierna el chequeo previo en <span className="font-mono">Generador Libros</span>.
            </p>
          </div>
          <select
            aria-label="Filtrar requerimientos por libro"
            value={bookFilter}
            onChange={(e) => setBookFilter(e.target.value as 'TODOS' | BookKey)}
            className="h-9 px-2.5 rounded-md border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] focus:outline-none focus:border-[#144587]"
          >
            <option value="TODOS">Todos los libros ({REQUERIMIENTOS_LIBRO.length})</option>
            {(Object.keys(BOOK_DISPLAY_LABELS) as BookKey[]).map((bk) => (
              <option key={bk} value={bk}>
                {BOOK_DISPLAY_LABELS[bk]}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E2E6EC] text-left font-medium text-[#64748B]">
                <th className="py-2 pr-3">Libro</th>
                <th className="py-2 pr-3">Campo SUNAT</th>
                <th className="py-2 pr-3">Campo modelo</th>
                <th className="py-2 pr-3">Exigibilidad</th>
                <th className="py-2 pr-3">Fuente actual</th>
                <th className="py-2 pr-3">Regla de derivación</th>
                <th className="py-2">Norma</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {filteredReqs.map((req) => (
                <tr key={req.id}>
                  <td className="py-2.5 pr-3 font-mono font-medium text-[#144587] whitespace-nowrap">
                    {req.libro}
                  </td>
                  <td className="py-2.5 pr-3 font-medium text-[#0F172A]">{req.campo_sunat}</td>
                  <td className="py-2.5 pr-3 font-mono text-[#334155] whitespace-nowrap">
                    {req.campo_modelo}
                  </td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">
                    <span className={req.obligatorio ? 'text-red-700 font-medium' : 'text-[#64748B]'}>
                      {req.obligatorio ? 'Obligatorio' : 'Opcional / Derivable'}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-[#334155] whitespace-nowrap">
                    {SOURCE_LABELS[req.fuente_actual] || req.fuente_actual}
                  </td>
                  <td className="py-2.5 pr-3 text-[#475569] leading-relaxed">{req.regla_derivacion}</td>
                  <td className="py-2.5 font-mono text-[#64748B] whitespace-nowrap">
                    {req.norma_sunat}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-white border border-[#E2E6EC] rounded-lg p-5">
        <h2 className="font-display text-base font-semibold text-[#0F172A] mb-2">
          05. Flujo del orquestador GeneradorLibros (10 pasos)
        </h2>
        <p className="text-xs text-[#64748B] mb-4">
          Cada ejecución es idempotente y auditable: las compras marcadas como <span className="font-mono">isNonResident</span> se consolidan únicamente en Anexo 9 (evitando doble contabilización en RCE).
        </p>
        <ol className="divide-y divide-[#F1F5F9] text-xs">
          {ORCHESTRATOR_STEPS.map(([num, title, desc]) => (
            <li key={num} className="py-2.5 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-4">
              <div className="flex items-center gap-2.5 sm:w-72 shrink-0">
                <span className="font-mono text-[#64748B]">{num}</span>
                <span className="font-semibold text-[#0F172A]">{title}</span>
              </div>
              <span className="text-[#475569] leading-relaxed">{desc}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
