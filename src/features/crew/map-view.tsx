import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { resolveMedia, useCrew } from './context';

const pinIcons = {
  circuit: '↻', rasso: '⚑', event: '▦', fuel: '⛽', charging: 'ϟ', parking: 'P', photo: '📷', other: '📍',
};

type Marker = { lat: number; lng: number; label: string; live?: boolean; current?: boolean; accuracy?: number; showName?: boolean; url?: string; color?: string; category?: string; badge?: string | undefined; photo?: string | undefined; circuitId?: string; onRemove?: (() => void) | undefined };

function circuitPopup(title: string, circuitId: string) {
  const popup = document.createElement('div');
  popup.className = 'map-circuit-popup';
  const name = document.createElement('strong');
  name.textContent = title;
  popup.append(name);
  const id = encodeURIComponent(circuitId);
  for (const [label, href] of [['Faire la boucle', '/parcours/' + id + '?start=true'], ['Aller à la boucle', '/map?circuit=' + id]] as const) {
    const link = document.createElement('a');
    link.textContent = label;
    link.href = href;
    popup.append(link);
  }
  return popup;
}

export default function MapView({ points, segments, markers, focus, focusGroup = false, follow = false, paths, initialPosition, onPoint, onCenter }: {
  points: [number, number][];
  segments?: [number, number][][];
  markers: Marker[];
  focus: number;
  focusGroup?: boolean;
  follow?: boolean;
  paths?: { segments: [number, number][][]; label: string; url?: string; dashed?: boolean }[];
  initialPosition?: { lat: number; lng: number } | undefined;
  onPoint: (lat: number, lng: number) => void;
  onCenter?: (lat: number, lng: number, zoom: number) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const { aerial } = useCrew();
  const map = useRef<L.Map>(null);
  const layer = useRef<L.LayerGroup>(null);
  const initialCenterHandled = useRef(false);
  const callback = useRef(onPoint);
  callback.current = onPoint;
  const centerCallback = useRef(onCenter);
  centerCallback.current = onCenter;
  const fittedSegments = useRef(false);
  const currentMarkers = useRef(markers);
  currentMarkers.current = markers;
  const followed = follow ? markers.find(marker => marker.current) : undefined;
  const followLat = followed?.lat;
  const followLng = followed?.lng;

  useEffect(() => {
    if (!el.current) return;
    const instance = L.map(el.current).setView([48.067, 6.862], 12);
    map.current = instance;
    layer.current = L.layerGroup().addTo(instance);
    instance.on('dragstart zoomstart', () => { initialCenterHandled.current = true; });
    instance.on('click', event => {
      initialCenterHandled.current = true;
      callback.current(event.latlng.lat, event.latlng.lng);
    });
    instance.on('moveend', () => {
      const center = instance.getCenter().wrap();
      centerCallback.current?.(center.lat, center.lng, instance.getZoom());
    });
    const resize = new ResizeObserver(() => instance.invalidateSize({ pan: false }));
    resize.observe(el.current);
    return () => { resize.disconnect(); instance.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    if (!initialPosition || initialCenterHandled.current) return;
    initialCenterHandled.current = true;
    map.current?.setView([initialPosition.lat, initialPosition.lng], 14, { animate: false });
  }, [initialPosition]);

  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    const url = aerial
      ? 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image%2Fjpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'
      : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    const tiles = L.tileLayer(url, {
      attribution: aerial ? 'Vue aérienne © IGN · © OpenStreetMap contributors' : '© OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(instance);
    if (aerial) tiles.on('tileerror', (event: L.TileErrorEvent) => {
      const image = event.tile as HTMLImageElement;
      if (image.src.includes('openstreetmap.org')) return;
      const { x, y, z } = event.coords;
      image.src = 'https://tile.openstreetmap.org/' + z + '/' + x + '/' + y + '.png';
    });
    return () => { tiles.remove(); };
  }, [aerial]);

  useEffect(() => {
    const group = layer.current;
    const instance = map.current;
    if (!group || !instance) return;
    let openPopup: L.Popup | undefined;
    group.eachLayer(item => {
      const popup = item.getPopup();
      if (popup?.isOpen()) openPopup = popup;
    });
    group.clearLayers();
    if (openPopup) {
      const autoPan = openPopup.options.autoPan;
      openPopup.options.autoPan = false;
      openPopup.openOn(instance);
      openPopup.options.autoPan = autoPan;
    }
    const styles = getComputedStyle(document.documentElement);
    const color = styles.getPropertyValue('--primary').trim();
    for (const marker of markers) {
      if (!Number.isFinite(marker.lat) || !Number.isFinite(marker.lng)) continue;
      const label = marker.url ? document.createElement('a') : document.createElement('span');
      if (label instanceof HTMLAnchorElement && marker.url && (marker.url.startsWith('/rasso?') || marker.url.startsWith('/medias?post=') || /^\/parcours\/[a-zA-Z0-9-]+$/.test(marker.url))) label.href = marker.url;
      label.textContent = marker.label;
      if (marker.current) {
        const center: L.LatLngTuple = [marker.lat, marker.lng];
        if (marker.accuracy) L.circle(center, { radius: Math.min(150, marker.accuracy), color: '#22c55e', weight: 1, fillOpacity: 0.16 }).addTo(group);
        L.circleMarker(center, { radius: 8, color: 'white', fillColor: '#16a34a', fillOpacity: 1, weight: 3 }).bindPopup(label).addTo(group);
        continue;
      }
      if (!marker.live) {
        const popup = marker.circuitId ? circuitPopup(marker.label, marker.circuitId) : document.createElement('div');
        if (!marker.circuitId) popup.append(label);
        if (marker.onRemove) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'map-pin-remove';
          button.textContent = 'Supprimer le repère';
          button.addEventListener('click', marker.onRemove);
          popup.append(button);
        }
        const icon = document.createElement('span');
        icon.className = 'map-pin-icon';
        icon.style.backgroundColor = marker.color ?? color;
        const category = marker.category as keyof typeof pinIcons;
        icon.textContent = marker.badge ?? (Object.hasOwn(pinIcons, category) ? pinIcons[category] : pinIcons.other);
        const pin = L.marker([marker.lat, marker.lng], {
          title: marker.label,
          alt: marker.label,
          icon: L.divIcon({ className: 'map-pin', html: icon, iconSize: [28, 34], iconAnchor: [14, 34], popupAnchor: [0, -32] }),
        }).bindPopup(popup).addTo(group);
        if (marker.photo) {
          const path = marker.photo;
          pin.once('popupopen', () => {
            void resolveMedia(path).then(url => {
              if (!/^(https:|blob:)/.test(url)) return;
              const photo = document.createElement('img');
              photo.src = url;
              photo.alt = marker.label;
              photo.className = 'map-pin-photo';
              popup.append(photo);
              pin.getPopup()?.update();
            }).catch(() => {});
          });
        }
        continue;
      }
      const options = { radius: 7, color: 'white', fillColor: '#2563eb', fillOpacity: 1, weight: 2 };
      const dot = L.circleMarker([marker.lat, marker.lng], options).bindPopup(label).addTo(group);
      if (marker.showName) dot.bindTooltip(label.cloneNode(true) as HTMLElement, { direction: 'top', offset: [0, -8], permanent: true });
    }
    for (const path of paths ?? []) {
      const label = path.url && /^\/parcours\/[a-zA-Z0-9-]+$/.test(path.url) ? document.createElement('a') : document.createElement('span');
      if (label instanceof HTMLAnchorElement && path.url) label.href = path.url;
      label.textContent = path.label;
      const circuitId = path.url?.match(/^\/parcours\/([a-zA-Z0-9-]+)$/)?.[1];
      L.polyline(path.segments, { color: '#2563eb', ...(path.dashed ? { weight: 2, dashArray: '3 6' } : { weight: 4 }) }).bindPopup(circuitId ? circuitPopup(path.label, circuitId) : label).addTo(group);
    }
    if (segments?.length) L.polyline(segments, { color, weight: 4 }).addTo(group);
    else if (points.length > 1) L.polyline(points, { color, weight: 4 }).addTo(group);
  }, [points, segments, markers, paths]);

  useEffect(() => {
    if (focusGroup || follow || (segments && fittedSegments.current)) return;
    const positions = segments?.flat() ?? points;
    if (!positions.length) { fittedSegments.current = false; return; }
    if (segments) fittedSegments.current = true;
    map.current?.fitBounds(L.latLngBounds(positions), { padding: [30, 30], maxZoom: 16 });
  }, [points, segments, follow, focusGroup]);

  useEffect(() => {
    if (followLat === undefined || followLng === undefined) return;
    map.current?.panTo([followLat, followLng], { animate: false });
  }, [followLat, followLng]);

  useEffect(() => {
    if (!focus) return;
    const list = currentMarkers.current.filter(marker => marker.live && Number.isFinite(marker.lat) && Number.isFinite(marker.lng));
    const current = list.find(marker => marker.current);
    const group = current && !focusGroup ? [current] : list;
    if (group.length) map.current?.fitBounds(L.latLngBounds(group.map(marker => [marker.lat, marker.lng])), { padding: [50, 50], maxZoom: 14 });
  }, [focus, focusGroup]);

  return <div ref={el} className="map-canvas" aria-label="Carte interactive des sorties" />;
}
