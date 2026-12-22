import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowUp,
  ChevronRight,
  Database,
  Download,
  Filter,
  Layers,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import {
  ALL_DIMENSIONS,
  fetchOlapCube,
  fetchOlapMetadata,
  findHierarchyForDimension,
  formatMeasureValue,
  getNextDrillLevel,
  getPrevRollupLevel,
  OLAP_CONFIG,
  OLAP_HIERARCHIES,
  OLAP_MEASURES,
  OlapMetadata,
  OlapQueryResult,
  OlapSliceFilter,
} from '@/lib/olapService';
import { downloadCsv } from '@/lib/analyticsService';
import { logActivity } from '@/lib/activityService';
import { OlapCubeSkeleton, Skeleton } from '@/components/Skeleton';

interface DrillCrumb {
  dimension: string;
  label: string;
  value: string;
}

const DICE_DIMENSIONS: Array<{ id: string; label: string }> = [
  { id: 'year', label: 'Year' },
  { id: 'quarter', label: 'Quarter' },
  { id: 'month', label: 'Month' },
  { id: 'category', label: 'Category' },
  { id: 'brand', label: 'Brand' },
  { id: 'channel', label: 'Channel' },
  { id: 'courier', label: 'Courier' },
  { id: 'payment_method', label: 'Payment Method' },
  { id: 'canonical_status', label: 'Canonical Status' },
  { id: 'city', label: 'City' },
];

const ROWS_PER_PAGE = 15;

export function OlapCubeExplorer() {
  const [metadata, setMetadata] = useState<OlapMetadata | null>(null);
  const [cube, setCube] = useState<OlapQueryResult | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [loadingCube, setLoadingCube] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Pivot state
  const [rowDim, setRowDim] = useState<string>('year');
  const [colDim, setColDim] = useState<string>('category');
  const [measure, setMeasure] = useState<string>('net_revenue');

  // Slice state (1 dimension = 1 value)
  const [sliceDim, setSliceDim] = useState<string>('');
  const [sliceVal, setSliceVal] = useState<string>('');

  // Dice state (multi-select filters across multiple dimensions)
  const [dice, setDice] = useState<Record<string, string[]>>({});
  const [activeDiceTab, setActiveDiceTab] = useState<string>('year');

  // Drill breadcrumbs per hierarchy
  const [breadcrumbs, setBreadcrumbs] = useState<Record<string, DrillCrumb[]>>({});

  // Matrix pagination
  const [page, setPage] = useState<number>(1);

  const loadMetadata = useCallback(async () => {
    setLoadingMeta(true);
    try {
      const meta = await fetchOlapMetadata();
      setMetadata(meta);
    } catch (err: any) {
      setError(err?.message || 'Failed to load OLAP cube metadata.');
    } finally {
      setLoadingMeta(false);
    }
  }, []);

  const loadCube = useCallback(async () => {
    setLoadingCube(true);
    setError(null);
    try {
      const slice: OlapSliceFilter | null =
        sliceDim && sliceVal ? { dimension: sliceDim, value: sliceVal } : null;
      const result = await fetchOlapCube({
        rowDim,
        colDim,
        measure,
        slice,
        dice,
        limit: 200,
      });
      setCube(result);
      setPage(1);
    } catch (err: any) {
      setError(err?.message || 'Failed to query OLAP cube.');
    } finally {
      setLoadingCube(false);
    }
  }, [rowDim, colDim, measure, sliceDim, sliceVal, dice]);

  useEffect(() => {
    loadMetadata();
  }, [loadMetadata]);

  useEffect(() => {
    loadCube();
  }, [loadCube]);

  const activeMeasure = useMemo(
    () => OLAP_MEASURES.find((m) => m.id === measure) || OLAP_MEASURES[0],
    [measure]
  );

  const activeDiceCount = useMemo(
    () => Object.values(dice).reduce((sum, arr) => sum + arr.length, 0),
    [dice]
  );

  const handleSwapAxes = () => {
    setRowDim(colDim);
    setColDim(rowDim);
  };

  const handleResetCube = () => {
    setRowDim('year');
    setColDim('category');
    setMeasure('net_revenue');
    setSliceDim('');
    setSliceVal('');
    setDice({});
    setBreadcrumbs({});
    setPage(1);
  };

  const handleToggleDiceValue = (dimId: string, val: string) => {
    setDice((prev) => {
      const current = prev[dimId] || [];
      const exists = current.includes(val);
      const next = exists ? current.filter((v) => v !== val) : [...current, val];
      const updated = { ...prev };
      if (next.length === 0) {
        delete updated[dimId];
      } else {
        updated[dimId] = next;
      }
      return updated;
    });
  };

  const handleSelectAllDice = (dimId: string) => {
    const allVals = metadata?.dimension_values?.[dimId] || [];
    if (allVals.length === 0) return;
    setDice((prev) => ({ ...prev, [dimId]: [...allVals] }));
  };

  const handleClearDice = (dimId?: string) => {
    if (!dimId) {
      setDice({});
      setBreadcrumbs({});
      return;
    }
    setDice((prev) => {
      const updated = { ...prev };
      delete updated[dimId];
      return updated;
    });
  };

  const handleDrillDown = (axis: 'row' | 'col', value: string) => {
    const currentDim = axis === 'row' ? rowDim : colDim;
    const hierarchyInfo = findHierarchyForDimension(currentDim);
    const nextLevel = getNextDrillLevel(currentDim);
    if (!hierarchyInfo || !nextLevel) return;

    const hierarchyId = hierarchyInfo.hierarchy.id;
    const currentLevelLabel = hierarchyInfo.hierarchy.levels[hierarchyInfo.levelIndex].label;

    setBreadcrumbs((prev) => {
      const existing = prev[hierarchyId] || [];
      return {
        ...prev,
        [hierarchyId]: [
          ...existing,
          { dimension: currentDim, label: currentLevelLabel, value },
        ],
      };
    });

    setDice((prev) => ({
      ...prev,
      [currentDim]: [value],
    }));

    if (axis === 'row') {
      setRowDim(nextLevel.id);
    } else {
      setColDim(nextLevel.id);
    }
  };

  const handleRollUp = (axis: 'row' | 'col') => {
    const currentDim = axis === 'row' ? rowDim : colDim;
    const hierarchyInfo = findHierarchyForDimension(currentDim);
    const prevLevel = getPrevRollupLevel(currentDim);
    if (!hierarchyInfo || !prevLevel) return;

    const hierarchyId = hierarchyInfo.hierarchy.id;
    setBreadcrumbs((prev) => {
      const existing = prev[hierarchyId] || [];
      return {
        ...prev,
        [hierarchyId]: existing.slice(0, -1),
      };
    });

    setDice((prev) => {
      const updated = { ...prev };
      delete updated[prevLevel.id];
      return updated;
    });

    if (axis === 'row') {
      setRowDim(prevLevel.id);
    } else {
      setColDim(prevLevel.id);
    }
  };

  const handleBreadcrumbClick = (hierarchyId: string, targetIndex: number) => {
    const hierarchy = OLAP_HIERARCHIES.find((h) => h.id === hierarchyId);
    if (!hierarchy) return;

    const crumbs = breadcrumbs[hierarchyId] || [];
    const targetLevel = hierarchy.levels[targetIndex];
    if (!targetLevel) return;

    // Remove dice filters for this level and all deeper levels
    setDice((prev) => {
      const updated = { ...prev };
      for (let i = targetIndex; i < hierarchy.levels.length; i += 1) {
        delete updated[hierarchy.levels[i].id];
      }
      return updated;
    });

    setBreadcrumbs((prev) => ({
      ...prev,
      [hierarchyId]: crumbs.slice(0, targetIndex),
    }));

    const rowHier = findHierarchyForDimension(rowDim)?.hierarchy.id;
    const colHier = findHierarchyForDimension(colDim)?.hierarchy.id;
    if (rowHier === hierarchyId) setRowDim(targetLevel.id);
    if (colHier === hierarchyId) setColDim(targetLevel.id);
  };

  // Build pivot lookup map
  const cellMap = useMemo(() => {
    const map = new Map<string, { value: number; share_pct: number }>();
    for (const c of cube?.pivot_cells || []) {
      map.set(`${c.row_key}|||${c.col_key}`, {
        value: Number(c.value || 0),
        share_pct: Number(c.share_pct || 0),
      });
    }
    return map;
  }, [cube]);

  const maxCellValue = useMemo(() => {
    const vals = (cube?.pivot_cells || []).map((c) => Number(c.value || 0));
    return Math.max(1, ...vals);
  }, [cube]);

  // Top 3 cells for Heatmap highlight
  const top3CellKeys = useMemo(() => {
    const sorted = [...(cube?.pivot_cells || [])]
      .filter((c) => Number(c.value || 0) > 0)
      .sort((a, b) => Number(b.value) - Number(a.value))
      .slice(0, 3);
    return new Set(sorted.map((c) => `${c.row_key}|||${c.col_key}`));
  }, [cube]);

  const rowTotals = cube?.row_totals || [];
  const colTotals = cube?.col_totals || [];
  const totalPages = Math.max(1, Math.ceil(rowTotals.length / ROWS_PER_PAGE));
  const pagedRows = rowTotals.slice((page - 1) * ROWS_PER_PAGE, page * ROWS_PER_PAGE);

  const rowNextDrill = getNextDrillLevel(rowDim);
  const colNextDrill = getNextDrillLevel(colDim);
  const rowPrevRollup = getPrevRollupLevel(rowDim);
  const colPrevRollup = getPrevRollupLevel(colDim);

  const handleExportCsv = () => {
    if (!cube || rowTotals.length === 0) return;
    const headers = [
      rowDim,
      ...colTotals.map((c) => c.col_key),
      'Row Total',
      'Share %',
    ];
    const rows = rowTotals.map((r) => [
      r.row_key,
      ...colTotals.map((c) => {
        const hit = cellMap.get(`${r.row_key}|||${c.col_key}`);
        return hit ? hit.value : 0;
      }),
      r.value,
      `${r.share_pct}%`,
    ]);
    rows.push([
      'Grand Total',
      ...colTotals.map((c) => c.value),
      cube.grand_total,
      '100%',
    ]);
    downloadCsv(`olap-cube-${rowDim}-by-${colDim}-${measure}.csv`, headers, rows);
    logActivity({
      module: 'Reports',
      action: 'Exported OLAP Cube CSV',
      result: `${rowDim} x ${colDim} (${measure})`,
    });
  };

  const maxTrend = Math.max(1, ...(cube?.time_trend || []).map((t) => Number(t.value || 0)));
  const maxBreakdown = Math.max(1, ...(cube?.dim_breakdown || []).map((b) => Number(b.value || 0)));

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-xl font-serif font-bold text-[#221C1A]">OLAP Cube Explorer</h2>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#FAF7F2] text-[#B86544] border border-[#EBE5DF]">
              <Database className="w-3.5 h-3.5" />
              Database ROLAP
            </span>
            {metadata?.min_date && metadata?.max_date && (
              <span className="text-[11px] text-[#6B5D54]">
                Data range: {metadata.min_date} to {metadata.max_date}
              </span>
            )}
          </div>
          <p className="text-xs text-[#6B5D54] mt-1">
            Read-only Star Schema analytics computed via SQL GROUP BY in PostgreSQL ({OLAP_CONFIG.organization.name}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadCube}
            disabled={loadingCube}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#EBE5DF] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#221C1A] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingCube ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleResetCube}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#EBE5DF] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#221C1A]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Cube
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!cube || rowTotals.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      {/* OLAP Controls: Pivot, Slice, Roll-up / Drill-down */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* PIVOT */}
        <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4 space-y-3 xl:col-span-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#B86544]">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Pivot
            </span>
            <button
              type="button"
              onClick={handleSwapAxes}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#EBE5DF] bg-[#FAF7F2] hover:bg-[#f2ebe2] text-[11px] font-semibold text-[#221C1A]"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              Swap Rows &amp; Columns
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">
                Rows Dimension
              </label>
              <select
                value={rowDim}
                onChange={(e) => setRowDim(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white text-[#221C1A]"
              >
                {ALL_DIMENSIONS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">
                Columns Dimension
              </label>
              <select
                value={colDim}
                onChange={(e) => setColDim(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white text-[#221C1A]"
              >
                {ALL_DIMENSIONS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">
                Measure
              </label>
              <select
                value={measure}
                onChange={(e) => setMeasure(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white text-[#221C1A]"
              >
                {OLAP_MEASURES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* SLICE */}
        <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#B86544]">
              <Layers className="w-3.5 h-3.5" />
              Slice
            </span>
            {(sliceDim || sliceVal) && (
              <button
                type="button"
                onClick={() => {
                  setSliceDim('');
                  setSliceVal('');
                }}
                className="text-[11px] font-semibold text-stone-500 hover:text-[#221C1A]"
              >
                Clear slice
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">
                Fix Dimension
              </label>
              <select
                value={sliceDim}
                onChange={(e) => {
                  setSliceDim(e.target.value);
                  setSliceVal('');
                }}
                className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white text-[#221C1A]"
              >
                <option value="">None (All)</option>
                {DICE_DIMENSIONS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">
                Slice Value
              </label>
              <select
                value={sliceVal}
                disabled={!sliceDim}
                onChange={(e) => setSliceVal(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white text-[#221C1A] disabled:bg-stone-50"
              >
                <option value="">Select value...</option>
                {(metadata?.dimension_values?.[sliceDim] || []).map((val) => (
                  <option key={val} value={val}>
                    {val}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* DICE (Multi-select across dimensions) */}
      <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#B86544]">
              <Filter className="w-3.5 h-3.5" />
              Dice
            </span>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#FAF7F2] border border-[#EBE5DF] text-[#221C1A]">
              {activeDiceCount} active
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSelectAllDice(activeDiceTab)}
              className="px-2.5 py-1 rounded-lg border border-[#EBE5DF] text-[11px] font-semibold text-[#221C1A] hover:bg-[#FAF7F2]"
            >
              Select all
            </button>
            <button
              type="button"
              onClick={() => handleClearDice()}
              className="px-2.5 py-1 rounded-lg border border-[#EBE5DF] text-[11px] font-semibold text-stone-600 hover:bg-[#FAF7F2]"
            >
              Clear filters
            </button>
          </div>
        </div>

        {/* Dimension tabs */}
        <div className="flex flex-wrap gap-1.5">
          {DICE_DIMENSIONS.map((d) => {
            const count = (dice[d.id] || []).length;
            const active = activeDiceTab === d.id;
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => setActiveDiceTab(d.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                  active
                    ? 'bg-[#221C1A] text-white border-[#221C1A]'
                    : 'bg-[#FAF7F2] text-[#221C1A] border-[#EBE5DF] hover:bg-[#f1eae1]'
                }`}
              >
                {d.label}
                {count > 0 && (
                  <span
                    className={`ml-1.5 px-1.5 py-0.2 rounded-full text-[10px] ${
                      active ? 'bg-[#B86544] text-white' : 'bg-white text-[#B86544]'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Values for active Dice dimension */}
        <div className="flex flex-wrap gap-2 pt-1 max-h-36 overflow-y-auto">
          {loadingMeta ? (
            Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-7 w-20 rounded-lg" />
            ))
          ) : (metadata?.dimension_values?.[activeDiceTab] || []).length === 0 ? (
            <span className="text-xs text-stone-400">No values available for this dimension.</span>
          ) : (
            (metadata?.dimension_values?.[activeDiceTab] || []).map((val) => {
              const checked = (dice[activeDiceTab] || []).includes(val);
              return (
                <label
                  key={val}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs cursor-pointer select-none ${
                    checked
                      ? 'bg-[#B86544] text-white border-[#B86544]'
                      : 'bg-white text-[#221C1A] border-[#EBE5DF] hover:bg-[#FAF7F2]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => handleToggleDiceValue(activeDiceTab, val)}
                    className="sr-only"
                  />
                  <span>{val}</span>
                </label>
              );
            })
          )}
        </div>
      </div>

      {/* DRILL-DOWN & ROLL-UP BAR + BREADCRUMBS */}
      <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-bold uppercase tracking-wider text-[#B86544]">
              Drill-down &amp; Roll-up
            </span>
            <span className="text-xs text-[#6B5D54]">
              Click any row, column, cell, or bar to drill down.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase text-stone-400">Roll-up:</span>
            <button
              type="button"
              disabled={!rowPrevRollup}
              onClick={() => handleRollUp('row')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#EBE5DF] text-xs font-semibold text-[#221C1A] hover:bg-[#FAF7F2] disabled:opacity-40"
            >
              <ArrowUp className="w-3.5 h-3.5" />
              Row ({rowPrevRollup ? rowPrevRollup.label : 'Top'})
            </button>
            <button
              type="button"
              disabled={!colPrevRollup}
              onClick={() => handleRollUp('col')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#EBE5DF] text-xs font-semibold text-[#221C1A] hover:bg-[#FAF7F2] disabled:opacity-40"
            >
              <ArrowUp className="w-3.5 h-3.5" />
              Col ({colPrevRollup ? colPrevRollup.label : 'Top'})
            </button>
          </div>
        </div>

        {/* Hierarchy Breadcrumbs */}
        <div className="flex flex-wrap gap-3 pt-1">
          {OLAP_HIERARCHIES.filter((h) => h.levels.length > 1).map((h) => {
            const crumbs = breadcrumbs[h.id] || [];
            const isRowHere = findHierarchyForDimension(rowDim)?.hierarchy.id === h.id;
            const isColHere = findHierarchyForDimension(colDim)?.hierarchy.id === h.id;
            if (crumbs.length === 0 && !isRowHere && !isColHere) return null;
            return (
              <div
                key={h.id}
                className="inline-flex flex-wrap items-center gap-1 px-3 py-1 rounded-xl bg-[#FAF7F2] border border-[#EBE5DF] text-xs"
              >
                <button
                  type="button"
                  onClick={() => handleBreadcrumbClick(h.id, 0)}
                  className="font-semibold text-[#B86544] hover:underline"
                >
                  All {h.label}
                </button>
                {crumbs.map((c, idx) => (
                  <span key={`${c.dimension}-${c.value}`} className="inline-flex items-center gap-1">
                    <ChevronRight className="w-3 h-3 text-stone-400" />
                    <button
                      type="button"
                      onClick={() => handleBreadcrumbClick(h.id, idx + 1)}
                      className="font-medium text-[#221C1A] hover:underline"
                    >
                      {c.value}
                    </button>
                  </span>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      {/* KPI CARDS */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {loadingCube ? (
          Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="bg-white rounded-2xl border border-[#EBE5DF] p-4 space-y-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-6 w-24" />
            </div>
          ))
        ) : (
          <>
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
              <p className="text-[10px] font-bold uppercase text-stone-400">Net Revenue</p>
              <p className="text-lg font-bold text-[#221C1A] mt-1">
                {formatMeasureValue(cube?.kpis?.net_revenue || 0, 'currency')}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
              <p className="text-[10px] font-bold uppercase text-stone-400">Gross Revenue</p>
              <p className="text-lg font-bold text-emerald-700 mt-1">
                {formatMeasureValue(cube?.kpis?.gross_revenue || 0, 'currency')}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
              <p className="text-[10px] font-bold uppercase text-stone-400">Refunded</p>
              <p className="text-lg font-bold text-amber-700 mt-1">
                {formatMeasureValue(cube?.kpis?.refunded_amount || 0, 'currency')}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
              <p className="text-[10px] font-bold uppercase text-stone-400">Delivered Orders</p>
              <p className="text-lg font-bold text-[#221C1A] mt-1">
                {(cube?.kpis?.completed_orders || 0).toLocaleString('en-PH')}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
              <p className="text-[10px] font-bold uppercase text-stone-400">Units Sold</p>
              <p className="text-lg font-bold text-[#B86544] mt-1">
                {(cube?.kpis?.units_sold || 0).toLocaleString('en-PH')}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
              <p className="text-[10px] font-bold uppercase text-stone-400">Avg Order Value</p>
              <p className="text-lg font-bold text-[#221C1A] mt-1">
                {formatMeasureValue(cube?.kpis?.avg_order_value || 0, 'currency')}
              </p>
            </div>
          </>
        )}
      </div>

      {/* LOADING OR EMPTY STATE */}
      {loadingCube ? (
        <OlapCubeSkeleton />
      ) : !cube || rowTotals.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#EBE5DF] p-12 text-center space-y-2">
          <p className="text-sm font-bold text-[#221C1A]">No facts in this sub-cube</p>
          <p className="text-xs text-[#6B5D54]">
            Try clearing one or more Slice/Dice filters or clicking Reset Cube.
          </p>
        </div>
      ) : (
        <>
          {/* PIVOT MATRIX */}
          <div className="bg-white rounded-2xl border border-[#EBE5DF] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#EBE5DF] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#221C1A]">
                  Pivot Matrix: {rowDim} × {colDim}
                </h3>
                <p className="text-[11px] text-[#6B5D54]">
                  Measure: {activeMeasure.label} | Grand Total:{' '}
                  <span className="font-semibold text-[#221C1A]">
                    {formatMeasureValue(cube.grand_total, activeMeasure.format)}
                  </span>
                </p>
              </div>
              {totalPages > 1 && (
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded-lg border border-[#EBE5DF] disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <span className="text-[#6B5D54]">
                    Page {page} of {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-2.5 py-1 rounded-lg border border-[#EBE5DF] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#EBE5DF] bg-[#FAF7F2] text-[11px] font-bold uppercase text-stone-500">
                    <th className="py-3 px-4 sticky left-0 bg-[#FAF7F2]">{rowDim}</th>
                    {colTotals.map((col) => (
                      <th key={col.col_key} className="py-3 px-4 text-right whitespace-nowrap">
                        {colNextDrill ? (
                          <button
                            type="button"
                            onClick={() => handleDrillDown('col', col.col_key)}
                            className="hover:text-[#B86544] underline decoration-dotted"
                            title={`Drill-down to ${colNextDrill.label}`}
                          >
                            {col.col_key}
                          </button>
                        ) : (
                          col.col_key
                        )}
                      </th>
                    ))}
                    <th className="py-3 px-4 text-right whitespace-nowrap text-[#221C1A]">
                      Row Total
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Share %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {pagedRows.map((row) => (
                    <tr key={row.row_key} className="hover:bg-[#FAF7F2]/60">
                      <td className="py-2.5 px-4 font-semibold text-[#221C1A] sticky left-0 bg-white whitespace-nowrap">
                        {rowNextDrill ? (
                          <button
                            type="button"
                            onClick={() => handleDrillDown('row', row.row_key)}
                            className="hover:text-[#B86544] underline decoration-dotted text-left"
                            title={`Drill-down to ${rowNextDrill.label}`}
                          >
                            {row.row_key}
                          </button>
                        ) : (
                          row.row_key
                        )}
                      </td>
                      {colTotals.map((col) => {
                        const hit = cellMap.get(`${row.row_key}|||${col.col_key}`);
                        const val = hit ? hit.value : 0;
                        const intensity = val > 0 ? Math.min(0.28, (val / maxCellValue) * 0.28) : 0;
                        return (
                          <td
                            key={col.col_key}
                            style={
                              intensity > 0
                                ? { backgroundColor: `rgba(184, 101, 68, ${intensity.toFixed(3)})` }
                                : undefined
                            }
                            className="py-2.5 px-4 text-right whitespace-nowrap"
                          >
                            {val > 0 ? (
                              rowNextDrill ? (
                                <button
                                  type="button"
                                  onClick={() => handleDrillDown('row', row.row_key)}
                                  className="hover:underline font-medium text-[#221C1A]"
                                >
                                  {formatMeasureValue(val, activeMeasure.format)}
                                </button>
                              ) : (
                                formatMeasureValue(val, activeMeasure.format)
                              )
                            ) : (
                              <span className="text-stone-300">-</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="py-2.5 px-4 text-right font-bold text-[#221C1A] whitespace-nowrap">
                        {formatMeasureValue(row.value, activeMeasure.format)}
                      </td>
                      <td className="py-2.5 px-4 text-right text-stone-600 whitespace-nowrap">
                        {row.share_pct.toFixed(2)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-[#EBE5DF] bg-[#FAF7F2] font-bold text-[#221C1A]">
                    <td className="py-3 px-4 sticky left-0 bg-[#FAF7F2]">Grand Total</td>
                    {colTotals.map((col) => (
                      <td key={col.col_key} className="py-3 px-4 text-right whitespace-nowrap">
                        {formatMeasureValue(col.value, activeMeasure.format)}
                      </td>
                    ))}
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {formatMeasureValue(cube.grand_total, activeMeasure.format)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">100.00%</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* CHARTS: Time Trend + Dimension Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Trend Over Time */}
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#221C1A]">
                  Trend Over Time ({cube.trend_level})
                </h3>
                <span className="text-[11px] text-[#6B5D54]">
                  {cube.time_trend.length} periods
                </span>
              </div>
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {cube.time_trend.map((pt) => (
                  <div key={pt.period} className="flex items-center gap-3 text-xs">
                    <span className="w-24 shrink-0 font-medium text-[#221C1A]">{pt.period}</span>
                    <div className="flex-1 bg-stone-100 rounded-full h-3 overflow-hidden">
                      <div
                        className="bg-[#B86544] h-full rounded-full"
                        style={{
                          width: `${Math.max(3, (Number(pt.value || 0) / maxTrend) * 100)}%`,
                        }}
                      />
                    </div>
                    <span className="w-28 text-right font-semibold text-[#221C1A]">
                      {formatMeasureValue(pt.value, activeMeasure.format)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Breakdown by Row Dimension */}
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#221C1A]">Breakdown by {rowDim}</h3>
                <span className="text-[11px] text-[#6B5D54]">Top {cube.dim_breakdown.length}</span>
              </div>
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {cube.dim_breakdown.map((b) => (
                  <div key={b.label} className="flex items-center gap-3 text-xs">
                    {rowNextDrill ? (
                      <button
                        type="button"
                        onClick={() => handleDrillDown('row', b.label)}
                        className="w-32 shrink-0 truncate text-left font-medium text-[#221C1A] hover:text-[#B86544] underline decoration-dotted"
                      >
                        {b.label}
                      </button>
                    ) : (
                      <span className="w-32 shrink-0 truncate font-medium text-[#221C1A]">
                        {b.label}
                      </span>
                    )}
                    <div className="flex-1 bg-stone-100 rounded-full h-3 overflow-hidden">
                      <div
                        className="bg-[#221C1A] h-full rounded-full"
                        style={{
                          width: `${Math.max(3, (Number(b.value || 0) / maxBreakdown) * 100)}%`,
                        }}
                      />
                    </div>
                    <span className="w-28 text-right font-semibold text-[#221C1A]">
                      {formatMeasureValue(b.value, activeMeasure.format)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 2D HEATMAP WITH TOP 3 HIGHLIGHTED */}
          {rowTotals.length > 0 && colTotals.length > 0 && (
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#221C1A]">
                  2D Heatmap ({rowDim} × {colDim}) — Top 3 Highlighted
                </h3>
                <span className="text-[11px] text-[#6B5D54]">
                  Gold border marks top 3 cells in this sub-cube
                </span>
              </div>
              <div className="overflow-x-auto">
                <div
                  className="grid gap-1.5 text-[11px]"
                  style={{
                    gridTemplateColumns: `140px repeat(${Math.min(colTotals.length, 8)}, minmax(90px, 1fr))`,
                  }}
                >
                  <div className="font-bold text-stone-400 py-1 px-2" />
                  {colTotals.slice(0, 8).map((c) => (
                    <div
                      key={c.col_key}
                      className="font-bold text-stone-500 text-center truncate py-1 px-1"
                    >
                      {c.col_key}
                    </div>
                  ))}
                  {rowTotals.slice(0, 8).map((r) => (
                    <div key={r.row_key} className="contents">
                      <div className="font-semibold text-[#221C1A] truncate py-2 px-2 bg-[#FAF7F2] rounded-lg">
                        {r.row_key}
                      </div>
                      {colTotals.slice(0, 8).map((c) => {
                        const key = `${r.row_key}|||${c.col_key}`;
                        const hit = cellMap.get(key);
                        const val = hit ? hit.value : 0;
                        const isTop3 = top3CellKeys.has(key);
                        const alpha = val > 0 ? Math.max(0.1, Math.min(0.85, val / maxCellValue)) : 0;
                        return (
                          <div
                            key={key}
                            style={{
                              backgroundColor:
                                val > 0 ? `rgba(184, 101, 68, ${alpha.toFixed(2)})` : '#FAF7F2',
                            }}
                            className={`rounded-lg py-2 px-1.5 text-center font-semibold truncate ${
                              alpha > 0.5 ? 'text-white' : 'text-[#221C1A]'
                            } ${isTop3 ? 'ring-2 ring-amber-400' : ''}`}
                            title={`${r.row_key} / ${c.col_key}: ${formatMeasureValue(val, activeMeasure.format)}`}
                          >
                            {val > 0 ? formatMeasureValue(val, activeMeasure.format) : '-'}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default OlapCubeExplorer;
