import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

interface AddressPinPickerProps {
  lat: number | null;
  lng: number | null;
  onChange: (lat: number, lng: number) => void;
}

const CBE_CENTER: [number, number] = [11.0168, 76.9558];

export function AddressPinPicker({ lat, lng, onChange }: AddressPinPickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const initial: [number, number] =
      lat != null && lng != null ? [lat, lng] : CBE_CENTER;

    const map = L.map(el, { zoomControl: true }).setView(initial, 13);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);

    const marker = L.circleMarker(initial, {
      radius: 9,
      color: "#065f46",
      fillColor: "#10b981",
      fillOpacity: 0.9,
      weight: 3,
    }).addTo(map);

    map.on("click", (e: L.LeafletMouseEvent) => {
      const nextLat = Number(e.latlng.lat.toFixed(6));
      const nextLng = Number(e.latlng.lng.toFixed(6));
      marker.setLatLng([nextLat, nextLng]);
      onChange(nextLat, nextLng);
    });

    mapRef.current = map;
    markerRef.current = marker;

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (lat != null && lng != null && markerRef.current && mapRef.current) {
      markerRef.current.setLatLng([lat, lng]);
    }
  }, [lat, lng]);

  return (
    <div className="space-y-1.5">
      <div
        ref={containerRef}
        className="h-44 w-full rounded-xl border border-line overflow-hidden z-0"
      />
      <p className="text-[11px] text-muted">
        Tap on the map to pin your exact delivery location
        {lat != null && lng != null ? ` (${lat.toFixed(4)}, ${lng.toFixed(4)})` : ""}.
      </p>
    </div>
  );
}
