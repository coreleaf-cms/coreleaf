// The part of Leaflet 1.9.4 the island uses, typed by hand: its own package
// ships no types, and @types/leaflet would be a dependency for six calls.
declare module "leaflet/dist/leaflet-src.esm.js" {
  export type LatLng = readonly [number, number];

  export interface LeafletMap {
    setView(center: LatLng, zoom: number): LeafletMap;
    remove(): LeafletMap;
  }

  export interface Layer {
    addTo(map: LeafletMap): Layer;
  }

  export interface DivIcon {
    readonly options: object;
  }

  export function map(
    element: HTMLElement,
    options: {
      attributionControl: boolean;
      scrollWheelZoom: boolean;
      zoomControl: boolean;
    },
  ): LeafletMap;

  export function tileLayer(
    template: string,
    options: { maxZoom: number; crossOrigin?: boolean | string },
  ): Layer;

  export function marker(
    at: LatLng,
    options: { icon: DivIcon; keyboard: boolean; title: string; alt: string },
  ): Layer;

  export function divIcon(options: {
    className: string;
    html: string;
    iconSize: LatLng;
    iconAnchor: LatLng;
  }): DivIcon;
}
