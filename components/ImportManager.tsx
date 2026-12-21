
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { DeliveryCalendar } from './DeliveryCalendar';
import { useAuth } from '../context/AuthProvider';
import { ApiService, type InvuPOSPreview } from '../api';
// Fix: Import types from '../types' instead of '../api'
import { ImportConfig, ImportProtocol, LoadLogEntry, RemoteConnection, SecurityExporterWebserviceConfig } from '../types';
import {
  describeLoadLog,
  getLoadLogErrorCount,
  getLoadLogProcessedCount,
  getLoadLogStatus,
} from '../utils/loadLogMessages';
import { SmartMappingModal } from './SmartMappingModal';
import MappingModal from './MappingModal';
import { CALCULATED_FIELDS, calcKey } from '../utils/calculatedFields';
import {
  Server, Plus, Play, Trash2, Settings2,
  ArrowRightLeft, CheckCircle2, XCircle, Clock,
  Key, Globe, FolderOpen, Database, RefreshCw, AlertCircle, FileSearch, FileText, Wand2, RotateCcw,
  LayoutGrid, List, Search
} from 'lucide-react';

const STANDARD_FIELDS = [
  { key: 'factura_numero', label: 'Nº Factura / Boleta', required: true },
  { key: 'fecha_venta', label: 'Fecha Venta', required: true },
  { key: 'local_codigo', label: 'Código Local', required: true },
  { key: 'total_bruto', label: 'Total Bruto', required: true },
  { key: 'total_impuestos', label: 'Impuestos', required: false },
  { key: 'total_neto', label: 'Total Neto', required: false },
  { key: 'comprobante', label: 'Comprobante', required: false },
  { key: 'hora_transaccion', label: 'Hora Transacción', required: false }
];

const TRANSFORM_MODES = {
  CONCAT: 'concat',
  GENERATED_SEQUENCE: 'generated_sequence'
} as const;

const splitTransformFields = (value?: string) =>
  String(value || '')
    .split(',')
    .map(part => part.trim())
    .filter(Boolean);

const fieldModeKey = (fieldKey: string) => `_${fieldKey}_mode`;
const concatFieldsKey = (fieldKey: string) => `_${fieldKey}_concat_fields`;
const concatSeparatorKey = (fieldKey: string) => `_${fieldKey}_concat_separator`;
const decimalSeparatorKey = '_decimal_separator';
const movingWindowModeKey = '_moving_window_mode';
const removeSpecialCharsKey = '_remove_special_chars';
const specialCharsToRemoveKey = '_special_chars_to_remove';
const studioGDateModeKey = '_studio_g_date_mode';
const studioGStartDateKey = '_studio_g_fecha_inicio';
const studioGEndDateKey = '_studio_g_fecha_fin';
const invuposDateModeKey = '_invupos_date_mode';
const invuposStartDateKey = '_invupos_start_date';
const invuposEndDateKey = '_invupos_end_date';
const invuposCurrency = new Intl.NumberFormat('es-DO', { style: 'currency', currency: 'DOP' });
const webserviceDateModeKey = '_webservice_date_mode';
const webserviceStartDateKey = '_webservice_start_date';
const webserviceEndDateKey = '_webservice_end_date';
const webserviceStartDateParamKey = '_webservice_start_date_param';
const webserviceEndDateParamKey = '_webservice_end_date_param';
const beautyKoreanEndpoint = 'https://www.opticavillar.com/get/invoices';
const tmposEndpoint = 'https://api.tmposystem.com/api/prj_02b03faf537d36f0b710ce07c741b2e4/external-pos/invoices';
const cookieontopEndpoint = 'https://api.citrus.com.do/cookieontop/ventas';
const bundabergEndpoint = 'https://sibs2.com/api_agora_inv/';
const invuposEndpoint = 'https://api6.invupos.com/invuApiPos/index.php';
const malalaApiBaseUrl = 'https://clientes.proisa.com.do/Malala';
const malalaSalesEndpoint = `${malalaApiBaseUrl}/ventas`;

const isSubaWebserviceConfig = (config: Partial<ImportConfig>) => (
  config.protocolo === 'WEBSERVICE'
  && String(config.host || '').trim().toLowerCase().includes('api.suba.do/api/external/v1/invoices')
);

const isValidIsoCalendarDate = (value?: string) => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
};

const isMalalaWebserviceConfig = (config: Partial<ImportConfig>) => (
  config.protocolo === 'WEBSERVICE'
  && String(config.host || '').trim().toLowerCase().includes('clientes.proisa.com.do/malala')
);

const getWebserviceRangeValidationError = (config: Partial<ImportConfig>): string | null => {
  if (!isSubaWebserviceConfig(config) && !isMalalaWebserviceConfig(config)) return null;
  if ((config.constants?.[webserviceDateModeKey] || 'yesterday') !== 'custom') return null;

  const startDate = config.constants?.[webserviceStartDateKey];
  const endDate = config.constants?.[webserviceEndDateKey];
  if (!startDate || !endDate) {
    return 'Selecciona las fechas Desde y Hasta para consultar el WebService.';
  }
  if (!isValidIsoCalendarDate(startDate) || !isValidIsoCalendarDate(endDate)) {
    return 'Selecciona fechas válidas y revisa el último día del mes.';
  }
  if (startDate > endDate) {
    return 'La fecha Desde no puede ser posterior a la fecha Hasta.';
  }
  return null;
};

const withWebserviceDefaults = (config: ImportConfig): ImportConfig => {
  if (!isSubaWebserviceConfig(config) && !isMalalaWebserviceConfig(config)) return config;

  const malalaDefaults = isMalalaWebserviceConfig(config)
    ? {
        [webserviceStartDateParamKey]: 'fechaInicio',
        [webserviceEndDateParamKey]: 'fechaFin',
        _webservice_auth_url: `${malalaApiBaseUrl}/auth/token`,
        _webservice_auth_username_field: 'username',
        _webservice_auth_secret_field: 'clientSecret',
        _webservice_auth_token_path: 'token',
        _webservice_page_size_param: 'pageSize',
        _webservice_page_size: '1000',
        _webservice_empty_statuses: '404'
      }
    : {
        [webserviceStartDateParamKey]: config.constants?.[webserviceStartDateParamKey] || 'start_date',
        [webserviceEndDateParamKey]: config.constants?.[webserviceEndDateParamKey] || 'end_date'
      };

  return {
    ...config,
    constants: {
      ...(config.constants || {}),
      [webserviceDateModeKey]: config.constants?.[webserviceDateModeKey] || 'yesterday',
      _webservice_data_path: config.constants?._webservice_data_path || 'data',
      _webservice_paginate: config.constants?._webservice_paginate || 'true',
      _webservice_page_param: config.constants?._webservice_page_param || 'page',
      _webservice_start_page: config.constants?._webservice_start_page || '1',
      ...malalaDefaults
    }
  };
};

const egoDowntownEndpoint = 'https://egord.ddns.net:44340/api/Ventas/ConsultarVentas';
const ventasPlazasEndpoint = 'https://egord.ddns.net/api/Ventas/ConsultarVentas';

const getApiProvider = (config: Partial<ImportConfig>) => {
  const explicit = String(config.constants?.provider || '').trim().toLowerCase();
  if (explicit === 'ventas_plazas') return 'ventas_plazas';
  if (['invupos', 'invu_pos', 'invu'].includes(explicit)) return 'invupos';
  if (String(config.host || '').toLowerCase().includes('invupos.com/invuapipos')) return 'invupos';
  if (explicit === 'beauty_korean' || config.host === beautyKoreanEndpoint) return 'beauty_korean';
  if (explicit === 'tmpos' || config.host === tmposEndpoint) return 'tmpos';
  if (explicit === 'cookieontop' || String(config.host || '').startsWith('https://api.citrus.com.do/cookieontop')) return 'cookieontop';
  if (['bundaberg', 'agora', 'agora_bundaberg'].includes(explicit)) return 'bundaberg';
  if (String(config.host || '').toLowerCase().includes('sibs2.com')) return 'bundaberg';
  return 'studio_g';
};

const studioGDateModes = [
  { id: 'yesterday', label: 'Día anterior' },
  { id: 'today', label: 'Hoy' },
  { id: 'current_month', label: 'Mes actual' },
  { id: 'last_30_days', label: 'Últimos 30 días' },
  { id: 'custom', label: 'Rango' }
] as const;

const ftpDateModes = [{ id: 'all', label: 'Sin filtro' }, ...studioGDateModes];
const isFtp = (config: ImportConfig) => ['FTP', 'SFTP'].includes(config.protocolo);

const getImportRangeError = (config: ImportConfig) => {
  const ftp = isFtp(config);
  if (!ftp && (config.protocolo !== 'API' || getApiProvider(config) !== 'invupos')) return null;
  if (config.constants?.[ftp ? '_ftp_date_mode' : invuposDateModeKey] !== 'custom') return null;
  const start = config.constants?.[ftp ? '_ftp_start_date' : invuposStartDateKey];
  const end = config.constants?.[ftp ? '_ftp_end_date' : invuposEndDateKey];
  if (!start || !end || !isValidIsoCalendarDate(start) || !isValidIsoCalendarDate(end)) {
    return 'Selecciona una fecha de inicio y una fecha de fin válidas.';
  }
  return start > end ? 'La fecha de inicio no puede ser posterior a la fecha de fin.' : null;
};

const webserviceDateModes = [
  { id: 'yesterday', label: 'Día anterior' },
  { id: 'custom', label: 'Por rango de fecha' }
] as const;

const getFieldMappingMode = (config: ImportConfig, fieldKey: string) => {
  const mode = config.constants?.[fieldModeKey(fieldKey)];
  if (mode === 'calculated' && CALCULATED_FIELDS.includes(fieldKey)) return 'CALCULATED';
  if (mode === TRANSFORM_MODES.CONCAT) return 'CONCAT';
  if (mode === TRANSFORM_MODES.GENERATED_SEQUENCE) return 'GENERATED_SEQUENCE';
  if ((config.constants || {}) && fieldKey in (config.constants || {})) return 'CONSTANT';
  return 'VARIABLE';
};

const hasFieldMappingValue = (config: ImportConfig, fieldKey: string) => {
  const mode = getFieldMappingMode(config, fieldKey);
  if (mode === 'CALCULATED') {
    return Boolean(config.constants?.[calcKey(fieldKey, 'left')] && config.constants?.[calcKey(fieldKey, 'right')] && ['+', '-', '*', '/'].includes(config.constants?.[calcKey(fieldKey, 'operator')] || ''));
  }
  if (mode === 'CONCAT') {
    return splitTransformFields(config.constants?.[concatFieldsKey(fieldKey)]).length > 0;
  }
  if (mode === 'GENERATED_SEQUENCE') return true;
  return Boolean(config.mapping?.[fieldKey] || config.constants?.[fieldKey]);
};

const cleanFieldMappingConfig = (config: ImportConfig, fieldKey: string) => {
  const mapping = { ...(config.mapping || {}) };
  const constants = { ...(config.constants || {}) };
  delete mapping[fieldKey];
  delete constants[fieldKey];
  delete constants[fieldModeKey(fieldKey)];
  delete constants[concatFieldsKey(fieldKey)];
  delete constants[concatSeparatorKey(fieldKey)];
  for (const part of ['left', 'operator', 'right'] as const) delete constants[calcKey(fieldKey, part)];
  return { mapping, constants };
};

const createDefaultImportConfig = (): ImportConfig => ({
  id: '',
  nombre: '',
  protocolo: 'SFTP',
  host: '',
  puerto: 22,
  usuario: '',
  ruta_remota: '.',
  tipo_archivo: 'CSV',
  frecuencia: 'manual',
  accion_post_procesado: 'ninguna',
  estado: 'activo',
  mapping: {
    factura_numero: '',
    fecha_venta: '',
    local_codigo: '',
    total_bruto: '',
    total_impuestos: '',
    total_neto: '',
    comprobante: '',
    hora_transaccion: ''
  },
  constants: {},
  fecha_corte_importacion: null,
  password: ''
});

const createDefaultExporterWebserviceDraft = () => ({
  enabled: true,
  contract_type: 'msmall_sales_v1' as const,
  default_granularity: 'transaction' as 'transaction' | 'daily',
  allow_transaction: true,
  allow_daily: true,
  strict_validation: true,
  notes: ''
});

const safeLoadLogDate = (value?: string | null): Date | null => {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const formatLoadLogDateTime = (value?: string | null): string => {
  const parsed = safeLoadLogDate(value);
  return parsed ? parsed.toLocaleString() : 'Sin fecha';
};

const getLoadLogFileName = (log: LoadLogEntry | null): string => {
  const archivo = String(log?.archivo || '').trim();
  if (archivo && archivo.toUpperCase() !== 'N/A') return archivo;
  if (log?.batch_id) return `Batch ${log.batch_id}`;
  return 'Sin archivo';
};

const getLoadLogChannel = (log: LoadLogEntry | null): string => {
  const raw = String(log?.canal || log?.metadata?.canal || '').trim();
  return raw || 'Sin canal';
};

const getLoadLogMessage = (log: LoadLogEntry | null): string => {
  return describeLoadLog(log).summary;
};

const getLoadLogStatusBadge = (log: LoadLogEntry) => {
  const status = getLoadLogStatus(log);
  if (status === 'exito') {
    return <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2.5 py-0.5 text-[11px] font-bold text-green-700"><CheckCircle2 size={12} /> Exito</span>;
  }
  if (status === 'parcial') {
    return <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-700"><AlertCircle size={12} /> Parcial</span>;
  }
  if (status === 'no_encontrado') {
    return <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-700"><AlertCircle size={12} /> No encontrado</span>;
  }
  return <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-[11px] font-bold text-red-700"><XCircle size={12} /> Fallido</span>;
};

interface ImportManagerProps {
  initialSection?: 'ftp' | 'webservice';
  onCloseWebserviceModal?: () => void;
}

export const ImportManager: React.FC<ImportManagerProps> = ({ initialSection = 'ftp', onCloseWebserviceModal }) => {
  const { currentMall, isAdmin, isTic, session } = useAuth();
  const canManageImports = isAdmin || isTic;
  const authToken = session?.access_token || '';
  const [configs, setConfigs] = useState<ImportConfig[]>([]);
  const [connectionSearchTerm, setConnectionSearchTerm] = useState('');
  const [inactiveConnections, setInactiveConnections] = useState(false);
  const [loading, setLoading] = useState(true);
  const [configLoadError, setConfigLoadError] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [testingConnection, setTestingConnection] = useState(false);
  const [invuposPreview, setInvuposPreview] = useState<InvuPOSPreview | null>(null);
  const previewVersion = useRef(0);
  const [showForm, setShowForm] = useState(false);
  const [activeStep, setActiveStep] = useState(1);
  const [tempPassword, setTempPassword] = useState('');
  const [remoteConnections, setRemoteConnections] = useState<RemoteConnection[]>([]);
  const [selectedConnectionId, setSelectedConnectionId] = useState('');

  // Explorer State
  const [showExplorer, setShowExplorer] = useState(false);
  const [explorerPath, setExplorerPath] = useState('.');
  const [explorerItems, setExplorerItems] = useState<{ nombre: string, ruta: string, es_dir: boolean }[]>([]);
  const [explorerLoading, setExplorerLoading] = useState(false);
  const [browserFilesSelection, setBrowserFilesSelection] = useState<{
    count: number;
    names: string[];
  } | null>(null);

  // Mapping Helper State
  const [remoteHeaders, setRemoteHeaders] = useState<string[]>([]);
  const [fetchingHeaders, setFetchingHeaders] = useState(false);
  const [showSmartMapping, setShowSmartMapping] = useState(false);
  const [selectedFilePreview, setSelectedFilePreview] = useState<{
    filename: string;
    lines: string[];
    analysisType?: string | null;
    detectedDelimiter?: string | null;
    detectedHasHeader?: boolean | null;
  } | null>(null);

  // Manual Execution Modal State
  const [showManualModal, setShowManualModal] = useState(false);
  const [manualFiles, setManualFiles] = useState<{ nombre: string, fecha: string | null, tamano: number }[]>([]);
  const [manualLoading, setManualLoading] = useState(false);
  const [manualLoadError, setManualLoadError] = useState<string | null>(null);
  const [executingFile, setExecutingFile] = useState<string | null>(null);
  const [unmarkingFile, setUnmarkingFile] = useState<string | null>(null); // Track file being unmarked
  const [activeConfigId, setActiveConfigId] = useState<string | null>(null);
  const [fileStatuses, setFileStatuses] = useState<Record<string, 'success' | 'error' | 'idle'>>({});
  const [batchMask, setBatchMask] = useState<string>('*');
  const [batchLimit, setBatchLimit] = useState<number>(30);
  const activeManualConfig = useMemo(
    () => configs.find(config => config.id === activeConfigId) || null,
    [configs, activeConfigId]
  );
  const initialBatchProgress = {
    running: false,
    total: 0,
    processed: 0,
    success: 0,
    failed: 0,
    skipped: 0,
    currentFile: '',
    message: ''
  };
  const [batchProgress, setBatchProgress] = useState<{
    running: boolean;
    total: number;
    processed: number;
    success: number;
    failed: number;
    skipped: number;
    currentFile: string;
    message: string;
  }>(initialBatchProgress);
  const batchCancelRef = useRef(false);
  const browserFilesInputRef = useRef<HTMLInputElement | null>(null);
  const exporterWebservicePanelRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<'cards' | 'list'>('cards');
  const isWebserviceModalMode = initialSection === 'webservice';

  // Progress Modal State
  const [showProgressModal, setShowProgressModal] = useState(false);
  const [progressStep, setProgressStep] = useState<'downloading' | 'processing' | 'inserting' | 'complete' | 'error'>('downloading');
  const [progressMessage, setProgressMessage] = useState('');
  const [progressRecords, setProgressRecords] = useState(0);
  const [auditConfig, setAuditConfig] = useState<ImportConfig | null>(null);
  const [auditLogs, setAuditLogs] = useState<LoadLogEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  // Mapping Modal State
  const [showMappingModal, setShowMappingModal] = useState(false);
  const [mappingData, setMappingData] = useState<{
    fileHeaders: string[],
    suggestedMapping: Record<string, any>,
    currentMapping: Record<string, string>,
    currentConstants: Record<string, string>,
    sampleRow: Record<string, any>,
    filename: string
  } | null>(null);

  const [editingConfig, setEditingConfig] = useState<ImportConfig>(createDefaultImportConfig());
  const selectedApiProvider = getApiProvider(editingConfig);
  const isInvuposApi = editingConfig.protocolo === 'API' && selectedApiProvider === 'invupos';
  const ftp = isFtp(editingConfig);
  const apiDateModeKey = ftp ? '_ftp_date_mode' : isInvuposApi ? invuposDateModeKey : studioGDateModeKey;
  const apiStartDateKey = ftp ? '_ftp_start_date' : isInvuposApi ? invuposStartDateKey : studioGStartDateKey;
  const apiEndDateKey = ftp ? '_ftp_end_date' : isInvuposApi ? invuposEndDateKey : studioGEndDateKey;
  const configuredApiDateMode = editingConfig.constants?.[apiDateModeKey];
  const apiDateMode = isInvuposApi && (!configuredApiDateMode || configuredApiDateMode === 'all')
    ? 'today'
    : configuredApiDateMode || (ftp ? 'all' : 'yesterday');

  useEffect(() => {
    previewVersion.current += 1;
    setInvuposPreview(null);
  }, [editingConfig, tempPassword]);
  const isSubaWebservice = isSubaWebserviceConfig(editingConfig);
  const isMalalaWebservice = isMalalaWebserviceConfig(editingConfig);
  const hasWebserviceDateRange = isSubaWebservice || isMalalaWebservice;
  const hasStoredCredential = configs.some(
    config => config.id === editingConfig.id && config.protocolo === editingConfig.protocolo
  );

  const [availableStores, setAvailableStores] = useState<any[]>([]);
  const [exporterWsConfigs, setExporterWsConfigs] = useState<SecurityExporterWebserviceConfig[]>([]);
  const [exporterWsLoading, setExporterWsLoading] = useState(false);
  const [exporterWsSaving, setExporterWsSaving] = useState(false);
  const [selectedExporterLocalId, setSelectedExporterLocalId] = useState('');
  const [exporterWsDraft, setExporterWsDraft] = useState(createDefaultExporterWebserviceDraft());
  const [exporterWsError, setExporterWsError] = useState<string | null>(null);

  const loadConfigs = async () => {
    if (!currentMall?.id) return;
    setLoading(true);
    setConfigLoadError(null);
    try {
      const data = await ApiService.getImportConfigs(currentMall.id);
      setConfigs(data);
    } catch (error: any) {
      console.error("Error loading import configs:", error);
      setConfigLoadError(error?.message || 'No se pudieron cargar las conexiones de importación.');
    } finally {
      setLoading(false);
    }
  };

  const loadStores = async (mallId?: string) => {
    if (!mallId) {
      setAvailableStores([]);
      setSelectedExporterLocalId('');
      return;
    }
    try {
      const stores = await ApiService.getStores(mallId, true);
      // Avoid stale async overwrite when mall changes quickly.
      if (String(currentMall?.id || '') !== String(mallId)) {
        return;
      }
      setAvailableStores(stores || []);
    } catch (error) {
      console.error("Error loading stores:", error);
      setAvailableStores([]);
    }
  };

  const loadRemoteConnections = async () => {
    if (!currentMall?.id) return;
    try {
      const items = await ApiService.getRemoteConnections(currentMall.id, authToken);
      setRemoteConnections(items);
    } catch (error: any) {
      console.error("Error loading remote connections:", error);
      setRemoteConnections([]);
    }
  };

  const loadExporterWebserviceConfigs = async () => {
    if (!currentMall?.id || !authToken) {
      setExporterWsConfigs([]);
      return;
    }
    setExporterWsLoading(true);
    setExporterWsError(null);
    try {
      const rows = await ApiService.getSecurityExporterWebserviceConfigs(authToken, { mall_id: currentMall.id });
      setExporterWsConfigs(rows);
    } catch (error: any) {
      console.error("Error loading exporter webservice configs:", error);
      setExporterWsConfigs([]);
      setExporterWsError(error?.message || 'No se pudo cargar la configuración webservice ERP.');
    } finally {
      setExporterWsLoading(false);
    }
  };

  useEffect(() => {
    const mallId = currentMall?.id;
    if (mallId) {
      loadConfigs();
      loadStores(mallId);
      loadRemoteConnections();
    } else {
      setAvailableStores([]);
      setSelectedExporterLocalId('');
    }
  }, [currentMall?.id, authToken]);

  useEffect(() => {
    if (currentMall?.id && authToken) {
      loadExporterWebserviceConfigs();
    } else {
      setExporterWsConfigs([]);
    }
  }, [currentMall?.id, authToken]);

  useEffect(() => {
    if (initialSection !== 'webservice') return;
    const id = window.setTimeout(() => {
      exporterWebservicePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
    return () => window.clearTimeout(id);
  }, [initialSection, loading, configs.length]);

  useEffect(() => {
    if (!selectedExporterLocalId && availableStores.length > 0) {
      setSelectedExporterLocalId(String(availableStores[0].id || ''));
    }
  }, [availableStores, selectedExporterLocalId]);

  useEffect(() => {
    if (!selectedExporterLocalId) return;
    const existsInMall = (availableStores || []).some((store) => String(store?.id) === String(selectedExporterLocalId));
    if (!existsInMall) {
      setSelectedExporterLocalId('');
    }
  }, [availableStores, selectedExporterLocalId]);

  useEffect(() => {
    if (!selectedExporterLocalId) {
      setExporterWsDraft(createDefaultExporterWebserviceDraft());
      return;
    }
    const existing = exporterWsConfigs.find((row) => String(row.local_id) === String(selectedExporterLocalId));
    if (!existing) {
      setExporterWsDraft(createDefaultExporterWebserviceDraft());
      return;
    }
    setExporterWsDraft({
      enabled: !!existing.enabled,
      contract_type: 'msmall_sales_v1',
      default_granularity: existing.default_granularity === 'daily' ? 'daily' : 'transaction',
      allow_transaction: existing.allow_transaction !== false,
      allow_daily: existing.allow_daily !== false,
      strict_validation: existing.strict_validation !== false,
      notes: existing.notes || ''
    });
  }, [selectedExporterLocalId, exporterWsConfigs]);

  const getStoreLabel = (localId?: string | null) => {
    if (!localId) return 'Local no definido';
    const store = (availableStores || []).find((s) => String(s.id) === String(localId));
    if (!store) return localId;
    return `${store.nombre} (${store.codigo_interno || 'sin código'})`;
  };

  const exporterWsRowsByLocal = useMemo(() => {
    const byLocal = new Map<string, SecurityExporterWebserviceConfig>();
    (exporterWsConfigs || []).forEach((row) => {
      if (!row?.local_id) return;
      byLocal.set(String(row.local_id), row);
    });

    const storeRows = [...(availableStores || [])]
      .sort((a, b) => String(a?.nombre || '').localeCompare(String(b?.nombre || '')))
      .map((store) => {
        const localId = String(store?.id || '');
        return { localId, store, config: byLocal.get(localId) || null };
      });

    const knownIds = new Set(storeRows.map((row) => row.localId));
    const orphanRows = (exporterWsConfigs || [])
      .filter((row) => row?.local_id && !knownIds.has(String(row.local_id)))
      .map((row) => ({
        localId: String(row.local_id),
        store: null,
        config: row,
      }));

    return [...storeRows, ...orphanRows].filter((row) => (row.store?.activo === false) === inactiveConnections);
  }, [availableStores, exporterWsConfigs, inactiveConnections]);

  const filteredConfigs = useMemo(() => {
    const query = connectionSearchTerm.trim().toLowerCase();
    return (configs || []).filter((config) => {
      if (Boolean(config.cliente_inactivo) !== inactiveConnections) return false;
      if (!query) return true;
      return [
        config.nombre,
        config.protocolo,
        config.host,
        config.usuario,
        config.ruta_remota,
        config.tipo_archivo,
        config.estado,
      ].some((value) => String(value || '').toLowerCase().includes(query));
    });
  }, [configs, connectionSearchTerm, inactiveConnections]);

  const saveExporterWebserviceConfig = async () => {
    if (!currentMall?.id) {
      alert('Debe seleccionar un mall antes de configurar webservice ERP.');
      return;
    }
    if (!authToken) {
      alert('No hay sesión activa para guardar la configuración webservice ERP.');
      return;
    }
    if (!selectedExporterLocalId) {
      alert('Seleccione un local para configurar el webservice ERP.');
      return;
    }
    const selectedStore = (availableStores || []).find((store) => String(store?.id) === String(selectedExporterLocalId));
    const selectedStoreMallId = String(selectedStore?.mall_id || '');
    if (selectedStoreMallId && selectedStoreMallId !== String(currentMall.id)) {
      setExporterWsError('El local seleccionado no pertenece al mall activo. Recargue la lista e intente nuevamente.');
      alert('El local seleccionado no pertenece al mall activo. Recargue la lista e intente nuevamente.');
      return;
    }
    const targetMallId = selectedStoreMallId || String(currentMall.id || '');
    if (!targetMallId) {
      alert('No se pudo determinar el mall del local seleccionado.');
      return;
    }
    setExporterWsSaving(true);
    try {
      const saved = await ApiService.upsertSecurityExporterWebserviceConfig(
        selectedExporterLocalId,
        {
          mall_id: targetMallId,
          enabled: exporterWsDraft.enabled,
          contract_type: 'msmall_sales_v1',
          default_granularity: exporterWsDraft.default_granularity,
          allow_transaction: exporterWsDraft.allow_transaction,
          allow_daily: exporterWsDraft.allow_daily,
          strict_validation: exporterWsDraft.strict_validation,
          notes: (exporterWsDraft.notes || '').trim() || null
        },
        authToken
      );
      setExporterWsConfigs((prev) => {
        const next = prev.filter((row) => String(row.local_id) !== String(saved.local_id));
        return [saved, ...next];
      });
      setExporterWsError(null);
      alert(`Configuración webservice ERP guardada para ${getStoreLabel(saved.local_id)}.`);
    } catch (error: any) {
      console.error("Error saving exporter webservice config:", error);
      setExporterWsError(error?.message || 'No se pudo guardar la configuración webservice ERP.');
      alert(error?.message || 'No se pudo guardar la configuración webservice ERP.');
    } finally {
      setExporterWsSaving(false);
    }
  };

  const renderExporterWebservicePanel = () => (
    <div className="grid grid-cols-1 xl:grid-cols-[1.1fr_0.9fr] gap-4">
      <div className="bg-white border border-emerald-100 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-emerald-50 bg-gradient-to-r from-emerald-50 to-white">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <ArrowRightLeft size={16} className="text-emerald-600" />
                ERP Webservice (MsExportador)
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Configura por local la recepción de ventas vía webservice. Este canal es independiente de FTP/SFTP.
              </p>
            </div>
            <button
              type="button"
              onClick={loadExporterWebserviceConfigs}
              disabled={exporterWsLoading || !currentMall?.id || !authToken}
              className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-2"
            >
              <RefreshCw size={13} className={exporterWsLoading ? 'animate-spin' : ''} />
              Recargar
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {exporterWsError && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
              <span>{exporterWsError}</span>
            </div>
          )}

          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
              Local
            </label>
            <select
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 outline-none bg-white font-medium text-sm focus:ring-2 focus:ring-emerald-500"
              value={selectedExporterLocalId}
              onChange={(e) => setSelectedExporterLocalId(e.target.value)}
            >
              <option value="">-- Seleccionar local --</option>
              {(availableStores || []).map((store) => (
                <option key={store.id} value={store.id}>
                  {store.nombre} ({store.codigo_interno || 'sin código'})
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 mt-2">
              Se guarda por local. Selecciona un local, guarda y luego cambia al siguiente para configurarlo.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50">
              <input
                type="checkbox"
                checked={exporterWsDraft.enabled}
                onChange={(e) => setExporterWsDraft((prev) => ({ ...prev, enabled: e.target.checked }))}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span className="text-sm font-medium text-slate-700">Canal habilitado</span>
            </label>

            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                Granularidad por defecto
              </label>
              <select
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 outline-none bg-white font-medium text-sm focus:ring-2 focus:ring-emerald-500"
                value={exporterWsDraft.default_granularity}
                onChange={(e) => setExporterWsDraft((prev) => ({ ...prev, default_granularity: e.target.value as 'transaction' | 'daily' }))}
              >
                <option value="transaction">Transacción</option>
                <option value="daily">Resumen diario</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={exporterWsDraft.allow_transaction}
                onChange={(e) => setExporterWsDraft((prev) => ({ ...prev, allow_transaction: e.target.checked }))}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              Permitir transacción
            </label>
            <label className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={exporterWsDraft.allow_daily}
                onChange={(e) => setExporterWsDraft((prev) => ({ ...prev, allow_daily: e.target.checked }))}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              Permitir resumen diario
            </label>
            <label className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={exporterWsDraft.strict_validation}
                onChange={(e) => setExporterWsDraft((prev) => ({ ...prev, strict_validation: e.target.checked }))}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              Validación estricta
            </label>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
              Notas
            </label>
            <textarea
              rows={3}
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 outline-none bg-white text-sm focus:ring-2 focus:ring-emerald-500"
              placeholder="Ej: ERP activo desde marzo, envío por transacción."
              value={exporterWsDraft.notes}
              onChange={(e) => setExporterWsDraft((prev) => ({ ...prev, notes: e.target.value }))}
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-2">
            <div className="text-xs text-slate-500">
              Contrato fijo: <span className="font-semibold text-slate-700">msmall_sales_v1</span>
            </div>
            <button
              type="button"
              onClick={saveExporterWebserviceConfig}
              disabled={exporterWsSaving || !selectedExporterLocalId || !currentMall?.id || !authToken}
              className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-2"
              title={selectedExporterLocalId ? `Guardar para ${getStoreLabel(selectedExporterLocalId)}` : 'Seleccione un local'}
            >
              {exporterWsSaving ? <RefreshCw size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              {exporterWsSaving ? 'Guardando...' : 'Guardar Configuración'}
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/80">
          <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <Database size={15} className="text-slate-500" />
            Estado Webservice por Local
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Se configura un local a la vez. Haz click en cualquier local para cargar su configuración en el formulario.
          </p>
        </div>

        <div className="p-4">
          {exporterWsLoading ? (
            <div className="text-sm text-slate-500 flex items-center gap-2">
              <RefreshCw size={14} className="animate-spin" />
              Cargando configuración webservice...
            </div>
          ) : exporterWsRowsByLocal.length === 0 ? (
            <div className="text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl p-4">
              No hay locales disponibles para configurar en este mall.
            </div>
          ) : (
            <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
              {exporterWsRowsByLocal.map((row) => {
                const { localId, store, config } = row;
                const isSelected = String(localId) === String(selectedExporterLocalId);
                const storeLabel = store
                  ? `${store.nombre} (${store.codigo_interno || 'sin código'})`
                  : `${localId} (local no encontrado)`;
                return (
                  <button
                    key={`erpws-${localId}`}
                    type="button"
                    onClick={() => setSelectedExporterLocalId(String(localId))}
                    className={`w-full text-left rounded-xl border px-3 py-3 transition-all ${
                      isSelected ? 'border-emerald-300 bg-emerald-50/70' : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-slate-800">{storeLabel}</div>
                        {store?.activo === false && <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800">Cliente inactivo</span>}
                        <div className="text-[11px] text-slate-500 mt-1">
                          {config
                            ? `${config.allow_transaction ? 'Transacción' : 'Sin transacción'} · ${config.allow_daily ? 'Daily' : 'Sin daily'} · Default ${config.default_granularity}`
                            : 'Sin configuración webservice guardada'}
                        </div>
                      </div>
                      <span className={`inline-flex items-center px-2 py-1 rounded-full text-[10px] font-bold ${
                        !config
                          ? 'bg-slate-100 text-slate-600'
                          : config.enabled
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-amber-100 text-amber-700'
                      }`}>
                        {!config ? 'SIN CONFIG' : config.enabled ? 'HABILITADO' : 'DESHABILITADO'}
                      </span>
                    </div>
                    {config?.notes && (
                      <div className="mt-2 text-xs text-slate-600 line-clamp-2">
                        {config.notes}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const closeFormDrawer = () => {
    setShowForm(false);
    setActiveStep(1);
    setTempPassword('');
    setSelectedConnectionId('');
    setShowExplorer(false);
    setBrowserFilesSelection(null);
    setSelectedFilePreview(null);
    setEditingConfig(createDefaultImportConfig());
  };

  const openNewConnectionDrawer = () => {
    setEditingConfig(createDefaultImportConfig());
    setTempPassword('');
    setSelectedConnectionId('');
    setBrowserFilesSelection(null);
    setActiveStep(1);
    setShowForm(true);
  };

  const openEditConnectionDrawer = (config: ImportConfig) => {
    setEditingConfig(config);
    setTempPassword(config.password || '');
    setBrowserFilesSelection(null);
    setActiveStep(1);
    setSelectedConnectionId('');
    setShowForm(true);
  };

  const openQuickAudit = async (config: ImportConfig) => {
    if (!currentMall?.id) {
      setAuditError('Selecciona un mall antes de consultar la auditoria.');
      return;
    }

    setAuditConfig(config);
    setAuditLoading(true);
    setAuditError(null);

    try {
      const logs = await ApiService.getLoadLogs(currentMall.id, authToken);
      const localId = String(config.id || '');
      const localName = String(config.nombre || '').trim().toLowerCase();
      const filteredLogs = (logs || [])
        .filter((log) => {
          const logLocalId = String(log.local_id || '');
          const logLocalName = String(log.local_nombre || '').trim().toLowerCase();
          return (localId && logLocalId === localId) || (localName && logLocalName === localName);
        })
        .slice(0, 30);

      setAuditLogs(filteredLogs);
    } catch (error: any) {
      console.error('Error loading quick audit logs:', error);
      setAuditLogs([]);
      setAuditError(error?.message || 'No se pudo cargar el monitor de carga para este local.');
    } finally {
      setAuditLoading(false);
    }
  };

  const closeQuickAudit = () => {
    setAuditConfig(null);
    setAuditLogs([]);
    setAuditError(null);
    setAuditLoading(false);
  };

  const resetManualExecutionState = () => {
    batchCancelRef.current = false;
    setManualFiles([]);
    setManualLoading(false);
    setManualLoadError(null);
    setExecutingFile(null);
    setUnmarkingFile(null);
    setFileStatuses({});
    setBatchMask('*');
    setBatchLimit(30);
    setBatchProgress(initialBatchProgress);
  };

  const closeManualModal = () => {
    setShowManualModal(false);
    setActiveConfigId(null);
    resetManualExecutionState();
  };

  const closeProgressResult = () => {
    if (progressStep !== 'complete' && progressStep !== 'error') return;
    setShowProgressModal(false);
    setExecutingFile(null);
    if (activeConfigId) {
      void refreshFileList(activeConfigId);
    }
  };

  const handleTestConnection = async () => {
    if (testingConnection) return;
    const rangeError = getImportRangeError(editingConfig);
    if (rangeError) {
      alert(rangeError);
      return;
    }
    const currentPreview = previewVersion.current;
    setInvuposPreview(null);
    if (editingConfig.protocolo === 'API' && selectedApiProvider === 'ventas_plazas') {
      if (!editingConfig.host.trim()) {
        alert('Indica el endpoint del proveedor API.');
        return;
      }
      if (!editingConfig.ruta_remota.trim() || editingConfig.ruta_remota === '.') {
        alert('Indica el ID TPV del proveedor API.');
        return;
      }
      if (!tempPassword.trim() && !hasStoredCredential && !editingConfig.password?.trim()) {
        alert('Indica el token JWT de Ventas Plazas.');
        return;
      }
    }
    console.log("Iniciando prueba de conexión...");
    setTestingConnection(true);
    try {
      const testConfig = editingConfig.protocolo === 'API'
        ? { ...editingConfig, constants: { ...editingConfig.constants, provider: selectedApiProvider } }
        : editingConfig;
      const result = await ApiService.testConnection(testConfig, tempPassword, authToken);
      if (isInvuposApi) {
        if (previewVersion.current !== currentPreview) return;
        if (result.success && result.preview) {
          setInvuposPreview(result.preview);
          return;
        }
      }
      alert(result.message);
    } catch (error: any) {
      console.error("Error en handleTestConnection:", error);
      alert("Error inesperado en prueba de conexión: " + (error.message || error));
    } finally {
      console.log("Finalizando estado de prueba.");
      setTestingConnection(false);
    }
  };

  const applySavedConnection = (connectionId: string) => {
    setSelectedConnectionId(connectionId);
    if (!connectionId) return;
    const conn = remoteConnections.find(c => c.id === connectionId);
    if (!conn) return;

    setEditingConfig(prev => ({
      ...prev,
      protocolo: conn.protocolo,
      host: conn.host,
      puerto: conn.puerto,
      usuario: conn.usuario,
      ruta_remota: conn.ruta_base || prev.ruta_remota
    }));
    setTempPassword(conn.password || '');
  };

  const handleSaveCurrentAsConnection = async () => {
    if (!currentMall?.id) {
      alert("Selecciona un mall antes de guardar conexiones.");
      return;
    }
    if (editingConfig.protocolo === 'LOCAL' || editingConfig.protocolo === 'WEBSERVICE') {
      alert("Las conexiones guardadas aplican solo para FTP/SFTP.");
      return;
    }
    if (!editingConfig.host || !editingConfig.usuario) {
      alert("Completa host y usuario antes de guardar la conexión.");
      return;
    }

    const suggestedName = `${editingConfig.nombre || 'Conexión'} - ${editingConfig.usuario}@${editingConfig.host}`;
    const name = window.prompt("Nombre para esta conexión guardada:", suggestedName)?.trim();
    if (!name) return;

    try {
      const saved = await ApiService.saveRemoteConnection({
        mall_id: currentMall.id,
        nombre: name,
        protocolo: editingConfig.protocolo,
        host: editingConfig.host.trim(),
        puerto: Number(editingConfig.puerto) || (editingConfig.protocolo === 'SFTP' ? 22 : 21),
        usuario: editingConfig.usuario.trim(),
        password: tempPassword || editingConfig.password || '',
        ruta_base: editingConfig.ruta_remota || '.'
      }, authToken);
      await loadRemoteConnections();
      setSelectedConnectionId(saved.id);
      alert("Conexión guardada correctamente.");
    } catch (error: any) {
      alert(`No se pudo guardar la conexión: ${error.message || error}`);
    }
  };

  const handleDeleteSavedConnection = async () => {
    if (!selectedConnectionId) {
      alert("Selecciona una conexión guardada para eliminar.");
      return;
    }
    if (!confirm("¿Eliminar esta conexión guardada?")) return;

    try {
      await ApiService.deleteRemoteConnection(selectedConnectionId, authToken);
      setSelectedConnectionId('');
      await loadRemoteConnections();
      alert("Conexión eliminada.");
    } catch (error: any) {
      alert(`No se pudo eliminar: ${error.message || error}`);
    }
  };

  const handleSave = async () => {
    // Validar mapeo mínimo

    if (!editingConfig.id) {
      alert('Selecciona el local existente al que pertenece este importador.');
      return;
    }
    const selectedStore = availableStores.find((store) => String(store.id) === String(editingConfig.id));
    if (!selectedStore) {
      alert('El local seleccionado no está activo o no pertenece al mall actual.');
      return;
    }

    const missing = editingConfig.protocolo === 'API'
      ? []
      : STANDARD_FIELDS.filter(f => f.required && !hasFieldMappingValue(editingConfig, f.key));
    if (missing.length > 0) {
      alert(`Faltan campos obligatorios en el mapeo: ${missing.map(m => m.label).join(', ')}`);
      return;
    }

    if (editingConfig.protocolo !== 'API' && CALCULATED_FIELDS.some(field => getFieldMappingMode(editingConfig, field) === 'CALCULATED' && !hasFieldMappingValue(editingConfig, field))) {
      alert('Completa las dos columnas y la operación de cada campo calculado.');
      return;
    }

    // Logic Check: If frequency is automated (not manual), path should likely be a folder, not a file
    const isAutomated = editingConfig.frecuencia !== 'manual';
    const looksLikeFile = editingConfig.ruta_remota.match(/\.[a-zA-Z0-9]+$/);

    if (isAutomated && looksLikeFile) {
      if (!confirm(`Advertencia: Has configurado una frecuencia automática (${editingConfig.frecuencia}) pero la ruta parece ser un archivo específico (${editingConfig.ruta_remota}).\n\nPara automatización, generalmente se debe apuntar a la CARPETA donde llegarán los nuevos archivos.\n\n¿Deseas continuar de todos modos?`)) {
        return;
      }
    }

    const importRangeError = getImportRangeError(editingConfig);
    if (importRangeError) {
      alert(importRangeError);
      return;
    }
    if (editingConfig.protocolo === 'API' && !isInvuposApi && apiDateMode === 'custom') {
      const startDate = editingConfig.constants?.[studioGStartDateKey];
      const endDate = editingConfig.constants?.[studioGEndDateKey];
      if (!startDate || !endDate) {
        alert('Selecciona fecha inicio y fecha fin para el rango de consulta API.');
        return;
      }
      if (startDate > endDate) {
        alert('La fecha inicio no puede ser posterior a la fecha fin.');
        return;
      }
    }

    if (editingConfig.protocolo === 'API') {
      if (!editingConfig.host.trim()) {
        alert('Indica el endpoint del proveedor API.');
        return;
      }
      if (selectedApiProvider !== 'cookieontop' && (!editingConfig.ruta_remota.trim() || editingConfig.ruta_remota === '.')) {
        alert(selectedApiProvider === 'invupos' ? 'Indica la ruta de consulta InvuPOS.' : 'Indica el ID TPV del proveedor API.');
        return;
      }
      if (selectedApiProvider === 'cookieontop' && editingConfig.ruta_remota.trim() && editingConfig.ruta_remota !== '.' && !/^[1-9][0-9]*$/.test(editingConfig.ruta_remota.trim())) {
        alert('El ID TPV opcional debe ser un entero mayor que cero.');
        return;
      }
      if (selectedApiProvider === 'studio_g' && !editingConfig.usuario.trim()) {
        alert('Indica el Client ID de Studio G.');
        return;
      }
      const existingApiConfig = configs.some(config => config.id === editingConfig.id && config.protocolo === 'API');
      if (!existingApiConfig && !tempPassword.trim() && !editingConfig.password?.trim()) {
        alert(
          selectedApiProvider === 'ventas_plazas' ? 'Indica el token JWT de Ventas Plazas.' : selectedApiProvider === 'beauty_korean' ? 'Indica la API key de Beauty Korean.' : selectedApiProvider === 'tmpos' ? 'Indica el token Bearer de TMPos.' : selectedApiProvider === 'cookieontop' ? 'Indica el token Bearer de CookieOnTop.' : selectedApiProvider === 'invupos'
            ? 'Indica la APIKEY de InvuPOS.'
            : selectedApiProvider === 'bundaberg'
              ? 'Indica la API key de Bundaberg.'
              : 'Indica el Client Secret de Studio G.'
        );
        return;
      }
    }

    if (editingConfig.protocolo === 'WEBSERVICE') {
      if (!editingConfig.host.trim()) {
        alert('Indica el endpoint HTTPS del WebService.');
        return;
      }
      const rangeError = getWebserviceRangeValidationError(editingConfig);
      if (rangeError) {
        alert(rangeError);
        return;
      }
      if (isMalalaWebservice && !editingConfig.usuario.trim()) {
        alert('Indica el usuario del API de MALALA.');
        return;
      }
      const existingWebserviceConfig = configs.some(
        config => config.id === editingConfig.id && config.protocolo === 'WEBSERVICE'
      );
      if (!existingWebserviceConfig && !tempPassword.trim() && !editingConfig.password?.trim()) {
        alert(isMalalaWebservice ? 'Indica el Client Secret del API de MALALA.' : 'Indica el token Bearer del WebService.');
        return;
      }
    }

    const configToSave = {
      ...withWebserviceDefaults(editingConfig),
      password: tempPassword || editingConfig.password
    };
    try {
      await ApiService.saveImportConfig(configToSave, currentMall?.id);
      closeFormDrawer();
      loadConfigs();
    } catch (error: any) {
      console.error("Error saving config:", error);
      alert(`Error al guardar configuración: ${error.message || error}`);
    }
  };

  const refreshFileList = async (configId: string, configOverride?: ImportConfig) => {
    const config = configOverride || configs.find(c => c.id === configId);
    if (!config) return;

    setManualLoading(true);
    setManualLoadError(null);
    try {
      const files = await ApiService.listRemoteFiles(config, authToken);
      setManualFiles(files);
    } catch (error: any) {
      console.error(error);
      setManualFiles([]);
      setManualLoadError(
        typeof error === 'string'
          ? error
          : (error?.message || 'No se pudo consultar la ruta remota guardada.')
      );
    } finally {
      setManualLoading(false);
    }
  };

  const stopManualBatch = () => {
    batchCancelRef.current = true;
    setBatchProgress(prev => ({
      ...prev,
      message: 'Deteniendo lote al finalizar el archivo actual...'
    }));
  };

  const handleExecuteManualBatch = async () => {
    if (!activeConfigId) return;
    const config = configs.find(c => c.id === activeConfigId);
    if (!config) return;
    if (!hasRequiredMapping(config)) {
      alert('Configura primero el mapeo obligatorio (Factura, Fecha, Código Local, Total Bruto) antes de procesar en lote.');
      return;
    }

    const safeLimit = Number.isFinite(batchLimit) && batchLimit > 0 ? Math.trunc(batchLimit) : 30;
    const candidates = filteredBatchCandidates.slice(0, safeLimit);
    const skipped = Math.max(filteredBatchCandidates.length - candidates.length, 0);

    if (candidates.length === 0) {
      alert('No hay archivos que coincidan con la máscara para procesar en lote.');
      return;
    }

    batchCancelRef.current = false;
    setBatchProgress({
      running: true,
      total: candidates.length,
      processed: 0,
      success: 0,
      failed: 0,
      skipped,
      currentFile: '',
      message: `Iniciando lote (${candidates.length} archivos)...`
    });

    let processed = 0;
    let success = 0;
    let failed = 0;

    for (const file of candidates) {
      if (batchCancelRef.current) break;

      setBatchProgress(prev => ({
        ...prev,
        currentFile: file.nombre,
        message: `Procesando ${file.nombre}...`
      }));

      try {
        const isLargeRemoteFile = Number(file?.tamano || 0) >= 15 * 1024 * 1024;
        const result = await ApiService.executeManualImport(
          config,
          file.nombre,
          authToken,
          { largeFile: isLargeRemoteFile }
        );
        const records = Number(result?.records_processed || 0);
        const ok = (result?.status === 'success' || result?.status === 'partial') && records > 0;

        if (ok) {
          success += 1;
          setFileStatuses(prev => ({ ...prev, [file.nombre]: 'success' }));
        } else {
          failed += 1;
          setFileStatuses(prev => ({ ...prev, [file.nombre]: 'error' }));
        }
      } catch (error) {
        failed += 1;
        setFileStatuses(prev => ({ ...prev, [file.nombre]: 'error' }));
      } finally {
        processed += 1;
        setBatchProgress(prev => ({
          ...prev,
          processed,
          success,
          failed
        }));
      }
    }

    const cancelled = batchCancelRef.current;
    setBatchProgress(prev => ({
      ...prev,
      running: false,
      currentFile: '',
      message: cancelled
        ? `Lote detenido. ${success} OK, ${failed} con error, ${processed}/${prev.total} procesados.`
        : `Lote completado. ${success} OK, ${failed} con error, ${processed}/${prev.total} procesados.`
    }));

    if (activeConfigId) {
      await refreshFileList(activeConfigId);
    }
    await loadConfigs();
  };

  const handleSyncNow = async (id: string, name: string, configOverride?: ImportConfig) => {
    resetManualExecutionState();
    setActiveConfigId(id);
    const config = configOverride || configs.find(c => c.id === id);
    if (!config) {
      alert("Configuración no encontrada.");
      return;
    }

    if (configOverride) {
      setConfigs(previous => previous.map(item => item.id === id ? configOverride : item));
    }

    setShowManualModal(true);
    await refreshFileList(id, config);
  };

  const handleSyncCurrentEditor = async () => {
    if (!editingConfig.id) {
      alert('Selecciona el local existente antes de procesar el WebService.');
      return;
    }
    const rangeError = getImportRangeError(editingConfig) || getWebserviceRangeValidationError(editingConfig);
    if (rangeError) {
      alert(rangeError);
      return;
    }

    const configToExecute = {
      ...withWebserviceDefaults(editingConfig),
      password: tempPassword || editingConfig.password
    };
    try {
      await ApiService.saveImportConfig(configToExecute, currentMall?.id);
      closeFormDrawer();
      await handleSyncNow(configToExecute.id, configToExecute.nombre, configToExecute);
    } catch (error: any) {
      console.error('Error saving visible WebService range before execution:', error);
      alert(`No se pudo guardar el rango antes de procesar: ${error?.message || error}`);
    }
  };

  const hasRequiredMapping = (config: ImportConfig) => {
    if (config.protocolo === 'API') return true;
    const requiredFields = ['factura_numero', 'fecha_venta', 'local_codigo', 'total_bruto'];
    return requiredFields.every(field => hasFieldMappingValue(config, field));
  };

  const isHeaderEnabled = (config: ImportConfig) => (config.constants?.['_has_header'] ?? 'true') !== 'false';
  const getDataStartRow = (config: ImportConfig) => {
    const fallback = isHeaderEnabled(config) ? 2 : 1;
    const raw = Number(config.constants?.['_data_start_row']);
    return Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : fallback;
  };
  const formatDelimiter = (delimiter?: string | null) => {
    if (!delimiter) return 'No detectado';
    if (delimiter === '\t') return 'TAB';
    if (delimiter === ';') return '; (punto y coma)';
    if (delimiter === ',') return ', (coma)';
    if (delimiter === '|') return '| (pipe)';
    return delimiter;
  };

  const hasDataRowsInAnalysis = (analysis: any): boolean => {
    const sampleRow = analysis?.sample_row || {};
    const sampleHasValues = Object.values(sampleRow).some(v => String(v ?? '').trim() !== '');
    if (sampleHasValues) return true;

    const previewLines = Array.isArray(analysis?.raw_preview_lines)
      ? analysis.raw_preview_lines.filter((line: string) => String(line || '').trim() !== '')
      : [];
    const headerCount = Array.isArray(analysis?.csv_headers) ? analysis.csv_headers.length : 0;

    if (previewLines.length === 0) return false;
    if (previewLines.length === 1 && headerCount > 0) return false;
    return previewLines.length > 1;
  };

  const maskToRegex = (rawMask: string): RegExp => {
    const normalized = String(rawMask || '*').trim() || '*';
    const wildcardMask = normalized.replace(/%/g, '*');
    // Escape regex tokens first, then restore wildcard semantics for * and ?.
    const escaped = wildcardMask.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
    const regexPattern = `^${escaped.replace(/\\\*/g, '.*').replace(/\\\?/g, '.')}$`;
    try {
      return new RegExp(regexPattern, 'i');
    } catch {
      // Never break rendering due to malformed masks.
      return /.*/i;
    }
  };

  const filteredBatchCandidates = useMemo(() => {
    const matcher = maskToRegex(batchMask);
    const nonProcessed = (manualFiles || []).filter((f) => !/^PR_/i.test(f.nombre));
    const matched = nonProcessed.filter((f) => matcher.test(f.nombre));
    return matched.sort((a, b) => {
      const at = new Date(a.fecha).getTime();
      const bt = new Date(b.fecha).getTime();
      if (Number.isFinite(at) && Number.isFinite(bt) && at !== bt) return at - bt; // Oldest first
      return String(a.nombre || '').localeCompare(String(b.nombre || ''));
    });
  }, [manualFiles, batchMask]);

  const resolveProcessedCountFromLogs = async (config: ImportConfig, filename: string): Promise<number | null> => {
    try {
      const logs = await ApiService.getLoadLogs(currentMall?.id, authToken);
      const localId = String(config.id || '');
      const targetLog = (logs || []).find((log: any) =>
        log?.archivo === filename &&
        String(log.local_id || '') === localId &&
        (log?.estado === 'exito' || log?.estado === 'parcial')
      );

      const structuredCount = Number(targetLog?.records_processed);
      if (Number.isFinite(structuredCount)) return structuredCount;
      if (!targetLog?.mensaje) return null;

      const match = String(targetLog.mensaje).match(/(\d+)\s+registros/i);
      if (!match) return null;

      const parsed = Number(match[1]);
      return Number.isFinite(parsed) ? parsed : null;
    } catch (error) {
      console.warn("No se pudo resolver contador desde logs:", error);
      return null;
    }
  };

  const tryRecoverSuccessfulImport = async (
    config: ImportConfig,
    filename: string
  ): Promise<{
    recovered: boolean;
    processedCount: number | null;
    latestFiles: { nombre: string, fecha: string | null, tamano: number }[];
    renamedExists: boolean;
    originalExists: boolean;
  }> => {
    let latestFiles: { nombre: string, fecha: string | null, tamano: number }[] = [];
    try {
      latestFiles = await ApiService.listRemoteFiles(config, authToken);
    } catch (error) {
      console.warn("No se pudo listar archivos remotos al intentar recuperar la ejecución:", error);
    }

    const renamedExists = latestFiles.some((file) => file.nombre === `PR_${filename}`);
    const originalExists = latestFiles.some((file) => file.nombre === filename);
    const processedCount = await resolveProcessedCountFromLogs(config, filename);
    const recovered = (renamedExists && !originalExists) || ((processedCount || 0) > 0);

    return {
      recovered,
      processedCount,
      latestFiles,
      renamedExists,
      originalExists
    };
  };

  const handleExecuteManualFile = async (filename: string) => {
    if (!activeConfigId) return;
    const config = configs.find(c => c.id === activeConfigId);
    if (!config) return;
    const targetFile = (manualFiles || []).find((file) => file.nombre === filename);
    const isLargeRemoteFile = Number(targetFile?.tamano || 0) >= 15 * 1024 * 1024;
    const analysisTimeoutMs = (isLargeRemoteFile || filename.toLowerCase().endsWith('.json')) ? 420000 : 180000;
    const mappingReady = hasRequiredMapping(config);

    setExecutingFile(filename);
    setShowProgressModal(true);
    setProgressStep('downloading');
    setProgressMessage(`Conectando al servidor y descargando ${filename}...`);
    setProgressRecords(0);

    try {
      if (!mappingReady) {
        // First load or incomplete mapping: analyze remote structure before processing.
        console.log("Analizando estructura del archivo:", filename);
        setProgressStep('processing');
        setProgressMessage(
          isLargeRemoteFile
            ? 'Analizando estructura del archivo grande. La primera carga puede tardar varios minutos...'
            : 'Analizando estructura del archivo...'
        );
        const analysis = await ApiService.analyzeSingleFile(
          config,
          filename,
          authToken,
          { timeoutMs: analysisTimeoutMs }
        );

        if (!hasDataRowsInAnalysis(analysis)) {
          const previewLines = Array.isArray(analysis?.raw_preview_lines)
            ? analysis.raw_preview_lines.filter((line: string) => String(line || '').trim() !== '')
            : [];

          if (previewLines.length === 0) {
            setProgressStep('error');
            setProgressMessage('⚠️ El archivo seleccionado no contiene filas de data para importar (vacío o solo encabezado).');
            setFileStatuses(prev => ({ ...prev, [filename]: 'error' }));
            return;
          }

          console.warn("Análisis preliminar sin filas detectadas, pero hay contenido crudo. Se intentará procesar.");
          setProgressStep('processing');
          setProgressMessage('⚠️ El análisis preliminar no detectó filas con certeza, intentando procesar el archivo...');
        }

        const requiredFields = ['factura_numero', 'fecha_venta', 'local_codigo', 'total_bruto'];
        const currentMapping = analysis.current_mapping || {};
        const missingFields = requiredFields.filter(f => !currentMapping[f]);

        if (missingFields.length > 0 || (analysis.csv_headers || []).length === 0) {
          console.log("Mapeo incompleto o sin headers, mostrando modal");
          setShowProgressModal(false);
          setMappingData({
            fileHeaders: analysis.csv_headers,
            suggestedMapping: analysis.suggested_mapping,
            currentMapping: analysis.current_mapping,
            currentConstants: config.constants || {},
            sampleRow: analysis.sample_row,
            filename: filename
          });
          setShowManualModal(false); // Close the manual files modal
          setShowMappingModal(true);
          setExecutingFile(null);
          return;
        }
      } else {
        console.log("Mapeo requerido detectado, omitiendo análisis remoto previo");
        setProgressStep('processing');
        setProgressMessage('Mapeo existente detectado. Omitiendo análisis previo y preparando inserción...');
      }

      // Step 2: If mapping is OK, process directly
      console.log("Mapeo completo, procesando directamente");
      setProgressStep('inserting');
      setProgressMessage(
        isLargeRemoteFile
          ? 'Procesando archivo grande e insertando registros. Esto puede tardar varios minutos...'
          : 'Procesando e insertando registros en la base de datos...'
      );

      const result = await ApiService.executeManualImport(
        config,
        filename,
        authToken,
        { largeFile: isLargeRemoteFile }
      );

      setProgressRecords(result.records_processed || 0);

      if (result.status === 'success' || result.status === 'partial') {
        setProgressStep('complete');
        setProgressMessage(result.message || `✅ Importación exitosa: ${result.records_processed} registros procesados`);
        setFileStatuses(prev => ({ ...prev, [filename]: 'success' }));

        // Auto-close after 3 seconds only on success
        setTimeout(() => {
          setShowProgressModal(false);
          if (activeConfigId) refreshFileList(activeConfigId);
        }, 3000);
      } else {
        setProgressStep('error');
        setProgressMessage(result.message || '❌ Error en la importación');
        setFileStatuses(prev => ({ ...prev, [filename]: 'error' }));
      }
    } catch (error: any) {
      const errorMsg = String(error?.message || error || '');
      console.error(error);

      if (
        errorMsg.includes('Timeout ejecutando importación remota') ||
        errorMsg.includes('ERR_NETWORK_CHANGED') ||
        errorMsg.includes('Failed to fetch') ||
        errorMsg.includes('No se pudo confirmar la importación')
      ) {
        try {
          const recovery = await tryRecoverSuccessfulImport(config, filename);

          if (recovery.recovered) {
            const processedCount = recovery.processedCount;
            if (processedCount && processedCount > 0) {
              setProgressRecords(processedCount);
            }
            setProgressStep('complete');
            setProgressMessage(
              recovery.renamedExists && !recovery.originalExists
                ? (
                  processedCount && processedCount > 0
                    ? `La confirmación tardó demasiado, pero el archivo se procesó correctamente (${processedCount} registros).`
                    : 'La confirmación tardó demasiado, pero el archivo quedó procesado y renombrado con PR_.'
                )
                : `La confirmación tardó demasiado, pero el monitor reporta ${processedCount || 0} registros procesados.`
            );
            setFileStatuses(prev => ({ ...prev, [filename]: 'success' }));
            if (recovery.latestFiles.length > 0) {
              setManualFiles(recovery.latestFiles);
            }
            return;
          }
        } catch (checkErr) {
          console.warn("No se pudo verificar estado post error de red:", checkErr);
        }
      }

      setProgressStep('error');
      setProgressMessage("❌ Error en ejecución: " + (error.message || error));
      setFileStatuses(prev => ({ ...prev, [filename]: 'error' }));
    } finally {
      setExecutingFile(null);
      void loadConfigs();
      // Only auto-close if successful or partial, NOT on error
      // Check current progressStep is tricky here due to closure, so we rely on checks above/logic
      // Actually, we can just check if we are NOT in error state? 
      // It's safer to remove auto-close here and put it inside the success block above.
    }
  };

  const handleMappingConfirm = async (mapping: Record<string, string>, constants: Record<string, string>) => {
    if (!activeConfigId || !mappingData) return;
    const config = configs.find(c => c.id === activeConfigId);
    if (!config) return;
    const targetFilename = mappingData.filename;
    const updatedConfig = {
      ...config,
      mapping: { ...mapping },
      constants
    };

    setShowMappingModal(false);
    setExecutingFile(targetFilename);

    // Show progress modal
    setShowProgressModal(true);
    setProgressStep('downloading');
    setProgressMessage(`Conectando al servidor y descargando ${targetFilename}...`);
    setProgressRecords(0);

    try {
      console.log("Mapping recibido del modal:", mapping);
      console.log("Constants recibidos del modal:", constants);

      console.log("Configuración actualizada a enviar:", updatedConfig);

      // Show processing step
      setProgressStep('processing');
      setProgressMessage('Aplicando mapeo de campos personalizado...');

      // Show inserting step
      const isLargeRemoteFile = Number((manualFiles || []).find((file) => file.nombre === targetFilename)?.tamano || 0) >= 15 * 1024 * 1024;
      setProgressStep('inserting');
      setProgressMessage(
        isLargeRemoteFile
          ? 'Procesando archivo grande e insertando registros. Esto puede tardar varios minutos...'
          : 'Procesando e insertando registros en la base de datos...'
      );

      // Execute import with updated mapping
      const result = await ApiService.executeManualImport(
        updatedConfig,
        targetFilename,
        authToken,
        { largeFile: isLargeRemoteFile }
      );

      setProgressRecords(result.records_processed || 0);

      console.log("Resultado completo:", result);

      if (result.status === 'success' || result.status === 'partial') {
        setProgressStep('complete');
        let successMessage = result.message || `✅ Importación exitosa: ${result.records_processed} registros procesados`;
        if (result.errors && result.errors.length > 0) {
          successMessage += ` (${result.errors.length} errores parciales)`;
        }
        setProgressMessage(successMessage);
        setFileStatuses(prev => ({ ...prev, [targetFilename]: 'success' }));

        // Auto-close after 3 seconds on success
        setTimeout(() => {
          setShowProgressModal(false);
          setShowManualModal(true); // Re-open file list
          if (activeConfigId) refreshFileList(activeConfigId);
        }, 3000);
      } else {
        setProgressStep('error');
        setProgressMessage(result.message || '❌ Error en la importación');
        setFileStatuses(prev => ({ ...prev, [targetFilename]: 'error' }));
      }

      setMappingData(null);
    } catch (error: any) {
      console.error(error);
      const errorMsg = String(error?.message || error || '');
      if (
        errorMsg.includes('Timeout ejecutando importación remota') ||
        errorMsg.includes('ERR_NETWORK_CHANGED') ||
        errorMsg.includes('Failed to fetch') ||
        errorMsg.includes('No se pudo confirmar la importación')
      ) {
        try {
          const recovery = await tryRecoverSuccessfulImport(updatedConfig, targetFilename);
          if (recovery.recovered) {
            const processedCount = recovery.processedCount;
            if (processedCount && processedCount > 0) {
              setProgressRecords(processedCount);
            }
            setProgressStep('complete');
            setProgressMessage(
              processedCount && processedCount > 0
                ? `La confirmación tardó demasiado, pero el archivo se procesó correctamente (${processedCount} registros).`
                : 'La confirmación tardó demasiado, pero el archivo quedó procesado correctamente.'
            );
            setFileStatuses(prev => ({ ...prev, [targetFilename]: 'success' }));
            if (recovery.latestFiles.length > 0) {
              setManualFiles(recovery.latestFiles);
            }
            setTimeout(() => {
              setShowProgressModal(false);
              setShowManualModal(true);
              if (activeConfigId) refreshFileList(activeConfigId);
            }, 3000);
            return;
          }
        } catch (checkErr) {
          console.warn("No se pudo verificar estado post error de confirmación:", checkErr);
        }
      }
      setProgressStep('error');
      setProgressMessage("❌ Error procesando archivo: " + (error.message || error));
      setFileStatuses(prev => ({ ...prev, [targetFilename]: 'error' }));
    } finally {
      setExecutingFile(null);
      void loadConfigs();
    }
  };

  const handleDelete = async (id: string) => {
    if (confirm('¿Seguro que desea eliminar esta configuración de importación?')) {
      await ApiService.deleteImportConfig(id);
      loadConfigs();
    }
  };

  const handleUnmarkFile = async (filename: string) => {
    if (!activeConfigId) return;
    const config = configs.find(c => c.id === activeConfigId);
    if (!config) return;

    setUnmarkingFile(filename);
    try {
      const result = await ApiService.unmarkFile(config, filename, authToken);
      alert(result.message || 'Archivo desmarcado correctamente');

      // Refresh file list
      const files = await ApiService.listRemoteFiles(config, authToken);
      setManualFiles(files);

      // Clear status for the old filename
      const newFilename = result.new_name;
      if (newFilename) {
        setFileStatuses(prev => {
          const updated = { ...prev };
          delete updated[filename];
          return updated;
        });
      }
    } catch (error: any) {
      console.error(error);
      alert('Error desmarcando archivo: ' + (error.message || error));
    } finally {
      setUnmarkingFile(null);
    }
  };


  const handleOpenExplorer = async (initialPath: string) => {
    console.log("Opening explorer with path:", initialPath);
    console.log("Config:", editingConfig.host, editingConfig.usuario, "Pass len:", tempPassword.length);
    setShowExplorer(true);
    setExplorerLoading(true);

    try {
      const localInitialPath =
        editingConfig.protocolo === 'LOCAL' &&
        (!initialPath || initialPath === '.' || initialPath === './' || initialPath === '/app')
          ? ''
          : initialPath;

      console.log("Calling ApiService.exploreDirectory...");
      const data = await ApiService.exploreDirectory(
        localInitialPath,
        editingConfig.protocolo,
        editingConfig.host,
        editingConfig.puerto,
        editingConfig.usuario,
        tempPassword,
        authToken,
        editingConfig.id
      );
      console.log("Explorer data received:", data);
      setExplorerPath(data.ruta_actual);
      setExplorerItems(data.items);
    } catch (error: any) {
      console.error(error);
      alert("Error al abrir explorador: " + (error.message || error));
      setExplorerItems([]);
    }
    setExplorerLoading(false);
  };

  const handlePickBrowserFiles = () => {
    try {
      const openFilePicker = (window as any).showOpenFilePicker as undefined | ((opts?: any) => Promise<any[]>);
      if (typeof openFilePicker === 'function') {
        openFilePicker({
          multiple: true,
          types: [
            {
              description: 'Archivos de importación',
              accept: {
                'text/csv': ['.csv'],
                'text/plain': ['.txt'],
                'application/json': ['.json'],
                'application/xml': ['.xml'],
                'text/xml': ['.xml']
              }
            }
          ]
        }).then((handles) => {
          if (!handles || handles.length === 0) return;
          const names = handles.map((h: any) => String(h?.name || 'archivo'));
          setBrowserFilesSelection({
            count: handles.length,
            names: names.slice(0, 5)
          });
          if (handles.length === 1) {
            setEditingConfig(prev => ({ ...prev, tipo_archivo: detectFileType(names[0]) }));
          }
        }).catch((err: any) => {
          const msg = String(err?.message || err || '').toLowerCase();
          if (msg.includes('abort') || msg.includes('cancel')) return;
          browserFilesInputRef.current?.click();
        });
        return;
      }

      browserFilesInputRef.current?.click();
    } catch (error: any) {
      console.error(error);
      alert('No se pudo abrir el selector de archivos del navegador.');
    }
  };

  const handleBrowserFilesInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const names = files.map((f) => f.name);
    setBrowserFilesSelection({
      count: files.length,
      names: names.slice(0, 5)
    });
    if (files.length === 1) {
      setEditingConfig(prev => ({ ...prev, tipo_archivo: detectFileType(files[0].name) }));
    }

    // Allow re-selecting the same file(s).
    e.target.value = '';
  };

  const handleNavigateExplorer = async (path: string) => {
    setExplorerLoading(true);
    try {
      const data = await ApiService.exploreDirectory(
        path,
        editingConfig.protocolo,
        editingConfig.host,
        editingConfig.puerto,
        editingConfig.usuario,
        tempPassword,
        authToken,
        editingConfig.id
      );
      setExplorerPath(data.ruta_actual);
      setExplorerItems(data.items);
    } catch (error: any) {
      console.error(error);
      alert("Error al navegar: " + (error.message || error));
      setExplorerItems([]);
    }
    setExplorerLoading(false);
  };

  const handleSelectDirectory = (path: string) => {
    setEditingConfig({ ...editingConfig, ruta_remota: path });
    setShowExplorer(false);
  };

  const detectFileType = (filename: string): ImportConfig['tipo_archivo'] => {
    const lowerName = filename.toLowerCase();
    if (lowerName.endsWith('.json')) return 'JSON';
    if (lowerName.endsWith('.xml')) return 'XML';
    if (lowerName.endsWith('.txt')) return 'TXT';
    if (lowerName.endsWith('.csv')) return 'CSV';
    return editingConfig.tipo_archivo;
  };

  const handleSelectExplorerFile = (item: { nombre: string, ruta: string, es_dir: boolean }) => {
    setShowExplorer(false);
    setFetchingHeaders(true);
    setSelectedFilePreview(null);

    const newConfig = {
      ...editingConfig,
      ruta_remota: item.ruta,
      tipo_archivo: detectFileType(item.nombre)
    };
    setEditingConfig(newConfig);

    ApiService.analyzeRemoteMapping(newConfig, tempPassword, item.ruta, authToken)
      .then(result => {
        setRemoteHeaders(result.csv_headers || []);
        setSelectedFilePreview({
          filename: item.nombre,
          lines: Array.isArray(result.raw_preview_lines) ? result.raw_preview_lines : [],
          analysisType: result.analysis_type || newConfig.tipo_archivo || null,
          detectedDelimiter: result.detected_delimiter ?? null,
          detectedHasHeader: typeof result.detected_has_header === 'boolean' ? result.detected_has_header : null
        });
        setEditingConfig(prev => {
          const nextMapping: Record<string, string> = { ...prev.mapping };
          if (result.suggested_mapping) {
            Object.entries(result.suggested_mapping).forEach(([field, suggestion]: [string, any]) => {
              nextMapping[field] = suggestion.csv_header;
            });
          }
          return { ...prev, mapping: nextMapping };
        });
        setActiveStep(2);
      })
      .catch(err => {
        console.error(err);
        const msg = String(err?.message || err || "Error analizando archivo");
        alert("Error analizando archivo: " + msg);
      })
      .finally(() => setFetchingHeaders(false));
  };

  const renderExplorerModal = () => (
    showExplorer && (
      <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
        <div className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden animate-in slide-in-from-bottom-4 duration-300 flex flex-col max-h-[80vh]">
          <div className="bg-slate-50 p-3 border-b border-slate-100 flex justify-between items-center">
            <div className="min-w-0 max-w-[85%]">
              <span className="text-[10px] font-bold text-slate-500 truncate block">{explorerPath}</span>
              {editingConfig.protocolo === 'LOCAL' && (
                <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 inline-block mt-1">
                  Directorio local (servidor): muestra carpetas del servidor donde corre MsMall
                </span>
              )}
            </div>
            <button onClick={() => setShowExplorer(false)} className="text-slate-400 hover:text-slate-600"><XCircle size={14} /></button>
          </div>
          <div className="max-h-60 overflow-y-auto p-2 space-y-1">
            {explorerLoading ? (
              <div className="py-8 text-center"><RefreshCw className="animate-spin mx-auto text-indigo-400" size={20} /></div>
            ) : (
              <>
                {(explorerItems || []).map((item, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-2 hover:bg-indigo-50 rounded-lg cursor-pointer group transition-colors"
                    onClick={() => {
                      if (item.nombre === '..') {
                        handleNavigateExplorer(item.ruta);
                        return;
                      }
                      if (item.es_dir) {
                        handleNavigateExplorer(item.ruta);
                        return;
                      }
                      handleSelectExplorerFile(item);
                    }}
                  >
                    <div className="flex items-center gap-2">
                      {item.es_dir ? <FolderOpen size={16} className="text-indigo-400" /> : <FileText size={16} className="text-slate-400" />}
                      <span className="text-sm text-slate-700 font-medium">{item.nombre}</span>
                    </div>
                    {item.nombre !== '..' && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (item.es_dir) {
                            handleSelectDirectory(item.ruta);
                          } else {
                            handleSelectExplorerFile(item);
                          }
                        }}
                        className="bg-indigo-600 text-white text-[10px] px-2 py-1 rounded-md font-bold hover:bg-indigo-700 transition-colors"
                      >
                        {item.es_dir ? 'Seleccionar Carpeta' : 'Usar para Mapeo'}
                      </button>
                    )}
                  </div>
                ))}
                {explorerItems.length === 0 && (
                  <div className="py-4 text-center text-xs text-slate-400">No se encontraron carpetas</div>
                )}
              </>
            )}
          </div>
          <div className="p-3 bg-slate-50 border-t border-slate-100 flex justify-end">
            <button
              onClick={() => handleSelectDirectory(explorerPath)}
              className="bg-indigo-600 text-white text-xs px-4 py-1.5 rounded-lg font-bold hover:bg-indigo-700"
            >
              Seleccionar Actual (Dir)
            </button>
          </div>
        </div>
      </div>
    )
  );

  if (!canManageImports) {
    return (
      <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-4 text-sm font-medium">
        Solo usuarios con rol IT o ADMIN pueden gestionar conexiones e importaciones remotas.
      </div>
    );
  }

  if (isWebserviceModalMode) {
    return (
      <div className="fixed inset-0 z-[120] bg-black/50 backdrop-blur-sm animate-in fade-in duration-200">
        <div
          className="absolute inset-0"
          onClick={() => {
            if (onCloseWebserviceModal) onCloseWebserviceModal();
          }}
        />
        <div className="relative h-full w-full p-4 md:p-6 lg:p-8 flex items-center justify-center">
          <div className="relative w-full max-w-7xl max-h-[92vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => {
                if (onCloseWebserviceModal) onCloseWebserviceModal();
              }}
              className="absolute right-3 top-3 z-10 rounded-full bg-white/95 border border-slate-200 text-slate-500 hover:text-slate-700 hover:bg-white p-2 shadow-sm"
              title="Cerrar ERP Webservice"
            >
              <XCircle size={20} />
            </button>
            <div ref={exporterWebservicePanelRef}>
              {renderExporterWebservicePanel()}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">Importación Automatizada</h2>
          <p className="text-slate-500 text-sm">Configure conexiones directas vía FTP/SFTP para auditoría automática.</p>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full md:w-auto">
          <div className="relative w-full sm:w-72">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={connectionSearchTerm}
              onChange={(e) => setConnectionSearchTerm(e.target.value)}
              placeholder="Buscar conexión..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm font-medium text-slate-700 outline-none transition-all placeholder:text-slate-400 focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          <select aria-label="Estado del cliente" value={inactiveConnections ? 'inactive' : 'active'} onChange={(e) => setInactiveConnections(e.target.value === 'inactive')} className="rounded-xl border border-amber-200 p-3 text-sm">
            <option value="active">Conexiones de clientes activos</option>
            <option value="inactive">Conexiones de clientes inactivos</option>
          </select>
          <div className="inline-flex items-center bg-white border border-slate-200 rounded-xl p-1 shadow-sm">
            <button
              onClick={() => setViewMode('cards')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                viewMode === 'cards' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
              title="Vista Tarjetas"
            >
              <LayoutGrid size={14} />
              Tarjetas
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                viewMode === 'list' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
              title="Modo Lista"
            >
              <List size={14} />
              Modo Lista
            </button>
          </div>

          <button
            onClick={openNewConnectionDrawer}
            className="bg-indigo-600 text-white px-5 py-2.5 rounded-xl flex items-center gap-2 hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-200 active:scale-95 font-medium whitespace-nowrap"
          >
            <Plus size={18} />
            Nueva Conexión
          </button>
        </div>
      </div>

      {showForm && (
        <div className="fixed inset-0 z-[105] bg-black/40 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="absolute inset-0 flex justify-end" onClick={closeFormDrawer}>
            <div
              className="w-full lg:w-[1120px] h-full bg-white border-l border-indigo-100 shadow-2xl animate-in slide-in-from-right duration-200 flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-slate-50 border-b border-slate-100 p-6 flex justify-between items-center sticky top-0 z-10">
            <div className="flex items-center gap-4">
              <div className={`flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold ${activeStep === 1 ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-500'}`}>
                1. Conexión
              </div>
              <div className="w-8 h-px bg-slate-300"></div>
              <div className={`flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold ${activeStep === 2 ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-500'}`}>
                2. Mapeo de Campos
              </div>
            </div>
            <button onClick={closeFormDrawer} className="text-slate-400 hover:text-slate-600"><XCircle size={20} /></button>
          </div>

              <div className="flex-1 overflow-y-auto">
                <div className="p-8">
            {activeStep === 1 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="space-y-5">
                  <div className="bg-indigo-50/50 p-4 rounded-2xl border border-indigo-100 mb-6">
                    <label className="block text-[10px] font-bold text-indigo-600 uppercase tracking-widest mb-1.5 flex items-center gap-2">
                      <Database size={12} /> Asociar a Local Existente
                    </label>
                    <select
                      className="w-full px-4 py-2.5 rounded-xl border border-slate-200 outline-none bg-white font-medium text-sm focus:ring-2 focus:ring-indigo-500 transition-all"
                      value={editingConfig.id || ''}
                      onChange={e => {
                        const selectedId = e.target.value;
                        if (!selectedId) {
                          setEditingConfig({ ...editingConfig, id: '', nombre: '' });
                          return;
                        }
                        const store = availableStores.find(s => s.id === selectedId);
                        if (store) {
                          const existingConfig = configs.find(c => c.id === selectedId);
                          if (existingConfig) {
                            setEditingConfig({ ...existingConfig });
                            setSelectedConnectionId('');
                            const matchedConn = remoteConnections.find(c =>
                              c.protocolo === existingConfig.protocolo &&
                              c.host === existingConfig.host &&
                              String(c.puerto) === String(existingConfig.puerto) &&
                              c.usuario === existingConfig.usuario
                            );
                            if (matchedConn) setSelectedConnectionId(matchedConn.id);
                          } else {
                            setEditingConfig({
                              ...editingConfig,
                              id: store.id,
                              nombre: store.nombre,
                              mapping: { ...editingConfig.mapping, local_codigo: store.codigo_interno }
                            });
                            setSelectedConnectionId('');
                          }
                        }
                      }}
                    >
                      <option value="">-- Seleccionar local registrado --</option>
                      {(availableStores || []).map(s => (
                        <option key={s.id} value={s.id}>{s.nombre} ({s.codigo_interno})</option>
                      ))}
                    </select>
                    <p className="text-[10px] text-slate-400 mt-2 italic">La conexión se guarda por UUID; el nombre y el código solo ayudan a identificar el local.</p>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5 flex justify-between items-center">
                      <span>Local vinculado</span>
                      {editingConfig.id && <span className="text-[9px] bg-indigo-100 text-indigo-600 px-1.5 py-0.5 rounded">Vinculado a ID: {editingConfig.id.substring(0, 8)}...</span>}
                    </label>
                    <input
                      type="text"
                      placeholder="Selecciona un local registrado"
                      value={editingConfig.nombre}
                      readOnly
                      aria-readonly="true"
                      className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-600 outline-none font-medium"
                    />
                  </div>

                  {editingConfig.protocolo !== 'LOCAL' && editingConfig.protocolo !== 'API' && editingConfig.protocolo !== 'WEBSERVICE' && (
                    <div className="p-3 rounded-xl border border-indigo-100 bg-indigo-50/50 space-y-2">
                      <label className="block text-[10px] font-bold text-indigo-600 uppercase tracking-widest">
                        Conexiones Guardadas (FTP/SFTP)
                      </label>
                      <div className="flex flex-col md:flex-row gap-2">
                        <select
                          className="min-w-0 flex-1 px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm truncate"
                          value={selectedConnectionId}
                          onChange={(e) => applySavedConnection(e.target.value)}
                          title={remoteConnections.find(c => c.id === selectedConnectionId)?.nombre || ''}
                        >
                          <option value="">-- Seleccionar conexión guardada --</option>
                          {remoteConnections.map((conn) => (
                            <option key={conn.id} value={conn.id}>
                              {conn.nombre} ({conn.usuario}@{conn.host})
                            </option>
                          ))}
                        </select>
                        <div className="flex gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={handleSaveCurrentAsConnection}
                            className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 whitespace-nowrap"
                          >
                            Guardar Actual
                          </button>
                          <button
                            type="button"
                            onClick={handleDeleteSavedConnection}
                            disabled={!selectedConnectionId}
                            className="px-3 py-2 rounded-lg border border-rose-200 text-rose-600 text-xs font-bold hover:bg-rose-50 disabled:opacity-50 whitespace-nowrap"
                          >
                            Eliminar
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="flex gap-4">
                    <div className="flex-1">
                      <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Protocolo</label>
                      <select
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-200 outline-none bg-white font-medium"
                        value={editingConfig.protocolo}
                        onChange={e => {
                          const nextProtocol = e.target.value as ImportProtocol;
                          if (nextProtocol === 'LOCAL') setSelectedConnectionId('');
                          if (nextProtocol !== 'LOCAL') setBrowserFilesSelection(null);
                          const constants = { ...(editingConfig.constants || {}) };
                          if (nextProtocol === 'API') {
                            constants.provider = 'studio_g';
                            constants[studioGDateModeKey] = constants[studioGDateModeKey] || 'yesterday';
                          }
                          setEditingConfig({
                            ...editingConfig,
                            protocolo: nextProtocol,
                            puerto: nextProtocol === 'SFTP' ? 22 : ['API', 'WEBSERVICE'].includes(nextProtocol) ? 443 : 21,
                            tipo_archivo: ['API', 'WEBSERVICE'].includes(nextProtocol) ? 'JSON' : editingConfig.tipo_archivo,
                            accion_post_procesado: ['API', 'WEBSERVICE'].includes(nextProtocol) ? 'NINGUNA' : editingConfig.accion_post_procesado,
                            constants
                          });
                        }}
                      >
                        <option value="SFTP">SFTP (SSH File Transfer)</option>
                        <option value="FTP">FTP (Estándar)</option>
                        <option value="API">API REST</option>
                        <option value="WEBSERVICE">WebService JSON (Bearer token)</option>
                        <option value="LOCAL">Directorio local (servidor)</option>
                      </select>
                    </div>
                    {editingConfig.protocolo !== 'LOCAL' && (
                      <div className="w-28">
                        <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Puerto</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          className="w-full px-4 py-2.5 rounded-xl border border-slate-200 outline-none"
                          value={editingConfig.puerto}
                          onChange={e => {
                            const val = e.target.value.replace(/\D/g, '');
                            setEditingConfig({ ...editingConfig, puerto: val === '' ? 0 : parseInt(val) });
                          }}
                        />
                      </div>
                    )}
                  </div>
                  {editingConfig.protocolo !== 'LOCAL' && (
                    <>
                      {editingConfig.protocolo === 'API' && (
                        <div className="mb-5 space-y-4">
                          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Proveedor API</label>
                          <select
                            className="w-full px-4 py-2.5 rounded-xl border border-slate-200 outline-none bg-white font-medium"
                            value={selectedApiProvider}
                            onChange={e => {
                              const provider = e.target.value;
                              setTempPassword('');
                              const store = availableStores.find(s => s.id === editingConfig.id);
                              const egoDowntown = provider === 'ventas_plazas'
                                && currentMall?.nombre === 'DownTown Mall'
                                && store?.nombre === 'EGO' && String(store.codigo_interno) === '44';
                              const constants = { ...editingConfig.constants, provider };
                              setEditingConfig({
                                ...editingConfig,
                                constants,
                                host: provider === 'beauty_korean' ? beautyKoreanEndpoint : provider === 'tmpos' ? tmposEndpoint : provider === 'ventas_plazas' ? ventasPlazasEndpoint : provider === 'cookieontop' ? cookieontopEndpoint : provider === 'invupos'
                                  ? invuposEndpoint
                                  : provider === 'bundaberg'
                                    ? bundabergEndpoint
                                    : ([bundabergEndpoint, invuposEndpoint, beautyKoreanEndpoint, tmposEndpoint, cookieontopEndpoint, ventasPlazasEndpoint, egoDowntownEndpoint].includes(editingConfig.host) ? 'https://alcagora.ddns.net' : editingConfig.host),
                                usuario: provider !== 'studio_g' ? '' : editingConfig.usuario,
                                password: '',
                                ruta_remota: provider === 'beauty_korean' ? 'K-106' : provider === 'tmpos' ? '3' : provider === 'cookieontop' ? '' : provider === 'invupos'
                                  ? 'citas/viewAll'
                                  : provider === 'bundaberg' && (!editingConfig.ruta_remota || editingConfig.ruta_remota === '.')
                                    ? '8906'
                                    : editingConfig.ruta_remota,
                                puerto: egoDowntown ? 44340 : editingConfig.host === egoDowntownEndpoint ? 443 : editingConfig.puerto,
                                ...(egoDowntown ? {
                                  host: egoDowntownEndpoint,
                                  ruta_remota: 'M021917',
                                } : {})
                              });
                            }}
                          >
                            <option value="ventas_plazas">Ventas Plazas / EGO / Lattliv</option>
                            <option value="studio_g">Studio G</option>
                            <option value="bundaberg">Bundaberg / Ágora</option>
                            <option value="invupos">InvuPOS</option>
                            <option value="beauty_korean">Beauty Korean / Óptica Villar</option>
                            <option value="tmpos">Chocolate House / TMPos</option>
                            <option value="cookieontop">CookieOnTop / Citrus</option>
                          </select>
                        </div>
                      )}
                      <div>
                        <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                          {['API', 'WEBSERVICE'].includes(editingConfig.protocolo) ? 'Endpoint HTTPS' : 'Host del Servidor'}
                        </label>
                        <div className="relative">
                          <Globe size={18} className="absolute left-3.5 top-3 text-slate-300" />
                          <input
                            type="text" className="w-full pl-11 pr-4 py-2.5 rounded-xl border border-slate-200 outline-none"
                            placeholder={editingConfig.protocolo === 'WEBSERVICE'
                              ? malalaSalesEndpoint
                              : editingConfig.protocolo === 'API'
                                ? (selectedApiProvider === 'ventas_plazas' ? ventasPlazasEndpoint : selectedApiProvider === 'cookieontop' ? cookieontopEndpoint : selectedApiProvider === 'invupos' ? invuposEndpoint : selectedApiProvider === 'bundaberg' ? bundabergEndpoint : 'https://alcagora.ddns.net')
                              : 'sftp.tu-tienda.com'}
                            readOnly={editingConfig.protocolo === 'API' && ['tmpos', 'beauty_korean'].includes(selectedApiProvider)}
                            value={editingConfig.host}
                            onChange={e => setEditingConfig({ ...editingConfig, host: e.target.value })}
                          />
                        </div>
                      </div>
                    </>
                  )}
                  {!['API', 'WEBSERVICE'].includes(editingConfig.protocolo) && (
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Tipo de Archivo</label>
                    <div className="flex gap-2">
                      {['CSV', 'TXT', 'JSON', 'XML'].map((type) => (
                        <button
                          key={type}
                          type="button"
                          onClick={() => setEditingConfig({ ...editingConfig, tipo_archivo: type as any })}
                          className={`flex-1 py-2 rounded-xl border-2 font-bold text-xs transition-all ${editingConfig.tipo_archivo === type
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-600'
                            : 'border-slate-100 bg-slate-50 text-slate-400 hover:bg-slate-100'
                            }`}
                        >
                          {type}
                        </button>
                      ))}
                    </div>
                  </div>
                  )}

                  <div className="pt-4 border-t border-slate-100">
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3">Frecuencia de Sincronización</label>
                    <div className="grid grid-cols-2 gap-3">
                      {[
                        { id: 'manual', label: 'Manual', mode: 'MANUAL' },
                        { id: 'cada_hora', label: 'Cada Hora', mode: 'AUTOMATICO' },
                        { id: 'cada_2_horas', label: 'Cada 2 Horas', mode: 'AUTOMATICO' },
                        { id: 'hora_especifica', label: 'Hora Específica', mode: 'AUTOMATICO' }
                      ].map((freq) => (
                        <button
                          key={freq.id}
                          type="button"
                          onClick={() => setEditingConfig({
                            ...editingConfig,
                            frecuencia: freq.id as any,
                            tipo_ejecucion: freq.mode as any,
                            hora_especifica: freq.id === 'hora_especifica'
                              ? (editingConfig.hora_especifica || '08:00')
                              : editingConfig.hora_especifica
                          })}
                          className={`py-2 px-3 rounded-xl border-2 font-bold text-[11px] transition-all text-left flex items-center gap-2 ${editingConfig.frecuencia === freq.id
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-600'
                            : 'border-slate-100 bg-slate-50 text-slate-400 hover:bg-slate-100'
                            }`}
                        >
                          <div className={`w-3 h-3 rounded-full border-2 ${editingConfig.frecuencia === freq.id ? 'border-indigo-600 bg-indigo-600' : 'border-slate-300'}`} />
                          {freq.label}
                        </button>
                      ))}
                    </div>
                    {editingConfig.frecuencia === 'hora_especifica' && (
                      <div className="mt-3 animate-in fade-in slide-in-from-top-1">
                        <input
                          type="time"
                          className="w-full px-4 py-2 rounded-xl border border-slate-200 outline-none font-medium text-slate-600"
                          value={editingConfig.hora_especifica || '08:00'}
                          onChange={e => setEditingConfig({ ...editingConfig, hora_especifica: e.target.value })}
                        />
                      </div>
                    )}
                  </div>
                  {import.meta.env.VITE_SALES_CUBE_TRACE === 'true' && editingConfig.id && (
                    <div key={editingConfig.id}><DeliveryCalendar value={editingConfig.constants?._delivery_calendar}
                      onChange={value => setEditingConfig({ ...editingConfig, constants: { ...editingConfig.constants, _delivery_calendar: value } })} /></div>
                  )}
                </div>
                <div className="space-y-5">
                  {editingConfig.protocolo !== 'LOCAL' && (
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                        {editingConfig.protocolo === 'WEBSERVICE'
                          ? (isMalalaWebservice ? 'Autenticación dinámica MALALA' : 'Autenticación Bearer token')
                          : editingConfig.protocolo === 'API'
                          ? (['cookieontop', 'ventas_plazas', 'tmpos'].includes(selectedApiProvider) ? 'Autenticación Bearer token' : ['bundaberg', 'invupos', 'beauty_korean'].includes(selectedApiProvider) ? 'Autenticación API key' : 'Autenticación Client Credentials')
                          : 'Credenciales de Acceso'}
                      </label>
                      <div className="space-y-3">
                        {(editingConfig.protocolo !== 'WEBSERVICE' || isMalalaWebservice) && !(editingConfig.protocolo === 'API' && !['studio_g', 'ventas_plazas'].includes(selectedApiProvider)) && (
                        <div className="relative">
                          <Server size={18} className="absolute left-3.5 top-3 text-slate-300" />
                          <input
                            type="text" className="w-full pl-11 pr-4 py-2.5 rounded-xl border border-slate-200 outline-none"
                            placeholder={editingConfig.protocolo === 'API' ? (selectedApiProvider === 'ventas_plazas' ? 'X-Equipment-Id (opcional)' : 'Client ID') : isMalalaWebservice ? 'Usuario MALALA' : 'Nombre de usuario'}
                            value={editingConfig.usuario}
                            onChange={e => setEditingConfig({ ...editingConfig, usuario: e.target.value })}
                          />
                        </div>
                        )}
                        <div className="relative">
                          <Key size={18} className="absolute left-3.5 top-3 text-slate-300" />
                          <input
                            type="password"
                            autoComplete="new-password"
                            className="w-full pl-11 pr-4 py-2.5 rounded-xl border border-slate-200 outline-none"
                            placeholder={hasStoredCredential && !tempPassword
                              ? '********'
                              : editingConfig.protocolo === 'WEBSERVICE'
                                ? (isMalalaWebservice ? 'Client Secret de MALALA' : 'Token Bearer del WebService')
                                : editingConfig.protocolo === 'API'
                                ? (selectedApiProvider === 'ventas_plazas' ? 'Token JWT de Ventas Plazas' : selectedApiProvider === 'beauty_korean' ? 'API key de Beauty Korean' : selectedApiProvider === 'tmpos' ? 'Token Bearer de TMPos' : selectedApiProvider === 'cookieontop' ? 'Token Bearer de CookieOnTop' : selectedApiProvider === 'invupos' ? 'APIKEY de InvuPOS' : selectedApiProvider === 'bundaberg' ? 'API key de Bundaberg' : 'Client Secret')
                                : 'Contraseña o Frase de paso SSH'}
                            value={tempPassword}
                            onChange={e => setTempPassword(e.target.value)}
                          />
                        </div>
                        {hasStoredCredential && (
                          <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
                            Credencial guardada y protegida. Déjala vacía para conservarla; las pruebas usarán el secreto almacenado.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                  {editingConfig.protocolo === 'API' && (
                    <>
                      <div>
                        {selectedApiProvider === 'invupos'
                          ? <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Ruta de consulta</label>
                          : ['tmpos', 'beauty_korean'].includes(selectedApiProvider)
                            ? <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">{selectedApiProvider === 'beauty_korean' ? 'Cliente externo' : 'Almacén'}</label>
                            : <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">ID TPV</label>}
                        {selectedApiProvider === 'cookieontop' && <p className="text-xs text-slate-500 mb-2">Opcional. Déjalo vacío solo si las ventas del token corresponden a este local.</p>}
                        <input
                          type="text"
                          className="w-full px-4 py-2.5 rounded-xl border border-slate-200 outline-none"
                          readOnly={['tmpos', 'beauty_korean'].includes(selectedApiProvider)}
                          placeholder={selectedApiProvider === 'cookieontop' ? 'Vacío: todas las ventas autorizadas por el token' : selectedApiProvider === 'invupos' ? 'citas/viewAll' : selectedApiProvider === 'bundaberg' ? '8906' : 'AFB'}
                          value={editingConfig.ruta_remota}
                          onChange={e => setEditingConfig({ ...editingConfig, ruta_remota: e.target.value })}
                        />
                      </div>
                    </>
                  )}
                  {(editingConfig.protocolo === 'API' || ftp) && (
                      <div className="rounded-2xl border border-cyan-100 bg-cyan-50/70 p-4 space-y-4">
                        <div>
                          <p className="text-[10px] font-black uppercase tracking-widest text-cyan-700">{ftp ? 'Periodo de ventas FTP/SFTP' : 'Periodo de consulta API'}</p>
                          <p className="text-xs text-cyan-700 mt-1">
                            {ftp
                              ? 'Filtra por fecha de venta al importar. Si quedan filas fuera del periodo, el archivo se conserva sin renombrar ni eliminar.'
                              : isInvuposApi
                              ? 'InvuPOS consulta el histórico por fecha de cierre. Los rangos de varios meses se consultan mes por mes.'
                              : `Define qué fechas pedirá ${selectedApiProvider === 'ventas_plazas' ? 'Ventas Plazas' : selectedApiProvider === 'beauty_korean' ? 'Beauty Korean' : selectedApiProvider === 'tmpos' ? 'TMPos' : selectedApiProvider === 'cookieontop' ? 'CookieOnTop' : selectedApiProvider === 'bundaberg' ? 'Bundaberg' : 'Studio G'} al procesar esta conexión.`}
                          </p>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          {(ftp ? ftpDateModes : studioGDateModes).map((mode) => (
                            <button
                              key={mode.id}
                              type="button"
                              aria-pressed={apiDateMode === mode.id}
                              onClick={() => setEditingConfig({
                                ...editingConfig,
                                constants: {
                                  ...editingConfig.constants,
                                  [apiDateModeKey]: mode.id
                                }
                              })}
                              className={`px-3 py-2 rounded-xl border text-xs font-bold transition-all text-left ${(apiDateMode === mode.id)
                                ? 'border-cyan-500 bg-white text-cyan-700 shadow-sm'
                                : 'border-cyan-100 bg-white/70 text-slate-500 hover:bg-white'
                              }`}
                            >
                              {mode.label}
                            </button>
                          ))}
                        </div>
                        {apiDateMode === 'custom' && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <label className="text-xs font-bold text-slate-600 flex flex-col gap-1">
                              Fecha inicio
                              <input
                                type="date"
                                className="px-3 py-2 rounded-xl border border-cyan-100 bg-white outline-none"
                                value={editingConfig.constants?.[apiStartDateKey] || ''}
                                max={editingConfig.constants?.[apiEndDateKey] || undefined}
                                onChange={e => setEditingConfig({
                                  ...editingConfig,
                                  constants: { ...editingConfig.constants, [apiStartDateKey]: e.target.value }
                                })}
                              />
                            </label>
                            <label className="text-xs font-bold text-slate-600 flex flex-col gap-1">
                              Fecha fin
                              <input
                                type="date"
                                className="px-3 py-2 rounded-xl border border-cyan-100 bg-white outline-none"
                                value={editingConfig.constants?.[apiEndDateKey] || ''}
                                min={editingConfig.constants?.[apiStartDateKey] || undefined}
                                onChange={e => setEditingConfig({
                                  ...editingConfig,
                                  constants: { ...editingConfig.constants, [apiEndDateKey]: e.target.value }
                                })}
                              />
                            </label>
                          </div>
                        )}
                      </div>
                  )}
                  {hasWebserviceDateRange && (
                    <div className="rounded-2xl border border-cyan-100 bg-cyan-50/70 p-4 space-y-4">
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-cyan-700">Periodo de consulta WebService</p>
                        <p className="text-xs text-cyan-700 mt-1">
                          Define el periodo que se enviará como <code>{isMalalaWebservice ? 'fechaInicio' : 'start_date'}</code> y <code>{isMalalaWebservice ? 'fechaFin' : 'end_date'}</code>.
                        </p>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {webserviceDateModes.map((mode) => (
                          <button
                            key={mode.id}
                            type="button"
                            onClick={() => setEditingConfig({
                              ...editingConfig,
                              constants: {
                                ...editingConfig.constants,
                                [webserviceDateModeKey]: mode.id
                              }
                            })}
                            className={`px-3 py-2 rounded-xl border text-xs font-bold transition-all text-left ${((editingConfig.constants?.[webserviceDateModeKey] || 'yesterday') === mode.id)
                              ? 'border-cyan-500 bg-white text-cyan-700 shadow-sm'
                              : 'border-cyan-100 bg-white/70 text-slate-500 hover:bg-white'
                            }`}
                          >
                            {mode.label}
                          </button>
                        ))}
                      </div>
                      {(editingConfig.constants?.[webserviceDateModeKey] || 'yesterday') === 'custom' && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <label className="text-xs font-bold text-slate-600 flex flex-col gap-1">
                            Desde
                            <input
                              type="date"
                              className="px-3 py-2 rounded-xl border border-cyan-100 bg-white outline-none"
                              value={editingConfig.constants?.[webserviceStartDateKey] || ''}
                              max={editingConfig.constants?.[webserviceEndDateKey] || undefined}
                              onChange={e => setEditingConfig({
                                ...editingConfig,
                                constants: { ...editingConfig.constants, [webserviceStartDateKey]: e.target.value }
                              })}
                            />
                          </label>
                          <label className="text-xs font-bold text-slate-600 flex flex-col gap-1">
                            Hasta
                            <input
                              type="date"
                              className="px-3 py-2 rounded-xl border border-cyan-100 bg-white outline-none"
                              value={editingConfig.constants?.[webserviceEndDateKey] || ''}
                              min={editingConfig.constants?.[webserviceStartDateKey] || undefined}
                              onChange={e => setEditingConfig({
                                ...editingConfig,
                                constants: { ...editingConfig.constants, [webserviceEndDateKey]: e.target.value }
                              })}
                            />
                          </label>
                        </div>
                      )}
                      {(editingConfig.constants?.[webserviceDateModeKey] || 'yesterday') === 'custom' && editingConfig.frecuencia !== 'manual' && (
                        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                          Este rango permanecerá fijo en cada ejecución automática. Usa Día anterior para una ventana diaria móvil.
                        </p>
                      )}
                    </div>
                  )}
                  {!['API', 'WEBSERVICE'].includes(editingConfig.protocolo) && (
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                      {editingConfig.protocolo === 'LOCAL' ? 'Ruta del Directorio (Servidor)' : editingConfig.protocolo === 'API' ? 'ID TPV configurado' : 'Ruta Remota de Archivos'}
                    </label>
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => handleOpenExplorer(editingConfig.ruta_remota)}
                        className="absolute left-3.5 top-3 text-indigo-600 hover:text-indigo-800 transition-colors"
                        title="Explorar Directorio"
                      >
                        <FolderOpen size={18} />
                      </button>
                      <input
                        type="text" className="w-full pl-11 pr-4 py-2.5 rounded-xl border border-slate-200 outline-none"
                        placeholder={editingConfig.protocolo === 'LOCAL' ? 'Ej: C:\\Ventas' : '/home/audit/ventas_diarias/'}
                        value={editingConfig.ruta_remota}
                        onChange={e => setEditingConfig({ ...editingConfig, ruta_remota: e.target.value })}
                      />
                    </div>
                    {editingConfig.protocolo === 'LOCAL' && (
                      <div className="mt-2 space-y-2">
                        <div className="flex flex-col sm:flex-row gap-2">
                          <button
                            type="button"
                            onClick={() => handleOpenExplorer(editingConfig.ruta_remota)}
                            className="px-3 py-2 rounded-lg border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 text-xs font-bold"
                          >
                            Explorar directorio local (servidor)
                          </button>
                          <button
                            type="button"
                            onClick={handlePickBrowserFiles}
                            className="px-3 py-2 rounded-lg border border-cyan-200 text-cyan-700 bg-cyan-50 hover:bg-cyan-100 text-xs font-bold"
                          >
                            Seleccionar archivos de mi equipo
                          </button>
                        </div>
                        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                          <code>Directorio local (servidor)</code> navega carpetas del servidor donde corre MsMall (ej. Railway/Linux). Tu PC no es accesible desde el backend.
                        </p>
                        {browserFilesSelection && (
                          <p className="text-[11px] text-cyan-700 bg-cyan-50 border border-cyan-200 rounded-lg px-3 py-2">
                            Archivos seleccionados de tu equipo: <strong>{browserFilesSelection.count}</strong>
                            {browserFilesSelection.names.length > 0 ? ` · ${browserFilesSelection.names.join(', ')}` : ''}
                            {browserFilesSelection.count > browserFilesSelection.names.length ? ' ...' : ''}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  )}

                  {editingConfig.protocolo !== 'API' && (
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3">Acción Post-Procesado</label>
                    <div className="space-y-2">
                      {[
                        { id: 'NINGUNA', label: 'Ninguna (Mantener archivo)', icon: 'Clock' },
                        { id: 'ELIMINAR', label: 'Eliminar archivo después de procesar', icon: 'Trash2' },
                        { id: 'RENOMBRAR_PROCESADO', label: 'Renombrar archivo (Backup)', icon: 'RefreshCw' }
                      ].map((action) => (
                        <div key={action.id} className="space-y-2">
                          <button
                            type="button"
                            onClick={() => setEditingConfig({ ...editingConfig, accion_post_procesado: action.id as any })}
                            className={`w-full py-3 px-4 rounded-xl border-2 font-bold text-xs transition-all text-left flex items-center gap-3 ${editingConfig.accion_post_procesado === action.id
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-600'
                              : 'border-slate-100 bg-slate-50 text-slate-400 hover:bg-slate-100'
                              }`}
                          >
                            <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${editingConfig.accion_post_procesado === action.id ? 'border-indigo-600' : 'border-slate-300'}`}>
                              {editingConfig.accion_post_procesado === action.id && <div className="w-2 h-2 rounded-full bg-indigo-600" />}
                            </div>
                            {action.label}
                          </button>
                          {action.id === 'RENOMBRAR_PROCESADO' && editingConfig.accion_post_procesado === 'RENOMBRAR_PROCESADO' && (
                            <div className="mt-2 ml-7 animate-in fade-in slide-in-from-top-1">
                              <input
                                type="text"
                                placeholder="Prefijo (ej: procesado_)"
                                className="w-full px-4 py-2 rounded-xl border border-slate-200 outline-none font-medium text-slate-600 text-xs shadow-inner bg-white/50"
                                value={editingConfig.prefijo_renombrado || ''}
                                onChange={e => setEditingConfig({ ...editingConfig, prefijo_renombrado: e.target.value })}
                              />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                  )}

                  {editingConfig.protocolo !== 'LOCAL' && (
                    <div className="flex flex-col gap-3">
                      <button
                        type="button"
                        onClick={handleTestConnection}
                        disabled={testingConnection || !editingConfig.host}
                        className="w-full py-2.5 border-2 border-indigo-50 text-indigo-600 rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-indigo-50 transition-colors disabled:opacity-50 shadow-sm"
                      >
                        {testingConnection ? <RefreshCw className="animate-spin" size={18} /> : <Play size={16} fill="currentColor" />}
                        {testingConnection ? 'Consultando...' : isInvuposApi ? 'Ver vista previa' : 'Probar Conexión'}
                      </button>

                      {isInvuposApi && invuposPreview && (
                        <section className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm" aria-label="Vista previa de InvuPOS">
                          <p className="font-semibold text-slate-700" role="status">
                            {invuposPreview.count === 0
                              ? 'InvuPOS respondió. No hay registros importables para el período seleccionado.'
                              : `${invuposPreview.count} registros en el período${invuposPreview.count > invuposPreview.rows.length ? ` (muestra de ${invuposPreview.rows.length})` : ''}`}
                          </p>
                          {invuposPreview.rows.length > 0 && (
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-xs">
                                <thead className="text-slate-600">
                                  <tr><th className="p-2">Fecha</th><th className="p-2">Comprobante</th><th className="p-2 text-right">Neto</th></tr>
                                </thead>
                                <tbody>
                                  {invuposPreview.rows.map((row, index) => (
                                    <tr className="border-t border-slate-100" key={`${row.fecha}-${row.factura_no}-${index}`}>
                                      <td className="whitespace-nowrap p-2">{row.fecha}</td>
                                      <td className="p-2">{row.factura_no}</td>
                                      <td className="whitespace-nowrap p-2 text-right tabular-nums">{invuposCurrency.format(row.total_neto)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </section>
                      )}

                      {editingConfig.frecuencia === 'manual' && editingConfig.id && (
                        <button
                          type="button"
                          onClick={handleSyncCurrentEditor}
                          className="w-full py-3 bg-slate-900 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-indigo-600 transition-all shadow-lg active:scale-95 group"
                        >
                          <Database size={18} className="text-indigo-400 group-hover:text-white transition-colors" />
                          {editingConfig.protocolo === 'API'
                            ? 'Consultar y Procesar API'
                            : editingConfig.protocolo === 'WEBSERVICE'
                              ? 'Guardar, Consultar y Procesar WebService'
                              : 'Listar y Procesar Archivos'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="flex justify-between items-center mb-6">
                  <div className="p-4 bg-indigo-50 rounded-2xl border border-indigo-100 flex gap-4 text-indigo-700 items-start flex-1">
                    <div className="p-2 bg-indigo-600 rounded-lg text-white">
                      <Database size={20} />
                    </div>
                    <div>
                      <h5 className="font-bold text-sm">Motor de Transformación</h5>
                      <p className="text-xs mt-1 leading-relaxed">
                        El sistema buscará los nombres de columna definidos aquí en el archivo CSV remoto y los convertirá a nuestra estructura estándar de auditoría.
                      </p>
                    </div>
                  </div>

                  <button
                    onClick={() => {
                      console.log("Button 'Seleccionar Archivo Ejemplo' clicked");
                      handleOpenExplorer(editingConfig.ruta_remota);
                    }}
                    className="ml-4 px-4 py-3 bg-slate-900 text-white rounded-xl text-xs font-bold shadow-lg hover:bg-slate-800 transition-all flex items-center gap-2"
                    disabled={fetchingHeaders}
                  >
                    {fetchingHeaders ? <RefreshCw className="animate-spin" size={16} /> : <FileSearch size={16} />}
                    {fetchingHeaders ? 'Leyendo...' : 'Seleccionar Archivo'}
                  </button>

                  <button
                    onClick={() => setShowSmartMapping(true)}
                    className="ml-2 px-4 py-3 bg-indigo-600 text-white rounded-xl text-xs font-bold shadow-lg shadow-indigo-200 hover:bg-indigo-700 transition-all flex items-center gap-2 animate-pulse hover:animate-none"
                  >
                    <Wand2 size={16} /> Auto-Mapeo Mágico ✨
                  </button>
                </div>

                <div className="mb-6 p-4 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-1 md:grid-cols-2 gap-4">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={!isHeaderEnabled(editingConfig)}
                      onChange={(e) => {
                        const hasHeader = !e.target.checked;
                        const nextConstants = { ...(editingConfig.constants || {}) } as Record<string, string>;
                        nextConstants._has_header = hasHeader ? 'true' : 'false';
                        if (!nextConstants._data_start_row) {
                          nextConstants._data_start_row = hasHeader ? '2' : '1';
                        }
                        setEditingConfig(prev => ({ ...prev, constants: nextConstants }));
                      }}
                      className="rounded border-slate-300"
                    />
                    Archivo sin encabezado
                  </label>

                  <label className="text-xs font-semibold text-slate-700 flex flex-col gap-1">
                    Línea donde inicia la data
                    <input
                      type="number"
                      min={1}
                      value={getDataStartRow(editingConfig)}
                      onChange={(e) => {
                        const rowValue = Math.max(1, Number(e.target.value || 1));
                        const nextConstants = { ...(editingConfig.constants || {}) } as Record<string, string>;
                        nextConstants._data_start_row = String(rowValue);
                        setEditingConfig(prev => ({ ...prev, constants: nextConstants }));
                      }}
                      className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                    />
                  </label>

                  <label className="text-xs font-semibold text-slate-700 flex flex-col gap-1 md:col-span-2">
                    Separador decimal de montos
                    <select
                      value={editingConfig.constants?.[decimalSeparatorKey] || '.'}
                      onChange={(e) => {
                        const nextConstants = { ...(editingConfig.constants || {}) } as Record<string, string>;
                        nextConstants[decimalSeparatorKey] = e.target.value === ',' ? ',' : '.';
                        setEditingConfig(prev => ({ ...prev, constants: nextConstants }));
                      }}
                      className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                    >
                      <option value=".">Punto: 1234.56</option>
                      <option value=",">Coma: 1234,56</option>
                    </select>
                  </label>

                  <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 md:col-span-2">
                    <label className="flex items-start gap-3 text-xs font-semibold text-slate-700">
                      <input
                        type="checkbox"
                        checked={editingConfig.constants?.[removeSpecialCharsKey] === 'true'}
                        onChange={(e) => {
                          const nextConstants = { ...(editingConfig.constants || {}) } as Record<string, string>;
                          nextConstants[removeSpecialCharsKey] = e.target.checked ? 'true' : 'false';
                          if (e.target.checked && !nextConstants[specialCharsToRemoveKey]) {
                            nextConstants[specialCharsToRemoveKey] = '"';
                          }
                          setEditingConfig(prev => ({ ...prev, constants: nextConstants }));
                        }}
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <span>
                        Eliminar caracteres especiales
                        <span className="block pt-1 text-[11px] font-normal leading-relaxed text-slate-500">
                          Limpia esos caracteres después de leer el archivo, sin alterar el delimitador del CSV.
                        </span>
                      </span>
                    </label>
                    {editingConfig.constants?.[removeSpecialCharsKey] === 'true' && (
                      <label className="mt-3 block text-[11px] font-semibold text-slate-500">
                        Caracteres a eliminar
                        <input
                          type="text"
                          value={editingConfig.constants?.[specialCharsToRemoveKey] || ''}
                          onChange={(e) => {
                            const nextConstants = { ...(editingConfig.constants || {}) } as Record<string, string>;
                            nextConstants[specialCharsToRemoveKey] = e.target.value;
                            setEditingConfig(prev => ({ ...prev, constants: nextConstants }));
                          }}
                          placeholder={'Ej: " $ #'}
                          className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-700"
                        />
                      </label>
                    )}
                  </div>

                  <label className="flex items-start gap-3 rounded-xl border border-sky-100 bg-sky-50 px-4 py-3 text-xs font-semibold text-slate-700 md:col-span-2">
                    <input
                      type="checkbox"
                      checked={editingConfig.constants?.[movingWindowModeKey] === 'true'}
                      onChange={(e) => {
                        const nextConstants = { ...(editingConfig.constants || {}) } as Record<string, string>;
                        nextConstants[movingWindowModeKey] = e.target.checked ? 'true' : 'false';
                        setEditingConfig(prev => ({ ...prev, constants: nextConstants }));
                      }}
                      className="mt-0.5 rounded border-slate-300"
                    />
                    <span>
                      Archivo de ventana móvil
                      <span className="block pt-1 text-[11px] font-normal leading-relaxed text-slate-500">
                        Usar cuando el locatario envía siempre un rango de días y cada archivo sustituye el día más viejo por el día nuevo.
                        Los documentos ya cargados se omiten y solo se insertan los nuevos.
                      </span>
                    </span>
                  </label>

                  <label className="text-xs font-semibold text-slate-700 flex flex-col gap-1 md:col-span-2">
                    Cierre de ventas hasta
                    <input
                      type="date"
                      value={editingConfig.fecha_corte_importacion || ''}
                      onChange={(e) => setEditingConfig({ ...editingConfig, fecha_corte_importacion: e.target.value || null })}
                      className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                    />
                    <span className="text-[10px] font-normal text-slate-400">Bloquea importaciones con fecha igual o anterior.</span>
                  </label>
                </div>

                {selectedFilePreview && (
                  <div className="mb-6 rounded-xl border border-slate-200 bg-white">
                    <div className="px-4 py-3 border-b border-slate-100 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                      <div>
                        <h6 className="text-sm font-bold text-slate-800">Vista Previa Cruda del Archivo</h6>
                        <p className="text-xs text-slate-500">{selectedFilePreview.filename}</p>
                      </div>
                      <div className="flex flex-wrap gap-2 text-[11px]">
                        <span className="px-2 py-1 rounded-md bg-slate-100 text-slate-600 font-semibold">
                          Tipo: {selectedFilePreview.analysisType || 'N/A'}
                        </span>
                        <span className="px-2 py-1 rounded-md bg-slate-100 text-slate-600 font-semibold">
                          Delimitador: {formatDelimiter(selectedFilePreview.detectedDelimiter)}
                        </span>
                        <span className="px-2 py-1 rounded-md bg-slate-100 text-slate-600 font-semibold">
                          Encabezado detectado: {selectedFilePreview.detectedHasHeader === null ? 'N/A' : selectedFilePreview.detectedHasHeader ? 'Sí' : 'No'}
                        </span>
                      </div>
                    </div>
                    <div className="max-h-64 overflow-auto p-3 bg-slate-950 rounded-b-xl">
                      {selectedFilePreview.lines.length > 0 ? (
                        <div className="space-y-1 font-mono text-[11px]">
                          {selectedFilePreview.lines.map((line, idx) => (
                            <div key={`${selectedFilePreview.filename}-${idx}`} className="grid grid-cols-[36px_1fr] gap-2">
                              <span className="text-slate-500 text-right select-none">{idx + 1}</span>
                              <span className="text-slate-200 whitespace-pre-wrap break-all">{line}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-xs text-slate-400">No hay líneas para mostrar en la vista previa.</div>
                      )}
                    </div>
                  </div>
                )}

                <SmartMappingModal
                  isOpen={showSmartMapping}
                  onClose={() => setShowSmartMapping(false)}
                  onConfirm={(newMapping, sampleData) => {
                    setEditingConfig(prev => ({
                      ...prev,
                      mapping: { ...prev.mapping, ...newMapping },
                      constants: { ...prev.constants, _date_format: sampleData?._date_format || 'auto' }
                    }));
                  }}
                  systemFields={STANDARD_FIELDS}
                />

                {remoteHeaders.length > 0 && (
                  <div className="mb-6 p-3 bg-green-50 border border-green-100 rounded-xl flex items-center gap-2 text-green-700 text-xs font-bold animate-in fade-in">
                    <CheckCircle2 size={16} />
                    Se detectaron {remoteHeaders.length} columnas en el archivo remoto.
                  </div>
                )}

                <div className="grid grid-cols-1 gap-y-6 pt-4">
                  {(STANDARD_FIELDS || []).map(field => {
                    const fieldMode = getFieldMappingMode(editingConfig, field.key);
                    const isCalculated = fieldMode === 'CALCULATED';
                    const isConstant = fieldMode === 'CONSTANT';
                    const isConcat = fieldMode === 'CONCAT';
                    const isGeneratedSequence = fieldMode === 'GENERATED_SEQUENCE';
                    const currentValue = isConstant ? editingConfig.constants?.[field.key] : (editingConfig.mapping || {})[field.key];
                    const concatFields = splitTransformFields(editingConfig.constants?.[concatFieldsKey(field.key)]);
                    const transformOptions = [
                      ...STANDARD_FIELDS.map(item => ({ value: item.key, label: item.label })),
                      { value: 'numero_registro', label: 'Número de registro' },
                      ...remoteHeaders
                        .filter(header => !STANDARD_FIELDS.some(item => item.key === header))
                        .map(header => ({ value: header, label: `Columna: ${header}` }))
                    ];

                    return (
                      <div key={field.key} className="relative group bg-slate-50 p-4 rounded-xl border border-slate-200">
                        <div className="flex justify-between items-center mb-3">
                          <label className="text-xs font-bold text-slate-700 uppercase flex items-center gap-1">
                            {field.label}
                            {field.required && <span className="text-rose-500" title="Requerido">*</span>}
                          </label>
                          <span className="text-[10px] font-mono text-slate-400 bg-white px-2 py-0.5 rounded border border-slate-100">
                            Interno: {field.key}
                          </span>
                        </div>

                        <div className="flex flex-col md:flex-row gap-3">
                          <div className="md:w-1/3">
                            <select
                              className={`w-full px-3 py-2.5 rounded-xl border outline-none text-sm font-medium transition-colors ${fieldMode !== 'VARIABLE' ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-600'
                                }`}
                              value={fieldMode}
                              onChange={(e) => {
                                const value = e.target.value;
                                const { mapping, constants } = cleanFieldMappingConfig(editingConfig, field.key);
                                if (value === 'CONSTANT') {
                                  setEditingConfig({
                                    ...editingConfig,
                                    mapping,
                                    constants: { ...constants, [field.key]: '' }
                                  });
                                } else if (value === 'CALCULATED') {
                                  setEditingConfig({ ...editingConfig, mapping, constants: { ...constants, [fieldModeKey(field.key)]: 'calculated', [calcKey(field.key, 'operator')]: '+' } });
                                } else if (value === 'CONCAT') {
                                  setEditingConfig({
                                    ...editingConfig,
                                    mapping,
                                    constants: {
                                      ...constants,
                                      [fieldModeKey(field.key)]: TRANSFORM_MODES.CONCAT,
                                      [concatFieldsKey(field.key)]: field.key === 'factura_numero' ? 'local_codigo,fecha_venta,numero_registro' : '',
                                      [concatSeparatorKey(field.key)]: field.key === 'factura_numero' ? '' : '-'
                                    }
                                  });
                                } else if (value === 'GENERATED_SEQUENCE') {
                                  setEditingConfig({
                                    ...editingConfig,
                                    mapping,
                                    constants: {
                                      ...constants,
                                      [fieldModeKey(field.key)]: TRANSFORM_MODES.GENERATED_SEQUENCE
                                    }
                                  });
                                } else {
                                  setEditingConfig({
                                    ...editingConfig,
                                    mapping,
                                    constants
                                  });
                                }
                              }}
                            >
                              <option value="VARIABLE">Columna CSV</option>
                              <option value="CONSTANT">Valor Constante</option>
                              <option value="CONCAT">Concatenar Campos</option>
                              {CALCULATED_FIELDS.includes(field.key) && <option value="CALCULATED">Campo calculado</option>}
                              {field.key === 'factura_numero' && (
                                <option value="GENERATED_SEQUENCE">Consecutivo Local + Fecha</option>
                              )}
                            </select>
                          </div>

                          <div className="flex-1 relative">
                            {isCalculated ? (
                              <div className="space-y-2">
                                <div className="grid grid-cols-[1fr_auto_1fr] gap-2">
                                  {(['left', 'operator', 'right'] as const).map(part => (
                                    <select
                                      key={part}
                                      aria-label={`${part === 'left' ? 'Primera columna' : part === 'right' ? 'Segunda columna' : 'Operación'} para ${field.label}`}
                                      className="min-w-0 px-3 py-2.5 rounded-xl border border-indigo-200 bg-white text-sm"
                                      value={editingConfig.constants?.[calcKey(field.key, part)] || ''}
                                      onChange={e => setEditingConfig({ ...editingConfig, constants: { ...editingConfig.constants, [calcKey(field.key, part)]: e.target.value } })}
                                    >
                                      {part !== 'operator' && <option value="">Selecciona columna...</option>}
                                      {(part === 'operator' ? ['+', '-', '*', '/'] : Array.from(new Set([...remoteHeaders, editingConfig.constants?.[calcKey(field.key, part)]]))).filter(Boolean).map(header => <option key={header} value={header}>{header}</option>)}
                                    </select>
                                  ))}
                                </div>
                                <p className="text-xs text-slate-500">Calcula entre dos columnas numéricas del archivo. Prueba el archivo remoto para detectar sus columnas.</p>
                              </div>
                            ) : isConstant ? (
                              <div className="relative group/input">
                                <input
                                  type="text"
                                  className="w-full px-4 py-2.5 rounded-xl border border-indigo-400 text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white text-indigo-900 placeholder:text-slate-300 font-bold shadow-sm transition-all"
                                  placeholder={`Ingrese el valor fijo (ej: 001) ...`}
                                  value={editingConfig.constants?.[field.key] || ''}
                                  onChange={e => {
                                    setEditingConfig({
                                      ...editingConfig,
                                      constants: { ...editingConfig.constants, [field.key]: e.target.value }
                                    });
                                  }}
                                />
                                <div className="absolute right-3 top-3 text-[10px] font-bold text-indigo-300 uppercase pointer-events-none group-focus-within/input:text-indigo-500 transition-colors">
                                  Valor Fijo
                                </div>
                              </div>
                            ) : isConcat ? (
                              <div className="space-y-3">
                                <div className="flex flex-col sm:flex-row gap-2">
                                  <select
                                    className="flex-1 px-4 py-2.5 rounded-xl border border-indigo-200 bg-white text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                                    value=""
                                    onChange={e => {
                                      const nextValue = e.target.value;
                                      if (!nextValue || concatFields.includes(nextValue)) return;
                                      setEditingConfig({
                                        ...editingConfig,
                                        constants: {
                                          ...editingConfig.constants,
                                          [concatFieldsKey(field.key)]: [...concatFields, nextValue].join(',')
                                        }
                                      });
                                    }}
                                  >
                                    <option value="">Agregar campo a concatenar...</option>
                                    {transformOptions.map(option => (
                                      <option key={`${field.key}-${option.value}`} value={option.value}>{option.label}</option>
                                    ))}
                                  </select>
                                  <input
                                    type="text"
                                    className="w-full sm:w-28 px-3 py-2.5 rounded-xl border border-indigo-200 bg-white text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                                    value={editingConfig.constants?.[concatSeparatorKey(field.key)] ?? '-'}
                                    onChange={e => setEditingConfig({
                                      ...editingConfig,
                                      constants: {
                                        ...editingConfig.constants,
                                        [concatSeparatorKey(field.key)]: e.target.value
                                      }
                                    })}
                                    placeholder="Separador"
                                    aria-label="Separador"
                                  />
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {concatFields.length === 0 ? (
                                    <span className="text-xs text-amber-600 font-semibold">
                                      Agrega al menos un campo para construir el valor.
                                    </span>
                                  ) : concatFields.map(part => (
                                    <button
                                      key={`${field.key}-${part}`}
                                      type="button"
                                      onClick={() => setEditingConfig({
                                        ...editingConfig,
                                        constants: {
                                          ...editingConfig.constants,
                                          [concatFieldsKey(field.key)]: concatFields.filter(item => item !== part).join(',')
                                        }
                                      })}
                                      className="px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-700 text-xs font-bold hover:bg-indigo-200"
                                      title="Quitar campo"
                                    >
                                      {part} ×
                                    </button>
                                  ))}
                                </div>
                                <p className="text-xs text-slate-500">
                                  Se construirá en el orden indicado. Usa “Número de registro” para diferenciar filas repetidas.
                                </p>
                              </div>
                            ) : isGeneratedSequence ? (
                              <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-800">
                                <p className="font-bold">Formato generado: LOCALFECHASECUENCIA</p>
                                <p className="text-xs mt-1">Ejemplo: PABT01202606010034. La secuencia sale del registro dentro del archivo.</p>
                              </div>
                            ) : (
                              <div className="relative">
                                {remoteHeaders.length > 0 ? (
                                  <select
                                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-indigo-500 outline-none pr-10 bg-white appearance-none"
                                    value={currentValue || ''}
                                    onChange={e => {
                                      setEditingConfig({
                                        ...editingConfig,
                                        mapping: { ...editingConfig.mapping, [field.key]: e.target.value }
                                      });
                                    }}
                                  >
                                    <option value="">-- Seleccionar Columna Remota --</option>
                                    {remoteHeaders.map(h => (
                                      <option key={h} value={h}>{h}</option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    type="text"
                                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-indigo-500 outline-none pr-10 bg-white placeholder:text-slate-400"
                                    placeholder={`Nombre de la columna en el archivo CSV...`}
                                    value={currentValue || ''}
                                    onChange={e => {
                                      setEditingConfig({
                                        ...editingConfig,
                                        mapping: { ...editingConfig.mapping, [field.key]: e.target.value }
                                      });
                                    }}
                                  />
                                )}
                                <div className="absolute right-3.5 top-3 text-slate-300 pointer-events-none">
                                  {remoteHeaders.length > 0 ? <ArrowRightLeft size={14} className="rotate-90" /> : <ArrowRightLeft size={14} />}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                        {field.key === 'fecha_venta' && (
                          <div className="mt-3 pt-3 border-t border-slate-100 animate-in fade-in">
                            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5 flex items-center gap-2">
                              <Clock size={12} /> Formato de Fecha Esperado
                            </label>
                            <select
                              className="w-full px-4 py-2 rounded-xl border border-slate-200 outline-none text-xs font-medium bg-white"
                              value={editingConfig.constants?._date_format || 'auto'}
                              onChange={e => setEditingConfig({
                                ...editingConfig,
                                constants: { ...editingConfig.constants, _date_format: e.target.value }
                              })}
                            >
                              <option value="auto">Auto (Intentar detectar)</option>
                              <option value="DD/MM/YYYY">DD/MM/YYYY (Ej: 31/01/2024)</option>
                              <option value="DDmmYYYY">DDmmYYYY (Ej: 31012024)</option>
                              <option value="YYYYmmDD">YYYYmmDD (Ej: 20240131)</option>
                              <option value="MM/DD/YYYY">MM/DD/YYYY (Ej: 01/31/2024)</option>
                              <option value="MM-DD-YYYY">MM-DD-YYYY (Ej: 01-31-2024)</option>
                              <option value="YYYY-MM-DD">YYYY-MM-DD (Ej: 2024-01-31)</option>
                              <option value="YYYY/MM/DD">YYYY/MM/DD (Ej: 2026/01/01)</option>
                            </select>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="bg-amber-50 p-4 rounded-xl border border-amber-100 flex gap-3 text-amber-700 mt-4">
                  <AlertCircle size={20} className="shrink-0" />
                  <p className="text-[11px] leading-relaxed">
                    <strong>Nota:</strong> Si el archivo remoto no contiene una de las columnas opcionales (Impuestos o Neto), el sistema los calculará automáticamente basándose en el Total Bruto y la configuración del local.
                  </p>
                </div>
              </div>
            )}

            {renderExplorerModal()}
            <input
              ref={browserFilesInputRef}
              type="file"
              multiple
              accept=".csv,.txt,.json,.xml,text/csv,text/plain,application/json,text/xml,application/xml"
              onChange={handleBrowserFilesInputChange}
              className="hidden"
            />
                </div>
              </div>

              <div className="border-t border-slate-100 flex justify-end gap-3 px-8 py-5 bg-white">
            <button onClick={closeFormDrawer} className="px-6 py-2.5 text-slate-500 font-medium hover:text-slate-800 transition-colors">Cerrar</button>
            {activeStep === 1 ? (
              <div className="flex gap-2">
                <button
                  onClick={handleSave}
                  className="px-8 py-2.5 border-2 border-indigo-600 text-indigo-600 rounded-xl font-bold hover:bg-indigo-50 active:scale-95 transition-all"
                >
                  Guardar
                </button>
                <button
                  onClick={() => setActiveStep(2)}
                  className="bg-indigo-600 text-white px-8 py-2.5 rounded-xl font-bold shadow-lg shadow-indigo-600/20 flex items-center gap-2 hover:bg-indigo-700 active:scale-95 transition-all"
                >
                  Configurar Mapeo <ArrowRightLeft size={18} />
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <button onClick={() => setActiveStep(1)} className="px-6 py-2.5 border border-slate-200 rounded-xl text-slate-600 font-medium hover:bg-slate-50">Atrás</button>
                <button onClick={handleSave} className="bg-indigo-600 text-white px-10 py-2.5 rounded-xl font-bold shadow-lg shadow-indigo-600/20 hover:bg-indigo-700 active:scale-95 transition-all">Guardar y Activar</button>
              </div>
            )}
              </div>
            </div>
          </div>
        </div>
      )}

      {configLoadError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center">
          <AlertCircle className="mx-auto mb-3 text-rose-500" size={30} />
          <h3 className="font-bold text-rose-800">No se pudieron mostrar las conexiones</h3>
          <p className="mt-1 text-sm text-rose-700">{configLoadError}</p>
          <button
            type="button"
            onClick={() => void loadConfigs()}
            className="mt-4 rounded-xl bg-rose-600 px-5 py-2 text-sm font-bold text-white hover:bg-rose-700"
          >
            Reintentar
          </button>
        </div>
      ) : loading ? (
        <div className="py-10 text-center">
          <RefreshCw className="animate-spin mx-auto text-indigo-400 mb-4" size={32} />
          <p className="text-slate-400 font-medium">Cargando servicios de red...</p>
        </div>
      ) : configs.length === 0 ? (
        <div className="py-24 bg-white rounded-[2rem] border-2 border-dashed border-slate-200 text-center flex flex-col items-center justify-center">
          <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mb-6">
            <Server size={32} className="text-slate-300" />
          </div>
          <h3 className="text-lg font-bold text-slate-800">No hay automatizaciones configuradas</h3>
          <p className="text-slate-400 text-sm mt-1 mb-8 max-w-sm">Conecte sus tiendas vía SFTP para que el sistema audite las ventas cada noche sin intervención manual.</p>
          <button onClick={openNewConnectionDrawer} className="bg-indigo-600 text-white px-8 py-3 rounded-2xl font-bold shadow-xl shadow-indigo-100 hover:scale-105 transition-transform">Configurar Primera Fuente</button>
        </div>
      ) : filteredConfigs.length === 0 ? (
        <div className="py-16 bg-white rounded-[2rem] border border-slate-200 text-center">
          <div className="w-14 h-14 mx-auto bg-slate-50 rounded-full flex items-center justify-center mb-4">
            <Search size={22} className="text-slate-300" />
          </div>
          <h3 className="text-base font-bold text-slate-800">No encontramos conexiones</h3>
          <p className="text-slate-400 text-sm mt-1">Ajusta la búsqueda para ver otras conexiones configuradas.</p>
        </div>
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {filteredConfigs.map(config => (
            <div key={config.id} className="bg-white rounded-2xl border border-slate-200 p-4 hover:shadow-xl hover:shadow-indigo-500/5 transition-all group relative overflow-hidden">
              <div className={`absolute top-0 right-0 px-6 py-2 rounded-bl-3xl text-[10px] font-bold uppercase tracking-widest ${config.protocolo === 'SFTP' ? 'bg-indigo-600 text-white' : config.protocolo === 'LOCAL' ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-white'}`}>
                {config.protocolo === 'LOCAL' ? 'Dir. local (servidor)' : config.protocolo}
              </div>

              <div className="flex items-start gap-4 mb-6">
                <div className={`p-4 rounded-2xl ${config.protocolo === 'SFTP' ? 'bg-indigo-50 text-indigo-600' : config.protocolo === 'LOCAL' ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'}`}>
                  {config.protocolo === 'LOCAL' ? <FolderOpen size={28} /> : <Server size={28} />}
                </div>
                <div>
                  <h4 className="font-bold text-slate-800 text-lg">{config.nombre}</h4>
                  {config.cliente_inactivo && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">Cliente inactivo</span>}
                  <div className="flex items-center gap-2 text-xs text-slate-400 mt-1">
                    {config.protocolo !== 'LOCAL' && (
                      <>
                        <Globe size={14} />
                        <span className="font-medium">{config.host}:{config.puerto}</span>
                        <span className="w-1 h-1 bg-slate-300 rounded-full"></span>
                      </>
                    )}
                    <FolderOpen size={14} />
                    <span className="truncate max-w-[250px]">{config.ruta_remota}</span>
                    <span className="w-1 h-1 bg-slate-300 rounded-full"></span>
                    <Database size={14} />
                    <span className="font-bold text-indigo-600">{config.tipo_archivo}</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 my-6">
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
                  <div className="flex items-center gap-2 text-slate-400 text-[10px] font-bold uppercase tracking-wider mb-2">
                    <Clock size={12} /> Última Ejecución
                  </div>
                  <p className="text-xs font-bold text-slate-700">
                    {config.ultima_ejecucion ? new Date(config.ultima_ejecucion).toLocaleString() : 'Pendiente'}
                  </p>
                  {config.resultado_ultimo && (
                    <div className={`inline-flex items-center gap-1 mt-2 text-[10px] font-bold uppercase ${config.resultado_ultimo === 'exito' ? 'text-green-600' : 'text-rose-600'}`}>
                      {config.resultado_ultimo === 'exito' ? <CheckCircle2 size={10} /> : <XCircle size={10} />}
                      {config.resultado_ultimo === 'exito' ? 'Sincronizado' : 'Error Red'}
                    </div>
                  )}
                </div>
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
                  <div className="flex items-center gap-2 text-slate-400 text-[10px] font-bold uppercase tracking-wider mb-2">
                    <Database size={12} /> Mapeo Activo
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {Object.keys(config.mapping || {}).filter(k => (config.mapping || {})[k]).slice(0, 3).map(k => (
                      <span key={k} className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[8px] font-bold text-slate-500 uppercase">{k.replace('_', ' ')}</span>
                    ))}
                    {Object.keys(config.mapping || {}).filter(k => (config.mapping || {})[k]).length > 3 && (
                      <span className="text-[8px] text-slate-400 font-bold">+{Object.keys(config.mapping || {}).filter(k => (config.mapping || {})[k]).length - 3}</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-5 border-t border-slate-50">
                <div className="flex items-center gap-1.5">
                  <div className={`w-2 h-2 rounded-full ${config.estado === 'activo' ? 'bg-green-500 animate-pulse' : 'bg-slate-300'}`}></div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-tighter">Status: {config.estado}</span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => openQuickAudit(config)}
                    className="p-2.5 text-slate-400 hover:text-sky-600 hover:bg-sky-50 rounded-xl transition-all"
                    title="Auditoria rapida"
                  >
                    <FileSearch size={20} />
                  </button>
                  <button
                    onClick={() => openEditConnectionDrawer(config)}
                    className="p-2.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-all"
                    title="Editar Mapeo"
                  >
                    <Settings2 size={20} />
                  </button>
                  <button
                    onClick={() => handleDelete(config.id)}
                    className="p-2.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-all"
                    title="Eliminar Conexión"
                  >
                    <Trash2 size={20} />
                  </button>
                  <button
                    onClick={() => handleSyncNow(config.id, config.nombre)}
                    disabled={syncingId === config.id}
                    className="bg-indigo-600 text-white px-4 py-2 rounded-xl text-xs font-bold hover:bg-indigo-700 transition-all flex items-center gap-2 shadow-lg shadow-indigo-100 active:scale-95 disabled:opacity-50"
                  >
                    {syncingId === config.id ? <RefreshCw className="animate-spin" size={14} /> : <Play size={14} fill="white" />}
                    Ejecutar Ahora
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="min-w-0 overflow-x-auto border-y border-slate-200 bg-white">
            <table className="w-full min-w-[1120px] table-auto text-left">
              <thead className="sticky top-0 z-10 bg-slate-100/95 backdrop-blur-sm">
                <tr className="bg-slate-50 border-b border-slate-100">
                  <th className="px-3 py-2.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Conexión</th>
                  <th className="px-3 py-2.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Protocolo</th>
                  <th className="px-3 py-2.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Acceso</th>
                  <th className="px-3 py-2.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Ruta Remota</th>
                  <th className="px-3 py-2.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Última Ejecución</th>
                  <th className="px-3 py-2.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Mapeo</th>
                  <th className="px-3 py-2.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Estado</th>
                  <th className="px-3 py-2.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {filteredConfigs.map((config) => {
                  const activeMappings = Object.keys(config.mapping || {}).filter(k => (config.mapping || {})[k]).length;
                  const isActive = config.estado === 'activo';

                  return (
                    <tr key={config.id} className="hover:bg-indigo-50/30 transition-colors">
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className={`p-2 rounded-lg ${config.protocolo === 'SFTP' ? 'bg-indigo-50 text-indigo-600' : config.protocolo === 'LOCAL' ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'}`}>
                            {config.protocolo === 'LOCAL' ? <FolderOpen size={16} /> : <Server size={16} />}
                          </div>
                          <div>
                            <p className="max-w-[190px] truncate text-sm font-bold text-slate-800">{config.nombre}</p>
                            {config.cliente_inactivo && <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800">Cliente inactivo</span>}
                            <p className="text-[11px] text-slate-400 font-medium uppercase tracking-wide">{config.tipo_archivo}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={`inline-flex px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wide ${config.protocolo === 'SFTP' ? 'bg-indigo-100 text-indigo-700' : config.protocolo === 'LOCAL' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                          {config.protocolo === 'LOCAL' ? 'Dir. local (servidor)' : config.protocolo}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600 font-medium">
                        {config.protocolo === 'LOCAL' ? (
                          <span className="text-slate-400">N/A</span>
                        ) : (
                          <div className="space-y-0.5">
                            <p>{config.host}:{config.puerto}</p>
                            <p className="text-slate-400">{config.usuario || '-'}</p>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600 max-w-[210px]">
                        <span className="truncate block font-medium">{config.ruta_remota}</span>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">
                        {config.ultima_ejecucion ? new Date(config.ultima_ejecucion).toLocaleString() : 'Pendiente'}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 font-bold">
                          <Database size={12} />
                          {activeMappings} campos
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full ${isActive ? 'bg-green-500' : 'bg-slate-300'}`}></span>
                          <span className={`text-[11px] font-bold uppercase ${isActive ? 'text-green-700' : 'text-slate-500'}`}>
                            {config.estado}
                          </span>
                        </div>
                        {config.resultado_ultimo && (
                          <div className={`text-[10px] font-bold mt-1 ${config.resultado_ultimo === 'exito' ? 'text-green-600' : 'text-rose-600'}`}>
                            {config.resultado_ultimo === 'exito' ? 'Sincronizado' : 'Error Red'}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => openQuickAudit(config)}
                            className="p-1.5 text-slate-400 hover:text-sky-600 hover:bg-sky-50 rounded-lg transition-all"
                            title="Auditoria rapida"
                          >
                            <FileSearch size={16} />
                          </button>
                          <button
                            onClick={() => openEditConnectionDrawer(config)}
                            className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-all"
                            title="Editar"
                          >
                            <Settings2 size={16} />
                          </button>
                          <button
                            onClick={() => handleDelete(config.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-all"
                            title="Eliminar"
                          >
                            <Trash2 size={16} />
                          </button>
                          <button
                            onClick={() => handleSyncNow(config.id, config.nombre)}
                            disabled={syncingId === config.id}
                            className="bg-indigo-600 text-white px-2.5 py-1.5 rounded-lg text-[11px] font-bold hover:bg-indigo-700 transition-all flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
                          >
                            {syncingId === config.id ? <RefreshCw className="animate-spin" size={12} /> : <Play size={12} fill="white" />}
                            Ejecutar
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
        </div>
      )}

      {/* Quick Audit Modal */}
      {auditConfig && (
        <div className="fixed inset-0 z-[105] flex items-center justify-center bg-slate-950/45 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-5xl max-h-[86vh] overflow-hidden rounded-[2rem] border border-white/60 bg-white/85 shadow-2xl shadow-slate-900/20 backdrop-blur-xl animate-in zoom-in-95 duration-200 flex flex-col">
            <div className="flex items-start justify-between gap-4 border-b border-white/70 bg-white/55 px-6 py-5">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full bg-sky-50 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-sky-700">
                  <FileSearch size={13} />
                  Auditoria rapida
                </div>
                <h3 className="mt-3 text-2xl font-black text-slate-900">{auditConfig.nombre}</h3>
                <p className="mt-1 text-xs font-medium text-slate-500">
                  Monitor de carga filtrado por este local. Se muestran las ultimas 30 ejecuciones.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openQuickAudit(auditConfig)}
                  disabled={auditLoading}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white/80 px-3 py-2 text-xs font-bold text-slate-600 shadow-sm transition-all hover:bg-white disabled:opacity-50"
                  title="Recargar auditoria"
                >
                  <RefreshCw size={14} className={auditLoading ? 'animate-spin' : ''} />
                  Recargar
                </button>
                <button
                  type="button"
                  onClick={closeQuickAudit}
                  className="rounded-xl border border-slate-200 bg-white/80 p-2 text-slate-400 shadow-sm transition-all hover:bg-white hover:text-slate-700"
                  title="Cerrar"
                >
                  <XCircle size={20} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-5">
                <div className="rounded-2xl border border-white/70 bg-white/70 p-4 shadow-sm">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Local ID</p>
                  <p className="mt-1 break-all text-xs font-bold text-slate-700">{auditConfig.id}</p>
                </div>
                <div className="rounded-2xl border border-white/70 bg-white/70 p-4 shadow-sm">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Via</p>
                  <p className="mt-1 text-sm font-bold text-slate-700">{auditConfig.protocolo}</p>
                </div>
                <div className="rounded-2xl border border-white/70 bg-white/70 p-4 shadow-sm">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Ruta</p>
                  <p className="mt-1 truncate text-xs font-bold text-slate-700" title={auditConfig.ruta_remota}>{auditConfig.ruta_remota || '-'}</p>
                </div>
                <div className="rounded-2xl border border-white/70 bg-white/70 p-4 shadow-sm">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Resultados</p>
                  <p className="mt-1 text-sm font-bold text-slate-700">{auditLogs.length} cargas</p>
                </div>
              </div>

              {auditError && (
                <div className="mb-5 flex items-start gap-3 rounded-2xl border border-rose-100 bg-rose-50/90 p-4 text-sm font-medium text-rose-700">
                  <AlertCircle size={18} className="mt-0.5 shrink-0" />
                  <span>{auditError}</span>
                </div>
              )}

              {auditLoading ? (
                <div className="flex min-h-[240px] flex-col items-center justify-center rounded-3xl border border-white/70 bg-white/65 text-slate-500">
                  <RefreshCw size={30} className="mb-3 animate-spin text-sky-500" />
                  <p className="text-sm font-bold">Cargando monitor del local...</p>
                </div>
              ) : auditLogs.length === 0 ? (
                <div className="flex min-h-[240px] flex-col items-center justify-center rounded-3xl border border-dashed border-slate-200 bg-white/65 text-center">
                  <FileSearch size={34} className="mb-3 text-slate-300" />
                  <p className="text-sm font-bold text-slate-700">Sin cargas registradas para este local.</p>
                  <p className="mt-1 max-w-md text-xs text-slate-500">
                    Si existen ejecuciones recientes, valida que el monitor tenga el local_id correcto en el log.
                  </p>
                </div>
              ) : (
                <div className="overflow-hidden rounded-3xl border border-white/70 bg-white/80 shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[920px] text-left">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/80">
                          <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Fecha y hora</th>
                          <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Via</th>
                          <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Archivo</th>
                          <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Estado</th>
                          <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Registros</th>
                          <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Mensaje</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {auditLogs.map((log) => (
                          <tr key={log.id} className="hover:bg-sky-50/50">
                            <td className="px-4 py-3 text-xs font-semibold text-slate-700">{formatLoadLogDateTime(log.fecha_hora)}</td>
                            <td className="px-4 py-3 text-xs font-bold text-slate-600">{getLoadLogChannel(log)}</td>
                            <td className="px-4 py-3 text-xs font-medium text-slate-600">
                              <span className="line-clamp-2 max-w-[220px]" title={getLoadLogFileName(log)}>{getLoadLogFileName(log)}</span>
                            </td>
                            <td className="px-4 py-3">{getLoadLogStatusBadge(log)}</td>
                            <td className="px-4 py-3 text-xs font-bold text-slate-700">
                              {getLoadLogProcessedCount(log)}
                              {getLoadLogErrorCount(log) > 0 && (
                                <span className="ml-2 text-[11px] font-bold text-amber-600">{getLoadLogErrorCount(log)} err.</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600">
                              <span className="block max-w-[280px]" title={getLoadLogMessage(log)}>
                                <span className="block font-bold text-slate-700">{describeLoadLog(log).title}</span>
                                <span className="line-clamp-2">{getLoadLogMessage(log)}</span>
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end border-t border-white/70 bg-white/55 px-6 py-4">
              <button
                type="button"
                onClick={closeQuickAudit}
                className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-slate-200 transition-all hover:bg-sky-600 active:scale-95"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Execution Modal */}
      {showManualModal && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-4xl bg-white rounded-[2rem] border border-slate-200 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-300 flex flex-col max-h-[85vh]">
	            <div className="bg-slate-50 p-6 border-b border-slate-100 flex justify-between items-start gap-4">
              <div className="min-w-0">
                <h3 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                  <Play size={20} className="text-indigo-600" fill="currentColor" />
                  Ejecución de Importación Manual
                </h3>
                <p className="text-slate-400 text-xs mt-0.5">Seleccione un archivo del servidor remoto para procesar inmediatamente.</p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-md bg-indigo-100 px-2 py-1 font-bold uppercase tracking-wide text-indigo-600">
                    Importación
                  </span>
                  <strong
                    className="max-w-full truncate text-sm text-slate-800"
                    title={activeManualConfig?.nombre || 'Importación seleccionada'}
                  >
                    {activeManualConfig?.nombre || 'Importación seleccionada'}
                  </strong>
                  <span className="text-slate-300" aria-hidden="true">•</span>
                  <span className="text-slate-500">
                    Ruta: <code className="font-bold text-indigo-600">{activeManualConfig?.ruta_remota || '.'}</code>
                  </span>
                </div>
              </div>
	              <button
	                onClick={closeManualModal}
	                className="shrink-0 p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors"
	                aria-label="Cerrar ejecución de importación manual"
	              >
	                <XCircle size={24} />
	              </button>
	            </div>

	            <div className="flex-1 overflow-y-auto p-6">
              <div className="mb-5 p-4 bg-slate-50 border border-slate-200 rounded-2xl">
                <div className="flex flex-col lg:flex-row lg:items-end gap-3">
                  <div className="flex-1">
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                      Máscara de Archivo
                    </label>
                    <input
                      type="text"
                      value={batchMask}
                      onChange={(e) => setBatchMask(e.target.value)}
                      placeholder="Ej: *2026* (también acepta %2026%)"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                      disabled={batchProgress.running}
                    />
                  </div>
                  <div className="w-full lg:w-36">
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                      Límite
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={batchLimit}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        setBatchLimit(Number.isFinite(n) ? Math.max(1, Math.min(500, Math.trunc(n))) : 30);
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                      disabled={batchProgress.running}
                    />
                  </div>
                  <div className="w-full lg:w-auto">
                    {batchProgress.running ? (
                      <button
                        onClick={stopManualBatch}
                        className="w-full lg:w-auto bg-rose-600 text-white px-4 py-2.5 rounded-xl text-xs font-bold hover:bg-rose-700 transition-all"
                      >
                        Detener Lote
                      </button>
                    ) : (
                      <button
                        onClick={handleExecuteManualBatch}
                        className="w-full lg:w-auto bg-indigo-600 text-white px-4 py-2.5 rounded-xl text-xs font-bold hover:bg-indigo-700 transition-all"
                      >
                        Procesar Lote
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 font-bold">
                    Coinciden: {filteredBatchCandidates.length}
                  </span>
                  <span className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 font-bold">
                    A procesar: {Math.min(filteredBatchCandidates.length, Math.max(1, Math.trunc(batchLimit || 0)))}
                  </span>
                  {batchProgress.skipped > 0 && (
                    <span className="px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 font-bold">
                      Saltados por límite: {batchProgress.skipped}
                    </span>
                  )}
                </div>

                {(batchProgress.total > 0 || batchProgress.running) && (
                  <div className="mt-3">
                    <div className="flex items-center justify-between text-[11px] font-bold mb-1">
                      <span className="text-slate-600">
                        {batchProgress.currentFile ? `Procesando: ${batchProgress.currentFile}` : 'Procesamiento por lote'}
                      </span>
                      <span className="text-slate-500">
                        {batchProgress.processed}/{batchProgress.total} ({Math.round((batchProgress.processed / Math.max(batchProgress.total, 1)) * 100)}%)
                      </span>
                    </div>
                    <div className="h-2 w-full bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full ${batchProgress.running ? 'bg-indigo-600' : 'bg-emerald-600'} transition-all duration-300`}
                        style={{ width: `${Math.round((batchProgress.processed / Math.max(batchProgress.total, 1)) * 100)}%` }}
                      />
                    </div>
                    <div className="mt-2 text-[11px] text-slate-600 flex flex-wrap items-center gap-3">
                      <span>OK: <strong className="text-green-700">{batchProgress.success}</strong></span>
                      <span>Error: <strong className="text-rose-700">{batchProgress.failed}</strong></span>
                      {batchProgress.message && <span className="text-slate-500">{batchProgress.message}</span>}
                    </div>
                  </div>
                )}
              </div>

	              {manualLoading ? (
	                <div className="py-20 text-center">
	                  <RefreshCw className="animate-spin mx-auto text-indigo-400 mb-4" size={32} />
	                  <p className="text-slate-500 font-medium">Buscando archivos en el servidor...</p>
                </div>
              ) : manualLoadError ? (
                <div className="py-12 px-6 text-center bg-rose-50 border border-rose-100 rounded-2xl">
                  <XCircle size={30} className="mx-auto text-rose-500 mb-3" />
                  <h4 className="font-bold text-rose-800">No se pudo consultar la ruta remota</h4>
                  <p className="text-rose-600 text-sm mt-1">{manualLoadError}</p>
                  <p className="text-slate-500 text-xs mt-2">
                    Ruta configurada: <code>{activeManualConfig?.ruta_remota || '.'}</code>
                  </p>
                </div>
              ) : manualFiles.length > 0 ? (
                <div className="overflow-hidden rounded-2xl border border-slate-100">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-100">
                        <th className="px-5 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Nombre del Archivo</th>
                        <th className="px-5 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Fecha Modificación</th>
                        <th className="px-5 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest text-right">Tamaño</th>
                        <th className="px-5 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest text-center">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {(manualFiles || []).map((file) => {
                        const isServerMarkedProcessed = file.nombre.startsWith('PR_');
                        const isServerMarkedErrored = file.nombre.startsWith('ERR_');
                        const isProcessed = isServerMarkedProcessed || fileStatuses[file.nombre] === 'success';
                        const isErrored = isServerMarkedErrored || (!isProcessed && fileStatuses[file.nombre] === 'error');

                        return (
                        <tr key={file.nombre} className="hover:bg-indigo-50/30 transition-colors group">
                          <td className="px-5 py-4">
                            <div className="flex items-center gap-3">
                              <div className="p-2 bg-slate-100 rounded-lg group-hover:bg-indigo-100 group-hover:text-indigo-600 transition-colors">
                                <FileText size={16} />
                              </div>
                              <span className="text-sm font-bold text-slate-700">{file.nombre}</span>
                            </div>
                          </td>
                          <td className="px-5 py-4 text-xs text-slate-500">
                            {file.fecha ? new Date(file.fecha).toLocaleString() : 'No disponible'}
                          </td>
                          <td className="px-5 py-4 text-xs font-mono text-slate-500 text-right">
                            {(file.tamano / 1024).toFixed(1)} KB
                          </td>
                          <td className="px-5 py-4 text-center">
                            <div className="flex items-center justify-center gap-2">
                              {/* Unmark button for processed files */}
	                              {file.nombre.startsWith('PR_') && (
	                                <button
	                                  onClick={() => handleUnmarkFile(file.nombre)}
	                                  disabled={unmarkingFile === file.nombre || batchProgress.running}
	                                  className="p-2 text-amber-600 hover:text-amber-700 hover:bg-amber-50 rounded-xl transition-all disabled:opacity-50"
	                                  title="Desmarcar archivo para reprocesar"
	                                >
                                  {unmarkingFile === file.nombre ? (
                                    <RefreshCw className="animate-spin" size={16} />
                                  ) : (
                                    <RotateCcw size={16} />
                                  )}
                                </button>
                              )}

                              {/* Execute button */}
	                              <button
	                                onClick={() => handleExecuteManualFile(file.nombre)}
	                                disabled={executingFile === file.nombre || isProcessed || batchProgress.running}
	                                className={`px-4 py-2 rounded-xl text-xs font-bold active:scale-95 transition-all shadow-lg flex items-center gap-2 disabled:opacity-50
	                                  ${isProcessed
	                                    ? 'bg-green-500 text-white shadow-green-200 cursor-default'
                                    : isErrored
                                      ? 'bg-rose-500 text-white shadow-rose-200 hover:bg-rose-600'
                                      : 'bg-indigo-600 text-white shadow-indigo-200 hover:bg-indigo-700'
                                  }`}
                              >
                                {executingFile === file.nombre ? <RefreshCw className="animate-spin" size={14} />
                                  : isProcessed ? <CheckCircle2 size={14} />
                                    : <Play size={12} fill="white" />}
                                {isProcessed ? 'Procesado' : isErrored ? 'Reintentar' : 'Procesar Ahora'}
                              </button>
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="py-20 text-center">
                  <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4">
                    <FileSearch size={24} className="text-slate-300" />
                  </div>
                  <h4 className="font-bold text-slate-800">No se encontraron archivos</h4>
                  <p className="text-slate-400 text-sm mt-1">Asegúrese de que el servidor tenga archivos con la extensión configurada.</p>
                </div>
              )}
            </div>

	            <div className="bg-slate-50 p-6 border-t border-slate-100 flex justify-end">
	              <button
	                onClick={closeManualModal}
	                className="px-6 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-600 font-bold hover:bg-slate-50 active:scale-95 transition-all text-sm"
	              >
	                Cerrar Ventana
	              </button>
            </div>
          </div>
        </div>
      )}

      {/* Progress Modal */}
      {showProgressModal && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeProgressResult();
          }}
        >
          <div
            className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-300"
            role="dialog"
            aria-modal="true"
            aria-labelledby="import-progress-title"
          >
            <div className="bg-gradient-to-r from-indigo-600 to-purple-600 p-6 text-white">
              <h3 id="import-progress-title" className="text-xl font-bold flex items-center gap-2">
                <Database size={24} />
                {progressStep === 'complete' || progressStep === 'error'
                  ? 'Resultado de Importación'
                  : 'Procesando Importación'}
              </h3>
            </div>

            <div className="p-8">
              {/* Progress Steps */}
              <div className="space-y-6">
                {/* Step 1: Downloading */}
                <div className={`flex items-center gap-4 ${progressStep === 'downloading' ? 'opacity-100' : progressStep === 'processing' || progressStep === 'inserting' || progressStep === 'complete' ? 'opacity-50' : 'opacity-30'}`}>
                  <div className={`w-12 h-12 rounded-full flex items-center justify-center ${progressStep === 'downloading' ? 'bg-indigo-100 text-indigo-600' : 'bg-green-100 text-green-600'}`}>
                    {progressStep === 'downloading' ? <RefreshCw size={24} className="animate-spin" /> : <CheckCircle2 size={24} />}
                  </div>
                  <div>
                    <p className="font-bold text-slate-700">Descargando archivo</p>
                    <p className="text-xs text-slate-400">Conectando al servidor remoto...</p>
                  </div>
                </div>

                {/* Step 2: Processing */}
                <div className={`flex items-center gap-4 ${progressStep === 'processing' ? 'opacity-100' : progressStep === 'inserting' || progressStep === 'complete' ? 'opacity-50' : 'opacity-30'}`}>
                  <div className={`w-12 h-12 rounded-full flex items-center justify-center ${progressStep === 'processing' ? 'bg-indigo-100 text-indigo-600' : progressStep === 'inserting' || progressStep === 'complete' ? 'bg-green-100 text-green-600' : 'bg-slate-100 text-slate-400'}`}>
                    {progressStep === 'processing' ? <RefreshCw size={24} className="animate-spin" /> : progressStep === 'inserting' || progressStep === 'complete' ? <CheckCircle2 size={24} /> : <FileText size={24} />}
                  </div>
                  <div>
                    <p className="font-bold text-slate-700">Analizando estructura</p>
                    <p className="text-xs text-slate-400">Validando mapeo y formato...</p>
                  </div>
                </div>

                {/* Step 3: Inserting */}
                <div className={`flex items-center gap-4 ${progressStep === 'inserting' ? 'opacity-100' : progressStep === 'complete' ? 'opacity-50' : 'opacity-30'}`}>
                  <div className={`w-12 h-12 rounded-full flex items-center justify-center ${progressStep === 'inserting' ? 'bg-indigo-100 text-indigo-600' : progressStep === 'complete' ? 'bg-green-100 text-green-600' : 'bg-slate-100 text-slate-400'}`}>
                    {progressStep === 'inserting' ? <RefreshCw size={24} className="animate-spin" /> : progressStep === 'complete' ? <CheckCircle2 size={24} /> : <Database size={24} />}
                  </div>
                  <div>
                    <p className="font-bold text-slate-700">Insertando registros</p>
                    <p className="text-xs text-slate-400">Guardando en base de datos...</p>
                    {progressRecords > 0 && (
                      <p className="text-xs font-bold text-indigo-600 mt-1">{progressRecords} registros procesados</p>
                    )}
                  </div>
                </div>
              </div>

              {/* Result Message */}
              {(progressStep === 'complete' || progressStep === 'error') && (
                <div className="mt-6 space-y-4">
                  <div className={`p-4 rounded-xl border-2 ${progressStep === 'complete' ? 'bg-green-50 border-green-200' : 'bg-rose-50 border-rose-200'} animate-in fade-in slide-in-from-bottom-2`}>
                    <p className={`text-sm font-bold ${progressStep === 'complete' ? 'text-green-700' : 'text-rose-700'}`}>
                      {progressMessage}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeProgressResult}
                    className="w-full px-5 py-3 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-indigo-600 transition-colors"
                  >
                    Cerrar resultado
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mapping Modal - Rendered at root level for proper z-index */}
      <MappingModal
        isOpen={showMappingModal}
        onClose={() => setShowMappingModal(false)}
        onConfirm={handleMappingConfirm}
        fileHeaders={mappingData?.fileHeaders || []}
        suggestedMapping={mappingData?.suggestedMapping || {}}
        currentMapping={mappingData?.currentMapping || {}}
        currentConstants={mappingData?.currentConstants || {}}
        sampleRow={mappingData?.sampleRow || {}}
        filename={mappingData?.filename || ''}
      />
    </div>
  );
};
