import React, { useState } from 'react';

type Commitment = {
  deadline: string;
  history_complete?: boolean;
  absence_verified_at?: string;
  reference?: string;
};

export function DeliveryCalendar({ value, onChange }: { value?: string; onChange: (value: string) => void }) {
  const [day, setDay] = useState('');
  const [reference, setReference] = useState('');
  let calendar: Record<string, Commitment>;
  try {
    calendar = typeof value === 'string' ? JSON.parse(value || '{}') : value || {};
    if (!calendar || typeof calendar !== 'object' || Array.isArray(calendar)) throw new Error();
  } catch {
    return <p>El calendario de entregas no se puede leer. Revisa la configuración antes de editarlo.</p>;
  }
  const entry = calendar[day];
  const deadline = entry?.deadline ? new Date(entry.deadline) : null;
  const valid = deadline && Number.isFinite(deadline.getTime());
  const localTime = valid ? new Date(deadline.getTime() - deadline.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  const update = (next?: Commitment) => {
    const copy = { ...calendar };
    if (next) copy[day] = next;
    else delete copy[day];
    onChange(JSON.stringify(copy));
    setReference('');
  };
  const input = 'block w-full border rounded-lg px-2 py-1.5 mt-1';
  return <details className="border-t pt-3 text-sm text-slate-700">
    <summary className="font-semibold cursor-pointer">Plazos de entrega del local ({Object.keys(calendar).length})</summary>
    <p className="my-2">Indica el vencimiento en tu zona horaria ({Intl.DateTimeFormat().resolvedOptions().timeZone}). Guarda el importador para aplicar los cambios.</p>
    <label>Fecha de venta<input className={input} type="date" value={day} onChange={e => { setDay(e.target.value); setReference(''); }} /></label>
    <label>Entrega prevista<input className={input} type="datetime-local" disabled={!day} value={localTime}
      onChange={e => {
        const date = new Date(e.target.value);
        if (Number.isFinite(date.getTime())) update({ deadline: date.toISOString() });
      }} /></label>
    {entry && <button type="button" className="my-2 text-red-700" onClick={() => update()}>Quitar plazo y confirmación</button>}
    {entry?.history_complete ? <div>Ausencia confirmada · {entry.reference}
      <button type="button" className="block text-indigo-700" onClick={() => update({ deadline: entry.deadline })}>Retirar confirmación</button>
    </div> : valid && deadline.getTime() <= Date.now() && <div>
      <label>Referencia de la revisión del historial<input className={input} maxLength={150} value={reference} onChange={e => setReference(e.target.value)} /></label>
      <button type="button" disabled={!reference.trim()} className="mt-2 text-indigo-700 disabled:opacity-50" onClick={() => update({
        deadline: entry.deadline, history_complete: true, absence_verified_at: new Date().toISOString(), reference: reference.trim()
      })}>Confirmo que revisé el historial completo y no hubo envío</button>
    </div>}
  </details>;
}
