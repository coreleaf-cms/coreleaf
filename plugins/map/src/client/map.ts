// The map block's island (ADR 0029): built by Vite into dist/client/map.js,
// with Leaflet in it. The browser loads it only when the map comes near the
// screen (`load: "visible"`). Leaflet's own attribution control is off: it
// writes HTML, and the provider's attribution is a setting; the view shows it
// as text instead.
import { divIcon, map, marker, tileLayer } from "leaflet/dist/leaflet-src.esm.js";
import { type ComponentChild, h } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { type MapProps, MapView } from "../view.ts";

export default function MapIsland(props: MapProps): ComponentChild {
  const canvas = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (element === null || props.tiles === null) return;
    const view = map(element, {
      attributionControl: false,
      // A page scrolls past a map: zooming takes its buttons or a pinch.
      scrollWheelZoom: false,
      zoomControl: true,
    }).setView([props.lat, props.lng], props.zoom);
    tileLayer(props.tiles, { maxZoom: 19 }).addTo(view);
    marker([props.lat, props.lng], {
      icon: divIcon({
        className: "map-block-marker",
        html: "",
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      }),
      keyboard: false,
      title: props.place,
      alt: props.place,
    }).addTo(view);
    return () => {
      view.remove();
    };
  }, [props.tiles, props.lat, props.lng, props.zoom, props.place]);
  return h(MapView, { ...props, canvas });
}
