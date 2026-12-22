
export interface SaleReport {
  ultima_importacion_datos?: string | null;
  audit_year?: number;
  dias_faltantes_anio?: number;
  local_id: string;
  local_nombre: string;
  total_bruto: number;
  total_impuestos: number;
  total_neto: number;
  mall_nombre: string;
}

export interface SaleDetail {
  id: string;
  fecha: string;
  hora: string;
  factura_no: string;
  total_bruto: number;
  total_impuestos: number;
  total_neto: number;
  local_id: string;
  comprobante?: string;
  hora_transaccion?: string;
}

export interface IngestionResponse {
  message: string;
  records_processed: number;
  status: 'success' | 'error';
}

export interface DateRange {
  startDate: string;
  endDate: string;
}

export interface SegmentStoreDetail {
  name: string;
  total: number;
  total_neto: number;
  transacciones: number;
  ticket_promedio: number;
  participacion: number;
}

export interface KPIData {
  ventas_totales_bruto: number;
  ventas_totales_neto: number;
  transacciones: number;
  ticket_promedio: number;
  variacion_ventas: number;
  top_locales: { name: string; total: number }[];
  ventas_por_dia: { fecha: string; total: number }[];
  ventas_por_tipo_negocio: { name: string; value: number }[];
  ventas_por_rubro: { name: string; value: number }[];
  ventas_por_tipo_negocio_top_locales?: Record<string, SegmentStoreDetail[]>;
  ventas_por_rubro_top_locales?: Record<string, SegmentStoreDetail[]>;
  ventas_por_tienda_completo?: Record<string, number>;
}

export type MallComparisonMetric = 'total_bruto' | 'total_neto' | 'transacciones' | 'ticket_promedio';

export interface MallComparisonDimensionRow {
  nombre: string;
  total_bruto: number;
  total_neto: number;
  transacciones: number;
  ticket_promedio: number;
  cantidad_locales?: number;
}

export interface MallComparisonStore extends MallComparisonDimensionRow {
  id: string;
  rubro: string;
  categoria: string;
}

export interface MallComparisonMall extends MallComparisonDimensionRow {
  id: string;
  locale: string;
  moneda: string;
  locales: MallComparisonStore[];
  rubros: MallComparisonDimensionRow[];
  categorias: MallComparisonDimensionRow[];
}

export interface MallComparisonResponse {
  start_date: string;
  end_date: string;
  malls: MallComparisonMall[];
}

export interface BigDataSummary {
  mall_id: string;
  start_date: string;
  end_date: string;
  current: { sales_net?: number; sales_gross?: number; transactions?: number; ticket_average?: number; updated_at?: string };
  previous: { sales_net?: number };
  variation_percent: number;
  updated_at?: string;
}

export interface BigDataCategory { category_id?: string; category_name: string; sales_net: number; transactions: number; share_percent: number; }
export interface BigDataRanking { local_id: string; name: string; sales_net: number; transactions: number; ticket_average: number; }

export type BigDataCalendarEventType =
  | 'PROMOTION'
  | 'HALLWAY_SALE'
  | 'MALL_ACTIVITY'
  | 'HOLIDAY'
  | 'OTHER';

export interface BigDataCalendarEvent {
  id: string;
  name: string;
  event_type: BigDataCalendarEventType;
  event_type_label: string;
  start_date: string;
  end_date: string;
  expected_impact: 'UP' | 'DOWN' | 'NEUTRAL';
  notes?: string | null;
}

export interface BigDataCalendarDay {
  date: string;
  weekday: number;
  weekday_label: string;
  sales_net: number | null;
  transactions: number;
  expected_sales: number | null;
  deviation_percent: number | null;
  impact: number | null;
  is_weekend: boolean;
  is_holiday: boolean;
  holiday_name?: string | null;
  has_known_event: boolean;
  events: BigDataCalendarEvent[];
  status: 'NORMAL' | 'WEEKEND' | 'HOLIDAY' | 'EXPLAINED_EVENT' | 'ANOMALY' | 'MISSING';
  coverage_status?: string | null;
}

export interface BigDataCalendarStoreBreakdownRow {
  local_id: string;
  local_name: string;
  business_type?: string | null;
  sales_net: number;
  transactions: number;
  share_percent: number;
  expected_sales: number | null;
  variation_amount: number | null;
  deviation_percent: number | null;
  variation_share_percent: number | null;
  peer_days: number;
  coverage_status?: string | null;
}

export interface BigDataCalendarDayBreakdown {
  version: string;
  mall_id: string;
  date: string;
  weekday_label: string;
  summary: {
    sales_net: number;
    transactions: number;
    stores_with_sales: number;
    active_stores: number;
    expected_sales: number | null;
    variation_amount: number | null;
    deviation_percent: number | null;
    peer_days: number;
    local_coverage_percent: number;
  };
  stores: BigDataCalendarStoreBreakdownRow[];
  methodology: string;
  generated_at: string;
}

export interface BigDataWeekdayPattern {
  weekday: number;
  label: string;
  is_weekend: boolean;
  average_sales: number;
  median_sales: number;
  days_observed: number;
  variation_vs_daily_average_percent: number;
}

export interface BigDataAnomalyContributor {
  local_id: string;
  local_name: string;
  observed_sales: number;
  expected_sales: number;
  contribution: number;
  peer_days: number;
  impact_share_percent: number;
}

export type BigDataAnomalyReviewStatus =
  | 'IN_REVIEW'
  | 'EXPLAINED'
  | 'DISMISSED';

export type BigDataAnomalyCauseType =
  | 'UNKNOWN'
  | 'COMMERCIAL_EVENT'
  | 'DATA_IMPORT'
  | 'STORE_ACTIVITY'
  | 'OPERATIONS'
  | 'EXTERNAL_FACTOR'
  | 'DATA_CORRECTION'
  | 'FALSE_POSITIVE'
  | 'OTHER';

export interface BigDataAnomalyReview {
  id: string;
  anomaly_date: string;
  status: BigDataAnomalyReviewStatus;
  cause_type: BigDataAnomalyCauseType;
  explanation: string;
  evidence?: string | null;
  owner_name?: string | null;
  anomaly_snapshot: {
    direction: 'UP' | 'DOWN';
    observed_sales: number;
    expected_sales: number;
    impact: number;
    deviation_percent: number;
    confidence: number;
    model_version: string;
  };
  created_at: string;
  updated_at: string;
  resolved_at?: string | null;
}

export interface BigDataPhaseOneAnomaly {
  date: string;
  direction: 'UP' | 'DOWN';
  severity: 'HIGH' | 'WARNING';
  observed_sales: number;
  expected_sales: number;
  impact: number;
  deviation_percent: number;
  weekday_label: string;
  holiday_name?: string | null;
  is_weekend: boolean;
  confidence: number;
  explanation: string;
  recommendation: string;
  contributors: BigDataAnomalyContributor[];
  review?: BigDataAnomalyReview | null;
}

export interface BigDataExplainedEvent {
  date: string;
  direction: 'UP' | 'DOWN';
  observed_sales: number;
  expected_sales: number;
  impact: number;
  deviation_percent: number;
  weekday_label: string;
  confidence: number;
  events: BigDataCalendarEvent[];
  holiday_name?: string | null;
  explanation: string;
  contributors: BigDataAnomalyContributor[];
  review?: BigDataAnomalyReview | null;
}

export interface BigDataPhaseOneQuality {
  score: number;
  status: 'RELIABLE' | 'REVIEW' | 'LOW_CONFIDENCE';
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  day_coverage_percent: number;
  store_day_coverage_percent: number;
  expected_days: number;
  days_with_data: number;
  missing_days: number;
  missing_dates: string[];
  active_local_count: number;
  reporting_local_count: number;
  failed_imports: number;
  failed_import_percent: number;
  partial_imports: number;
  partial_import_percent: number;
  imports_evaluated: number;
  last_processed_sale_date?: string | null;
  last_analytics_update?: string | null;
  stale_days?: number | null;
  coverage_window: { start: string; end: string };
  blockers: string[];
}

export interface BigDataPhaseOne {
  mall_id: string;
  period: { start: string; end: string; analysis_end: string };
  general_status: 'NORMAL' | 'ATTENTION_REQUIRED' | 'DATA_INCOMPLETE';
  quality: BigDataPhaseOneQuality;
  calendar: BigDataCalendarDay[];
  weekday_pattern: BigDataWeekdayPattern[];
  seasonality: {
    weekend_average_sales: number;
    weekday_average_sales: number;
    weekend_lift_percent?: number | null;
    best_weekday?: BigDataWeekdayPattern | null;
    holiday_days_observed: number;
  };
  anomalies: BigDataPhaseOneAnomaly[];
  explained_events: BigDataExplainedEvent[];
  insights: Array<{
    type: string;
    tone: 'positive' | 'negative' | 'warning' | 'neutral';
    title: string;
    statement: string;
    metric: number;
    metric_suffix: string;
  }>;
  calendar_context: {
    country_code?: string | null;
    holiday_source?: string | null;
    registered_events: BigDataCalendarEvent[];
  };
  methodology: string;
  version: string;
  generated_at: string;
}

export interface BigDataPhaseTwoDiagnostic {
  mall_id: string;
  local: {
    id: string;
    name: string;
    business_type?: string | null;
    category_id?: string | null;
    category_name?: string | null;
    category_source?: 'HOMOLOGATED' | 'RUBRO_FALLBACK' | null;
  };
  period: { start: string; end: string; target_date: string };
  headline: {
    observed_sales: number;
    expected_sales: number;
    contribution: number;
    deviation_percent?: number | null;
    peer_days: number;
  };
  benchmark: {
    status: 'OK' | 'INSUFFICIENT_DATA';
    category_id?: string | null;
    category_name?: string | null;
    category_source?: 'HOMOLOGATED' | 'RUBRO_FALLBACK' | null;
    comparable_stores: number;
    local_sales: number;
    category_average?: number;
    category_median?: number;
    difference_vs_median_percent?: number;
    rank?: number;
    percentile?: number;
    category_share_percent?: number;
    reason?: string;
    leaders?: Array<{
      local_id: string;
      local_name: string;
      sales_net: number;
    }>;
  };
  timeline: Array<{
    date: string;
    sales_net: number;
    expected_sales: number;
    transactions: number;
    coverage_status: string;
    is_target: boolean;
  }>;
  evidence: {
    imports: Array<{
      date: string;
      filename: string;
      status: string;
      channel?: string | null;
      message?: string | null;
      records_processed: number;
      error_count: number;
      match: 'FILE_DATE' | 'PROCESSING_DATE' | 'PERIOD';
      has_issue: boolean;
    }>;
    related_import_issue: boolean;
    coverage: {
      expected_days: number;
      days_with_data: number;
      complete_days: number;
      percent: number;
      target_status: string;
    };
  };
  diagnosis: {
    classification:
      | 'COMMERCIAL_MOVEMENT'
      | 'IMPORT_ISSUE'
      | 'MIXED'
      | 'INSUFFICIENT_DATA';
    confidence: number;
    summary: string;
    factors: Array<{
      type: string;
      tone: 'positive' | 'negative' | 'warning' | 'neutral';
      label: string;
      detail: string;
    }>;
    recommendation: string;
  };
  methodology: string;
  version: string;
  generated_at: string;
}

export interface BigDataPhaseThreePrediction {
  mall_id: string;
  status: 'OK' | 'INSUFFICIENT_DATA';
  period: {
    history_start: string;
    as_of: string;
    forecast_end: string;
  };
  quality: {
    score: number;
    status: 'RELIABLE' | 'REVIEW' | 'LOW_CONFIDENCE';
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
    expected_days: number;
    days_with_data: number;
    coverage_percent: number;
    last_data_date?: string | null;
    stale_days?: number | null;
    residual_variation_percent: number;
    reasons: string[];
  };
  horizons: Array<{
    days: 7 | 30 | 90;
    start_date: string;
    end_date: string;
    expected_sales: number;
    lower_bound: number;
    upper_bound: number;
    average_daily_sales: number;
    comparison_recent_average_percent?: number | null;
    weekend_share_percent: number;
    known_context_days: number;
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  }>;
  daily: Array<{
    date: string;
    weekday: number;
    weekday_label: string;
    expected_sales: number;
    lower_bound: number;
    upper_bound: number;
    baseline_sales: number;
    adjustment_percent: number;
    adjustments: Array<{
      source: 'RECENT_TREND' | 'HOLIDAY' | 'CALENDAR_EVENT';
      label: string;
      event_type?: string;
      percent: number;
      observations: number;
      applied: boolean;
    }>;
    is_weekend: boolean;
    is_holiday: boolean;
    holiday_name?: string | null;
    events: BigDataCalendarEvent[];
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  }>;
  drivers: {
    trend_percent: number;
    trend_window_days?: number;
    weekday_pattern: Array<{
      weekday: number;
      label: string;
      is_weekend: boolean;
      baseline_sales: number;
      days_observed: number;
    }>;
    event_adjustments: Array<{
      event_type: string;
      event_type_label: string;
      observations: number;
      adjustment_percent: number;
      applied: boolean;
    }>;
    holiday_adjustment: {
      observations: number;
      adjustment_percent: number;
      applied: boolean;
    };
  };
  calendar_context: {
    country_code?: string | null;
    holiday_source?: string | null;
    registered_events: BigDataCalendarEvent[];
  };
  methodology: string;
  version: string;
  generated_at: string;
}

export type BigDataScenarioType =
  | 'PROMOTION'
  | 'HALLWAY_SALE'
  | 'MALL_ACTIVITY'
  | 'HOLIDAY'
  | 'EXTENDED_HOURS'
  | 'OTHER';

export type BigDataScenarioStatus =
  | 'DRAFT'
  | 'APPROVED'
  | 'ACTIVE'
  | 'COMPLETED'
  | 'CANCELLED';

export type BigDataScenarioActionStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'DONE'
  | 'CANCELLED';

export interface BigDataScenarioInput {
  name: string;
  scenario_type: BigDataScenarioType;
  start_date: string;
  end_date: string;
  adjustment_percent: number;
  notes?: string;
}

export interface BigDataScenarioSimulation {
  status: 'OK';
  mall_id: string;
  name: string;
  scenario_type: BigDataScenarioType;
  scenario_type_label: string;
  period: {
    start_date: string;
    end_date: string;
    affected_days: number;
    forecast_as_of: string;
  };
  assumption: {
    adjustment_percent: number;
    source: 'MANUAL';
    notes?: string | null;
    historical_reference?: {
      event_type: string;
      event_type_label?: string;
      observations: number;
      adjustment_percent: number;
      applied: boolean;
    } | null;
    overlapping_context: Array<{
      date: string;
      holiday_name?: string | null;
      events: Array<{
        id?: string | null;
        name?: string | null;
        event_type?: string | null;
      }>;
    }>;
  };
  result: {
    baseline_sales: number;
    scenario_sales: number;
    incremental_sales: number;
    incremental_percent: number;
    lower_bound: number;
    upper_bound: number;
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  };
  daily: Array<{
    date: string;
    baseline_sales: number;
    scenario_sales: number;
    incremental_sales: number;
    lower_bound: number;
    upper_bound: number;
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  }>;
  warnings: string[];
  methodology: string;
  model_version: string;
  generated_at: string;
}

export interface BigDataScenarioAction {
  id: string;
  scenario_id: string;
  mall_id: string;
  title: string;
  status: BigDataScenarioActionStatus;
  owner_name?: string | null;
  due_date?: string | null;
  notes?: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
}

export type BigDataScenarioEvaluationStatus =
  | 'READY'
  | 'NO_DATA'
  | 'INCOMPLETE_DATA';

export type BigDataScenarioResultStatus =
  | 'ABOVE_RANGE'
  | 'WITHIN_RANGE'
  | 'BELOW_RANGE';

export interface BigDataScenarioEvaluation {
  status: BigDataScenarioEvaluationStatus;
  result_status?: BigDataScenarioResultStatus | null;
  actual_sales?: number | null;
  actual_transactions: number;
  scenario_sales: number;
  baseline_sales: number;
  variance_to_scenario?: number | null;
  variance_to_scenario_percent?: number | null;
  attainment_percent?: number | null;
  variance_to_baseline?: number | null;
  variance_to_baseline_percent?: number | null;
  within_expected_range?: boolean | null;
  lower_bound: number;
  upper_bound: number;
  expected_days: number;
  days_with_sales: number;
  days_with_sales_percent: number;
  incomplete_days: number;
  data_updated_at?: string | null;
  evaluated_through: string;
  sales_basis: 'NET';
  methodology_version: string;
  causality_notice: string;
}

export interface BigDataScenario {
  id: string;
  mall_id: string;
  name: string;
  scenario_type: BigDataScenarioType;
  status: BigDataScenarioStatus;
  start_date: string;
  end_date: string;
  adjustment_percent: number;
  baseline_sales: number;
  scenario_sales: number;
  incremental_sales: number;
  lower_bound: number;
  upper_bound: number;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  model_version: string;
  assumptions: {
    source?: string;
    forecast_as_of?: string;
    affected_days?: number;
    historical_reference?: Record<string, unknown> | null;
    overlapping_context?: Array<Record<string, unknown>>;
    warnings?: string[];
  };
  notes?: string | null;
  created_at: string;
  updated_at: string;
  evaluation?: BigDataScenarioEvaluation | null;
  evaluated_at?: string | null;
  actions: BigDataScenarioAction[];
  simulation?: BigDataScenarioSimulation;
}

export interface BigDataForecast {
  mall_id: string;
  grain: 'mall' | 'category' | 'local';
  dimension_key?: string | null;
  status: 'OK' | 'INSUFFICIENT_DATA';
  period_start: string;
  period_end: string;
  accumulated_sales: number;
  days_with_data: number;
  days_remaining: number;
  expected_close?: number;
  lower_bound?: number;
  upper_bound?: number;
  coverage: number;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  low_confidence_reasons: string[];
  methodology: string;
  calculated_at: string;
  historical_range: { start?: string | null; end?: string | null };
  model_version: string;
}

export interface OperationalFinding {
  id: string;
  mall_id: string;
  local_id?: string | null;
  local_name?: string | null;
  type: string;
  severity: 'CRITICAL' | 'HIGH' | 'WARNING' | 'INFO' | string;
  title: string;
  description: string;
  evidence?: Record<string, any>;
  recommendation?: string | null;
  confidence?: number;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | string;
  source: string;
  detected_at: string;
  metadata?: Record<string, any>;
  comments?: Array<{ text: string; user_id: string; created_at: string }>;
}

export interface BigDataExecutiveSummary {
  mall_id: string;
  period: { start: string; end: string };
  general_status: 'NORMAL' | 'ATTENTION_REQUIRED' | 'DATA_INCOMPLETE';
  accumulated_sales: number;
  coverage: number;
  forecast: BigDataForecast;
  top_categories: Array<{ category_id?: string; category_name: string; sales_net: number }>;
  categories_in_reduction: Array<{ category_id?: string; category_name: string; sales_net: number }>;
  highlighted_stores: Array<{ local_id: string; local_name: string; sales_net: number }>;
  stores_requiring_review: Array<{ local_id: string; local_name?: string; severity: string; reason: string }>;
  anomalies: OperationalFinding[];
  observations: Array<{ id: string; observation: string; recommendation?: string; confidence: number; created_at: string }>;
  updated_at?: string | null;
  facts_only: boolean;
}

export interface OperationsCollection<T> {
  data: T[];
  pagination: { limit: number; offset: number; count?: number | null };
  updated_at: string;
}

export type OperationsCollectionName = 'events' | 'findings' | 'anomalies' | 'observations' | 'patterns';

export type UserRole = 'admin' | 'it' | 'tic' | 'auditor' | 'mall_manager';

export interface User {
  portal_client?: boolean;
  id: string;
  nombre: string;
  email: string;
  rol: UserRole;
  estado: 'activo' | 'inactivo';
  ultimo_acceso?: string;
  created_at: string;
  renta_fija?: number;
  breakpoint_venta?: number;
  porcentaje_variable?: number;
}

export type PermissionAction = 'view' | 'create' | 'update' | 'delete';

export interface RolePermission {
  module_key: string;
  can_view: boolean;
  can_create: boolean;
  can_update: boolean;
  can_delete: boolean;
}

export interface RoleConfig {
  id: string;
  key: string;
  nombre: string;
  descripcion?: string | null;
  is_factory: boolean;
  permissions: RolePermission[];
}

export type ImportProtocol = 'FTP' | 'SFTP' | 'LOCAL' | 'API' | 'WEBSERVICE';
export type FileType = 'CSV' | 'TXT' | 'JSON' | 'XML';
export type ImportFrequency = 'cada_hora' | 'cada_2_horas' | 'hora_especifica' | 'manual' | 'daily_batch';
export type PostProcessAction = 'ninguna' | 'eliminar' | 'renombrar' | 'NINGUNA' | 'RENOMBRAR_PROCESADO' | 'ELIMINAR';
export type ExecutionMode = 'MANUAL' | 'AUTOMATICO';

export interface LoadLog {
  id: string;
  fecha_hora: string;
  local_nombre: string;
  archivo: string;
  estado: 'exito' | 'error' | 'no_encontrado';
  mensaje: string;
  batch_id?: string;
}

export interface ImportConfig {
  cliente_inactivo?: boolean;
  id: string;
  nombre: string;
  protocolo: ImportProtocol;
  host: string;
  puerto: number;
  usuario: string;
  ruta_remota: string;
  tipo_archivo: FileType;
  frecuencia: ImportFrequency;
  hora_especifica?: string;
  accion_post_procesado: PostProcessAction;
  prefijo_renombrado?: string;
  estado: 'activo' | 'pausado';
  ultima_ejecucion?: string;
  resultado_ultimo?: 'exito' | 'error';
  fecha_corte_importacion?: string | null;
  mapping: Record<string, string>; // Estructura: internal_field -> external_column_name
  constants?: Record<string, string>;
  password?: string;
  tipo_ejecucion?: ExecutionMode;
  frecuencia_cron?: string;
}

export interface RemoteConnection {
  id: string;
  mall_id: string;
  nombre: string;
  protocolo: ImportProtocol;
  host: string;
  puerto: number;
  usuario: string;
  password: string;
  password_masked?: string;
  has_password?: boolean;
  ruta_base?: string;
  created_at?: string;
}

export interface ConnectionMonitorRun {
  id: string;
  mall_id: string;
  local_id?: string | null;
  connection_id?: string | null;
  run_type: 'scheduled' | 'manual';
  status: 'ok' | 'fail' | 'partial';
  error_code?: 'auth_error' | 'timeout' | 'endpoint_down' | 'validation_error' | 'unknown_error' | null;
  error_message?: string | null;
  started_at: string;
  finished_at: string;
  duration_ms: number;
  created_by?: string | null;
  created_at?: string | null;
}

export interface ConnectionMonitorStatusResponse {
  mall_id: string;
  summary: {
    total: number;
    ok: number;
    fail: number;
    partial: number;
    pending?: number;
  };
  recent_runs: ConnectionMonitorRun[];
  connections: Array<{
    id: string;
    nombre: string;
    protocolo: ImportProtocol | string;
    host: string;
    last_run?: ConnectionMonitorRun | null;
  }>;
}

export interface ConnectionMonitorFailuresResponse {
  mall_id: string;
  date: string;
  count: number;
  failures: ConnectionMonitorRun[];
}

export interface ConnectionRetryActionResponse {
  status: string;
  connection_id: string;
  mall_id?: string;
  run: ConnectionMonitorRun;
  retry_attempt?: Record<string, any> | null;
  policy: Record<string, any>;
}

export interface ConnectionRetryBatchResponse {
  status: string;
  mall_id: string;
  date: string;
  requested: number;
  limit: number;
  retried_ok: number;
  retried_fail: number;
  skipped: number;
  results: any[];
}

export interface ResendMessagingStatus {
  provider: 'resend';
  domain: string;
  from_email: string;
  from_name: string;
  configured: boolean;
  api_key_env: string;
  api_key_source?: 'msmall' | 'environment' | null;
}

export interface ResendTestMessageResponse {
  status: string;
  id?: string;
  to: string;
  from_email: string;
  domain: string;
  message: string;
}

export interface ResendSenderConfigPayload {
  from_email: string;
  from_name: string;
}

export interface MissingDaysEmailSettings {
  id?: string;
  mall_id: string;
  notification_type: 'missing_days_audit' | 'missing_days_audit_consolidated';
  enabled: boolean;
  weekdays: number[];
  send_time: string;
  lookback_days: number;
  min_missing_days?: number;
  send_only_with_gaps: boolean;
  cc_emails: string[];
  subject_template: string;
  body_template: string;
  created_at?: string;
  updated_at?: string;
}

export interface MissingDaysSendNowResponse {
  status: string;
  mall_id: string;
  notification_type?: MissingDaysEmailSettings['notification_type'];
  fecha_inicio: string;
  fecha_fin: string;
  requested: number;
  sent: number;
  skipped: number;
  failed: number;
  results: Array<{
    local_id: string;
    local_nombre: string;
    email?: string | null;
    status: 'sent' | 'skipped' | 'failed';
    missing_days: number;
    reason?: string;
    resend_id?: string | null;
  }>;
  message: string;
}

export type CopilotProvider = 'openai' | 'gemini' | 'openclaw';

export interface CopilotSettings {
  enabled: boolean;
  provider: CopilotProvider;
  model: string;
  api_key_configured: boolean;
  api_key_masked?: string;
  gateway_configured?: boolean | null;
  available: boolean;
}

export interface CopilotSettingsPayload {
  enabled: boolean;
  provider: CopilotProvider;
  model?: string;
  api_key?: string;
  clear_api_key?: boolean;
}

export interface CopilotChatMessage {
  role: 'user' | 'assistant';
  content: string;
  attachments?: CopilotAttachment[];
  email_actions?: CopilotEmailAction[];
  schedule_actions?: CopilotScheduleAction[];
}

export interface CopilotAttachment {
  id: string;
  filename: string;
  mime_type: string;
  download_url: string;
  expires_at?: string;
  label?: string;
  report_type?: string;
  format?: 'xlsx' | 'pdf' | string;
  row_count?: number;
}

export interface CopilotChatResponse {
  answer: string;
  provider: CopilotProvider | 'deterministic';
  model: string;
  context_generated_at?: string;
  sources: string[];
  attachments?: CopilotAttachment[];
  email_actions?: CopilotEmailAction[];
  schedule_actions?: CopilotScheduleAction[];
}

export interface CopilotEmailAction {
  id: string;
  recipients: string[];
  subject: string;
  report_type?: string;
  row_count?: number;
  attachment_count?: number;
  expires_at?: string;
}

export interface CopilotEmailSendResponse {
  sent: Array<{ email: string; resend_id?: string | null }>;
  subject: string;
  attachment_count: number;
}

export interface CopilotScheduleAction {
  id: string;
  mall_id: string;
  mall_name: string;
  task_type: 'missing_sales_consecutive';
  recipient_email: string;
  scheduled_for: string;
  scheduled_for_local: string;
  timezone: string;
  consecutive_days: number;
  expires_at?: string;
}

export interface CopilotScheduleConfirmResponse {
  id?: string;
  status: 'scheduled';
  mall_id: string;
  mall_name: string;
  recipient_email: string;
  scheduled_for: string;
  scheduled_for_local: string;
  timezone: string;
  consecutive_days: number;
}

export type SecurityTokenType = 'app' | 'exporter';
export type SecurityTokenStatus = 'active' | 'disabled' | 'revoked';

export interface SecurityServiceAccount {
  id: string;
  name?: string | null;
  mall_id: string;
  local_id?: string | null;
  token_type: 'exporter';
  client_id: string;
  scopes: string[] | string;
  status: SecurityTokenStatus;
  created_by?: string | null;
  created_at: string;
  updated_at?: string;
  last_used_at?: string | null;
  last_used_ip?: string | null;
  last_used_ua?: string | null;
  active_tokens?: number;
  total_tokens?: number;
  client_secret?: string; // one-time reveal only
  warning?: string;
}

export interface SecurityApiToken {
  id: string;
  mall_id: string;
  local_id?: string | null;
  token_type: SecurityTokenType;
  scopes: string[] | string;
  jti: string;
  access_expires_at?: string | null;
  refresh_expires_at?: string | null;
  status: SecurityTokenStatus;
  created_by?: string | null;
  service_account_id?: string | null;
  last_used_at?: string | null;
  last_used_ip?: string | null;
  last_used_ua?: string | null;
  revoked_at?: string | null;
  revoked_by?: string | null;
  revoke_reason?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface SecurityTokenPairReveal {
  access_token: string;
  refresh_token?: string;
  token_type: string;
  expires_in: number | null;
  refresh_expires_in?: number;
  token_id: string;
  jti: string;
  scope: string[] | string;
  mall_id: string;
  local_id?: string | null;
  token_kind: SecurityTokenType;
}

export type LoadLogStatus = 'exito' | 'parcial' | 'error' | 'no_encontrado' | string;
export type LoadLogChannel = 'FTP' | 'SFTP' | 'WebService' | 'API' | string;

export interface LoadLogDetail {
  linea?: number;
  error: string;
  [key: string]: any;
}

export interface LoadLogEntry {
  id: number | string;
  fecha_hora: string;
  mall_id?: string | null;
  mall_nombre?: string | null;
  local_id?: string | null;
  local_nombre?: string | null;
  archivo?: string | null;
  estado: LoadLogStatus;
  mensaje: string;
  batch_id?: string | null;
  detalles?: LoadLogDetail[];
  canal?: LoadLogChannel | null;
  records_processed?: number | null;
  error_count?: number | null;
  metadata?: Record<string, any> | null;
}

export interface SecurityTokenAuditLogEntry {
  id: number | string;
  token_id?: string | null;
  event_type: 'issued' | 'refreshed' | 'revoked' | 'used' | 'failed' | string;
  mall_id?: string | null;
  mall_nombre?: string | null;
  local_id?: string | null;
  local_nombre?: string | null;
  ip?: string | null;
  ua?: string | null;
  metadata?: Record<string, any>;
  created_at: string;
}

export interface SecurityExporterWebserviceConfig {
  id?: string;
  mall_id: string;
  local_id: string;
  enabled: boolean;
  contract_type: 'msmall_sales_v1' | string;
  default_granularity: 'transaction' | 'daily' | string;
  allow_transaction: boolean;
  allow_daily: boolean;
  strict_validation: boolean;
  notes?: string | null;
  updated_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface IntegrationRow {
  id: string;
  name: string;
  status: 'Recurrente' | 'Sin canal identificado' | 'Sin ventas recientes' | 'En revisión' | 'Operativa';
  reason: string;
  action: string;
  channel: string;
  configured: string;
  registered: string | null;
  last_sale: string | null;
  last_event: string | null;
  last_receipt: string | null;
  gap: number | null;
  cadence: number | null;
  issue: string | null;
  issue_channel: string | null;
  last_issue: string | null;
  incidents: number;
  incident_days: number;
  shared: number;
  no_file: number;
  duplicates: number;
}

export interface IntegrationSnapshot {
  mall: string;
  cutoff: string;
  zone: string;
  rows: IntegrationRow[];
}
