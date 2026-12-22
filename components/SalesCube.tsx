import { CubeClientPicker } from './CubeClientPicker';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../context/AuthProvider';
import { ApiService, LocalCustomFieldDefinition } from '../api';
import {
    Calendar, Filter, TrendingUp, DollarSign,
    ArrowRight, Loader2, Download, Archive, FileSpreadsheet
} from 'lucide-react';
import { DateRange } from '../types';
import { useFormatCurrency } from '../hooks/useFormatCurrency';

const diagnosticStyle = (code: string) => {
    if (code === 'EC' || code === 'SC') return 'bg-red-50 text-red-700';
    return 'bg-amber-50 text-amber-800';
};

function DiagnosticValue({ value, explanation, code }: { value: string; explanation: string; code?: string }) {
    const fullCell = code === 'SD';
    const [position, setPosition] = useState<React.CSSProperties | null>(null);
    const show = (event: React.SyntheticEvent<HTMLSpanElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const width = Math.min(300, window.innerWidth - 24);
        setPosition({
            width,
            left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
            ...(rect.top > window.innerHeight - rect.bottom ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
        });
    };
    useEffect(() => {
        if (!position) return;
        const hide = () => setPosition(null);
        window.addEventListener('scroll', hide, true);
        window.addEventListener('resize', hide);
        return () => {
            window.removeEventListener('scroll', hide, true);
            window.removeEventListener('resize', hide);
        };
    }, [position]);

    return (
        <span tabIndex={0} aria-label={explanation}
            onMouseEnter={show} onFocus={show} onClick={show} onBlur={() => setPosition(null)}
            onMouseLeave={() => setPosition(null)}
            onKeyDown={event => { if (event.key === 'Escape') setPosition(null); }}
            className={fullCell ? 'absolute inset-0 flex items-center justify-end px-4 cursor-help focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500' : `cursor-help rounded px-2 py-1 font-semibold ${code ? diagnosticStyle(code) : 'text-slate-700'}`}>
            {fullCell ? <span className={`rounded px-2 py-1 font-semibold ${diagnosticStyle(code)}`}>{value}</span> : value}
            {position && createPortal(
                <span role="tooltip" style={position}
                    className="pointer-events-none fixed z-50 rounded-lg bg-slate-900 p-3 text-xs text-white shadow-lg">
                    {explanation}
                </span>, document.body
            )}
        </span>
    );
}

const DEFAULT_RAILWAY_BASE_URL = 'https://msmall-02-production.up.railway.app';

const normalizeBase = (value: string): string => {
    const trimmed = (value || '').trim();
    if (!trimmed) return '';
    return trimmed.replace(/\/+$/, '').replace(/\/api\/v1$/i, '').replace(/\/api$/i, '');
};

const getFieldOptionsForFilter = (
    definition: LocalCustomFieldDefinition,
    definitions: LocalCustomFieldDefinition[],
    filterValues: Record<string, string>
) => {
    if (definition.widget_type !== 'drilldown' || !definition.parent_field_id) {
        return (definition.options || []).filter((option) => option.active !== false);
    }
    const parentValue = filterValues[definition.parent_field_id];
    if (!parentValue) return [];
    return (definition.options || []).filter((option) => option.active !== false && option.parent_option_id === parentValue);
};

export const SalesCube: React.FC = () => {
    const { currentMall, session } = useAuth();
    const { format } = useFormatCurrency();
    const [loading, setLoading] = useState(false);
    const [cubeData, setCubeData] = useState<any>(null);
    const matrixRef = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        const viewport = matrixRef.current;
        const table: HTMLTableElement | null = viewport?.querySelector('table') ?? null;
        const headers = table?.tHead?.rows[0]?.cells;
        if (!viewport || !table || !headers?.length) return;

        // Snap to full dates. At the far right the browser can stop between
        // columns, leaving a misleading suffix of an amount beside LOCAL.
        let clipped: number | undefined;
        const setClipped = (next?: number) => {
            if (next === clipped) return;
            for (const row of Array.from(table.rows)) {
                if (clipped !== undefined && row.cells[clipped]) row.cells[clipped].style.visibility = '';
                if (next !== undefined && row.cells[next]) row.cells[next].style.visibility = 'hidden';
            }
            clipped = next;
        };
        const align = () => {
            const edge = headers[0].getBoundingClientRect().right;
            let next: number | undefined;
            for (let i = 1; i < headers.length; i++) {
                const bounds = headers[i].getBoundingClientRect();
                if (bounds.right <= edge + 1) continue;
                if (bounds.left < edge - 1) next = i;
                break;
            }
            setClipped(next);
        };
        const resize = new ResizeObserver(() => {
            viewport.style.scrollPaddingLeft = `${headers[0].getBoundingClientRect().width}px`;
            align();
        });
        resize.observe(viewport);
        resize.observe(headers[0]);
        resize.observe(table);
        viewport.addEventListener('scroll', align, { passive: true });
        return () => {
            resize.disconnect();
            viewport.removeEventListener('scroll', align);
            setClipped();
        };
    }, [cubeData]);

    const [isExporting, setIsExporting] = useState(false);
    const [dates, setDates] = useState<DateRange>(() => {
        const now = new Date();
        const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
        return {
            startDate: firstDay.toISOString().split('T')[0],
            endDate: now.toISOString().split('T')[0]
        };
    });
    const [grouping, setGrouping] = useState<'DIA' | 'SEMANA' | 'MES'>('DIA');
    const [metric, setMetric] = useState<'total_neto' | 'total_bruto' | 'transacciones'>('total_neto');
    const [stores, setStores] = useState<any[]>([]);
    const [selectedLocal, setSelectedLocal] = useState<string>('');
    const [customDefinitions, setCustomDefinitions] = useState<LocalCustomFieldDefinition[]>([]);
    const [selectedCustomDimension, setSelectedCustomDimension] = useState<string>('');
    const [customFilters, setCustomFilters] = useState<Record<string, string>>({});

    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        const loadStores = async () => {
            if (!currentMall?.id) {
                setStores([]);
                setSelectedLocal('');
                return;
            }
            try {
                const locals = await ApiService.getStores(currentMall.id);
                setStores(locals || []);
                // Keep selected value only if still present in current mall.
                if (selectedLocal && !(locals || []).some((s: any) => s.id === selectedLocal)) {
                    setSelectedLocal('');
                }
            } catch (e) {
                console.error("Error loading stores for SalesCube:", e);
                setStores([]);
            }
        };
        loadStores();
    }, [currentMall?.id]);

    useEffect(() => {
        const loadCustomDefinitions = async () => {
            if (!currentMall?.id || !session?.access_token) {
                setCustomDefinitions([]);
                setSelectedCustomDimension('');
                setCustomFilters({});
                return;
            }
            try {
                const fields = await ApiService.getLocalCustomFieldDefinitions(currentMall.id, session.access_token, false);
                setCustomDefinitions((fields || []).filter((field) => field.active));
                setSelectedCustomDimension((prev) => (fields || []).some((field) => field.key === prev && field.active) ? prev : '');
                setCustomFilters((prev) => {
                    const next: Record<string, string> = {};
                    for (const [key, value] of Object.entries(prev)) {
                        if ((fields || []).some((field) => field.key === key && field.active)) {
                            next[key] = value;
                        }
                    }
                    return next;
                });
            } catch (e) {
                console.error("Error loading custom fields for SalesCube:", e);
                setCustomDefinitions([]);
            }
        };
        loadCustomDefinitions();
    }, [currentMall?.id, session?.access_token]);

    const generateCube = async () => {
        if (!currentMall?.id || !session?.access_token) return;
        setLoading(true);
        setError(null);
        try {
            const normalizedFilters = Object.fromEntries(
                Object.entries(customFilters).filter(([, value]) => String(value || '').trim() !== '')
            );
            const data = await ApiService.getSalesCube({
                fecha_inicio: dates.startDate,
                fecha_fin: dates.endDate,
                agrupacion: grouping,
                metrica: metric,
                local_id: selectedLocal || null,
                mallId: currentMall.id,
                custom_dimension_key: selectedCustomDimension || null,
                custom_filters: Object.keys(normalizedFilters).length > 0 ? normalizedFilters : null,
            }, session.access_token);
            setCubeData(data);
        } catch (err: any) {
            console.error("Error generating cube:", err);
            setError(err?.message || "No se pudo generar el cubo de ventas.");
        } finally {
            setLoading(false);
        }
    };

    const handleExportExcel = async () => {
        if (!currentMall) return;
        setIsExporting(true);
        try {
            const params = new URLSearchParams({
                fecha_inicio: dates.startDate,
                fecha_fin: dates.endDate,
                agrupacion: grouping.toLowerCase(),
                metrica: metric
            });
            if (selectedLocal) {
                params.append('local_id', selectedLocal);
            }
            if (selectedCustomDimension) {
                params.append('custom_dimension_key', selectedCustomDimension);
            }
            const normalizedFilters = Object.fromEntries(
                Object.entries(customFilters).filter(([, value]) => String(value || '').trim() !== '')
            );
            if (Object.keys(normalizedFilters).length > 0) {
                params.append('custom_filters', JSON.stringify(normalizedFilters));
            }

            const token = session?.access_token;
            const headers: HeadersInit = { 'X-Mall-Id': currentMall.id };
            if (token) headers['Authorization'] = `Bearer ${token}`;

            const configuredApiBase = normalizeBase(import.meta.env.VITE_API_URL || '');
            const directApiBase = normalizeBase(import.meta.env.VITE_DIRECT_BACKEND_BASE_URL || '');
            const isVercelHost = typeof window !== 'undefined' && window.location.hostname.endsWith('vercel.app');

            const baseCandidates = Array.from(new Set([
                configuredApiBase,
                directApiBase,
                ...(isVercelHost ? [DEFAULT_RAILWAY_BASE_URL] : []),
                '' // relative fallback
            ]));

            let downloadedBlob: Blob | null = null;
            let lastError = 'No se pudo exportar el archivo Excel del cubo.';

            for (const base of baseCandidates) {
                const endpoint = `${base}/api/v1/export/sales-cube/excel?${params.toString()}`;
                try {
                    const response = await fetch(endpoint, { headers });
                    if (!response.ok) {
                        lastError = `Export failed (${response.status})`;
                        continue;
                    }

                    const contentType = (response.headers.get('content-type') || '').toLowerCase();
                    const blob = await response.blob();

                    const looksLikeExcel =
                        contentType.includes('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') ||
                        contentType.includes('application/octet-stream');

                    if (!looksLikeExcel) {
                        const rawText = (await blob.text()).slice(0, 200).toLowerCase();
                        if (rawText.includes('<!doctype html') || rawText.includes('<html')) {
                            lastError = 'El servidor devolvió HTML en lugar de Excel. Verifica la URL del backend.';
                            continue;
                        }
                    }

                    downloadedBlob = blob;
                    break;
                } catch (err: any) {
                    lastError = err?.message || lastError;
                }
            }

            if (!downloadedBlob) {
                throw new Error(lastError);
            }

            const url = window.URL.createObjectURL(downloadedBlob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `matriz_ventas_${dates.startDate}_${dates.endDate}.xlsx`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);
        } catch (e) {
            console.error(e);
            alert(`Error al exportar: ${e instanceof Error ? e.message : 'fallo desconocido'}`);
        } finally {
            setIsExporting(false);
        }
    };

    const formatValue = (val: number) => {
        if (metric === 'transacciones') return val.toLocaleString();
        return format(val);
    };

    const totalPeriodo = (() => {
        if (!cubeData?.grand_totals) return 0;
        if (typeof cubeData.grand_totals.TOTAL_FILA === 'number') {
            return cubeData.grand_totals.TOTAL_FILA;
        }
        return Object.entries(cubeData.grand_totals).reduce((acc: number, [key, value]: [string, any]) => {
            if (key === 'TOTAL_FILA') return acc;
            return acc + (typeof value === 'number' ? value : 0);
        }, 0);
    })();

    return (
        <div className="space-y-4 animate-in fade-in duration-500">
            {/* Control Bar */}
            <div className="bg-white p-4 rounded-2xl border border-slate-100 shadow-sm flex flex-wrap gap-4 items-end">
                <div>
                    {/* ... existing date inputs ... */}
                    <label className="block text-xs font-bold text-slate-400 mb-2 uppercase">Rango de Fechas</label>
                    <div className="flex items-center gap-2 bg-slate-50 p-2 rounded-xl border border-slate-200">
                        <Calendar size={16} className="text-slate-400" />
                        <input
                            type="date"
                            className="bg-transparent border-none text-sm outline-none w-32 text-slate-600"
                            value={dates.startDate}
                            onChange={(e) => setDates({ ...dates, startDate: e.target.value })}
                        />
                        <ArrowRight size={14} className="text-slate-300" />
                        <input
                            type="date"
                            className="bg-transparent border-none text-sm outline-none w-32 text-slate-600"
                            value={dates.endDate}
                            onChange={(e) => setDates({ ...dates, endDate: e.target.value })}
                        />
                    </div>
                </div>

                <div>
                    <label className="block text-xs font-bold text-slate-400 mb-2 uppercase">Agrupación</label>
                    <div className="flex p-1 bg-slate-100 rounded-xl">
                        {['DIA', 'SEMANA', 'MES'].map((g) => (
                            <button
                                key={g}
                                onClick={() => setGrouping(g as any)}
                                className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${grouping === g ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                            >
                                {g}
                            </button>
                        ))}
                    </div>
                </div>

                <div>
                    <label className="block text-xs font-bold text-slate-400 mb-2 uppercase">Métrica</label>
                    <select
                        value={metric}
                        onChange={(e) => setMetric(e.target.value as any)}
                        className="bg-slate-50 border border-slate-200 text-slate-700 text-sm rounded-xl focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 outline-none"
                    >
                        <option value="total_bruto">Total Bruto (Base)</option>
                        <option value="total_neto">Total Neto (Total)</option>
                        <option value="transacciones">Transacciones</option>
                    </select>
                </div>

                <div key={currentMall?.id}>
                    <CubeClientPicker stores={stores} value={selectedLocal} onChange={setSelectedLocal} />
                </div>

                <div>
                    <label className="block text-xs font-bold text-slate-400 mb-2 uppercase">Dimensión libre</label>
                    <select
                        value={selectedCustomDimension}
                        onChange={(e) => setSelectedCustomDimension(e.target.value)}
                        className="bg-slate-50 border border-slate-200 text-slate-700 text-sm rounded-xl focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 outline-none min-w-[220px]"
                    >
                        <option value="">Locales (vista actual)</option>
                        {customDefinitions.map((definition) => (
                            <option key={definition.id} value={definition.key}>
                                {definition.label}
                            </option>
                        ))}
                    </select>
                </div>

                {customDefinitions.map((definition) => {
                    const options = getFieldOptionsForFilter(definition, customDefinitions, customFilters);
                    return (
                        <div key={definition.id}>
                            <label className="block text-xs font-bold text-slate-400 mb-2 uppercase">{definition.label}</label>
                            {definition.data_type === 'text' && (
                                <input
                                    type="text"
                                    value={customFilters[definition.key] || ''}
                                    onChange={(e) => setCustomFilters((prev) => ({ ...prev, [definition.key]: e.target.value }))}
                                    className="bg-slate-50 border border-slate-200 text-slate-700 text-sm rounded-xl focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 outline-none min-w-[220px]"
                                    placeholder="Filtrar valor exacto"
                                />
                            )}
                            {definition.data_type === 'number' && (
                                <input
                                    type="number"
                                    value={customFilters[definition.key] || ''}
                                    onChange={(e) => setCustomFilters((prev) => ({ ...prev, [definition.key]: e.target.value }))}
                                    className="bg-slate-50 border border-slate-200 text-slate-700 text-sm rounded-xl focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 outline-none min-w-[180px]"
                                    placeholder="Valor exacto"
                                />
                            )}
                            {definition.data_type === 'date' && (
                                <input
                                    type="date"
                                    value={customFilters[definition.key] || ''}
                                    onChange={(e) => setCustomFilters((prev) => ({ ...prev, [definition.key]: e.target.value }))}
                                    className="bg-slate-50 border border-slate-200 text-slate-700 text-sm rounded-xl focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 outline-none min-w-[180px]"
                                />
                            )}
                            {definition.data_type === 'select' && (
                                <select
                                    value={customFilters[definition.key] || ''}
                                    onChange={(e) => setCustomFilters((prev) => ({ ...prev, [definition.key]: e.target.value }))}
                                    className="bg-slate-50 border border-slate-200 text-slate-700 text-sm rounded-xl focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 outline-none min-w-[220px]"
                                >
                                    <option value="">Todos</option>
                                    {options.map((option) => (
                                        <option key={option.id} value={option.value}>
                                            {option.label}
                                        </option>
                                    ))}
                                </select>
                            )}
                        </div>
                    );
                })}

                <div className="ml-auto flex gap-2">
                    <button
                        onClick={handleExportExcel}
                        disabled={isExporting}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 px-4 rounded-xl flex items-center gap-2 transition-colors disabled:opacity-50"
                        title="Exportar Excel"
                    >
                        {isExporting ? <Loader2 className="animate-spin" size={20} /> : <FileSpreadsheet size={20} />}
                    </button>

                    <button
                        onClick={generateCube}
                        className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 px-6 rounded-xl flex items-center gap-2 transition-colors disabled:opacity-50"
                        disabled={loading}
                    >
                        {loading ? <Loader2 className="animate-spin" size={20} /> : <TrendingUp size={20} />}
                        Generar Cubo
                    </button>
                </div>
            </div>

            {error && (
                <div className="bg-red-50 text-red-600 p-4 rounded-xl border border-red-100 flex items-center gap-2">
                    <span className="font-bold">Error:</span> {error}
                </div>
            )}

            {/* Matrix View */}
            {cubeData && (
                <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden flex flex-col h-[600px]">
                    <div className="p-4 border-b border-slate-50 flex justify-between items-center">
                        <div className="flex items-center gap-3">
                            <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg">
                                <Archive size={20} />
                            </div>
                            <div>
                                <h3 className="font-bold text-slate-800 text-lg">Matriz de Ventas</h3>
                                <p className="text-slate-500 text-xs">Vista dinámica pivotada</p>
                            </div>
                        </div>
                        <div className="flex gap-4 text-sm">
                            <div className="flex flex-col items-end">
                                <span className="text-slate-400 text-xs uppercase font-bold">Total Periodo</span>
                                <span className="font-bold text-slate-800 text-lg">{formatValue(totalPeriodo as number)}</span>
                            </div>
                        </div>
                    </div>

                    {cubeData.legend && (
                        <div className="flex flex-wrap gap-x-4 gap-y-2 border-b px-4 py-3 text-xs text-slate-600">
                            {Object.entries(cubeData.legend as Record<string, string>).map(([code, label]) => (
                                <span key={code}><b className={`rounded px-1.5 py-0.5 ${diagnosticStyle(code)}`}>{code}</b> {label}</span>
                            ))}
                        </div>
                    )}
                    <div ref={matrixRef} className="flex-1 overflow-auto relative snap-x snap-mandatory">
                        <table className="w-full text-left border-collapse">
                            <thead className="bg-slate-50 sticky top-0 z-20 shadow-sm">
                                <tr>
                                    {cubeData.columns.map((col: string, idx: number) => (
                                        <th
                                            key={idx}
                                            className={`p-4 text-xs font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200 whitespace-nowrap ${idx === 0 ? 'sticky left-0 bg-slate-50 z-30 border-r' : 'text-right snap-start'}`}
                                        >
                                            {idx === 0 ? (cubeData.row_label || 'Local') : col.replace('TOTAL_FILA', 'Total')}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-50">
                                {cubeData.data.map((row: any, rIdx: number) => (
                                    <tr key={rIdx} className={`transition-colors ${row.row_type === 'group' ? 'bg-slate-50/80 hover:bg-slate-100/80' : 'hover:bg-indigo-50/30'}`}>
                                        {cubeData.columns.map((col: string, cIdx: number) => {
                                            const val = row[col];
                                            const detail = row.diagnostics?.[col];
                                            const missing = val == null && !!cubeData.legend && !!row.diagnostics;
                                            const code = detail?.code || (missing ? 'SD' : undefined);
                                            const explanation = missing ? [
                                                row.local_nombre || row.row_label, col, code, 'Sin datos de ventas',
                                                detail?.note || 'No hay evidencia suficiente para confirmar la causa de este día.'
                                            ].filter(Boolean).join(' · ') : detail && [
                                                code, code && cubeData.legend[code], detail.note,
                                                col, detail.channel, detail.at && new Date(detail.at).toLocaleString()
                                            ].filter(Boolean).join(' · ');
                                            const isZero = !cubeData.legend && !val;
                                            const isTotal = col === 'TOTAL_FILA';
                                            const isSticky = cIdx === 0;

                                            return (
                                                <td
                                                    key={cIdx}
                                                    className={`p-4 text-sm border-b border-slate-50
                                                        ${isSticky ? `sticky left-0 max-w-[40vw] whitespace-normal break-words ${row.row_type === 'group' ? 'bg-slate-50' : 'bg-white'} font-bold text-slate-700 z-10 border-r border-slate-100` : 'relative text-right whitespace-nowrap'}
                                                        ${isTotal ? 'bg-slate-50 font-bold text-indigo-700' : ''}
                                                    `}
                                                >
                                                    {isSticky ? val : (detail || missing) ? (
                                                        <DiagnosticValue value={code || formatValue(val)} code={code} explanation={explanation} />
                                                    ) : (
                                                        <span className={isZero ? 'text-slate-300 font-light' : row.row_type === 'group' ? 'text-slate-800 font-bold' : 'text-slate-600 font-medium'}>
                                                            {isZero ? '-' : formatValue(val)}
                                                        </span>
                                                    )}
                                                </td>
                                            );
                                        })}
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot className="bg-slate-100 sticky bottom-0 z-20 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.1)]">
                                <tr>
                                    {cubeData.columns.map((col: string, idx: number) => (
                                        <td
                                            key={col}
                                            className={`p-4 text-sm font-bold text-slate-800 border-t border-slate-300
                                                ${idx === 0 ? 'sticky left-0 bg-slate-100 z-30 border-r' : 'text-right'}
                                            `}
                                        >
                                            {idx === 0 ? 'TOTAL GENERAL' : formatValue(cubeData.grand_totals[col] || 0)}
                                        </td>
                                    ))}
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
};
