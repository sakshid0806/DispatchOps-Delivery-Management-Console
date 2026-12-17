import L from 'leaflet';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Crosshair,
  KeyRound,
  MapPin,
  Navigation,
  Power,
  RefreshCw,
  Route,
  Search,
  Store,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiClient, getApiErrorMessage } from '../api/client.ts';
import { TopNav } from '../components/TopNav.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import { usePolling } from '../hooks/usePolling.ts';
import { useSocket } from '../hooks/useSocket.ts';
import type { OrderItem } from '../types/domain.ts';

interface RiderProfile {
  id: number;
  name: string;
  lat: number;
  lng: number;
  isOnline: boolean;
  totalDelivered: number;
}

const TILE_URLS = {
  light: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
  dark: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
} as const;

function haversineKmClient(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function formatDurationMinutes(startIso: string | null, endIso: string | null): string {
  if (!startIso || !endIso) return '—';
  const diffSec = Math.max(
    0,
    Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 1000),
  );
  if (diffSec < 60) return `${diffSec}s`;
  return `${Math.round(diffSec / 60)} min`;
}

export function RiderPage() {
  const { token } = useAuth();
  const { theme } = useTheme();

  const [rider, setRider] = useState<RiderProfile | null>(null);
  const [activeOrders, setActiveOrders] = useState<OrderItem[]>([]);
  const [recentDeliveries, setRecentDeliveries] = useState<OrderItem[]>([]);
  const [speedMultiplier, setSpeedMultiplier] = useState(1);

  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  const [previewHistoryOrderId, setPreviewHistoryOrderId] = useState<number | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<number | null>(null);
  const [showAssignmentInfo, setShowAssignmentInfo] = useState(false);

  const [routeMode, setRouteMode] = useState<'full' | 'next'>('full');
  const [autoFollow, setAutoFollow] = useState(true);
  const [historyQuery, setHistoryQuery] = useState('');

  const [confirmOffline, setConfirmOffline] = useState(false);
  const [togglingStatus, setTogglingStatus] = useState(false);
  const [copiedCoords, setCopiedCoords] = useState(false);
  const [copiedOtpId, setCopiedOtpId] = useState<number | null>(null);
  const [refreshingOtpId, setRefreshingOtpId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const riderMarkerRef = useRef<L.Marker | null>(null);
  const mapOverlayLayerRef = useRef<L.LayerGroup | null>(null);

  const fetchMyOrders = useCallback(async () => {
    try {
      const res = await apiClient.get<{
        rider: RiderProfile;
        currentJob: OrderItem | null;
        activeOrders: OrderItem[];
        recentDeliveries: OrderItem[];
        speedMultiplier: number;
      }>('/riders/me/orders');

      setRider(res.data.rider);
      setActiveOrders(res.data.activeOrders);
      setRecentDeliveries(res.data.recentDeliveries);
      setSpeedMultiplier(res.data.speedMultiplier);
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to load rider orders.'));
    }
  }, []);

  useEffect(() => {
    void fetchMyOrders();
  }, [fetchMyOrders]);

  const { connected } = useSocket({
    enabled: true,
    jwtToken: token,
    onOrderUpdated: () => void fetchMyOrders(),
    onSingleRiderMoved: (payload) => {
      setRider((prev) =>
        prev
          ? {
              ...prev,
              lat: payload.rider.lat,
              lng: payload.rider.lng,
              totalDelivered: payload.rider.totalDelivered,
            }
          : prev,
      );
    },
  });

  usePolling(fetchMyOrders, connected ? 4000 : 2000, true);

  // Determine which active job is inspected (defaults to earliest active job)
  const inspectedActiveJob = useMemo(() => {
    if (activeOrders.length === 0) return null;
    if (selectedJobId) {
      const match = activeOrders.find((o) => o.id === selectedJobId);
      if (match) return match;
    }
    return activeOrders[0]!;
  }, [activeOrders, selectedJobId]);

  const previewHistoryOrder = useMemo(
    () =>
      previewHistoryOrderId
        ? recentDeliveries.find((o) => o.id === previewHistoryOrderId) ?? null
        : null,
    [recentDeliveries, previewHistoryOrderId],
  );

  // Initialize interactive Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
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

    map.on('dragstart', () => {
      setAutoFollow(false);
    });

    tileLayerRef.current = tiles;
    mapOverlayLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      riderMarkerRef.current = null;
      mapOverlayLayerRef.current = null;
    };
  }, []);

  // Swap clean basemap tiles dynamically on Light/Dark switch
  useEffect(() => {
    if (!tileLayerRef.current) return;
    tileLayerRef.current.setUrl(TILE_URLS[theme]);
  }, [theme]);

  // Fit bounds helper for explicit recenter or job switch
  const fitMapToCurrentView = useCallback(() => {
    const map = mapRef.current;
    if (!map || !rider) return;

    if (previewHistoryOrder) {
      const bounds = L.latLngBounds([
        [previewHistoryOrder.storeLat, previewHistoryOrder.storeLng],
        [previewHistoryOrder.customerLat, previewHistoryOrder.customerLng],
      ]);
      map.flyToBounds(bounds, { padding: [52, 52], maxZoom: 15, duration: 0.4 });
      return;
    }

    if (inspectedActiveJob) {
      const pts: [number, number][] = [[rider.lat, rider.lng]];
      if (inspectedActiveJob.status === 'rider_assigned') {
        pts.push([inspectedActiveJob.storeLat, inspectedActiveJob.storeLng]);
        if (routeMode === 'full') {
          pts.push([inspectedActiveJob.customerLat, inspectedActiveJob.customerLng]);
        }
      } else {
        pts.push([inspectedActiveJob.customerLat, inspectedActiveJob.customerLng]);
      }
      map.flyToBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 15, duration: 0.4 });
    } else {
      map.flyTo([rider.lat, rider.lng], 14, { duration: 0.4 });
    }
  }, [rider, inspectedActiveJob, previewHistoryOrder, routeMode]);

  // Update rider marker + route overlays cleanly without fighting manual pan
  useEffect(() => {
    const map = mapRef.current;
    const overlay = mapOverlayLayerRef.current;
    if (!map || !overlay || !rider) return;

    const riderColor = rider.isOnline ? '#16a34a' : '#64748b';
    const riderIcon = L.divIcon({
      className: 'smooth-rider-marker',
      iconSize: [30, 30],
      iconAnchor: [15, 15],
      html: `<div style="width:30px;height:30px;border-radius:9999px;background:${riderColor};color:#fff;border:3px solid #fff;box-shadow:0 3px 10px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;font-family:'Plus Jakarta Sans',sans-serif;font-size:10px;font-weight:700;">YOU</div>`,
    });

    const riderTooltip = `<div style="font-weight:700">${rider.name}</div><div>${rider.isOnline ? 'Online' : 'Offline'} · ${rider.lat.toFixed(4)}, ${rider.lng.toFixed(4)}</div>`;

    if (riderMarkerRef.current) {
      riderMarkerRef.current.setLatLng([rider.lat, rider.lng]);
      riderMarkerRef.current.setIcon(riderIcon);
      riderMarkerRef.current.setTooltipContent(riderTooltip);
    } else {
      riderMarkerRef.current = L.marker([rider.lat, rider.lng], {
        icon: riderIcon,
        zIndexOffset: 600,
      })
        .bindTooltip(riderTooltip, { direction: 'top', offset: [0, -14], className: 'ops-tooltip' })
        .addTo(map);
    }

    overlay.clearLayers();

    if (previewHistoryOrder) {
      const storeIcon = L.divIcon({
        className: '',
        iconSize: [28, 28],
        iconAnchor: [14, 14],
        html: `<div style="width:28px;height:28px;border-radius:8px;background:#0f172a;color:#fff;border:2px solid #fff;box-shadow:0 2px 8px rgba(15,23,42,0.3);display:flex;align-items:center;justify-content:center;font-family:'Plus Jakarta Sans',sans-serif;font-size:10px;font-weight:700;">S</div>`,
      });
      const dropIcon = L.divIcon({
        className: '',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
        html: `<div style="width:24px;height:24px;border-radius:9999px;background:#2563eb;color:#fff;border:2.5px solid #fff;box-shadow:0 2px 8px rgba(37,99,235,0.4);display:flex;align-items:center;justify-content:center;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;">C</div>`,
      });

      L.marker([previewHistoryOrder.storeLat, previewHistoryOrder.storeLng], { icon: storeIcon })
        .bindTooltip(`Store: ${previewHistoryOrder.storeName}`, {
          direction: 'top',
          offset: [0, -12],
          className: 'ops-tooltip',
        })
        .addTo(overlay);

      L.marker([previewHistoryOrder.customerLat, previewHistoryOrder.customerLng], {
        icon: dropIcon,
      })
        .bindTooltip(`Delivered #${previewHistoryOrder.id} · ${previewHistoryOrder.customerName}`, {
          direction: 'top',
          offset: [0, -10],
          className: 'ops-tooltip',
        })
        .addTo(overlay);

      L.polyline(
        [
          [previewHistoryOrder.storeLat, previewHistoryOrder.storeLng],
          [previewHistoryOrder.customerLat, previewHistoryOrder.customerLng],
        ],
        { color: '#6366f1', weight: 3.5, dashArray: '6 6', opacity: 0.9 },
      ).addTo(overlay);
    } else if (inspectedActiveJob) {
      const storeIcon = L.divIcon({
        className: '',
        iconSize: [28, 28],
        iconAnchor: [14, 14],
        html: `<div style="width:28px;height:28px;border-radius:8px;background:#0f172a;color:#fff;border:2px solid #fff;box-shadow:0 2px 8px rgba(15,23,42,0.3);display:flex;align-items:center;justify-content:center;font-family:'Plus Jakarta Sans',sans-serif;font-size:10px;font-weight:700;">S</div>`,
      });

      const dropIcon = L.divIcon({
        className: '',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
        html: `<div style="width:24px;height:24px;border-radius:9999px;background:#2563eb;color:#fff;border:2.5px solid #fff;box-shadow:0 2px 8px rgba(37,99,235,0.4);display:flex;align-items:center;justify-content:center;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;">C</div>`,
      });

      if (inspectedActiveJob.status === 'rider_assigned') {
        L.marker([inspectedActiveJob.storeLat, inspectedActiveJob.storeLng], { icon: storeIcon })
          .bindTooltip(`Pickup: ${inspectedActiveJob.storeName}`, {
            direction: 'top',
            offset: [0, -12],
            className: 'ops-tooltip',
          })
          .addTo(overlay);

        L.polyline(
          [
            [rider.lat, rider.lng],
            [inspectedActiveJob.storeLat, inspectedActiveJob.storeLng],
          ],
          { color: '#2563eb', weight: 4, dashArray: '6 6', opacity: 0.92 },
        ).addTo(overlay);

        if (routeMode === 'full') {
          L.marker([inspectedActiveJob.customerLat, inspectedActiveJob.customerLng], {
            icon: dropIcon,
          })
            .bindTooltip(`Drop: ${inspectedActiveJob.customerName}`, {
              direction: 'top',
              offset: [0, -10],
              className: 'ops-tooltip',
            })
            .addTo(overlay);

          L.polyline(
            [
              [inspectedActiveJob.storeLat, inspectedActiveJob.storeLng],
              [inspectedActiveJob.customerLat, inspectedActiveJob.customerLng],
            ],
            { color: '#10b981', weight: 3, dashArray: '4 6', opacity: 0.6 },
          ).addTo(overlay);
        }
      } else {
        L.marker([inspectedActiveJob.customerLat, inspectedActiveJob.customerLng], {
          icon: dropIcon,
        })
          .bindTooltip(`Drop-off: ${inspectedActiveJob.customerName}`, {
            direction: 'top',
            offset: [0, -10],
            className: 'ops-tooltip',
          })
          .addTo(overlay);

        L.polyline(
          [
            [rider.lat, rider.lng],
            [inspectedActiveJob.customerLat, inspectedActiveJob.customerLng],
          ],
          { color: '#16a34a', weight: 4, opacity: 0.95 },
        ).addTo(overlay);
      }
    }

    if (autoFollow) {
      if (previewHistoryOrder) {
        map.fitBounds(
          L.latLngBounds([
            [previewHistoryOrder.storeLat, previewHistoryOrder.storeLng],
            [previewHistoryOrder.customerLat, previewHistoryOrder.customerLng],
          ]),
          { padding: [52, 52], maxZoom: 15 },
        );
      } else if (inspectedActiveJob) {
        const pts: [number, number][] = [[rider.lat, rider.lng]];
        if (inspectedActiveJob.status === 'rider_assigned') {
          pts.push([inspectedActiveJob.storeLat, inspectedActiveJob.storeLng]);
          if (routeMode === 'full') {
            pts.push([inspectedActiveJob.customerLat, inspectedActiveJob.customerLng]);
          }
        } else {
          pts.push([inspectedActiveJob.customerLat, inspectedActiveJob.customerLng]);
        }
        map.fitBounds(L.latLngBounds(pts), { padding: [46, 46], maxZoom: 15 });
      } else {
        map.setView([rider.lat, rider.lng], 14);
      }
    }
  }, [rider, inspectedActiveJob, previewHistoryOrder, routeMode, autoFollow]);

  const unpickedActiveCount = useMemo(
    () => activeOrders.filter((o) => o.status === 'rider_assigned').length,
    [activeOrders],
  );

  const executeToggleOnline = async (nextOnline: boolean) => {
    setTogglingStatus(true);
    setConfirmOffline(false);
    try {
      await apiClient.post('/riders/me/status', { online: nextOnline });
      await fetchMyOrders();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to update online status.'));
    } finally {
      setTogglingStatus(false);
    }
  };

  const handleToggleButtonClick = () => {
    if (!rider) return;
    if (rider.isOnline && unpickedActiveCount > 0 && !confirmOffline) {
      setConfirmOffline(true);
      return;
    }
    void executeToggleOnline(!rider.isOnline);
  };

  const handleCopyCoords = async () => {
    if (!rider) return;
    try {
      await navigator.clipboard.writeText(`${rider.lat.toFixed(5)}, ${rider.lng.toFixed(5)}`);
      setCopiedCoords(true);
      setTimeout(() => setCopiedCoords(false), 1800);
    } catch {
      // Clipboard fallback not critical
    }
  };

  const handleCopyOtp = async (orderId: number, otp: string) => {
    try {
      await navigator.clipboard.writeText(otp);
      setCopiedOtpId(orderId);
      setTimeout(() => setCopiedOtpId((curr) => (curr === orderId ? null : curr)), 1800);
    } catch {
      // Clipboard fallback not critical
    }
  };

  const handleRefreshOtp = async (orderId: number) => {
    setRefreshingOtpId(orderId);
    setError(null);
    try {
      await apiClient.post(`/riders/me/orders/${orderId}/otp`);
      await fetchMyOrders();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to regenerate handover OTP.'));
    } finally {
      setRefreshingOtpId(null);
    }
  };

  const filteredDeliveries = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return recentDeliveries;
    return recentDeliveries.filter(
      (o) =>
        String(o.id).includes(q) ||
        o.storeName.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q),
    );
  }, [recentDeliveries, historyQuery]);

  const recentEarnings = useMemo(
    () => recentDeliveries.reduce((acc, o) => acc + o.amount, 0),
    [recentDeliveries],
  );

  // Live leg distances computed strictly for display from server-supplied coordinates
  const liveLegMetrics = useMemo(() => {
    if (!rider || !inspectedActiveJob) return null;
    const riderPos = { lat: rider.lat, lng: rider.lng };
    const storePos = { lat: inspectedActiveJob.storeLat, lng: inspectedActiveJob.storeLng };
    const customerPos = {
      lat: inspectedActiveJob.customerLat,
      lng: inspectedActiveJob.customerLng,
    };

    const toStoreKm = haversineKmClient(riderPos, storePos);
    const storeToCustKm = haversineKmClient(storePos, customerPos);
    const toCustKm = haversineKmClient(riderPos, customerPos);

    const immediateKm =
      inspectedActiveJob.status === 'rider_assigned' ? toStoreKm : toCustKm;
    const totalRemainingKm =
      inspectedActiveJob.status === 'rider_assigned' ? toStoreKm + storeToCustKm : toCustKm;

    return {
      immediateKm: Number(immediateKm.toFixed(2)),
      totalRemainingKm: Number(totalRemainingKm.toFixed(2)),
      nextStopLabel:
        inspectedActiveJob.status === 'rider_assigned'
          ? `Store: ${inspectedActiveJob.storeName}`
          : `Customer: ${inspectedActiveJob.customerName}`,
    };
  }, [rider, inspectedActiveJob]);

  const stepIndex =
    inspectedActiveJob?.status === 'picked_up'
      ? 2
      : inspectedActiveJob?.status === 'rider_assigned'
        ? 1
        : 0;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-10">
      <TopNav />

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 space-y-5">
        {error && (
          <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {/* Top Header + Duty Switch + 4-Metric Strip */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-3 flex-wrap">
                <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  {rider ? rider.name : 'Rider Console'}
                </h1>
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {rider?.isOnline ? 'Online · Accepting Jobs' : 'Offline · Paused'}
                </span>
              </div>

              {rider && (
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono tabular-nums">
                    My Location: {rider.lat.toFixed(5)}, {rider.lng.toFixed(5)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyCoords()}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                  >
                    {copiedCoords ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy GPS
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            {rider && (
              <button
                type="button"
                disabled={togglingStatus}
                onClick={handleToggleButtonClick}
                className={`min-h-[44px] px-5 py-2 rounded-xl inline-flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                  rider.isOnline
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900'
                }`}
              >
                <Power className="w-4 h-4" />
                {rider.isOnline ? 'Go Offline' : 'Go Online'}
              </button>
            )}
          </div>

          {confirmOffline && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-amber-900 dark:text-amber-200">
                You have {unpickedActiveCount} un-picked order
                {unpickedActiveCount > 1 ? 's' : ''}. Going offline returns un-picked orders back to
                dispatch automatically.
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmOffline(false)}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Keep Online
                </button>
                <button
                  type="button"
                  disabled={togglingStatus}
                  onClick={() => void executeToggleOnline(false)}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Confirm Offline
                </button>
              </div>
            </div>
          )}

          {/* 4-Column Shift Metric Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Active Load
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {activeOrders.length} / 2
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Total Delivered
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {rider?.totalDelivered ?? 0}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Recent Order Value
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                ₹{recentEarnings.toFixed(0)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Simulation Speed
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {speedMultiplier}x
              </div>
            </div>
          </div>
        </section>

        {/* Balanced 2-Column Workspace: Jobs & History (Left) + Interactive Route Map (Right) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Left Column: Active Job Inspector + Previous Deliveries */}
          <div className="lg:col-span-5 space-y-5 flex flex-col">
            {/* Active Job Panel */}
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Active Assignments
                </h2>
                {activeOrders.length > 0 && (
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                    {activeOrders.map((job, idx) => {
                      const active = inspectedActiveJob?.id === job.id && !previewHistoryOrderId;
                      return (
                        <button
                          key={job.id}
                          type="button"
                          onClick={() => {
                            setPreviewHistoryOrderId(null);
                            setSelectedJobId(job.id);
                            setAutoFollow(true);
                          }}
                          className={`px-2.5 py-1.5 min-h-[32px] rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {idx === 0 ? 'Current' : 'Queued'} · #{job.id}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {inspectedActiveJob ? (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        Order #{inspectedActiveJob.id}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
                        <Navigation className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>
                          {inspectedActiveJob.status === 'rider_assigned'
                            ? `Heading to ${inspectedActiveJob.storeName} for pickup`
                            : `Delivering to ${inspectedActiveJob.customerName}`}
                        </span>
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        ₹{inspectedActiveJob.amount.toFixed(0)}
                      </div>
                      {inspectedActiveJob.etaSeconds != null && (
                        <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          ETA {Math.ceil(inspectedActiveJob.etaSeconds / 60)} min
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Interactive 3-Step Automatic Journey Progress */}
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: 'Assigned', done: stepIndex >= 1 },
                      { label: 'Picked up', done: stepIndex >= 2 },
                      { label: 'Delivered', done: false },
                    ].map((step, i) => (
                      <div key={step.label} className="space-y-1.5">
                        <div
                          className={`h-2 rounded-full transition-colors ${
                            step.done
                              ? 'bg-emerald-600'
                              : i === stepIndex
                                ? 'bg-emerald-200 dark:bg-emerald-900'
                                : 'bg-slate-200 dark:bg-slate-800'
                          }`}
                        />
                        <div
                          className={`text-[11px] font-medium ${
                            step.done
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {step.label}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Leg Distance Summary */}
                  {liveLegMetrics && (
                    <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Next Stop Distance
                        </div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                          {liveLegMetrics.immediateKm} km
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Total Remaining
                        </div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                          {liveLegMetrics.totalRemainingKm} km
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Waypoint Breakdown */}
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                        <Store className="w-3.5 h-3.5 text-slate-400" />
                        {inspectedActiveJob.storeName}
                      </span>
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {inspectedActiveJob.status === 'picked_up' ? 'Picked up' : 'Pickup'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                        <MapPin className="w-3.5 h-3.5 text-blue-600" />
                        {inspectedActiveJob.customerName}
                      </span>
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Drop-off
                      </span>
                    </div>
                  </div>

                  {/* Delivery Acceptance OTP (Rider shares this with Admin) */}
                  {inspectedActiveJob.deliveryOtp && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                          <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
                          Delivery Handover OTP
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            inspectedActiveJob.otpStatus === 'verified'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {inspectedActiveJob.otpStatus === 'verified'
                            ? 'Verified by Admin'
                            : 'Share with Admin'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-mono text-2xl font-bold tracking-[0.22em] text-slate-900 dark:text-slate-100 tabular-nums">
                          {inspectedActiveJob.deliveryOtp.slice(0, 3)}{' '}
                          {inspectedActiveJob.deliveryOtp.slice(3)}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyOtp(
                                inspectedActiveJob.id,
                                inspectedActiveJob.deliveryOtp!,
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            {copiedOtpId === inspectedActiveJob.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                Copy OTP
                              </>
                            )}
                          </button>

                          {inspectedActiveJob.otpStatus !== 'verified' && (
                            <button
                              type="button"
                              disabled={refreshingOtpId === inspectedActiveJob.id}
                              onClick={() => void handleRefreshOtp(inspectedActiveJob.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${
                                  refreshingOtpId === inspectedActiveJob.id ? 'animate-spin' : ''
                                }`}
                              />
                              New OTP
                            </button>
                          )}
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {inspectedActiveJob.otpStatus === 'verified'
                          ? `Recorded by ${inspectedActiveJob.otpVerifiedBy ?? 'Admin'}${
                              inspectedActiveJob.otpVerifiedAt
                                ? ` at ${new Date(inspectedActiveJob.otpVerifiedAt).toLocaleTimeString()}`
                                : ''
                            }.`
                          : 'Give this 6-digit OTP to the admin to record and confirm delivery acceptance.'}
                      </p>
                    </div>
                  )}

                  {/* Expandable Dispatch Reason & Timestamps */}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setShowAssignmentInfo((v) => !v)}
                      className="w-full min-h-[38px] flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white py-1 cursor-pointer"
                    >
                      <span>Assignment details & timestamps</span>
                      {showAssignmentInfo ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                    {showAssignmentInfo && (
                      <div className="mt-2 space-y-1.5 text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
                        {inspectedActiveJob.assignmentReason && (
                          <p className="text-slate-700 dark:text-slate-300">
                            {inspectedActiveJob.assignmentReason}
                          </p>
                        )}
                        <div className="flex items-center justify-between tabular-nums">
                          <span>Assigned</span>
                          <span className="font-mono">
                            {inspectedActiveJob.assignedAt
                              ? new Date(inspectedActiveJob.assignedAt).toLocaleTimeString()
                              : '—'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between tabular-nums">
                          <span>Picked up</span>
                          <span className="font-mono">
                            {inspectedActiveJob.pickedUpAt
                              ? new Date(inspectedActiveJob.pickedUpAt).toLocaleTimeString()
                              : 'In progress'}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="py-5 text-sm text-slate-500 dark:text-slate-400">
                  {rider?.isOnline
                    ? 'No active deliveries assigned yet. Stay online to receive nearby dispatches automatically.'
                    : 'You are currently Offline. Toggle Go Online above to receive new assignments.'}
                </div>
              )}
            </section>

            {/* Interactive Previous Deliveries History */}
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex-1 flex flex-col">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Previous Deliveries ({recentDeliveries.length})
                </h2>
                {previewHistoryOrderId && (
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewHistoryOrderId(null);
                      setAutoFollow(true);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    Back to Live
                  </button>
                )}
              </div>

              {recentDeliveries.length > 0 && (
                <div className="relative mb-3">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={historyQuery}
                    onChange={(e) => setHistoryQuery(e.target.value)}
                    placeholder="Filter deliveries by #ID, store, or customer..."
                    className="w-full h-10 pl-8 pr-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                  />
                  {historyQuery && (
                    <button
                      type="button"
                      onClick={() => setHistoryQuery('')}
                      aria-label="Clear history search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {filteredDeliveries.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                  {recentDeliveries.length === 0
                    ? 'No deliveries completed yet.'
                    : 'No deliveries match your filter.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[320px] overflow-y-auto kanban-scroll">
                  {filteredDeliveries.map((o) => {
                    const isExpanded = expandedHistoryId === o.id;
                    const isPreviewing = previewHistoryOrderId === o.id;
                    return (
                      <div key={o.id} className="py-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedHistoryId((curr) => (curr === o.id ? null : o.id))
                          }
                          className="w-full min-h-[44px] flex items-center justify-between gap-3 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 py-1.5 rounded-lg transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              <span className="font-mono font-semibold">#{o.id}</span> ·{' '}
                              {o.storeName}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {o.customerName} ·{' '}
                              {o.deliveredAt
                                ? new Date(o.deliveredAt).toLocaleTimeString()
                                : 'Delivered'}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                              ₹{o.amount.toFixed(0)}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                            )}
                          </div>
                        </button>

                        {isExpanded && (
                          <div className="px-2 pt-2 pb-1 space-y-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-3">
                                <span className="inline-flex items-center gap-1 tabular-nums">
                                  <Clock className="w-3 h-3" />
                                  Trip time: {formatDurationMinutes(o.assignedAt, o.deliveredAt)}
                                </span>
                                {o.deliveryOtp && (
                                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                                    <CheckCircle2 className="w-3 h-3" />
                                    OTP {o.deliveryOtp}{' '}
                                    {o.otpStatus === 'verified' ? '(Recorded)' : '(Unverified)'}
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setPreviewHistoryOrderId((curr) => (curr === o.id ? null : o.id));
                                  setAutoFollow(true);
                                }}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                                  isPreviewing
                                    ? 'bg-indigo-600 text-white'
                                    : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                <Route className="w-3 h-3" />
                                {isPreviewing ? 'Hide Map Route' : 'Preview Route on Map'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right Column: Clean Interactive Route Map */}
          <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  {previewHistoryOrder
                    ? `Past Route Preview · Order #${previewHistoryOrder.id}`
                    : inspectedActiveJob
                      ? `Live Navigation · Order #${inspectedActiveJob.id}`
                      : 'Live Position Map'}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {previewHistoryOrder
                    ? `${previewHistoryOrder.storeName} → ${previewHistoryOrder.customerName}`
                    : liveLegMetrics
                      ? `Next stop: ${liveLegMetrics.nextStopLabel} (${liveLegMetrics.immediateKm} km)`
                      : 'Server updates your GPS location automatically every second'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {!previewHistoryOrder && inspectedActiveJob?.status === 'rider_assigned' && (
                  <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setRouteMode('full');
                        setAutoFollow(true);
                      }}
                      className={`px-2.5 py-1.5 min-h-[34px] rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        routeMode === 'full'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Full Route
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRouteMode('next');
                        setAutoFollow(true);
                      }}
                      className={`px-2.5 py-1.5 min-h-[34px] rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        routeMode === 'next'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Next Stop
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setAutoFollow(true);
                    fitMapToCurrentView();
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    autoFollow
                      ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  {autoFollow ? 'Auto-Follow' : 'Recenter'}
                </button>
              </div>
            </div>

            <div className="relative flex-1 min-h-[340px] lg:min-h-[500px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
              <div ref={mapContainerRef} className="h-full w-full min-h-[340px] lg:min-h-[500px]" />

              {/* Clean Legend inside Map */}
              <div className="absolute bottom-3 left-3 z-[400] rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-[11px] text-slate-700 dark:text-slate-300 shadow-sm flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" /> You
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-slate-900 dark:bg-slate-700" /> Store
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-600" /> Customer
                </span>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
