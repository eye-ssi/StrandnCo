import { useState, useRef, useEffect, useMemo } from 'react';

interface SearchableSelectProps {
  label: string;
  value: string;
  options: string[];
  placeholder: string;
  disabled?: boolean;
  required?: boolean;
  onChange: (value: string) => void;
}

export function SearchableSelect({
  label,
  value,
  options,
  placeholder,
  disabled = false,
  required = false,
  onChange,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options.slice(0, 100);
    return options.filter((o) => o.toLowerCase().includes(q)).slice(0, 100);
  }, [options, query]);

  return (
    <div ref={containerRef} className="relative">
      <label className="block text-[11px] font-semibold text-stone-600 mb-1">
        {label}
        {required && <span className="text-red-500"> *</span>}
      </label>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          if (!disabled) {
            setQuery('');
            setOpen((prev) => !prev);
          }
        }}
        className={`w-full text-left px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs flex items-center justify-between gap-2 ${
          disabled ? 'bg-stone-100 text-stone-400 cursor-not-allowed' : 'bg-white text-[#221C1A]'
        }`}
      >
        <span className={value ? 'truncate' : 'text-stone-400 truncate'}>
          {value || placeholder}
        </span>
        <span className="text-[10px] text-stone-400 flex-shrink-0">{open ? '▲' : '▼'}</span>
      </button>

      {open && !disabled && (
        <div className="absolute z-50 mt-1 w-full bg-white border border-[#EBE5DF] rounded-xl shadow-lg overflow-hidden">
          <div className="p-2 border-b border-stone-100">
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${label.toLowerCase()}...`}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
            />
          </div>
          <div className="max-h-44 overflow-y-auto divide-y divide-stone-50">
            {filtered.length === 0 ? (
              <div className="px-3 py-2 text-xs text-stone-400">No matches found.</div>
            ) : (
              filtered.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => {
                    onChange(opt);
                    setOpen(false);
                    setQuery('');
                  }}
                  className={`w-full text-left px-3 py-2 text-xs hover:bg-[#FAF7F2] ${
                    opt === value ? 'font-bold text-[#B86544] bg-[#FAF7F2]' : 'text-[#221C1A]'
                  }`}
                >
                  {opt}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
