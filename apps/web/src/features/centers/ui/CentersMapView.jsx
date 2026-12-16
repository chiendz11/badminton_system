import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  buildDirectionsUrl,
  formatDistanceKm,
  getStartingPrice,
} from "../utils/geo.js";

const DEFAULT_HANOI_CENTER = [21.0285, 105.8542];

function formatPriceBadge(price) {
  if (!Number.isFinite(price)) return null;
  return `Từ ${new Intl.NumberFormat("vi-VN").format(price)}đ/h`;
}

function createPinIcon(isSelected) {
  return L.divIcon({
    className: "badminton-map-pin-wrapper",
    html: `<div style="width:28px;height:28px;border-radius:9999px;border:3px solid #ffffff;background:${
      isSelected ? "#d97706" : "#0c8040"
    };box-shadow:0 3px 10px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px;font-weight:700;">★</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

function createUserLocationIcon() {
  return L.divIcon({
    className: "badminton-user-pin-wrapper",
    html: `<div style="width:18px;height:18px;border-radius:9999px;border:3px solid #ffffff;background:#2563eb;box-shadow:0 0 0 6px rgba(37,99,235,0.22);"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

function buildPopupElement(center, { onBookCenter, onOpenDetails }) {
  const root = document.createElement("div");
  root.style.minWidth = "210px";
  root.style.fontFamily = "inherit";

  const title = document.createElement("div");
  title.style.fontWeight = "700";
  title.style.fontSize = "14px";
  title.style.color = "#0f172a";
  title.style.marginBottom = "4px";
  title.textContent = center.name || "Cụm sân cầu lông";
  root.appendChild(title);

  const address = document.createElement("div");
  address.style.fontSize = "12px";
  address.style.color = "#475569";
  address.style.marginBottom = "6px";
  address.textContent = center.address || "";
  root.appendChild(address);

  const meta = document.createElement("div");
  meta.style.display = "flex";
  meta.style.flexWrap = "wrap";
  meta.style.gap = "6px";
  meta.style.marginBottom = "10px";
  meta.style.fontSize = "11px";

  const distanceText = formatDistanceKm(center.distanceKm);
  if (distanceText) {
    const distBadge = document.createElement("span");
    distBadge.style.background = "#eff6ff";
    distBadge.style.color = "#1d4ed8";
    distBadge.style.padding = "2px 7px";
    distBadge.style.borderRadius = "999px";
    distBadge.style.fontWeight = "600";
    distBadge.textContent = `Cách ${distanceText}`;
    meta.appendChild(distBadge);
  }

  const priceText = formatPriceBadge(getStartingPrice(center));
  if (priceText) {
    const priceBadge = document.createElement("span");
    priceBadge.style.background = "#ecfdf5";
    priceBadge.style.color = "#047857";
    priceBadge.style.padding = "2px 7px";
    priceBadge.style.borderRadius = "999px";
    priceBadge.style.fontWeight = "600";
    priceBadge.textContent = priceText;
    meta.appendChild(priceBadge);
  }

  if (meta.childNodes.length > 0) {
    root.appendChild(meta);
  }

  const actions = document.createElement("div");
  actions.style.display = "flex";
  actions.style.flexWrap = "wrap";
  actions.style.gap = "6px";

  const bookBtn = document.createElement("button");
  bookBtn.type = "button";
  bookBtn.textContent = "Đặt sân";
  bookBtn.style.background = "#0c8040";
  bookBtn.style.color = "#ffffff";
  bookBtn.style.border = "none";
  bookBtn.style.borderRadius = "6px";
  bookBtn.style.padding = "5px 10px";
  bookBtn.style.fontSize = "12px";
  bookBtn.style.fontWeight = "600";
  bookBtn.style.cursor = "pointer";
  bookBtn.addEventListener("click", () => onBookCenter?.(center._id || center.centerId));
  actions.appendChild(bookBtn);

  const detailBtn = document.createElement("button");
  detailBtn.type = "button";
  detailBtn.textContent = "Chi tiết";
  detailBtn.style.background = "#f1f5f9";
  detailBtn.style.color = "#0f172a";
  detailBtn.style.border = "1px solid #cbd5e1";
  detailBtn.style.borderRadius = "6px";
  detailBtn.style.padding = "5px 9px";
  detailBtn.style.fontSize = "12px";
  detailBtn.style.fontWeight = "600";
  detailBtn.style.cursor = "pointer";
  detailBtn.addEventListener("click", () => onOpenDetails?.(center));
  actions.appendChild(detailBtn);

  const dirLink = document.createElement("a");
  dirLink.href = buildDirectionsUrl(center);
  dirLink.target = "_blank";
  dirLink.rel = "noopener noreferrer";
  dirLink.textContent = "Chỉ đường";
  dirLink.style.background = "#ffffff";
  dirLink.style.color = "#0369a1";
  dirLink.style.border = "1px solid #bae6fd";
  dirLink.style.borderRadius = "6px";
  dirLink.style.padding = "5px 9px";
  dirLink.style.fontSize = "12px";
  dirLink.style.fontWeight = "600";
  dirLink.style.textDecoration = "none";
  actions.appendChild(dirLink);

  root.appendChild(actions);
  return root;
}

export default function CentersMapView({
  centers = [],
  userLocation = null,
  selectedCenterId = null,
  onSelectCenter,
  onOpenDetails,
  onBookCenter,
  heightClass = "h-[460px] lg:h-[640px]",
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerGroupRef = useRef(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    try {
      const map = L.map(el, {
        center: DEFAULT_HANOI_CENTER,
        zoom: 12,
        scrollWheelZoom: true,
      });
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 19,
      }).addTo(map);

      const group = L.layerGroup().addTo(map);
      mapRef.current = map;
      layerGroupRef.current = group;

      // Ensure tiles size correctly when container mounts inside grid/tabs
      setTimeout(() => {
        try {
          map.invalidateSize();
        } catch {
          // Ignore resize errors during unmount/test teardown
        }
      }, 60);
    } catch {
      // Fail gracefully in headless test environments lacking layout/canvas
    }

    return () => {
      try {
        mapRef.current?.remove();
      } catch {
        // Ignore teardown errors in jsdom
      }
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    try {
      group.clearLayers();
      const boundsPoints = [];

      const validCenters = centers.filter(
        (c) => Number.isFinite(Number(c.latitude)) && Number.isFinite(Number(c.longitude)),
      );

      for (const center of validCenters) {
        const lat = Number(center.latitude);
        const lng = Number(center.longitude);
        const cid = center._id || center.centerId;
        const marker = L.marker([lat, lng], {
          icon: createPinIcon(cid === selectedCenterId),
        });

        marker.on("click", () => {
          onSelectCenter?.(cid);
        });
        marker.bindPopup(() =>
          buildPopupElement(center, { onBookCenter, onOpenDetails }),
        );
        marker.addTo(group);
        boundsPoints.push([lat, lng]);
      }

      if (
        userLocation &&
        Number.isFinite(Number(userLocation.lat)) &&
        Number.isFinite(Number(userLocation.lng))
      ) {
        const uLat = Number(userLocation.lat);
        const uLng = Number(userLocation.lng);
        const userMarker = L.marker([uLat, uLng], {
          icon: createUserLocationIcon(),
        }).bindPopup("Vị trí hiện tại của bạn");
        userMarker.addTo(group);
        boundsPoints.push([uLat, uLng]);
      }

      if (boundsPoints.length === 1) {
        map.setView(boundsPoints[0], 14);
      } else if (boundsPoints.length > 1) {
        map.fitBounds(boundsPoints, { padding: [36, 36], maxZoom: 14 });
      } else {
        map.setView(DEFAULT_HANOI_CENTER, 12);
      }
      map.invalidateSize();
    } catch {
      // Fail open on headless DOM
    }
  }, [centers, userLocation, selectedCenterId, onSelectCenter, onOpenDetails, onBookCenter]);

  const mappedCount = centers.filter(
    (c) => Number.isFinite(Number(c.latitude)) && Number.isFinite(Number(c.longitude)),
  ).length;

  return (
    <div
      data-testid="centers-map-view"
      className={`relative z-0 isolate overflow-hidden rounded-2xl border border-emerald-200 bg-slate-100 shadow-sm ${heightClass}`}
    >
      <div
        ref={containerRef}
        className="h-full w-full"
        aria-label="Bản đồ các cụm sân cầu lông"
      />
      <div className="pointer-events-none absolute bottom-3 left-3 z-[450] rounded-lg bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-700 shadow border border-slate-200">
        {mappedCount > 0
          ? `Đang hiển thị ${mappedCount} cụm sân trên bản đồ`
          : "Chưa có cụm sân có tọa độ GPS phù hợp bộ lọc"}
      </div>
    </div>
  );
}
