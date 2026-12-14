import React, { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';

type Props = {
    stores: { id: string; nombre: string }[];
    value: string;
    onChange: (id: string) => void;
};

const allClients = { id: '', nombre: 'Todos los Clientes' };
const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function CubeClientPicker({ stores, value, onChange }: Props) {
    const [query, setQuery] = useState<string | null>(null);
    const [active, setActive] = useState(0);
    const input = useRef<HTMLInputElement>(null);
    const list = useRef<HTMLDivElement>(null);
    const open = query !== null;
    const selected = stores.find(store => store.id === value) ?? allClients;
    const term = normalize(query?.trim() ?? '');
    const options = term
        ? stores.filter(store => normalize(store.nombre ?? '').includes(term))
        : [allClients, ...stores];

    useEffect(() => {
        if (!open && document.activeElement === input.current) input.current?.select();
        list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
    }, [active, query]);

    function search(text: string) {
        setQuery(text);
        setActive(0);
    }

    function select(id: string) {
        onChange(id);
        setQuery(null);
    }

    return (
        <div className="relative w-[240px] max-w-full">
            <label htmlFor="cube-client" className="block text-xs font-bold text-slate-400 mb-2 uppercase">Cliente</label>
            <Search size={16} className="pointer-events-none absolute bottom-3 left-3 text-slate-400" />
            <input
                ref={input}
                id="cube-client"
                role="combobox"
                autoComplete="off"
                aria-autocomplete="list"
                aria-expanded={open}
                aria-controls={open ? 'cube-clients' : undefined}
                aria-activedescendant={open && options[active] ? 'cube-client-' + active : undefined}
                placeholder="Buscar cliente…"
                value={query ?? selected.nombre}
                onFocus={() => search('')}
                onClick={() => { if (!open) search(''); }}
                onBlur={() => setQuery(null)}
                onChange={event => search(event.target.value)}
                onKeyDown={event => {
                    if (event.key === 'Escape') setQuery(null);
                    if (event.key === 'Enter' && open && options[active]) select(options[active].id);
                    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        if (!open) search('');
                        else setActive(Math.max(0, Math.min(options.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1))));
                    }
                }}
                className="block w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-sm text-slate-700 outline-none focus:border-indigo-500"
            />
            {open && (
                <div ref={list} id="cube-clients" role="listbox" aria-label="Clientes"
                    className="absolute z-30 mt-1 max-h-[182px] w-full overflow-auto rounded-xl border border-slate-200 bg-white text-sm shadow-lg">
                    {!options.length && <div role="status" className="px-3 py-2 text-slate-500">Sin coincidencias</div>}
                    {options.map((store, index) => (
                        <div key={store.id} id={'cube-client-' + index} role="option"
                            aria-selected={store.id === value}
                            onMouseDown={event => event.preventDefault()}
                            onClick={() => select(store.id)}
                            className={`cursor-pointer px-3 py-2 hover:bg-indigo-100 ${index === active ? 'bg-indigo-50 text-indigo-700' : 'text-slate-700'}`}>
                            {store.nombre}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
