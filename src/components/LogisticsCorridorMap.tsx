/// <reference types="google.maps" />
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import type { Shipment } from '../types.ts';

interface HubLocation {
  id: string;
  name: string;
  city: string;
  role: string;
  position: google.maps.LatLngLiteral;
  cutoff: string;
  services: string;
}

const KENYA_HUBS: HubLocation[] = [
  {
    id: 'nairobi',
    name: 'Nairobi Central Hub',
    city: 'Nairobi',
    role: 'Primary Dispatch & Customs Clearing',
    position: { lat: -1.2921, lng: 36.8219 },
    cutoff: 'Daily dispatch 11:00 AM & 4:30 PM EAT',
    services: 'Same-day metro, SGR interface, air cargo JKIA pickup',
  },
  {
    id: 'mombasa',
    name: 'Mombasa Port Terminal',
    city: 'Mombasa',
    role: 'Sea Freight & RoRo Vehicle Clearance',
    position: { lat: -4.0435, lng: 39.6682 },
    cutoff: 'Port gate clearance Mon-Sat',
    services: 'Container haulage, KRA customs, RoRo vehicle release',
  },
  {
    id: 'kisumu',
    name: 'Kisumu Western Depot',
    city: 'Kisumu',
    role: 'Lake Region Consolidation Hub',
    position: { lat: -0.0917, lng: 34.768 },
    cutoff: 'Next-day overnight trunk',
    services: 'Parcel consolidation, business supply distribution',
  },
  {
    id: 'nakuru',
    name: 'Nakuru Rift Hub',
    city: 'Nakuru',
    role: 'Rift Valley Staging Terminal',
    position: { lat: -0.3031, lng: 36.08 },
    cutoff: 'Same-day A104 transit stop',
    services: 'Commercial cargo & agro-equipment transport',
  },
  {
    id: 'eldoret',
    name: 'Eldoret North Rift Hub',
    city: 'Eldoret',
    role: 'North Rift & Border Corridor',
    position: { lat: 0.5143, lng: 35.2698 },
    cutoff: 'Daily linehaul arrival',
    services: 'Wholesale freight & cross-border forwarding',
  },
  {
    id: 'chuka',
    name: 'Chuka Mt. Kenya East',
    city: 'Chuka',
    role: 'Eastern Corridor Relay Point',
    position: { lat: -0.3333, lng: 37.65 },
    cutoff: 'Daily Mt. Kenya dispatch',
    services: 'Parcel & retail stock delivery',
  },
  {
    id: 'meru',
    name: 'Meru Mt. Kenya North',
    city: 'Meru',
    role: 'Northern Mt. Kenya Depot',
    position: { lat: 0.0463, lng: 37.6559 },
    cutoff: 'Next-day morning arrival',
    services: 'Commercial parcels & institutional supply',
  },
];

const HUB_BY_CITY: Record<string, HubLocation> = KENYA_HUBS.reduce<Record<string, HubLocation>>((acc, hub) => {
  acc[hub.city.toLowerCase()] = hub;
  return acc;
}, {});

function findHubByName(name: string): HubLocation | null {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return null;
  if (HUB_BY_CITY[normalized]) return HUB_BY_CITY[normalized];
  for (const hub of KENYA_HUBS) {
    if (normalized.includes(hub.city.toLowerCase())) {
      return hub;
    }
  }
  return null;
}

function haversineKm(a: google.maps.LatLngLiteral, b: google.maps.LatLngLiteral): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function formatDuration(seconds: number): string {
  const totalMins = Math.max(1, Math.round(seconds / 60));
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs === 0) return `${mins} min`;
  return mins === 0 ? `${hrs} hr` : `${hrs} hr ${mins} min`;
}

interface RouteMetrics {
  distanceKm: number;
  durationText: string;
  modeLabel: string;
}

interface HubMarkerItemProps {
  hub: HubLocation;
  isOrigin: boolean;
  isDest: boolean;
  isOpen: boolean;
  onSelect: (hub: HubLocation) => void;
  onClose: () => void;
  onSetRouteEndpoint: (city: string, role: 'origin' | 'dest') => void;
}

function HubMarkerItem({
  hub,
  isOrigin,
  isDest,
  isOpen,
  onSelect,
  onClose,
  onSetRouteEndpoint,
}: HubMarkerItemProps) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  const background = isOrigin ? '#3479f6' : isDest ? '#FFB400' : '#0B2A4A';
  const borderColor = isOrigin ? '#174ea6' : isDest ? '#9c6d00' : '#071426';
  const glyphColor = isDest ? '#071426' : '#FFFFFF';

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={hub.position}
        title={hub.name}
        onClick={() => onSelect(hub)}
      >
        <Pin
          background={background}
          borderColor={borderColor}
          glyphColor={glyphColor}
          scale={isOrigin || isDest ? 1.2 : 1.0}
        />
      </AdvancedMarker>
      {isOpen && marker && (
        <InfoWindow anchor={marker} maxWidth={260} onCloseClick={onClose}>
          <div style={{ color: '#1a1a1a', fontFamily: 'Arial, sans-serif', padding: '2px' }}>
            <div style={{ fontWeight: 'bold', fontSize: '14px', color: '#0B2A4A' }}>{hub.name}</div>
            <div style={{ fontSize: '12px', color: '#3479f6', fontWeight: 600, marginTop: '2px' }}>{hub.role}</div>
            <div style={{ fontSize: '12px', color: '#475569', marginTop: '6px' }}>{hub.services}</div>
            <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>{hub.cutoff}</div>
            <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
              <button
                type="button"
                onClick={() => onSetRouteEndpoint(hub.city, 'origin')}
                style={{
                  flex: 1,
                  padding: '5px 8px',
                  fontSize: '11px',
                  fontWeight: 'bold',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  background: '#f1f5f9',
                  color: '#0B2A4A',
                  cursor: 'pointer',
                }}
              >
                Set Origin
              </button>
              <button
                type="button"
                onClick={() => onSetRouteEndpoint(hub.city, 'dest')}
                style={{
                  flex: 1,
                  padding: '5px 8px',
                  fontSize: '11px',
                  fontWeight: 'bold',
                  borderRadius: '6px',
                  border: 'none',
                  background: '#FFB400',
                  color: '#071426',
                  cursor: 'pointer',
                }}
              >
                Set Destination
              </button>
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function CorridorRouteOverlay({
  originHub,
  destHub,
  onMetrics,
}: {
  originHub: HubLocation;
  destHub: HubLocation;
  onMetrics: (metrics: RouteMetrics) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  const clearPolylines = useCallback(() => {
    for (const p of polylinesRef.current) {
      p.setMap(null);
    }
    polylinesRef.current = [];
  }, []);

  useEffect(() => {
    if (!map) return;
    clearPolylines();

    const sameHub = originHub.id === destHub.id;
    if (sameHub) {
      map.panTo(originHub.position);
      map.setZoom(11);
      onMetrics({
        distanceKm: 15,
        durationText: '30 - 60 min (Metro)',
        modeLabel: 'Intra-city courier zone',
      });
      return;
    }

    const drawFallbackPolyline = () => {
      const straightKm = haversineKm(originHub.position, destHub.position);
      const approxRoadKm = Math.max(10, Math.round(straightKm * 1.24));
      const fallbackPolyline = new google.maps.Polyline({
        path: [originHub.position, destHub.position],
        geodesic: true,
        strokeColor: '#3479f6',
        strokeOpacity: 0.85,
        strokeWeight: 4,
      });
      fallbackPolyline.setMap(map);
      polylinesRef.current = [fallbackPolyline];

      const bounds = new google.maps.LatLngBounds();
      bounds.extend(originHub.position);
      bounds.extend(destHub.position);
      map.fitBounds(bounds, 56);

      onMetrics({
        distanceKm: approxRoadKm,
        durationText: formatDuration((approxRoadKm / 62) * 3600),
        modeLabel: 'Estimated freight corridor',
      });
    };

    if (!routesLib || !routesLib.Route || typeof routesLib.Route.computeRoutes !== 'function') {
      drawFallbackPolyline();
      return clearPolylines;
    }

    let cancelled = false;
    const request: google.maps.routes.ComputeRoutesRequest = {
      origin: originHub.position,
      destination: destHub.position,
      travelMode: 'DRIVING' as google.maps.routes.ComputeRoutesRequest['travelMode'],
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    };

    routesLib.Route.computeRoutes(request)
      .then(({ routes }) => {
        if (cancelled) return;
        const primaryRoute = routes?.[0];
        if (!primaryRoute || typeof primaryRoute.createPolylines !== 'function') {
          drawFallbackPolyline();
          return;
        }

        const newPolylines = primaryRoute.createPolylines();
        for (const poly of newPolylines) {
          poly.setOptions({
            strokeColor: '#3479f6',
            strokeOpacity: 0.92,
            strokeWeight: 5,
          });
          poly.setMap(map);
        }
        polylinesRef.current = newPolylines;

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport, 56);
        }

        const distanceKm = primaryRoute.distanceMeters
          ? Math.round(primaryRoute.distanceMeters / 1000)
          : Math.round(haversineKm(originHub.position, destHub.position) * 1.24);
        const durationSec = primaryRoute.durationMillis
          ? primaryRoute.durationMillis / 1000
          : (distanceKm / 62) * 3600;

        onMetrics({
          distanceKm,
          durationText: formatDuration(durationSec),
          modeLabel: 'Highway freight route',
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (/quota|429|OverQuotaMapError|OVER_QUERY_LIMIT/i.test(msg)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        drawFallbackPolyline();
      });

    return () => {
      cancelled = true;
      clearPolylines();
    };
  }, [map, routesLib, originHub, destHub, clearPolylines, onMetrics]);

  return null;
}

interface LogisticsCorridorMapProps {
  calculatorFrom: string;
  calculatorTo: string;
  trackedShipment: Shipment | null;
  onUseCorridorForQuote: (fromCity: string, toCity: string) => void;
}

export function LogisticsCorridorMap({
  calculatorFrom,
  calculatorTo,
  trackedShipment,
  onUseCorridorForQuote,
}: LogisticsCorridorMapProps) {
  const mapsApiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const [originCity, setOriginCity] = useState('Nairobi');
  const [destCity, setDestCity] = useState('Mombasa');
  const [selectedHubId, setSelectedHubId] = useState<string | null>(null);
  const [routeMetrics, setRouteMetrics] = useState<RouteMetrics>({
    distanceKm: 485,
    durationText: '7 hr 50 min',
    modeLabel: 'Highway freight route',
  });

  useEffect(() => {
    if (trackedShipment) {
      const fromMatch = findHubByName(trackedShipment.from);
      const toMatch = findHubByName(trackedShipment.to);
      if (fromMatch) setOriginCity(fromMatch.city);
      if (toMatch) setDestCity(toMatch.city);
    }
  }, [trackedShipment]);

  const handleSyncCalculator = () => {
    const fromMatch = findHubByName(calculatorFrom);
    const toMatch = findHubByName(calculatorTo);
    setOriginCity(fromMatch ? fromMatch.city : 'Nairobi');
    setDestCity(toMatch ? toMatch.city : 'Mombasa');
    setSelectedHubId(null);
  };

  const originHub = useMemo(
    () => findHubByName(originCity) || KENYA_HUBS[0],
    [originCity]
  );
  const destHub = useMemo(
    () => findHubByName(destCity) || KENYA_HUBS[1],
    [destCity]
  );

  const handleSetEndpoint = useCallback((city: string, role: 'origin' | 'dest') => {
    if (role === 'origin') {
      setOriginCity(city);
    } else {
      setDestCity(city);
    }
  }, []);

  const handleMetrics = useCallback((next: RouteMetrics) => {
    setRouteMetrics(next);
  }, []);

  const fallbackDistanceKm = useMemo(() => {
    if (originHub.id === destHub.id) return 15;
    return Math.round(haversineKm(originHub.position, destHub.position) * 1.24);
  }, [originHub, destHub]);

  return (
    <section id="network-map">
      <h2>East Africa Hub &amp; Route Map</h2>
      <p className="sub">
        Explore Nuru Prime dispatch hubs and preview active domestic freight corridors across Kenya.
      </p>

      <div className="bg-[#f7f8fa] border border-[#e2eaf5] rounded-2xl p-5 md:p-6 shadow-sm">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <div className="lg:col-span-4 flex flex-col justify-between gap-4 bg-white border border-[#e3ebf6] rounded-xl p-4">
            <div className="space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-[#3479f6]">
                Corridor Selector
              </div>

              <div>
                <label htmlFor="map-origin" className="block text-xs font-semibold text-[#475569] mb-1">
                  Origin Dispatch Hub
                </label>
                <select
                  id="map-origin"
                  className="nuru-input"
                  value={originCity}
                  onChange={(e) => setOriginCity(e.target.value)}
                >
                  {KENYA_HUBS.map((hub) => (
                    <option key={hub.id} value={hub.city}>
                      {hub.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="map-dest" className="block text-xs font-semibold text-[#475569] mb-1">
                  Destination Hub
                </label>
                <select
                  id="map-dest"
                  className="nuru-input"
                  value={destCity}
                  onChange={(e) => setDestCity(e.target.value)}
                >
                  {KENYA_HUBS.map((hub) => (
                    <option key={hub.id} value={hub.city}>
                      {hub.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSyncCalculator}
                  className="px-3 py-1.5 rounded-lg bg-[#eef3f8] text-[#0B2A4A] text-xs font-bold hover:bg-[#e1eaf5] cursor-pointer"
                >
                  Sync With Quote Route
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOriginCity(destCity);
                    setDestCity(originCity);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#eef3f8] text-[#0B2A4A] text-xs font-bold hover:bg-[#e1eaf5] cursor-pointer"
                >
                  Swap Hubs
                </button>
              </div>
            </div>

            <div className="bg-[#0B2A4A] text-white rounded-xl p-4 space-y-2">
              <div className="text-xs text-[#9ec0ea] uppercase tracking-wider font-semibold">
                {originCity} → {destCity}
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <strong className="text-2xl font-bold text-[#FFB400]">
                  {mapsApiKey ? routeMetrics.distanceKm : fallbackDistanceKm} km
                </strong>
                <span className="text-xs text-[#dbe7f6] font-medium">
                  {mapsApiKey ? routeMetrics.durationText : formatDuration((fallbackDistanceKm / 62) * 3600)}
                </span>
              </div>
              <div className="text-xs text-[#c3cee0]">{routeMetrics.modeLabel}</div>

              <button
                type="button"
                onClick={() => onUseCorridorForQuote(originCity, destCity)}
                className="w-full mt-2 py-2.5 px-4 rounded-lg bg-[#FFB400] text-[#071426] font-bold text-xs cursor-pointer hover:brightness-95"
              >
                Use Corridor in Quote Calculator →
              </button>
            </div>
          </div>

          <div className="lg:col-span-8">
            {mapsApiKey ? (
              <div className="h-[440px] w-full rounded-xl overflow-hidden border border-[#d9e3f0] bg-[#e9eff6]">
                <APIProvider
                  apiKey={mapsApiKey}
                  libraries={['marker', 'routes']}
                  language="en"
                  region="KE"
                >
                  <GoogleMap
                    mapId="DEMO_MAP_ID"
                    defaultCenter={{ lat: -1.1, lng: 36.9 }}
                    defaultZoom={6}
                    gestureHandling="cooperative"
                    internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                    style={{ width: '100%', height: '100%' }}
                  >
                    {KENYA_HUBS.map((hub) => (
                      <HubMarkerItem
                        key={hub.id}
                        hub={hub}
                        isOrigin={hub.city === originCity}
                        isDest={hub.city === destCity}
                        isOpen={selectedHubId === hub.id}
                        onSelect={(selected) => setSelectedHubId(selected.id)}
                        onClose={() => setSelectedHubId(null)}
                        onSetRouteEndpoint={handleSetEndpoint}
                      />
                    ))}
                    <CorridorRouteOverlay
                      originHub={originHub}
                      destHub={destHub}
                      onMetrics={handleMetrics}
                    />
                  </GoogleMap>
                </APIProvider>
              </div>
            ) : (
              <div className="h-[440px] w-full rounded-xl border border-[#d9e3f0] bg-[#071426] text-white p-6 flex flex-col justify-between">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-[#FFB400]">
                    Hub Network Directory
                  </div>
                  <h3 className="text-lg font-bold mt-1">
                    {originHub.name} → {destHub.name}
                  </h3>
                  <p className="text-sm text-[#aab9cf] mt-1">
                    Direct corridor distance is approximately {fallbackDistanceKm} km across our East Africa dispatch network.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 my-4 overflow-y-auto">
                  {KENYA_HUBS.map((hub) => (
                    <div
                      key={hub.id}
                      className="p-3 rounded-lg bg-[#0d223f] border border-[#1d3a63] text-xs"
                    >
                      <div className="font-bold text-white">{hub.name}</div>
                      <div className="text-[#84b6ff] mt-0.5">{hub.role}</div>
                      <div className="text-[#c3cee0] mt-1">{hub.cutoff}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
