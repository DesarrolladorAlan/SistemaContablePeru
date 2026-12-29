-- =============================================================================
-- LibrosPE — Esquema DDL PostgreSQL Multi-RUC para Libros Electrónicos SUNAT
-- Normativa de referencia:
--   * R.S. N° 286-2009/SUNAT y modificatorias (PLE: 010100, 010200, 050100, 050200, 060100, 080100, 140100)
--   * R.S. N° 112-2021/SUNAT y R.S. N° 040-2022/SUNAT (SIRE: RVIE / RCE / Anexo 9 No Domiciliados)
--   * D.L. N° 1532 y Reglamento (Padrón SSCO - Sujetos Sin Capacidad Operativa)
--   * Art. 76° Ley del Impuesto a la Renta (No Domiciliados)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Tabla maestra de contribuyentes (Aislamiento Multi-RUC)
-- Las credenciales SOL se almacenan cifradas con AES-256-GCM en el servidor (nunca texto plano).
CREATE TABLE contribuyentes (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_uid               VARCHAR(128) NOT NULL,
    ruc                     CHAR(11) NOT NULL UNIQUE CHECK (ruc ~ '^(10|15|17|20)[0-9]{9}$'),
    razon_social            VARCHAR(200) NOT NULL,
    regimen_tributario      VARCHAR(10) NOT NULL CHECK (regimen_tributario IN ('RG', 'RMT', 'RER', 'NRUS')),
    sire_habilitado         BOOLEAN NOT NULL DEFAULT TRUE,
    fecha_incorporacion_sire DATE,
    formato_diario          CHAR(6) NOT NULL DEFAULT '050100' CHECK (formato_diario IN ('050100', '050200')),
    moneda_base             CHAR(3) NOT NULL DEFAULT 'PEN' CHECK (moneda_base IN ('PEN', 'USD')),
    sol_configurado         BOOLEAN NOT NULL DEFAULT FALSE,
    usuario_sol_enc         TEXT, -- AES-256-GCM: Usuario SOL Principal
    clave_sol_enc           TEXT, -- AES-256-GCM: Clave SOL Principal
    usuario_sol_sec_enc     TEXT, -- AES-256-GCM: Usuario SOL Secundario (recomendado para API SIRE)
    clave_sol_sec_enc       TEXT, -- AES-256-GCM: Clave SOL Secundario
    sol_modo_activo         VARCHAR(12) NOT NULL DEFAULT 'SECUNDARIO' CHECK (sol_modo_activo IN ('PRINCIPAL', 'SECUNDARIO')),
    client_id_enc           TEXT, -- AES-256-GCM: ID de aplicación API SUNAT (MIGE RCE y RVIE)
    client_secret_enc       TEXT, -- AES-256-GCM: CLAVE de aplicación API SUNAT
    nombre_app_sunat        VARCHAR(60),
    creado_en               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actualizado_en          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Plan Contable General Empresarial (PCGE) aislado por RUC
CREATE TABLE planes_contables (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contribuyente_id        UUID NOT NULL REFERENCES contribuyentes(id) ON DELETE CASCADE,
    codigo_cuenta           VARCHAR(12) NOT NULL CHECK (codigo_cuenta ~ '^[0-9]+$'),
    descripcion             VARCHAR(160) NOT NULL,
    elemento                VARCHAR(2) NOT NULL,
    tipo_cuenta             VARCHAR(15) NOT NULL CHECK (tipo_cuenta IN ('ACTIVO', 'PASIVO', 'PATRIMONIO', 'GASTO', 'INGRESO', 'ORDEN')),
    permite_movimiento      BOOLEAN NOT NULL DEFAULT TRUE,
    creado_en               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (contribuyente_id, codigo_cuenta)
);

-- 3. Comprobantes de Ventas (RVIE / PLE 140100)
CREATE TABLE comprobantes_ventas (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contribuyente_id        UUID NOT NULL REFERENCES contribuyentes(id) ON DELETE CASCADE,
    periodo                 CHAR(6) NOT NULL CHECK (periodo ~ '^[0-9]{6}$'),
    correlativo             VARCHAR(40) NOT NULL,
    fecha_emision           DATE NOT NULL,
    fecha_vencimiento       DATE,
    tipo_comprobante        CHAR(2) NOT NULL CHECK (tipo_comprobante IN ('01', '03', '07', '08')),
    serie                   VARCHAR(20) NOT NULL,
    numero                  VARCHAR(20) NOT NULL,
    tipo_doc_cliente        CHAR(1) NOT NULL CHECK (tipo_doc_cliente IN ('0', '1', '4', '6', '7')),
    num_doc_cliente         VARCHAR(15) NOT NULL,
    razon_social_cliente    VARCHAR(150) NOT NULL,
    base_imponible          NUMERIC(14, 2) NOT NULL DEFAULT 0,
    igv                     NUMERIC(14, 2) NOT NULL DEFAULT 0,
    exonerado_inafecto      NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total                   NUMERIC(14, 2) NOT NULL DEFAULT 0,
    moneda                  CHAR(3) NOT NULL DEFAULT 'PEN' CHECK (moneda IN ('PEN', 'USD')),
    tipo_cambio             NUMERIC(6, 3) NOT NULL DEFAULT 1.000,
    estado_operacion        CHAR(1) NOT NULL DEFAULT '1' CHECK (estado_operacion IN ('1', '2', '8', '9')),
    ref_tipo_comprobante    CHAR(2),
    ref_serie               VARCHAR(20),
    ref_numero              VARCHAR(20),
    creado_en               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (contribuyente_id, periodo, correlativo)
);
CREATE INDEX idx_ventas_contrib_periodo ON comprobantes_ventas (contribuyente_id, periodo);

-- 4. Comprobantes de Compras (RCE / PLE 080100) con indicadores SSCO
CREATE TABLE comprobantes_compras (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contribuyente_id        UUID NOT NULL REFERENCES contribuyentes(id) ON DELETE CASCADE,
    periodo                 CHAR(6) NOT NULL CHECK (periodo ~ '^[0-9]{6}$'),
    correlativo             VARCHAR(40) NOT NULL,
    fecha_emision           DATE NOT NULL,
    fecha_vencimiento       DATE,
    tipo_comprobante        CHAR(2) NOT NULL CHECK (tipo_comprobante IN ('01', '03', '07', '08', '14')),
    serie                   VARCHAR(20) NOT NULL,
    numero                  VARCHAR(20) NOT NULL,
    tipo_doc_proveedor      CHAR(1) NOT NULL DEFAULT '6',
    ruc_proveedor           VARCHAR(15) NOT NULL,
    razon_social_proveedor  VARCHAR(150) NOT NULL,
    base_imponible          NUMERIC(14, 2) NOT NULL DEFAULT 0,
    igv                     NUMERIC(14, 2) NOT NULL DEFAULT 0,
    no_gravado              NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total                   NUMERIC(14, 2) NOT NULL DEFAULT 0,
    moneda                  CHAR(3) NOT NULL DEFAULT 'PEN' CHECK (moneda IN ('PEN', 'USD')),
    tipo_cambio             NUMERIC(6, 3) NOT NULL DEFAULT 1.000,
    estado_operacion        CHAR(1) NOT NULL DEFAULT '1' CHECK (estado_operacion IN ('0', '1', '6', '7', '8', '9')),
    alerta_ssco             BOOLEAN NOT NULL DEFAULT FALSE,
    valido_credito_fiscal   BOOLEAN NOT NULL DEFAULT TRUE,
    observacion_ssco        VARCHAR(240),
    incluido_rce            BOOLEAN NOT NULL DEFAULT TRUE,
    creado_en               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (contribuyente_id, periodo, correlativo)
);
CREATE INDEX idx_compras_contrib_periodo ON comprobantes_compras (contribuyente_id, periodo);
CREATE INDEX idx_compras_ruc_proveedor ON comprobantes_compras (ruc_proveedor);

-- 5. Registro de Compras – No Domiciliados (Anexo 9 / RCE No Domiciliados)
CREATE TABLE comprobantes_no_domiciliados (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contribuyente_id        UUID NOT NULL REFERENCES contribuyentes(id) ON DELETE CASCADE,
    periodo                 CHAR(6) NOT NULL CHECK (periodo ~ '^[0-9]{6}$'),
    correlativo             VARCHAR(40) NOT NULL,
    tipo_documento          CHAR(2) NOT NULL,
    serie                   VARCHAR(20),
    numero_documento        VARCHAR(20) NOT NULL,
    fecha_emision           DATE NOT NULL,
    pais_residencia_tabla35 CHAR(4) NOT NULL,
    razon_social            VARCHAR(150) NOT NULL,
    domicilio_extranjero    VARCHAR(200),
    num_identificacion      VARCHAR(50) NOT NULL,
    base_imponible          NUMERIC(14, 2) NOT NULL DEFAULT 0,
    igv                     NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total                   NUMERIC(14, 2) NOT NULL DEFAULT 0,
    moneda                  CHAR(3) NOT NULL DEFAULT 'USD',
    tipo_cambio             NUMERIC(6, 3) NOT NULL DEFAULT 1.000,
    convenio_doble_imposic  CHAR(2) NOT NULL DEFAULT '00',
    exoneracion_aplicada    CHAR(2) DEFAULT '',
    tipo_renta_tabla31      CHAR(2) NOT NULL DEFAULT '00',
    modalidad_servicio      CHAR(1) NOT NULL DEFAULT '1',
    aplicacion_art76_lir    BOOLEAN NOT NULL DEFAULT FALSE,
    estado_operacion        CHAR(1) NOT NULL DEFAULT '0' CHECK (estado_operacion IN ('0', '8', '9')),
    creado_en               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (contribuyente_id, periodo, correlativo)
);

-- 6. Asientos contables - Libro Diario (PLE 050100 Formato 5.1 / 050200 Formato 5.3)
CREATE TABLE asientos_contables (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contribuyente_id        UUID NOT NULL REFERENCES contribuyentes(id) ON DELETE CASCADE,
    periodo                 CHAR(6) NOT NULL CHECK (periodo ~ '^[0-9]{6}$'),
    codigo_asiento          VARCHAR(40) NOT NULL,
    correlativo_linea       VARCHAR(10) NOT NULL,
    codigo_cuenta           VARCHAR(12) NOT NULL,
    descripcion_cuenta      VARCHAR(160) NOT NULL,
    fecha_operacion         DATE NOT NULL,
    glosa                   VARCHAR(200) NOT NULL,
    debe                    NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (debe >= 0),
    haber                   NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (haber >= 0),
    moneda                  CHAR(3) NOT NULL DEFAULT 'PEN',
    estado_operacion        CHAR(1) NOT NULL DEFAULT '1' CHECK (estado_operacion IN ('1', '8', '9')),
    creado_en               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (contribuyente_id, periodo, codigo_asiento, correlativo_linea)
);
CREATE INDEX idx_diario_contrib_periodo ON asientos_contables (contribuyente_id, periodo);

-- 7. Movimientos de Caja y Bancos (PLE 010100 Caja / 010200 Bancos)
CREATE TABLE movimientos_caja_bancos (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contribuyente_id        UUID NOT NULL REFERENCES contribuyentes(id) ON DELETE CASCADE,
    periodo                 CHAR(6) NOT NULL CHECK (periodo ~ '^[0-9]{6}$'),
    correlativo             VARCHAR(40) NOT NULL,
    fecha_operacion         DATE NOT NULL,
    tipo_libro              CHAR(6) NOT NULL CHECK (tipo_libro IN ('010100', '010200')),
    codigo_cuenta           VARCHAR(12) NOT NULL,
    codigo_entidad_fin      CHAR(2),
    numero_cuenta_bancaria  VARCHAR(30),
    medio_pago_tabla1       CHAR(3),
    descripcion             VARCHAR(200) NOT NULL,
    ingreso                 NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (ingreso >= 0),
    egreso                  NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (egreso >= 0),
    moneda                  CHAR(3) NOT NULL DEFAULT 'PEN',
    estado_operacion        CHAR(1) NOT NULL DEFAULT '1' CHECK (estado_operacion IN ('1', '8', '9')),
    creado_en               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (contribuyente_id, periodo, correlativo)
);

-- 8. Padrón de Sujetos Sin Capacidad Operativa (SSCO - El Peruano / D.L. 1532)
CREATE TABLE padron_ssco (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ruc                     CHAR(11) NOT NULL UNIQUE CHECK (ruc ~ '^[0-9]{11}$'),
    razon_social            VARCHAR(200) NOT NULL,
    numero_resolucion       VARCHAR(80) NOT NULL,
    fecha_publicacion       DATE NOT NULL,
    politica_accion         VARCHAR(15) NOT NULL DEFAULT 'BLOQUEAR' CHECK (politica_accion IN ('BLOQUEAR', 'ADVERTIR')),
    fuente                  VARCHAR(120) DEFAULT 'Diario Oficial El Peruano',
    actualizado_en          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Propuesta RCE descargada/importada desde SUNAT para cotejo
CREATE TABLE propuestas_rce (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contribuyente_id        UUID NOT NULL REFERENCES contribuyentes(id) ON DELETE CASCADE,
    periodo                 CHAR(6) NOT NULL CHECK (periodo ~ '^[0-9]{6}$'),
    car_sunat               VARCHAR(40),
    fecha_emision           DATE NOT NULL,
    tipo_comprobante        CHAR(2) NOT NULL,
    serie                   VARCHAR(20) NOT NULL,
    numero                  VARCHAR(20) NOT NULL,
    ruc_proveedor           VARCHAR(15) NOT NULL,
    razon_social_proveedor  VARCHAR(150) NOT NULL,
    base_imponible          NUMERIC(14, 2) NOT NULL DEFAULT 0,
    igv                     NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total                   NUMERIC(14, 2) NOT NULL DEFAULT 0,
    moneda                  CHAR(3) NOT NULL DEFAULT 'PEN',
    decision                VARCHAR(15) NOT NULL DEFAULT 'PENDIENTE' CHECK (decision IN ('INCLUIR', 'EXCLUIR', 'PENDIENTE')),
    origen                  VARCHAR(20) NOT NULL CHECK (origen IN ('API_SUNAT', 'IMPORTACION_CSV')),
    creado_en               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Logs de integración con API SUNAT (sin credenciales ni JWT)
CREATE TABLE logs_integracion_sunat (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contribuyente_id        UUID NOT NULL REFERENCES contribuyentes(id) ON DELETE CASCADE,
    endpoint                VARCHAR(160) NOT NULL,
    periodo                 CHAR(6),
    codigo_http             INTEGER NOT NULL,
    resultado               VARCHAR(15) NOT NULL CHECK (resultado IN ('OK', 'ERROR', 'REINTENTO')),
    intentos                INTEGER NOT NULL DEFAULT 1,
    mensaje                 VARCHAR(400) NOT NULL,
    creado_en               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Constancias de exportación TXT (PLE / SIRE)
CREATE TABLE constancias_exportacion (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contribuyente_id        UUID NOT NULL REFERENCES contribuyentes(id) ON DELETE CASCADE,
    periodo                 CHAR(6) NOT NULL CHECK (periodo ~ '^[0-9]{6}$'),
    codigo_libro            VARCHAR(20) NOT NULL,
    regimen                 VARCHAR(10) NOT NULL CHECK (regimen IN ('PLE', 'SIRE')),
    nombre_archivo          VARCHAR(40) NOT NULL,
    cantidad_filas          INTEGER NOT NULL DEFAULT 0,
    codificacion            VARCHAR(10) NOT NULL CHECK (codificacion IN ('UTF-8', 'ASCII')),
    hash_sha256             VARCHAR(80) NOT NULL,
    version                 INTEGER NOT NULL DEFAULT 1,
    batch_id                VARCHAR(80),
    conciliacion_ok         BOOLEAN,
    creado_en               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- 12. Migración Tarea 1: Campos adicionales de derivación y trazabilidad
-- Principio rector: no se digitan libros, se derivan desde ventas/compras.
-- =============================================================================
ALTER TABLE comprobantes_ventas
    ADD COLUMN IF NOT EXISTS afectacion_igv         VARCHAR(15) CHECK (afectacion_igv IN ('GRAVADO', 'EXONERADO', 'INAFECTO', 'EXPORTACION', 'NO_GRAVADO')),
    ADD COLUMN IF NOT EXISTS condicion_pago         VARCHAR(10) CHECK (condicion_pago IN ('CONTADO', 'CREDITO')),
    ADD COLUMN IF NOT EXISTS fecha_pago             DATE,
    ADD COLUMN IF NOT EXISTS medio_pago_tabla1      CHAR(3),
    ADD COLUMN IF NOT EXISTS cuenta_caja_banco_10x  VARCHAR(12),
    ADD COLUMN IF NOT EXISTS codigo_entidad_fin     CHAR(2),
    ADD COLUMN IF NOT EXISTS num_cuenta_bancaria    VARCHAR(30),
    ADD COLUMN IF NOT EXISTS centro_costo           VARCHAR(30),
    ADD COLUMN IF NOT EXISTS glosa                  VARCHAR(200),
    ADD COLUMN IF NOT EXISTS cdr_aceptado           BOOLEAN;

ALTER TABLE comprobantes_compras
    DROP CONSTRAINT IF EXISTS comprobantes_compras_tipo_comprobante_check,
    ADD CONSTRAINT comprobantes_compras_tipo_comprobante_check CHECK (tipo_comprobante IN ('01', '03', '07', '08', '12', '14')),
    ADD COLUMN IF NOT EXISTS afectacion_igv         VARCHAR(15) CHECK (afectacion_igv IN ('GRAVADO', 'EXONERADO', 'INAFECTO', 'EXPORTACION', 'NO_GRAVADO')),
    ADD COLUMN IF NOT EXISTS condicion_pago         VARCHAR(10) CHECK (condicion_pago IN ('CONTADO', 'CREDITO')),
    ADD COLUMN IF NOT EXISTS fecha_pago             DATE,
    ADD COLUMN IF NOT EXISTS medio_pago_tabla1      CHAR(3),
    ADD COLUMN IF NOT EXISTS cuenta_caja_banco_10x  VARCHAR(12),
    ADD COLUMN IF NOT EXISTS codigo_entidad_fin     CHAR(2),
    ADD COLUMN IF NOT EXISTS num_cuenta_bancaria    VARCHAR(30),
    ADD COLUMN IF NOT EXISTS tiene_detraccion       BOOLEAN DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS codigo_detraccion_spot VARCHAR(5),
    ADD COLUMN IF NOT EXISTS monto_detraccion       NUMERIC(14, 2) CHECK (monto_detraccion >= 0),
    ADD COLUMN IF NOT EXISTS cuenta_bn_detraccion   VARCHAR(30),
    ADD COLUMN IF NOT EXISTS tiene_perc_ret         BOOLEAN DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS tipo_perc_ret          VARCHAR(12) CHECK (tipo_perc_ret IN ('NINGUNO', 'PERCEPCION', 'RETENCION')),
    ADD COLUMN IF NOT EXISTS codigo_perc_ret        VARCHAR(10),
    ADD COLUMN IF NOT EXISTS monto_perc_ret         NUMERIC(14, 2) CHECK (monto_perc_ret >= 0),
    ADD COLUMN IF NOT EXISTS centro_costo           VARCHAR(30),
    ADD COLUMN IF NOT EXISTS cuenta_gasto_pcge      VARCHAR(12),
    ADD COLUMN IF NOT EXISTS glosa                  VARCHAR(200),
    ADD COLUMN IF NOT EXISTS es_no_domiciliado      BOOLEAN DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS id_fiscal_extranjero   VARCHAR(50),
    ADD COLUMN IF NOT EXISTS pais_residencia_t35    CHAR(4),
    ADD COLUMN IF NOT EXISTS domicilio_extranjero   VARCHAR(200),
    ADD COLUMN IF NOT EXISTS convenio_doble_imp_sn  CHAR(1) CHECK (convenio_doble_imp_sn IN ('S', 'N')),
    ADD COLUMN IF NOT EXISTS convenio_codigo_t25    CHAR(2),
    ADD COLUMN IF NOT EXISTS codigo_exoneracion     CHAR(2),
    ADD COLUMN IF NOT EXISTS tipo_renta_t31         CHAR(2),
    ADD COLUMN IF NOT EXISTS modalidad_servicio     CHAR(1) CHECK (modalidad_servicio IN ('1', '2', '3')),
    ADD COLUMN IF NOT EXISTS aplicacion_art76_sn    CHAR(1) CHECK (aplicacion_art76_sn IN ('S', 'N'));

ALTER TABLE asientos_contables
    ADD COLUMN IF NOT EXISTS origen_tipo            VARCHAR(10) CHECK (origen_tipo IN ('VENTA', 'COMPRA', 'NO_DOM', 'MANUAL')),
    ADD COLUMN IF NOT EXISTS origen_id              VARCHAR(128),
    ADD COLUMN IF NOT EXISTS origen_campo           VARCHAR(80),
    ADD COLUMN IF NOT EXISTS centro_costo           VARCHAR(30),
    ADD COLUMN IF NOT EXISTS derivado_auto          BOOLEAN DEFAULT FALSE;

ALTER TABLE movimientos_caja_bancos
    ADD COLUMN IF NOT EXISTS origen_tipo            VARCHAR(10) CHECK (origen_tipo IN ('VENTA', 'COMPRA', 'MANUAL')),
    ADD COLUMN IF NOT EXISTS origen_id              VARCHAR(128),
    ADD COLUMN IF NOT EXISTS derivado_auto          BOOLEAN DEFAULT FALSE;

-- 13. Matriz normativa de suficiencia de datos por libro (requerimientos_libro)
CREATE TABLE requerimientos_libro (
    id                      VARCHAR(60) PRIMARY KEY,
    libro                   VARCHAR(12) NOT NULL CHECK (libro IN ('RVIE', 'RCE', 'NO_DOM', 'DIARIO', 'MAYOR', 'CAJA', 'BANCOS')),
    campo_sunat             VARCHAR(120) NOT NULL,
    campo_modelo            VARCHAR(80) NOT NULL,
    obligatorio             BOOLEAN NOT NULL DEFAULT TRUE,
    fuente_actual           VARCHAR(20) NOT NULL CHECK (fuente_actual IN ('comprobante', 'calculo', 'aprendizaje', 'faltante')),
    regla_derivacion        TEXT NOT NULL,
    norma_sunat             VARCHAR(120) NOT NULL,
    destino_formulario      VARCHAR(30)
);

