import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, Clock, Download, HelpCircle, RefreshCw, Search, Store } from 'lucide-react';
import { ApiService } from '../api';
import { useAuth } from '../context/AuthProvider';
import type { IntegrationRow, IntegrationSnapshot } from '../types';

const states = {
  'Recurrente': { color: 'bg-red-50 text-red-700', icon: AlertTriangle },
  'Sin canal identificado': { color: 'bg-slate-100 text-slate-700', icon: HelpCircle },
  'Sin ventas recientes': { color: 'bg-orange-50 text-orange-800', icon: Store },
  'En revisión': { color: 'bg-amber-50 text-amber-800', icon: Clock },
  'Operativa': { color: 'bg-emerald-50 text-emerald-800', icon: CheckCircle2 },
};
const dateLabel = (s: string | null) => s
  ? s.slice(0, 10).split('-').reverse().join('/') + (s.length > 10 ? ' · ' + s.slice(11, 16) : '') : 'Sin registro';
const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

function Evidence({ row }: { row: IntegrationRow }) {
  const fields = [
    ['Última recepción en 60 días', dateLabel(row.last_receipt)],
    ['Mediana entre recepciones', row.cadence === null ? 'Muestra insuficiente' : row.cadence + ' días'],
    ['Configuración identificada', row.configured || 'Sin identificar'],
    ['Alta del local', dateLabel(row.registered)],
    ['Última incidencia en 60 días', row.issue ? [row.issue, row.issue_channel, dateLabel(row.last_issue)].join(' · ') : 'Sin registro'],
    ['Incidencias en 7 días', row.incidents + ' en ' + row.incident_days + ' días'],
    ['Sin archivo nuevo en 7 días', row.no_file], ['Eventos con duplicados en 7 días', row.duplicates],
  ];
  return <div className="bg-slate-50 p-5 text-sm">
    <p className="mb-4 text-slate-800"><strong>Qué revisar · </strong>{row.action}</p>
    <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {fields.map(([name, value]) => <div key={name}><dt className="text-xs text-slate-500">{name}</dt>
        <dd className="mt-1 font-medium text-slate-800">{value}</dd></div>)}
    </dl>
  </div>;
}

const Monitor: React.FC<{ mallId: string; token: string }> = ({ mallId, token }) => {
  const [snapshot, setSnapshot] = useState<IntegrationSnapshot>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState('');
  const [channel, setChannel] = useState('');
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState('');
  const download = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError('');
    setOpened('');
    setSnapshot(undefined);
    ApiService.getIntegrationMonitor(mallId, token, controller.signal).then(data => {
      if (!controller.signal.aborted) setSnapshot(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError('No se pudo consultar el monitor. Vuelve a intentarlo.');
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => { controller.abort(); download.current?.abort(); };
  }, [mallId, token, revision]);

  const rows = snapshot?.rows ?? [];
  const channels = [...new Set(rows.map(r => r.channel))].sort();
  const filtered = rows.filter(r => (!status || r.status === status) && (!channel || r.channel === channel)
    && normalize([r.name, r.channel, r.issue, r.reason].join(' ')).includes(normalize(query)));
  const exportExcel = async () => {
    const controller = new AbortController();
    download.current = controller;
    setError('');
    setExporting(true);
    try {
      const blob = await ApiService.exportIntegrationMonitor(mallId, token, filtered, controller.signal);
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'Integraciones-' + snapshot?.mall + '-' + snapshot?.cutoff.slice(0, 10) + '.xlsx';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'No se pudo exportar.');
    } finally { if (!controller.signal.aborted) setExporting(false); }
  };
  const button = 'inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50';
  return <section className="min-w-0 space-y-5 text-slate-800">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-2xl font-bold tracking-tight">Monitor de Integraciones</h2>
        {snapshot && <p className="mt-1 text-sm text-slate-500">{snapshot.mall} · {dateLabel(snapshot.cutoff)} · {snapshot.zone}</p>}</div>
      <div className="flex flex-wrap gap-2">
        <button className={button + ' bg-white'} onClick={() => setRevision(v => v + 1)} disabled={busy || exporting}>
          <RefreshCw size={16} className={busy ? 'animate-spin' : ''}/>Actualizar</button>
        <button className={button + ' bg-emerald-700 text-white'} disabled={busy || exporting || !filtered.length} onClick={exportExcel}>
          <Download size={16}/>{exporting ? 'Exportando…' : 'Exportar Excel'}</button>
      </div>
    </div>
    {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{error}</p>}
    {busy && <p role="status">Consultando ventas y eventos de integración…</p>}
    {snapshot && !rows.length && <p>No hay locales activos en este centro.</p>}
    {!!rows.length && <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {Object.entries(states).map(([key, { color, icon: Icon }]) =>
          <button key={key} aria-pressed={status === key} onClick={() => setStatus(status === key ? '' : key)}
            className={'rounded-xl border bg-white p-4 text-left shadow-sm hover:border-indigo-400 ' +
              (status === key ? 'border-indigo-500 ring-1 ring-indigo-500' : 'border-slate-200')}>
            <span className="flex items-center justify-between text-2xl font-bold">{rows.filter(r => r.status === key).length}
              <span className={'rounded-lg p-2 ' + color}><Icon size={18}/></span></span>
            <span className="mt-2 block text-sm font-medium">{key}</span>
          </button>)}
      </div>
      <details className="text-sm text-slate-600"><summary className="cursor-pointer font-medium">Cómo se calcula el diagnóstico</summary>
        <p className="mt-2">Cada local activo aparece una vez. Se priorizan las incidencias en tres o más fechas de los últimos siete días, incluido hoy. Después se identifican locales sin canal ni eventos y locales sin histórico o con siete días completos sin ventas.</p>
        <p className="mt-2">Se revisan incidencias puntuales, falta de recepción, búsquedas sin archivos tras dos días sin recepción o intervalos que superan el doble de la mediana de los últimos 60 días completos. Se necesitan tres fechas de recepción. Los demás locales con ventas recientes figuran como operativos.</p>
        <p className="mt-2">Los días sin ventas se cuentan hasta ayer. Una recepción exitosa de MsExportador puede incluir cero filas. Los estados orientan la revisión y no acreditan incumplimientos ni fallos actuales.</p>
      </details>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-3 p-4">
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-3 py-2 text-sm">
            <Search size={16} className="text-slate-400"/><input type="search" aria-label="Buscar local o diagnóstico" placeholder="Buscar local o diagnóstico"
              value={query} onChange={e => setQuery(e.target.value)} className="min-w-0 flex-1"/></label>
          <select className={button} aria-label="Canal" value={channel} onChange={e => setChannel(e.target.value)}>
            <option value="">Todos los canales</option>{channels.map(c => <option key={c}>{c}</option>)}
          </select>
          <button className="text-sm font-semibold text-indigo-700" onClick={() => { setQuery(''); setChannel(''); setStatus(''); }}>Limpiar filtros</button>
          <span className="text-sm text-slate-500" aria-live="polite">{filtered.length} de {rows.length} locales</span>
        </div>
        <div className="max-h-[62vh] overflow-auto">
          <table className="w-full min-w-[1040px] text-left text-sm">
            <thead className="sticky top-0 z-10 bg-slate-100 text-xs uppercase text-slate-600">
              <tr>{['Local', 'Canal', 'Último evento', 'Última venta', 'Días sin ventas', 'Estado', 'Diagnóstico'].map(h => <th key={h} className="px-4 py-3">{h}</th>)}</tr>
            </thead>
            <tbody>{filtered.map(row => <React.Fragment key={row.id}>
              <tr className="border-t border-slate-100 hover:bg-slate-50">
                <td className="px-4 py-4"><button aria-expanded={opened === row.id} onClick={() => setOpened(opened === row.id ? '' : row.id)}
                  className="flex items-center gap-2 text-left font-semibold text-indigo-800">
                  <ChevronDown size={16} className={'shrink-0 ' + (opened === row.id ? 'rotate-180' : '')}/>{row.name}</button></td>
                <td className="px-4 py-3">{row.channel}</td>
                <td className="px-4 py-3 tabular-nums">{dateLabel(row.last_event)}</td>
                <td className="whitespace-nowrap px-4 py-3">{dateLabel(row.last_sale)}</td>
                <td className="px-4 py-3 text-center tabular-nums">{row.gap ?? '—'}</td>
                <td className="px-4 py-3"><span className={'inline-block whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold ' + states[row.status].color}>{row.status}</span></td>
                <td className="max-w-sm px-4 py-3 text-slate-600">{row.reason}</td>
              </tr>
              {opened === row.id && <tr><td colSpan={7}><Evidence row={row}/></td></tr>}
            </React.Fragment>)}</tbody>
          </table>
          {!filtered.length && <p className="p-6 text-center text-slate-600">Ningún local coincide con los filtros.</p>}
        </div>
      </div>
    </>}
  </section>;
};

export default function IntegrationMonitor() {
  const { currentMall, session } = useAuth();
  if (!currentMall?.id || !session?.access_token) return <p>Selecciona un centro para consultar las integraciones.</p>;
  return <Monitor key={currentMall.id} mallId={currentMall.id} token={session.access_token}/>;
}
