import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Camera,
  FilterX,
  History,
  LocateFixed,
  MapPin,
  MapPinOff,
  Minus,
  Plus,
  Radar,
} from 'lucide-react';
import {
  clampLatitude,
  computeFitBoundsView,
  type DataSourceFilter,
  latLngToWorldPx,
  normalizeLongitude,
  type UnifiedGeoMarkerItem,
  worldPxToLatLng,
} from '../../utils/geoUtils';
import { Button } from '../ui/Button';

interface InteractiveDamageMapProps {
  markers: UnifiedGeoMarkerItem[];
  selectedMarkerId: string | null;
  onSelectMarker: (marker: UnifiedGeoMarkerItem) => void;
  totalPersistedCount: number;
  unmappedCount: number;
  sourceFilter: DataSourceFilter;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
}

const MIN_ZOOM = 2;
const MAX_ZOOM = 18;
const TILE_SIZE = 256;

const LEVEL_STYLES: Record<
  string,
  { fill: string; ring: string; dot: string; label: string }
> = {
  LOW: {
    fill: 'bg-emerald-500 border-emerald-200 text-[#0f1115]',
    ring: 'ring-emerald-400/50',
    dot: 'bg-emerald-400',
    label: 'LOW',
  },
  MEDIUM: {
    fill: 'bg-sky-400 border-sky-100 text-[#0f1115]',
    ring: 'ring-sky-400/50',
    dot: 'bg-sky-400',
    label: 'MEDIUM',
  },
  MODERATE: {
    fill: 'bg-amber-400 border-amber-100 text-[#0f1115]',
    ring: 'ring-amber-400/55',
    dot: 'bg-amber-400',
    label: 'MODERATE',
  },
  HIGH: {
    fill: 'bg-orange-500 border-orange-100 text-[#0f1115]',
    ring: 'ring-orange-400/60',
    dot: 'bg-orange-400',
    label: 'HIGH',
  },
  CRITICAL: {
    fill: 'bg-red-500 border-red-100 text-[#f8fafc]',
    ring: 'ring-red-500/60',
    dot: 'bg-red-500',
    label: 'CRITICAL',
  },
};

export function InteractiveDamageMap({
  markers,
  selectedMarkerId,
  onSelectMarker,
  totalPersistedCount,
  unmappedCount,
  sourceFilter,
  hasActiveFilters,
  onClearFilters,
}: InteractiveDamageMapProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startCenterPxX: number;
    startCenterPxY: number;
  } | null>(null);

  const [size, setSize] = useState({ width: 800, height: 460 });
  const [view, setView] = useState({ centerLat: 20, centerLng: 0, zoom: 2 });
  const [isDragging, setIsDragging] = useState(false);
  const [failedTiles, setFailedTiles] = useState<Record<string, boolean>>({});
  const [loadedTiles, setLoadedTiles] = useState(0);

  // Track responsive container width/height
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height });
      }
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fitToMarkers = useCallback(() => {
    if (markers.length === 0) return;
    setView(computeFitBoundsView(markers, size.width, size.height));
  }, [markers, size.height, size.width]);

  // Fit map bounds automatically when geo-tagged items update
  useEffect(() => {
    if (markers.length > 0) {
      setView(computeFitBoundsView(markers, size.width, size.height));
    }
  }, [markers, size.width, size.height]);

  const centerWorld = useMemo(
    () => latLngToWorldPx(view.centerLat, view.centerLng, view.zoom),
    [view.centerLat, view.centerLng, view.zoom]
  );

  const visibleTiles = useMemo(() => {
    const maxTileIndex = Math.pow(2, view.zoom);
    const halfW = size.width / 2;
    const halfH = size.height / 2;
    const minWorldX = centerWorld.x - halfW;
    const maxWorldX = centerWorld.x + halfW;
    const minWorldY = centerWorld.y - halfH;
    const maxWorldY = centerWorld.y + halfH;

    const startTx = Math.floor(minWorldX / TILE_SIZE);
    const endTx = Math.floor(maxWorldX / TILE_SIZE);
    const startTy = Math.max(0, Math.floor(minWorldY / TILE_SIZE));
    const endTy = Math.min(maxTileIndex - 1, Math.floor(maxWorldY / TILE_SIZE));

    const tiles: Array<{
      key: string;
      url: string;
      left: number;
      top: number;
    }> = [];

    for (let tx = startTx; tx <= endTx; tx += 1) {
      const wrappedX = ((tx % maxTileIndex) + maxTileIndex) % maxTileIndex;
      for (let ty = startTy; ty <= endTy; ty += 1) {
        const left = tx * TILE_SIZE - minWorldX;
        const top = ty * TILE_SIZE - minWorldY;
        const key = `${view.zoom}/${wrappedX}/${ty}`;
        tiles.push({
          key: `${key}/${tx}`,
          url: `https://basemaps.cartocdn.com/dark_all/${view.zoom}/${wrappedX}/${ty}.png`,
          left,
          top,
        });
      }
    }

    return tiles;
  }, [centerWorld.x, centerWorld.y, size.height, size.width, view.zoom]);

  const projectedMarkers = useMemo(() => {
    const halfW = size.width / 2;
    const halfH = size.height / 2;
    const totalWorldW = TILE_SIZE * Math.pow(2, view.zoom);

    return markers.map((marker) => {
      const world = latLngToWorldPx(marker.latitude, marker.longitude, view.zoom);
      let dx = world.x - centerWorld.x;
      if (dx > totalWorldW / 2) dx -= totalWorldW;
      if (dx < -totalWorldW / 2) dx += totalWorldW;
      const dy = world.y - centerWorld.y;
      return {
        marker,
        x: halfW + dx,
        y: halfH + dy,
      };
    });
  }, [centerWorld.x, centerWorld.y, markers, size.height, size.width, view.zoom]);

  const adjustZoom = useCallback((delta: number) => {
    setView((prev) => ({
      ...prev,
      zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.zoom + delta)),
    }));
  }, []);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (markers.length === 0 || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const centerPx = latLngToWorldPx(view.centerLat, view.centerLng, view.zoom);
    dragStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startCenterPxX: centerPx.x,
      startCenterPxY: centerPx.y,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    const scale = TILE_SIZE * Math.pow(2, view.zoom);
    const nextX = ((drag.startCenterPxX - dx) % scale + scale) % scale;
    const nextY = Math.max(0, Math.min(scale, drag.startCenterPxY - dy));
    const nextLatLng = worldPxToLatLng(nextX, nextY, view.zoom);

    setView((prev) => ({
      ...prev,
      centerLat: clampLatitude(nextLatLng.lat),
      centerLng: normalizeLongitude(nextLatLng.lng),
    }));
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragStateRef.current?.pointerId === event.pointerId) {
      dragStateRef.current = null;
      setIsDragging(false);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (markers.length === 0) return;
    const stepPx = 64;
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      adjustZoom(1);
      return;
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      adjustZoom(-1);
      return;
    }

    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = -stepPx;
    else if (event.key === 'ArrowRight') dx = stepPx;
    else if (event.key === 'ArrowUp') dy = -stepPx;
    else if (event.key === 'ArrowDown') dy = stepPx;
    else return;

    event.preventDefault();
    const scale = TILE_SIZE * Math.pow(2, view.zoom);
    const nextX = ((centerWorld.x + dx) % scale + scale) % scale;
    const nextY = Math.max(0, Math.min(scale, centerWorld.y + dy));
    const nextLatLng = worldPxToLatLng(nextX, nextY, view.zoom);
    setView((prev) => ({
      ...prev,
      centerLat: clampLatitude(nextLatLng.lat),
      centerLng: normalizeLongitude(nextLatLng.lng),
    }));
  };

  const sourceLabel =
    sourceFilter === 'drive'
      ? 'Drive Mode hazards'
      : sourceFilter === 'inspection'
        ? 'photo inspections'
        : 'inspections or Drive Mode hazards';

  return (
    <div className="relative overflow-hidden rounded-xl border border-[#2b3240] bg-[#0b0d11]">
      {/* Map Viewport */}
      <div
        ref={viewportRef}
        tabIndex={markers.length > 0 ? 0 : -1}
        role="region"
        aria-label="Interactive geospatial road damage map"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={handleKeyDown}
        className={`relative h-[24rem] w-full select-none overflow-hidden sm:h-[30rem] ${
          markers.length > 0
            ? isDragging
              ? 'cursor-grabbing touch-none'
              : 'cursor-grab touch-none'
            : ''
        }`}
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(43, 50, 64, 0.35) 1px, transparent 1px), linear-gradient(to bottom, rgba(43, 50, 64, 0.35) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      >
        {/* Slippy Map Tiles (when geo-tagged markers exist) */}
        {markers.length > 0 ? (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            {visibleTiles.map((tile) =>
              failedTiles[tile.key] ? null : (
                <img
                  key={tile.key}
                  src={tile.url}
                  alt=""
                  draggable={false}
                  onLoad={() => setLoadedTiles((c) => c + 1)}
                  onError={() =>
                    setFailedTiles((prev) =>
                      prev[tile.key] ? prev : { ...prev, [tile.key]: true }
                    )
                  }
                  className="absolute h-[256px] w-[256px] max-w-none opacity-85"
                  style={{ left: tile.left, top: tile.top }}
                />
              )
            )}
          </div>
        ) : null}

        {/* Interactive Source-Differentiated Markers */}
        {projectedMarkers.map(({ marker, x, y }) => {
          if (x < -32 || x > size.width + 32 || y < -32 || y > size.height + 32) {
            return null;
          }
          const style = LEVEL_STYLES[marker.displayLevel] ?? LEVEL_STYLES.LOW;
          const isSelected = selectedMarkerId === marker.markerId;
          const isDrive = marker.kind === 'drive';

          const ariaLabel = isDrive
            ? `Drive Mode hazard ${marker.driveEvent.event_id}, ${marker.driveEvent.primary_class.replace(
                /_/g,
                ' '
              )}, ${marker.displayLevel} risk, score ${marker.riskScore.toFixed(1)}`
            : `Photo inspection ${marker.inspection.inspection_id}, ${marker.inspection.original_filename}, ${marker.displayLevel} severity, score ${marker.riskScore.toFixed(1)}`;

          return (
            <button
              key={marker.markerId}
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onSelectMarker(marker)}
              aria-pressed={isSelected}
              aria-label={ariaLabel}
              className={`group absolute flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center border-2 shadow-lg transition-transform focus-visible:z-30 ${
                isDrive ? 'rounded-lg' : 'rounded-full'
              } ${style.fill} ${
                isSelected
                  ? `z-20 scale-125 ring-4 ${style.ring}`
                  : 'z-10 hover:scale-110'
              }`}
              style={{ left: x, top: y }}
            >
              {isDrive ? (
                <Radar className="h-4 w-4" aria-hidden="true" />
              ) : (
                <MapPin className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          );
        })}

        {/* Top-Right Zoom / Fit Controls */}
        {markers.length > 0 ? (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute top-3 right-3 z-20 flex flex-col gap-1.5 rounded-xl border border-[#2b3240] bg-[#161a21]/95 p-1.5 shadow-lg"
          >
            <Button
              variant="secondary"
              onClick={() => adjustZoom(1)}
              disabled={view.zoom >= MAX_ZOOM}
              aria-label="Zoom in map"
              className="h-8 min-h-8 w-8 min-w-8 p-0"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </Button>
            <div className="text-center font-mono text-[10px] font-semibold text-[#94a3b8]">
              Z{view.zoom}
            </div>
            <Button
              variant="secondary"
              onClick={() => adjustZoom(-1)}
              disabled={view.zoom <= MIN_ZOOM}
              aria-label="Zoom out map"
              className="h-8 min-h-8 w-8 min-w-8 p-0"
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              variant="secondary"
              onClick={fitToMarkers}
              aria-label="Fit all markers in view"
              className="mt-0.5 h-8 min-h-8 w-8 min-w-8 p-0"
            >
              <LocateFixed className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            </Button>
          </div>
        ) : null}

        {/* Bottom-Left Source + Severity/Risk Legend */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-3 left-3 z-20 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-lg border border-[#2b3240] bg-[#161a21]/95 px-3 py-2 text-[11px] text-[#cbd5e1]"
        >
          <span className="inline-flex items-center gap-1.5 font-medium text-[#f8fafc]">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-[#94a3b8] bg-[#232935]">
              <MapPin className="h-2.5 w-2.5" aria-hidden="true" />
            </span>
            Photo
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-[#f8fafc]">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded border border-amber-400/70 bg-amber-500/20 text-amber-300">
              <Radar className="h-2.5 w-2.5" aria-hidden="true" />
            </span>
            Drive Mode
          </span>
          <span className="text-[#3d4659]">|</span>
          {(['LOW', 'MEDIUM', 'MODERATE', 'HIGH', 'CRITICAL'] as const).map((level) => (
            <span key={level} className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${LEVEL_STYLES[level].dot}`}
              />
              <span>{level}</span>
            </span>
          ))}
        </div>

        {/* Attribution when basemap tiles load */}
        {markers.length > 0 && loadedTiles > 0 ? (
          <div className="pointer-events-none absolute right-3 bottom-3 z-10 rounded bg-[#0f1115]/80 px-2 py-0.5 text-[10px] text-[#94a3b8]">
            © OpenStreetMap contributors · © CARTO
          </div>
        ) : null}

        {/* Honest Geospatial Empty State */}
        {markers.length === 0 ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#0f1115]/75 p-4">
            <div className="w-full max-w-lg rounded-xl border border-[#2b3240] bg-[#161a21] p-6 text-center shadow-xl">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
                <MapPinOff className="h-6 w-6" aria-hidden="true" />
              </div>

              {totalPersistedCount === 0 && !hasActiveFilters ? (
                <>
                  <h3 className="mt-4 text-base font-semibold text-[#f8fafc]">
                    No GPS-Tagged Hazards Available
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#94a3b8]">
                    There are no saved photo inspections or Drive Mode hazard events yet. Capture a GPS-tagged inspection or scan a route in Drive Mode to plot markers here.
                  </p>
                  <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                    <Link
                      to="/inspect"
                      className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-amber-400/60 bg-[#f59e0b] px-4 py-2 text-xs font-semibold text-[#0f1115] transition-colors hover:bg-[#fbbf24]"
                    >
                      <Camera className="h-4 w-4" aria-hidden="true" />
                      New Inspection
                    </Link>
                    <Link
                      to="/drive"
                      className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-[#3d4659] bg-[#1d222b] px-4 py-2 text-xs font-semibold text-[#f8fafc] transition-colors hover:bg-[#232935]"
                    >
                      <Radar className="h-4 w-4 text-amber-400" aria-hidden="true" />
                      Start Drive Mode
                    </Link>
                  </div>
                </>
              ) : unmappedCount > 0 ? (
                <>
                  <h3 className="mt-4 text-base font-semibold text-[#f8fafc]">
                    GPS Coordinates Required for Map Plotting
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#cbd5e1]">
                    Found <strong className="text-[#f8fafc]">{unmappedCount}</strong>{' '}
                    saved {unmappedCount === 1 ? 'record' : 'records'} matching your filters,{' '}
                    <strong className="text-amber-300">0 with valid latitude/longitude metadata</strong>. RoadGuard AI never fabricates coordinates—records without GPS are listed below instead of plotted.
                  </p>
                  <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                    <Link
                      to="/history"
                      className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-[#3d4659] bg-[#1d222b] px-3.5 py-2 text-xs font-medium text-[#f8fafc] transition-colors hover:bg-[#232935]"
                    >
                      <History className="h-3.5 w-3.5" aria-hidden="true" />
                      View Inspection History
                    </Link>
                    {hasActiveFilters ? (
                      <Button
                        variant="secondary"
                        onClick={onClearFilters}
                        className="text-xs"
                      >
                        <FilterX className="h-3.5 w-3.5" aria-hidden="true" />
                        Clear Filters
                      </Button>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  <h3 className="mt-4 text-base font-semibold text-[#f8fafc]">
                    No GPS-Tagged {sourceLabel} Match Active Filters
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#94a3b8]">
                    Adjust or clear the source, severity/risk, damage type, or date range filters to inspect available records.
                  </p>
                  <div className="mt-5 flex justify-center">
                    <Button variant="primary" onClick={onClearFilters} className="text-xs">
                      <FilterX className="h-4 w-4" aria-hidden="true" />
                      Clear Filters
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
