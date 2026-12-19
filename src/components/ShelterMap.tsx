import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export interface MapShelterPin {
  shelterId: string;
  name: string;
  neighborhood: string;
  address: string;
  lat: number;
  lng: number;
  distanceKm: number;
  availableStock: number;
  requiredStock: number;
  shortage: number;
  urgency: string;
  publicVisibility: boolean;
  temperatureC?: number;
  weatherCondition?: string;
}

export interface MapCollectionPin {
  collectionPointId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

interface ShelterMapProps {
  shelters: MapShelterPin[];
  collectionPoints?: MapCollectionPin[];
  origin?: { lat: number; lng: number; label?: string; state?: string; pinCode?: string } | null;
  heightClass?: string;
  onSelectShelter?: (shelterId: string) => void;
}

function createPinIcon(color: string, borderColor: string, label: string, isSquare = false) {
  return L.divIcon({
    className: 'reliefroute-map-pin',
    html: `<div style="width:28px;height:28px;background:${color};border:2px solid ${borderColor};border-radius:${
      isSquare ? '6px' : '9999px'
    };color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(15,23,42,0.35);font-family:'IBM Plex Mono',monospace;">${label}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -16],
  });
}

export function ShelterMap({
  shelters,
  collectionPoints = [],
  origin,
  heightClass = 'h-[420px]',
  onSelectShelter,
}: ShelterMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [22.5937, 78.9629],
      zoom: 5,
      scrollWheelZoom: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);

    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    const bounds: L.LatLngTuple[] = [];

    if (origin) {
      const originMarker = L.marker([origin.lat, origin.lng], {
        icon: createPinIcon('#0F172A', '#38BDF8', 'PIN'),
      });
      const pinTitle = origin.pinCode ? `PIN ${origin.pinCode}` : 'Search Reference Location';
      const pinDetail = origin.label
        ? `${origin.label}${origin.state ? `, ${origin.state}` : ''}`
        : 'India Dispatch Search Origin';
      originMarker.bindPopup(
        `<div style="min-width:170px;font-family:'DM Sans',sans-serif;">
          <div style="font-weight:700;color:#0F172A;">${pinTitle}</div>
          <div style="font-size:12px;color:#475569;margin-top:2px;">${pinDetail}</div>
        </div>`
      );
      originMarker.addTo(layer);
      bounds.push([origin.lat, origin.lng]);
    }

    for (const cp of collectionPoints) {
      const marker = L.marker([cp.lat, cp.lng], {
        icon: createPinIcon('#0D9488', '#FFFFFF', 'CP', true),
      });
      marker.bindPopup(
        `<div style="min-width:190px;font-family:'DM Sans',sans-serif;">
          <div style="font-weight:700;color:#0F172A;margin-bottom:2px;">${cp.name}</div>
          <div style="font-size:12px;color:#475569;">Collection Hub · ${cp.address}</div>
        </div>`
      );
      marker.addTo(layer);
      bounds.push([cp.lat, cp.lng]);
    }

    for (const s of shelters) {
      const isUrgent = s.urgency === 'Critical' || s.urgency === 'High';
      const fill = isUrgent ? '#C2410C' : '#0F172A';
      const border = '#FFFFFF';
      const marker = L.marker([s.lat, s.lng], {
        icon: createPinIcon(fill, border, 'S'),
      });

      const weatherLine =
        s.temperatureC !== undefined
          ? `<div style="font-size:12px;color:#334155;margin-top:4px;">Weather: <strong>${s.temperatureC}°C</strong> (${s.weatherCondition || 'Cold'})</div>`
          : '';

      const privacyNote = !s.publicVisibility
        ? `<div style="font-size:11px;color:#64748B;margin-top:4px;">Approximate zone shown for shelter privacy</div>`
        : '';

      marker.bindPopup(
        `<div style="min-width:210px;font-family:'DM Sans',sans-serif;">
          <div style="font-weight:700;color:#0F172A;font-size:13px;">${s.name}</div>
          <div style="font-size:12px;color:#475569;margin-bottom:6px;">${s.address} · ${s.distanceKm} km</div>
          <div style="font-size:12px;color:#0F172A;">
            Stock: <strong>${s.availableStock}</strong> / ${s.requiredStock} · Shortage: <strong style="color:#C2410C;">${s.shortage}</strong>
          </div>
          <div style="font-size:12px;color:#334155;margin-top:2px;">Urgency: <strong>${s.urgency}</strong></div>
          ${weatherLine}
          ${privacyNote}
        </div>`
      );

      if (onSelectShelter) {
        marker.on('click', () => onSelectShelter(s.shelterId));
      }

      marker.addTo(layer);
      bounds.push([s.lat, s.lng]);
    }

    if (shelters.length === 0 && origin) {
      map.setView([origin.lat, origin.lng], 11);
    } else if (bounds.length > 0) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 11 });
    }
  }, [shelters, collectionPoints, origin, onSelectShelter]);

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
      <div ref={containerRef} className={`w-full ${heightClass}`} />
      <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-full bg-[#C2410C]" /> Critical / High Need Shelter
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-full bg-[#0F172A]" /> Moderate Need Shelter
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded bg-[#0D9488]" /> Collection Point
        </span>
      </div>
    </div>
  );
}
