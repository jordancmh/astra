import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  InjectionToken,
  NgZone,
  OnDestroy,
  ViewChild,
  ViewEncapsulation,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import mapboxgl from 'mapbox-gl';
import { animate } from 'motion';
import { environment } from '../../../environments/environment';
import {
  DISRUPTION_TYPES,
  MAP_PAINT_COLORS,
  SEVERITY_LABELS,
} from '../../core/constants/display.constants';
import { NetworkAnomaly } from '../../core/models/anomaly.model';
import { FleetRoute, FleetVehicle, VehicleStatus } from '../../core/models/fleet.model';
import { AnomalyService } from '../../core/services/anomaly.service';
import { FleetTelemetryService } from '../../core/services/fleet-telemetry.service';

/**
 * Provides the Mapbox public token at runtime so tests can override it
 * without modifying `environment.ts`.
 */
export const MAPBOX_TOKEN_RESOLVER = new InjectionToken<() => string>('MAPBOX_TOKEN_RESOLVER', {
  providedIn: 'root',
  factory: () => () => environment.mapboxToken,
});

/** Approximate centre of Klang Valley (Kuala Lumpur), [lng, lat]. */
const KL_CENTER: [number, number] = [101.6839, 3.139];

/** Slightly wider camera pan bounds so padded views can centre boundary trucks cleanly. */
const MAP_MAX_BOUNDS: mapboxgl.LngLatBoundsLike = [
  [101.3, 2.8],
  [102.0, 3.4],
];

const GLIDE_MAX_DISTANCE_DEG = 0.03;
const GLIDE_DURATION_SECONDS = 1.9;
const RIPPLE_FALLBACK_CLEANUP_MS = 1300;
const METRES_PER_DEG_LAT = 110574;
const METRES_PER_DEG_LNG = 111157;
const DRAFT_CIRCLE_SEGMENTS = 48;

interface DisplayedTruckPose {
  lng: number;
  lat: number;
  bearing: number;
}

interface TruckGlideSegment {
  vehicle: FleetVehicle;
  fromLng: number;
  fromLat: number;
  fromBearing: number;
  toLng: number;
  toLat: number;
  toBearing: number;
  bearingDelta: number;
}

interface DraftDisruptionArea {
  longitude: number;
  latitude: number;
  radiusMeters: number;
}

const VALID_VEHICLE_STATUSES = new Set<VehicleStatus>([
  'NOMINAL',
  'INTERSECTED',
  'DISRUPTED',
  'REROUTING',
  'IDLE',
]);

@Component({
  selector: 'app-map-view',
  standalone: true,
  templateUrl: './map-view.component.html',
  styleUrl: './map-view.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  host: {
    class: 'map-view',
  },
})
export class MapViewComponent implements AfterViewInit, OnDestroy {
  @ViewChild('mapContainer', { static: true })
  private mapContainerRef!: ElementRef<HTMLDivElement>;

  readonly anomalyService = inject(AnomalyService);
  readonly fleetService = inject(FleetTelemetryService);
  private readonly ngZone = inject(NgZone);
  private readonly resolveToken = inject(MAPBOX_TOKEN_RESOLVER);

  readonly mapProblem = signal<'token' | 'network' | null>(null);

  private map: mapboxgl.Map | null = null;
  private mapLoaded = false;
  private currentPopup: mapboxgl.Popup | null = null;
  private currentPopupAnomalyId: string | null = null;

  private knownAnomalyIds = new Set<string>();
  private initialAnomaliesBaselineReady = false;
  private readonly activeRippleMarkers = new Map<
    mapboxgl.Marker,
    ReturnType<typeof setTimeout>
  >();

  private readonly displayedVehicles = new Map<string, DisplayedTruckPose>();
  private activeGlideAnimation: { stop: () => void } | null = null;

  private readonly handleResize = (): void => {
    if (this.mapLoaded && this.map) {
      this.map.setPadding?.(this.getMapPadding());
    }
  };

  constructor() {
    // Reactively update active disruption polygons, hazard signs, and ripple new additions
    effect(() => {
      const anomalies = this.anomalyService.activeAnomalies();
      if (!this.initialAnomaliesBaselineReady) {
        for (const anomaly of anomalies) {
          this.knownAnomalyIds.add(anomaly.id);
        }
      }
      if (this.mapLoaded) {
        this.syncAnomalies(anomalies, this.initialAnomaliesBaselineReady);
      }
    });

    // Reactively draw the dashed preview ring while the disruption form is open
    effect(() => {
      const draft = this.anomalyService.draftDisruption?.() ?? null;
      if (this.mapLoaded) {
        this.updateDraftDisruption(draft);
      }
    });

    // Reactively update map canvas cursor based on click-picker state
    effect(() => {
      const isDropping = this.anomalyService.isDroppingOnMap();
      if (this.mapLoaded && this.map) {
        const canvas = this.map.getCanvas?.();
        if (canvas) {
          canvas.style.cursor = isDropping ? 'crosshair' : '';
        }
      }
    });

    // Reactively update active routes joined with assigned vehicle statuses & selection dimming
    effect(() => {
      const routes = this.fleetService.routes();
      const vehicles = this.fleetService.vehicles();
      const selectedId = this.fleetService.selectedVehicleId();
      if (this.mapLoaded) {
        this.updateFleetRoutes(routes, vehicles, selectedId);
      }
    });

    // Reactively glide trucks smoothly between polled updates
    effect(() => {
      const vehicles = this.fleetService.vehicles();
      if (this.mapLoaded) {
        this.updateFleetVehicles(vehicles);
      }
    });

    // Fly to the selected truck once; untracked() prevents polling from pulling the camera back
    effect(() => {
      const selectedId = this.fleetService.selectedVehicleId();
      if (!this.mapLoaded || !selectedId || !this.map) {
        return;
      }
      const vehicles = untracked(() => this.fleetService.vehicles());
      this.focusVehicleOnCamera(selectedId, vehicles);
    });
  }

  ngAfterViewInit(): void {
    // Seed initial baseline before fetching so pre-existing disruptions never trigger ripples
    for (const anomaly of this.anomalyService.activeAnomalies()) {
      this.knownAnomalyIds.add(anomaly.id);
    }

    // Always fetch active disruptions even when the map token is missing or Mapbox fails
    this.anomalyService.fetchActiveAnomalies().subscribe({
      next: (list) => {
        for (const anomaly of list ?? []) {
          this.knownAnomalyIds.add(anomaly.id);
        }
        this.initialAnomaliesBaselineReady = true;
      },
      error: () => {
        this.initialAnomaliesBaselineReady = true;
      },
    });

    const token = this.resolveToken();
    if (!this.isValidMapboxToken(token)) {
      this.mapProblem.set('token');
      return;
    }

    this.ngZone.runOutsideAngular(() => {
      let map: mapboxgl.Map;
      try {
        mapboxgl.accessToken = token.trim();
        const isNarrowViewport =
          typeof window !== 'undefined' && window.innerWidth < 900;

        map = new mapboxgl.Map({
          container: this.mapContainerRef.nativeElement,
          style: 'mapbox://styles/mapbox/light-v11',
          center: KL_CENTER,
          zoom: isNarrowViewport ? 10.4 : 11,
          maxBounds: MAP_MAX_BOUNDS,
          attributionControl: false,
        });
      } catch {
        this.ngZone.run(() => this.mapProblem.set('network'));
        return;
      }

      this.map = map;

      map.addControl(
        new mapboxgl.NavigationControl({ showCompass: false }),
        'top-left'
      );
      map.addControl(
        new mapboxgl.AttributionControl({ compact: true }),
        'top-left'
      );
      map.addControl(
        new mapboxgl.ScaleControl({ maxWidth: 120, unit: 'metric' }),
        'top-left'
      );

      if (typeof window !== 'undefined') {
        window.addEventListener('resize', this.handleResize);
      }

      map.on('error', () => {
        if (!this.mapLoaded) {
          this.ngZone.run(() => this.mapProblem.set('network'));
        }
      });

      map.on('load', () => {
        this.mapLoaded = true;
        this.ngZone.run(() => this.mapProblem.set(null));
        map.setPadding?.(this.getMapPadding());

        this.loadMapIcons();
        this.setupMapSourcesAndLayers();
        this.setupMapInteractions();

        this.syncAnomalies(this.anomalyService.activeAnomalies(), false);
        this.updateDraftDisruption(this.anomalyService.draftDisruption?.() ?? null);
        this.updateFleetRoutes(
          this.fleetService.routes(),
          this.fleetService.vehicles(),
          this.fleetService.selectedVehicleId()
        );
        this.updateFleetVehicles(this.fleetService.vehicles());

        const canvas = map.getCanvas?.();
        if (canvas && this.anomalyService.isDroppingOnMap()) {
          canvas.style.cursor = 'crosshair';
        }

        const selectedId = this.fleetService.selectedVehicleId();
        if (selectedId) {
          this.focusVehicleOnCamera(selectedId, this.fleetService.vehicles());
        }

        this.ngZone.run(() => {
          this.fleetService.fetchFleetState().subscribe();
        });
      });
    });
  }

  private isValidMapboxToken(token: string | null | undefined): boolean {
    if (typeof token !== 'string') {
      return false;
    }
    const trimmed = token.trim();
    if (trimmed.length === 0) {
      return false;
    }
    if (trimmed.includes('YOUR_MAPBOX') || trimmed.includes('YOUR_TOKEN')) {
      return false;
    }
    return trimmed.startsWith('pk.');
  }

  private getMapPadding(): mapboxgl.PaddingOptions {
    if (typeof window !== 'undefined' && window.innerWidth >= 900) {
      return { top: 0, right: 350, bottom: 80, left: 370 };
    }
    const height = typeof window !== 'undefined' ? window.innerHeight : 800;
    return { top: 0, right: 0, bottom: Math.round(height / 2), left: 0 };
  }

  private prefersReducedMotion(): boolean {
    return (
      typeof window !== 'undefined' &&
      !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    );
  }

  private loadMapIcons(): void {
    if (!this.map) {
      return;
    }

    this.registerCanvasIcon('truck-arrow', (ctx) => {
      ctx.fillStyle = MAP_PAINT_COLORS.white;
      ctx.beginPath();
      ctx.moveTo(32, 14);
      ctx.lineTo(45, 46);
      ctx.lineTo(32, 39.2);
      ctx.lineTo(19, 46);
      ctx.closePath();
      ctx.fill();
    });

    this.registerCanvasIcon('hazard', (ctx) => {
      ctx.translate(32, 32);
      ctx.rotate(Math.PI / 4);

      this.traceRoundedRect(ctx, -19, -19, 38, 38, 6);
      ctx.fillStyle = MAP_PAINT_COLORS.hazard;
      ctx.fill();

      this.traceRoundedRect(ctx, -16, -16, 32, 32, 4);
      ctx.strokeStyle = MAP_PAINT_COLORS.hazardInk;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.rotate(-Math.PI / 4);
      ctx.fillStyle = MAP_PAINT_COLORS.hazardInk;
      ctx.fillRect(-2.5, -11, 5, 13);
      ctx.fillRect(-2.5, 6, 5, 5);
    });
  }

  private registerCanvasIcon(
    name: string,
    draw: (ctx: CanvasRenderingContext2D) => void
  ): void {
    if (!this.map || this.map.hasImage?.(name)) {
      return;
    }

    try {
      const size = 64;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return;
      }
      draw(ctx);
      const imageData = ctx.getImageData(0, 0, size, size);
      this.map.addImage(name, imageData, { pixelRatio: 2 });
    } catch (err) {
      console.warn(`[ASTRA] Could not create map icon "${name}":`, err);
    }
  }

  private traceRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number
  ): void {
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, width, height, radius);
      return;
    }
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  private setupMapSourcesAndLayers(): void {
    if (!this.map) {
      return;
    }

    const emptyCollection: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [],
    };

    const sourceIds = [
      'anomalies-source',
      'anomalies-signs-source',
      'draft-disruption-source',
      'fleet-routes-source',
      'fleet-vehicles-source',
    ];

    for (const sourceId of sourceIds) {
      if (!this.map.getSource(sourceId)) {
        this.map.addSource(sourceId, {
          type: 'geojson',
          data: emptyCollection,
        });
      }
    }

    const statusColorExpr: mapboxgl.ExpressionSpecification = [
      'match',
      ['get', 'status'],
      'DISRUPTED',
      MAP_PAINT_COLORS.disrupted,
      'INTERSECTED',
      MAP_PAINT_COLORS.disrupted,
      'REROUTING',
      MAP_PAINT_COLORS.rerouting,
      'IDLE',
      MAP_PAINT_COLORS.idle,
      MAP_PAINT_COLORS.onRoute,
    ];

    const labelFonts = ['DIN Pro Bold', 'Arial Unicode MS Bold'];

    if (!this.map.getLayer('anomalies-fill')) {
      this.map.addLayer({
        id: 'anomalies-fill',
        type: 'fill',
        source: 'anomalies-source',
        paint: {
          'fill-color': MAP_PAINT_COLORS.hazard,
          'fill-opacity': 0.45,
        },
      });
    }

    if (!this.map.getLayer('anomalies-line')) {
      this.map.addLayer({
        id: 'anomalies-line',
        type: 'line',
        source: 'anomalies-source',
        paint: {
          'line-color': MAP_PAINT_COLORS.hazardInk,
          'line-width': 1.5,
          'line-opacity': 0.7,
        },
      });
    }

    if (!this.map.getLayer('draft-disruption-line')) {
      this.map.addLayer({
        id: 'draft-disruption-line',
        type: 'line',
        source: 'draft-disruption-source',
        paint: {
          'line-color': MAP_PAINT_COLORS.hazardInk,
          'line-width': 2,
          'line-dasharray': [2, 1.5],
        },
      });
    }

    if (!this.map.getLayer('fleet-routes-line')) {
      this.map.addLayer({
        id: 'fleet-routes-line',
        type: 'line',
        source: 'fleet-routes-source',
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': statusColorExpr,
          'line-width': ['case', ['boolean', ['get', 'dim'], false], 3, 5],
          'line-opacity': ['case', ['boolean', ['get', 'dim'], false], 0.25, 0.85],
        },
      });
    }

    if (!this.map.getLayer('fleet-vehicles-halo')) {
      this.map.addLayer({
        id: 'fleet-vehicles-halo',
        type: 'circle',
        source: 'fleet-vehicles-source',
        paint: {
          'circle-radius': 20,
          'circle-color': statusColorExpr,
          'circle-opacity': 0.2,
        },
      });
    }

    if (!this.map.getLayer('fleet-vehicles-circle')) {
      this.map.addLayer({
        id: 'fleet-vehicles-circle',
        type: 'circle',
        source: 'fleet-vehicles-source',
        paint: {
          'circle-radius': 13,
          'circle-color': statusColorExpr,
          'circle-stroke-width': 2,
          'circle-stroke-color': MAP_PAINT_COLORS.white,
        },
      });
    }

    if (!this.map.getLayer('fleet-vehicles-arrows')) {
      this.map.addLayer({
        id: 'fleet-vehicles-arrows',
        type: 'symbol',
        source: 'fleet-vehicles-source',
        layout: {
          'icon-image': 'truck-arrow',
          'icon-rotate': ['get', 'bearing'],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
    }

    if (!this.map.getLayer('anomalies-signs')) {
      this.map.addLayer({
        id: 'anomalies-signs',
        type: 'symbol',
        source: 'anomalies-signs-source',
        layout: {
          'text-font': labelFonts,
          'icon-image': 'hazard',
          'icon-allow-overlap': true,
          'text-field': ['get', 'label'],
          'text-size': 13,
          'text-offset': [0, 1.6],
          'text-anchor': 'top',
          'text-optional': true,
        },
        paint: {
          'text-color': MAP_PAINT_COLORS.hazardInk,
          'text-halo-color': MAP_PAINT_COLORS.white,
          'text-halo-width': 1.5,
        },
      });
    }

    if (!this.map.getLayer('fleet-vehicles-label')) {
      this.map.addLayer({
        id: 'fleet-vehicles-label',
        type: 'symbol',
        source: 'fleet-vehicles-source',
        layout: {
          'text-font': labelFonts,
          'text-field': ['get', 'id'],
          'text-size': 13,
          'text-offset': [0, 1.3],
          'text-anchor': 'top',
          'text-allow-overlap': true,
        },
        paint: {
          'text-color': MAP_PAINT_COLORS.ink,
          'text-halo-color': MAP_PAINT_COLORS.white,
          'text-halo-width': 1.5,
        },
      });
    }
  }

  private setupMapInteractions(): void {
    if (!this.map) {
      return;
    }

    this.map.on('click', (e: mapboxgl.MapMouseEvent) => {
      if (this.anomalyService.isDroppingOnMap()) {
        const lng = Number(e.lngLat.lng.toFixed(4));
        const lat = Number(e.lngLat.lat.toFixed(4));
        this.ngZone.run(() => {
          this.anomalyService.setSelectedCoordinates([lng, lat]);
          this.anomalyService.setDroppingOnMap(false);
        });
        return;
      }

      const truckFeature = this.queryLayersSafe(e.point, [
        'fleet-vehicles-circle',
        'fleet-vehicles-arrows',
      ])[0];
      const truckId = truckFeature?.properties?.['id'];
      if (typeof truckId === 'string' && truckId.length > 0) {
        this.ngZone.run(() => this.fleetService.selectVehicle(truckId));
        return;
      }

      const anomalyFeature = this.queryLayersSafe(e.point, [
        'anomalies-fill',
        'anomalies-signs',
      ])[0];
      const anomalyId = anomalyFeature?.properties?.['id'];
      if (typeof anomalyId === 'string' && anomalyId.length > 0) {
        const anomaly = this.anomalyService
          .activeAnomalies()
          .find((item) => item.id === anomalyId);
        if (anomaly) {
          this.openDisruptionPopup(anomaly);
        }
      }
    });

    const interactiveLayers = ['fleet-vehicles-circle', 'anomalies-fill', 'anomalies-signs'];
    for (const layerId of interactiveLayers) {
      this.map.on('mouseenter', layerId, () => {
        const canvas = this.map?.getCanvas?.();
        if (canvas) {
          canvas.style.cursor = this.anomalyService.isDroppingOnMap() ? 'crosshair' : 'pointer';
        }
      });

      this.map.on('mouseleave', layerId, () => {
        const canvas = this.map?.getCanvas?.();
        if (canvas) {
          canvas.style.cursor = this.anomalyService.isDroppingOnMap() ? 'crosshair' : '';
        }
      });
    }
  }

  private queryLayersSafe(
    point: mapboxgl.PointLike,
    layers: string[]
  ): mapboxgl.GeoJSONFeature[] {
    if (!this.map || typeof this.map.queryRenderedFeatures !== 'function') {
      return [];
    }
    const existingLayers = layers.filter((layerId) => !!this.map?.getLayer?.(layerId));
    const queryLayers = existingLayers.length > 0 ? existingLayers : layers;
    return this.map.queryRenderedFeatures(point, { layers: queryLayers }) ?? [];
  }

  private openDisruptionPopup(anomaly: NetworkAnomaly): void {
    if (!this.map || !Array.isArray(anomaly.center) || anomaly.center.length < 2) {
      return;
    }

    this.currentPopup?.remove();

    const container = document.createElement('div');

    const title = document.createElement('strong');
    title.textContent = DISRUPTION_TYPES[anomaly.anomalyType]?.label ?? anomaly.anomalyType;
    container.appendChild(title);

    const list = document.createElement('dl');
    this.appendPopupRow(list, 'Severity', SEVERITY_LABELS[anomaly.severity] ?? anomaly.severity);
    this.appendPopupRow(list, 'Radius', `${anomaly.radiusMeters} m`, 'num');
    this.appendPopupRow(list, 'ID', anomaly.id, 'mono');
    container.appendChild(list);

    const clearButton = document.createElement('button');
    clearButton.type = 'button';
    clearButton.className = 'btn';
    clearButton.textContent = 'Clear disruption';
    clearButton.addEventListener('click', () => {
      this.currentPopup?.remove();
      this.currentPopup = null;
      this.currentPopupAnomalyId = null;
      this.ngZone.run(() => {
        this.anomalyService.clearAnomaly(anomaly.id).subscribe({
          next: () => {
            this.fleetService.fetchFleetState().subscribe();
          },
          error: () => undefined,
        });
      });
    });
    container.appendChild(clearButton);

    this.currentPopupAnomalyId = anomaly.id;
    this.currentPopup = new mapboxgl.Popup({ closeButton: false, maxWidth: '280px' })
      .setLngLat([anomaly.center[0], anomaly.center[1]])
      .setDOMContent(container)
      .addTo(this.map);
  }

  private appendPopupRow(
    list: HTMLDListElement,
    label: string,
    value: string,
    valueClass?: string
  ): void {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    if (valueClass) {
      dd.className = valueClass;
    }
    dd.textContent = value;
    list.appendChild(dt);
    list.appendChild(dd);
  }

  private syncAnomalies(anomalies: NetworkAnomaly[], allowRipples: boolean): void {
    if (!this.map) {
      return;
    }

    const polygonSource = this.map.getSource('anomalies-source') as
      | mapboxgl.GeoJSONSource
      | undefined;
    if (polygonSource) {
      const features: GeoJSON.Feature[] = anomalies
        .filter((a) => a.polygon?.coordinates?.length > 0)
        .map((a) => ({
          type: 'Feature',
          id: a.id,
          properties: {
            id: a.id,
            anomalyType: a.anomalyType,
            severity: a.severity,
            radiusMeters: a.radiusMeters,
            injectedAt: a.injectedAt,
          },
          geometry: {
            type: 'Polygon',
            coordinates: a.polygon.coordinates,
          },
        }));

      polygonSource.setData({ type: 'FeatureCollection', features });
    }

    const signsSource = this.map.getSource('anomalies-signs-source') as
      | mapboxgl.GeoJSONSource
      | undefined;
    if (signsSource) {
      const signFeatures: GeoJSON.Feature[] = anomalies
        .filter((a) => Array.isArray(a.center) && a.center.length >= 2)
        .map((a) => ({
          type: 'Feature',
          id: a.id,
          properties: {
            id: a.id,
            label: DISRUPTION_TYPES[a.anomalyType]?.label ?? a.anomalyType,
          },
          geometry: {
            type: 'Point',
            coordinates: [a.center[0], a.center[1]],
          },
        }));

      signsSource.setData({ type: 'FeatureCollection', features: signFeatures });
    }

    if (
      this.currentPopupAnomalyId &&
      !anomalies.some((a) => a.id === this.currentPopupAnomalyId)
    ) {
      this.currentPopup?.remove();
      this.currentPopup = null;
      this.currentPopupAnomalyId = null;
    }

    if (allowRipples) {
      for (const anomaly of anomalies) {
        if (!this.knownAnomalyIds.has(anomaly.id)) {
          this.spawnDisruptionRipple(anomaly);
        }
      }
    }

    if (this.initialAnomaliesBaselineReady) {
      this.knownAnomalyIds = new Set(anomalies.map((a) => a.id));
    }
  }

  private spawnDisruptionRipple(anomaly: NetworkAnomaly): void {
    if (
      !this.mapLoaded ||
      !this.map ||
      this.prefersReducedMotion() ||
      !Array.isArray(anomaly.center) ||
      anomaly.center.length < 2
    ) {
      return;
    }

    this.ngZone.runOutsideAngular(() => {
      if (!this.map) {
        return;
      }

      const el = document.createElement('div');
      el.className = 'ripple';
      const marker = new mapboxgl.Marker({ element: el })
        .setLngLat([anomaly.center[0], anomaly.center[1]])
        .addTo(this.map);

      let cleanedUp = false;
      const cleanup = (): void => {
        if (cleanedUp) {
          return;
        }
        cleanedUp = true;
        const timer = this.activeRippleMarkers.get(marker);
        if (timer !== undefined) {
          clearTimeout(timer);
          this.activeRippleMarkers.delete(marker);
        }
        marker.remove();
      };

      const fallbackTimer = setTimeout(cleanup, RIPPLE_FALLBACK_CLEANUP_MS);
      this.activeRippleMarkers.set(marker, fallbackTimer);
      el.addEventListener('animationend', cleanup, { once: true });
    });
  }

  private updateDraftDisruption(draft: DraftDisruptionArea | null): void {
    if (!this.map) {
      return;
    }

    const source = this.map.getSource('draft-disruption-source') as
      | mapboxgl.GeoJSONSource
      | undefined;
    if (!source) {
      return;
    }

    const isValidDraft =
      draft !== null &&
      Number.isFinite(draft.longitude) &&
      Number.isFinite(draft.latitude) &&
      draft.radiusMeters > 0 &&
      this.anomalyService.isWithinKlangValley(draft.longitude, draft.latitude);

    if (!isValidDraft) {
      source.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    source.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: this.createCirclePolygon(
            draft.longitude,
            draft.latitude,
            draft.radiusMeters
          ),
        },
      ],
    });
  }

  private createCirclePolygon(
    centerLng: number,
    centerLat: number,
    radiusMeters: number
  ): GeoJSON.Polygon {
    const ring: [number, number][] = [];
    for (let i = 0; i <= DRAFT_CIRCLE_SEGMENTS; i++) {
      const angle = (2 * Math.PI * i) / DRAFT_CIRCLE_SEGMENTS;
      ring.push([
        centerLng + (radiusMeters / METRES_PER_DEG_LNG) * Math.cos(angle),
        centerLat + (radiusMeters / METRES_PER_DEG_LAT) * Math.sin(angle),
      ]);
    }
    return {
      type: 'Polygon',
      coordinates: [ring],
    };
  }

  private updateFleetRoutes(
    routes: FleetRoute[],
    vehicles: FleetVehicle[],
    selectedVehicleId: string | null
  ): void {
    if (!this.map) {
      return;
    }

    const source = this.map.getSource('fleet-routes-source') as
      | mapboxgl.GeoJSONSource
      | undefined;
    if (!source) {
      return;
    }

    const byVehicleId = new Map<string, FleetVehicle>();
    const byRouteId = new Map<string, FleetVehicle>();
    for (const vehicle of vehicles) {
      byVehicleId.set(vehicle.id, vehicle);
      if (vehicle.routeId) {
        byRouteId.set(vehicle.routeId, vehicle);
      }
    }

    const features: GeoJSON.Feature[] = routes
      .filter((r) => r.geometry?.coordinates?.length > 0)
      .map((r) => {
        const assignedVehicle = byVehicleId.get(r.vehicleId) ?? byRouteId.get(r.id);
        const status = assignedVehicle?.status ?? this.normalizeRouteStatus(r.status);
        const resolvedVehicleId = assignedVehicle?.id ?? r.vehicleId;
        const dim = selectedVehicleId !== null && resolvedVehicleId !== selectedVehicleId;

        return {
          type: 'Feature',
          id: r.id,
          properties: {
            id: r.id,
            vehicleId: resolvedVehicleId,
            status,
            dim,
            distanceMeters: r.distanceMeters,
          },
          geometry: {
            type: 'LineString',
            coordinates: r.geometry.coordinates,
          },
        };
      });

    source.setData({ type: 'FeatureCollection', features });
  }

  private normalizeRouteStatus(routeStatus: string): VehicleStatus {
    if (routeStatus === 'OPTIMAL') {
      return 'NOMINAL';
    }
    if (VALID_VEHICLE_STATUSES.has(routeStatus as VehicleStatus)) {
      return routeStatus as VehicleStatus;
    }
    return 'NOMINAL';
  }

  private updateFleetVehicles(vehicles: FleetVehicle[]): void {
    if (!this.map) {
      return;
    }

    const source = this.map.getSource('fleet-vehicles-source') as
      | mapboxgl.GeoJSONSource
      | undefined;
    if (!source) {
      return;
    }

    this.activeGlideAnimation?.stop();
    this.activeGlideAnimation = null;

    const currentIds = new Set(vehicles.map((v) => v.id));
    for (const id of this.displayedVehicles.keys()) {
      if (!currentIds.has(id)) {
        this.displayedVehicles.delete(id);
      }
    }

    const reduceMotion = this.prefersReducedMotion();
    const segments: TruckGlideSegment[] = [];
    let shouldGlide = false;

    for (const vehicle of vehicles) {
      const prev = this.displayedVehicles.get(vehicle.id);
      const distanceDeg = prev
        ? Math.hypot(vehicle.longitude - prev.lng, vehicle.latitude - prev.lat)
        : 0;
      const canGlide =
        prev !== undefined &&
        !reduceMotion &&
        distanceDeg > 0 &&
        distanceDeg <= GLIDE_MAX_DISTANCE_DEG;

      if (canGlide && prev) {
        shouldGlide = true;
        const bearingDelta = (((vehicle.bearing - prev.bearing) % 360) + 540) % 360 - 180;
        segments.push({
          vehicle,
          fromLng: prev.lng,
          fromLat: prev.lat,
          fromBearing: prev.bearing,
          toLng: vehicle.longitude,
          toLat: vehicle.latitude,
          toBearing: vehicle.bearing,
          bearingDelta,
        });
      } else {
        segments.push({
          vehicle,
          fromLng: vehicle.longitude,
          fromLat: vehicle.latitude,
          fromBearing: vehicle.bearing,
          toLng: vehicle.longitude,
          toLat: vehicle.latitude,
          toBearing: vehicle.bearing,
          bearingDelta: 0,
        });
      }
    }

    if (!shouldGlide) {
      for (const segment of segments) {
        this.displayedVehicles.set(segment.vehicle.id, {
          lng: segment.toLng,
          lat: segment.toLat,
          bearing: segment.toBearing,
        });
      }
      source.setData(this.buildVehicleFeatureCollection(segments, 1));
      return;
    }

    source.setData(this.buildVehicleFeatureCollection(segments, 0));

    this.ngZone.runOutsideAngular(() => {
      this.activeGlideAnimation = animate(0, 1, {
        duration: GLIDE_DURATION_SECONDS,
        ease: 'linear',
        onUpdate: (progress: number) => {
          const t = Math.max(0, Math.min(1, progress));
          for (const segment of segments) {
            this.displayedVehicles.set(segment.vehicle.id, {
              lng: segment.fromLng + (segment.toLng - segment.fromLng) * t,
              lat: segment.fromLat + (segment.toLat - segment.fromLat) * t,
              bearing: segment.fromBearing + segment.bearingDelta * t,
            });
          }
          const currentSource = this.map?.getSource('fleet-vehicles-source') as
            | mapboxgl.GeoJSONSource
            | undefined;
          currentSource?.setData(this.buildVehicleFeatureCollection(segments, t));
        },
      });
    });
  }

  private buildVehicleFeatureCollection(
    segments: TruckGlideSegment[],
    t: number
  ): GeoJSON.FeatureCollection {
    return {
      type: 'FeatureCollection',
      features: segments.map((segment) => {
        const lng = segment.fromLng + (segment.toLng - segment.fromLng) * t;
        const lat = segment.fromLat + (segment.toLat - segment.fromLat) * t;
        const bearing = segment.fromBearing + segment.bearingDelta * t;

        return {
          type: 'Feature',
          id: segment.vehicle.id,
          properties: {
            id: segment.vehicle.id,
            routeId: segment.vehicle.routeId,
            status: segment.vehicle.status,
            bearing,
            speedKmh: segment.vehicle.speedKmh,
            cargoPriority: segment.vehicle.cargoPriority,
          },
          geometry: {
            type: 'Point',
            coordinates: [lng, lat],
          },
        };
      }),
    };
  }

  private focusVehicleOnCamera(selectedId: string, vehicles: FleetVehicle[]): void {
    if (!this.map) {
      return;
    }

    const vehicle = vehicles.find((v) => v.id === selectedId);
    if (!vehicle) {
      return;
    }

    const target = {
      center: [vehicle.longitude, vehicle.latitude] as [number, number],
      zoom: 13.5,
      padding: this.getMapPadding(),
    };

    if (this.prefersReducedMotion()) {
      this.map.jumpTo?.(target);
      return;
    }

    this.map.flyTo?.({
      ...target,
      speed: 1.2,
      curve: 1.4,
      essential: true,
    });
  }

  ngOnDestroy(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.handleResize);
    }
    this.activeGlideAnimation?.stop();
    this.activeGlideAnimation = null;

    for (const [marker, timer] of this.activeRippleMarkers.entries()) {
      clearTimeout(timer);
      marker.remove();
    }
    this.activeRippleMarkers.clear();

    this.currentPopup?.remove();
    this.currentPopup = null;
    this.currentPopupAnomalyId = null;

    this.map?.remove();
    this.map = null;
  }
}
