import L from 'leaflet';
import 'leaflet.heat';
import { Crosshair, Flame, MapPin, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { apiClient } from '../api/client.ts';
import { useTheme } from '../context/ThemeContext.tsx';
import type { OrderItem, RiderItem, StoreItem } from '../types/domain.ts';

interface LiveMapProps {
  stores: StoreItem[];
  riders: RiderItem[];
  activeOrders: OrderItem[];
  selectedRiderId: number | null;
  selectedStoreId?: number | null;
  focusTarget?: { lat: number; lng: number; key: number } | null;
  onSelectRider: (riderId: number) => void;
  onClearRider?: () => void;
  onSelectStore?: (storeId: number) => void;
}

const TILE_URLS = {
  light: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
  dark: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
} as const;

function getRiderColor(rider: RiderItem): string {
  if (!rider.isOnline) return '#64748b';
  if (rider.activeOrders >= 2) return '#dc2626';
  if (rider.activeOrders === 1) return '#d97706';
  return '#16a34a';
}

function createRiderIcon(
  rider: RiderItem,
  isSelected: boolean,
  dimmed: boolean,
): L.DivIcon {
  const bg = getRiderColor(rider);
  const size = isSelected ? 34 : 28;
  const half = size / 2;
  const ring = isSelected
    ? 'box-shadow: 0 0 0 5px rgba(16, 185, 129, 0.35), 0 4px 12px rgba(15, 23, 42, 0.35);'
    : 'box-shadow: 0 2px 6px rgba(15, 23, 42, 0.28);';
  const opacity = dimmed ? 'opacity: 0.42;' : 'opacity: 1;';
  const label = rider.isOnline ? String(rider.activeOrders) : '–';

  return L.divIcon({
    className: 'smooth-rider-marker',
    iconSize: [size, size],
    iconAnchor: [half, half],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};color:#fff;border:2.5px solid #fff;display:flex;align-items:center;justify-content:center;font-family:'JetBrains Mono',monospace;font-size:${isSelected ? 12 : 11}px;font-weight:700;transition:opacity 0.2s ease,transform 0.2s ease;${ring}${opacity}">${label}</div>`,
  });
}

function createStoreIcon(name: string, isFiltered: boolean, dimmed: boolean): L.DivIcon {
  const short = name.split(' ')[0]?.slice(0, 2).toUpperCase() || 'ST';
  const bg = isFiltered ? '#059669' : '#0f172a';
  const border = isFiltered ? '#a7f3d0' : '#ffffff';
  const opacity = dimmed ? 'opacity: 0.55;' : 'opacity: 1;';
  return L.divIcon({
    className: '',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<div style="width:28px;height:28px;border-radius:8px;background:${bg};color:#f8fafc;border:2px solid ${border};box-shadow:0 2px 8px rgba(15,23,42,0.28);display:flex;align-items:center;justify-content:center;font-family:'Plus Jakarta Sans',sans-serif;font-size:10px;font-weight:700;letter-spacing:0.02em;${opacity}">${short}</div>`,
  });
}

function createCustomerIcon(highlighted: boolean, orderNumber?: number): L.DivIcon {
  if (highlighted) {
    return L.divIcon({
      className: '',
      iconSize: [24, 24],
      iconAnchor: [12, 12],
      html: `<div style="width:24px;height:24px;border-radius:9999px;background:#2563eb;color:#fff;border:2.5px solid #fff;box-shadow:0 2px 8px rgba(37,99,235,0.45);display:flex;align-items:center;justify-content:center;font-family:'JetBrains Mono',monospace;font-size:9px;font-weight:700;">${orderNumber ? `#` : ''}</div>`,
    });
  }
  return L.divIcon({
    className: '',
    iconSize: [12, 12],
    iconAnchor: [6, 6],
    html: `<div style="width:12px;height:12px;border-radius:9999px;background:#3b82f6;border:2px solid #fff;box-shadow:0 1px 4px rgba(15,23,42,0.25);opacity:0.85;"></div>`,
  });
}

export function LiveMap({
  stores,
  riders,
  activeOrders,
  selectedRiderId,
  selectedStoreId = null,
  focusTarget,
  onSelectRider,
  onClearRider,
  onSelectStore,
}: LiveMapProps) {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const riderMarkersRef = useRef<Map<number, L.Marker>>(new Map());
  const storeLayerRef = useRef<L.LayerGroup | null>(null);
  const customerLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const heatLayerRef = useRef<L.Layer | null>(null);

  const [heatmapOn, setHeatmapOn] = useState(false);
  const [showAllDrops, setShowAllDrops] = useState(false);
  const [heatCount, setHeatCount] = useState(0);

  const selectedRider = useMemo(
    () => riders.find((r) => r.id === selectedRiderId) ?? null,
    [riders, selectedRiderId],
  );

  const selectedRiderOrders = useMemo(
    () =>
      selectedRiderId
        ? activeOrders.filter(
            (o) =>
              o.riderId === selectedRiderId &&
              (o.status === 'rider_assigned' || o.status === 'picked_up'),
          )
        : [],
    [activeOrders, selectedRiderId],
  );

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [21.1458, 79.0882],
      zoom: 13,
      zoomControl: false,
    });

    L.control.zoom({ position: 'topleft' }).addTo(map);

    const tiles = L.tileLayer(TILE_URLS[theme], {
      subdomains: 'abcd',
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      maxZoom: 19,
    }).addTo(map);

    tileLayerRef.current = tiles;
    storeLayerRef.current = L.layerGroup().addTo(map);
    customerLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      riderMarkersRef.current.clear();
    };
  }, []);

  // Swap native light/dark basemap tiles cleanly without CSS inversion
  useEffect(() => {
    if (!tileLayerRef.current) return;
    tileLayerRef.current.setUrl(TILE_URLS[theme]);
  }, [theme]);

  // Render clickable store markers
  useEffect(() => {
    const layer = storeLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const activeStoreIds = new Set(selectedRiderOrders.map((o) => o.storeId));

    for (const store of stores) {
      const isFiltered = selectedStoreId === store.id || activeStoreIds.has(store.id);
      const dimmed = Boolean(selectedRiderId && !activeStoreIds.has(store.id));
      const m = L.marker([store.lat, store.lng], {
        icon: createStoreIcon(store.name, isFiltered, dimmed),
        zIndexOffset: isFiltered ? 300 : 100,
      })
        .bindTooltip(
          `<div class="font-semibold">${store.name}</div><div style="opacity:0.75">Click to ${selectedStoreId === store.id ? 'clear' : 'filter'} store</div>`,
          { direction: 'top', offset: [0, -12], className: 'ops-tooltip' },
        )
        .addTo(layer);

      if (onSelectStore) {
        m.on('click', () => onSelectStore(store.id));
      }
    }
  }, [stores, selectedStoreId, selectedRiderId, selectedRiderOrders, onSelectStore]);

  // Smoothly update rider markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const existing = riderMarkersRef.current;
    const seen = new Set<number>();

    for (const rider of riders) {
      seen.add(rider.id);
      const isSelected = rider.id === selectedRiderId;
      const dimmed = Boolean(selectedRiderId && !isSelected);
      const statusLabel = rider.isOnline ? `${rider.activeOrders}/2 active` : 'Offline';
      const tooltipHtml = `<div style="font-weight:700">${rider.name}</div><div>${statusLabel} · ${rider.totalDelivered} delivered</div>`;

      const marker = existing.get(rider.id);
      if (marker) {
        marker.setLatLng([rider.lat, rider.lng]);
        marker.setIcon(createRiderIcon(rider, isSelected, dimmed));
        marker.setZIndexOffset(isSelected ? 600 : rider.activeOrders > 0 ? 400 : 200);
        marker.setTooltipContent(tooltipHtml);
      } else {
        const created = L.marker([rider.lat, rider.lng], {
          icon: createRiderIcon(rider, isSelected, dimmed),
          zIndexOffset: isSelected ? 600 : 200,
        })
          .bindTooltip(tooltipHtml, {
            direction: 'top',
            offset: [0, -14],
            className: 'ops-tooltip',
          })
          .on('click', () => onSelectRider(rider.id))
          .addTo(map);
        existing.set(rider.id, created);
      }
    }

    for (const [id, marker] of existing.entries()) {
      if (!seen.has(id)) {
        marker.remove();
        existing.delete(id);
      }
    }
  }, [riders, selectedRiderId, onSelectRider]);

  // Fit rider + active targets cleanly when a rider is clicked
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedRiderId) return;
    const rider = riders.find((r) => r.id === selectedRiderId);
    if (!rider) return;

    if (selectedRiderOrders.length > 0) {
      const pts: [number, number][] = [[rider.lat, rider.lng]];
      for (const o of selectedRiderOrders) {
        pts.push([o.storeLat, o.storeLng], [o.customerLat, o.customerLng]);
      }
      map.flyToBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 15, duration: 0.45 });
    } else {
      map.flyTo([rider.lat, rider.lng], Math.max(map.getZoom(), 14), { duration: 0.45 });
    }
  }, [selectedRiderId]);

  // Fly map smoothly when Locate is clicked on an OrderCard
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) return;
    map.flyTo([focusTarget.lat, focusTarget.lng], 15, { duration: 0.45 });
  }, [focusTarget]);

  // Customer markers: clean by default (selected rider only), or all active drops when toggled
  useEffect(() => {
    const layer = customerLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const ordersToDisplay = showAllDrops
      ? activeOrders.filter((o) => o.status === 'rider_assigned' || o.status === 'picked_up')
      : selectedRiderOrders;

    for (const order of ordersToDisplay) {
      const isSelectedOrders = order.riderId === selectedRiderId;
      const etaText = order.etaSeconds ? ` · ETA ${Math.ceil(order.etaSeconds / 60)} min` : '';
      L.marker([order.customerLat, order.customerLng], {
        icon: createCustomerIcon(isSelectedOrders, order.id),
        zIndexOffset: isSelectedOrders ? 450 : 150,
      })
        .bindTooltip(
          `<div style="font-weight:700">Order #${order.id} · ${order.customerName}</div><div>${order.storeName}${etaText}</div>`,
          { direction: 'top', offset: [0, -8], className: 'ops-tooltip' },
        )
        .addTo(layer);
    }
  }, [activeOrders, selectedRiderOrders, selectedRiderId, showAllDrops]);

  // Clean route polylines for clicked rider
  useEffect(() => {
    const layer = routeLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (!selectedRider) return;

    for (const order of selectedRiderOrders) {
      if (order.status === 'rider_assigned') {
        // Leg 1: Rider -> Store (dashed blue)
        L.polyline(
          [
            [selectedRider.lat, selectedRider.lng],
            [order.storeLat, order.storeLng],
          ],
          {
            color: '#3b82f6',
            weight: 3.5,
            dashArray: '6 6',
            opacity: 0.9,
          },
        ).addTo(layer);

        // Leg 2: Store -> Customer (subtle planned emerald dashed)
        L.polyline(
          [
            [order.storeLat, order.storeLng],
            [order.customerLat, order.customerLng],
          ],
          {
            color: '#10b981',
            weight: 2.5,
            dashArray: '4 6',
            opacity: 0.55,
          },
        ).addTo(layer);
      } else {
        // Picked up: Rider -> Customer (solid emerald)
        L.polyline(
          [
            [selectedRider.lat, selectedRider.lng],
            [order.customerLat, order.customerLng],
          ],
          {
            color: '#10b981',
            weight: 4,
            opacity: 0.95,
          },
        ).addTo(layer);
      }
    }
  }, [selectedRider, selectedRiderOrders]);

  // Demand Heatmap toggle
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!heatmapOn) {
      if (heatLayerRef.current) {
        map.removeLayer(heatLayerRef.current);
        heatLayerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    async function loadHeat() {
      try {
        const res = await apiClient.get<{
          points: Array<{ lat: number; lng: number; amount: number }>;
        }>('/stats/heatmap');
        if (cancelled || !mapRef.current) return;

        if (heatLayerRef.current) {
          mapRef.current.removeLayer(heatLayerRef.current);
        }

        const heatPoints: Array<[number, number, number]> = res.data.points.map((p) => [
          p.lat,
          p.lng,
          Math.min(1, Math.max(0.25, p.amount / 1200)),
        ]);
        setHeatCount(heatPoints.length);
        heatLayerRef.current = L.heatLayer(heatPoints, {
          radius: 26,
          blur: 18,
          maxZoom: 16,
        }).addTo(mapRef.current);
      } catch {
        // Ignore transient errors
      }
    }

    void loadHeat();
    return () => {
      cancelled = true;
    };
  }, [heatmapOn, activeOrders.length]);

  const handleFitFleet = () => {
    const map = mapRef.current;
    if (!map) return;
    const pts: [number, number][] = [
      ...stores.map((s): [number, number] => [s.lat, s.lng]),
      ...riders.map((r): [number, number] => [r.lat, r.lng]),
    ];
    if (pts.length > 0) {
      map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 14 });
    } else {
      map.setView([21.1458, 79.0882], 13);
    }
  };

  return (
    <div className="relative h-full w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
      <div ref={containerRef} className="h-full w-full min-h-[380px]" />

      {/* Clean Top-right Map Layer Controls */}
      <div className="absolute top-3 right-3 z-[400] flex flex-col items-end gap-2">
        <div className="flex flex-wrap items-center justify-end gap-1.5 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-1 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
          <button
            type="button"
            onClick={handleFitFleet}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Crosshair className="w-3.5 h-3.5" />
            Fit Fleet
          </button>

          <button
            type="button"
            onClick={() => setShowAllDrops((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              showAllDrops
                ? 'bg-blue-600 text-white'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            Drop Pins
          </button>

          <button
            type="button"
            onClick={() => setHeatmapOn((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              heatmapOn
                ? 'bg-slate-900 text-white dark:bg-emerald-600'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            Heatmap
          </button>
        </div>

        {heatmapOn && (
          <div className="rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300 shadow-sm">
            <div className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
              Last 30 min · {heatCount} orders
            </div>
            <div className="flex items-center gap-2">
              <span>Low</span>
              <div className="h-2 w-20 rounded-full bg-gradient-to-r from-blue-500 via-amber-400 to-red-600" />
              <span>High</span>
            </div>
          </div>
        )}
      </div>

      {/* Selected Rider Route Indicator (only appears when inspecting a rider) */}
      {selectedRider && (
        <div className="absolute bottom-3 right-3 z-[400] max-w-[230px] rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 px-3 py-2 shadow-sm flex items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {selectedRider.name}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {selectedRiderOrders.length > 0
                ? `Showing ${selectedRiderOrders.length} active route${selectedRiderOrders.length > 1 ? 's' : ''}`
                : 'No active route'}
            </div>
          </div>
          {onClearRider && (
            <button
              type="button"
              onClick={onClearRider}
              aria-label="Clear rider selection"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Clean Compact Bottom-Left Legend */}
      <div className="absolute bottom-3 left-3 z-[400] rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-[11px] text-slate-700 dark:text-slate-300 shadow-sm flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" /> Free (0)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-600" /> 1 Active
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-600" /> Full (2)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-slate-500" /> Offline
        </span>
      </div>
    </div>
  );
}
