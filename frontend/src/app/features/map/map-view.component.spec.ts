import { NgZone, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import mapboxgl from 'mapbox-gl';
import { of } from 'rxjs';
import { MAP_PAINT_COLORS } from '../../core/constants/display.constants';
import { NetworkAnomaly } from '../../core/models/anomaly.model';
import { FleetRoute, FleetVehicle } from '../../core/models/fleet.model';
import { AnomalyService } from '../../core/services/anomaly.service';
import { FleetTelemetryService } from '../../core/services/fleet-telemetry.service';
import { MAPBOX_TOKEN_RESOLVER, MapViewComponent } from './map-view.component';

describe('MapViewComponent', () => {
  let component: MapViewComponent;
  let fixture: ComponentFixture<MapViewComponent>;
  let mockMap: any;
  let mockCanvas: any;
  let mockSources: Record<string, { setData: jasmine.Spy }>;
  let mockPopup: any;
  let mockPopupContent: HTMLElement | null;
  let mockMarkers: Array<{ element: HTMLElement; remove: jasmine.Spy; setLngLat: jasmine.Spy; addTo: jasmine.Spy }>;
  let anomalyServiceSpy: jasmine.SpyObj<AnomalyService>;
  let fleetServiceSpy: jasmine.SpyObj<FleetTelemetryService>;
  let registeredMapEventHandlers: Record<string, Function>;
  let currentToken: string;
  let autoFireLoad: boolean;
  let reducedMotion: boolean;
  let originalMatchMedia: typeof window.matchMedia;

  const activeAnomaliesSignal = signal<NetworkAnomaly[]>([]);
  const isDroppingOnMapSignal = signal<boolean>(false);
  const draftDisruptionSignal = signal<{
    longitude: number;
    latitude: number;
    radiusMeters: number;
  } | null>(null);
  const routesSignal = signal<FleetRoute[]>([]);
  const vehiclesSignal = signal<FleetVehicle[]>([]);
  const selectedVehicleIdSignal = signal<string | null>(null);

  const mockAnomaly: NetworkAnomaly = {
    id: 'D-001',
    anomalyType: 'ROAD_CLOSURE',
    severity: 'HIGH',
    radiusMeters: 600,
    center: [101.621, 3.118],
    polygon: {
      type: 'Polygon',
      coordinates: [
        [
          [101.615, 3.112],
          [101.627, 3.112],
          [101.627, 3.124],
          [101.615, 3.124],
          [101.615, 3.112],
        ],
      ],
    },
    injectedAt: '2026-10-12T08:34:12Z',
    isActive: true,
  };

  const mockAnomaly2: NetworkAnomaly = {
    ...mockAnomaly,
    id: 'D-002',
    anomalyType: 'ACCIDENT',
    severity: 'CRITICAL',
    center: [101.662, 3.118],
  };

  const mockVehicle: FleetVehicle = {
    id: 'V-001',
    routeId: 'RT-001',
    latitude: 3.0833,
    longitude: 101.5833,
    bearing: 90,
    speedKmh: 60,
    cargoPriority: 5,
    status: 'NOMINAL',
    intersectedAnomalyId: null,
    updatedAt: '2026-11-23T14:30:00Z',
  };

  const mockVehicle2: FleetVehicle = {
    id: 'V-002',
    routeId: 'RT-002',
    latitude: 3.1085,
    longitude: 101.6035,
    bearing: 180,
    speedKmh: 50,
    cargoPriority: 3,
    status: 'DISRUPTED',
    intersectedAnomalyId: 'D-001',
    updatedAt: '2026-11-23T14:30:00Z',
  };

  const mockRoute: FleetRoute = {
    id: 'RT-001',
    vehicleId: 'V-001',
    status: 'OPTIMAL',
    geometry: {
      type: 'LineString',
      coordinates: [
        [101.58, 3.08],
        [101.6, 3.1],
      ],
    },
    distanceMeters: 5000,
    estimatedTimeMs: 300000,
  };

  const mockRoute2: FleetRoute = {
    id: 'RT-002',
    vehicleId: 'V-002',
    status: 'OPTIMAL',
    geometry: {
      type: 'LineString',
      coordinates: [
        [101.6, 3.1],
        [101.62, 3.12],
      ],
    },
    distanceMeters: 4200,
    estimatedTimeMs: 250000,
  };

  function createComponent(): void {
    fixture = TestBed.createComponent(MapViewComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  beforeEach(async () => {
    originalMatchMedia = window.matchMedia;
    reducedMotion = false;
    currentToken = 'pk.test-valid-public-token';
    autoFireLoad = true;
    registeredMapEventHandlers = {};
    mockPopupContent = null;
    mockMarkers = [];
    mockCanvas = { style: { cursor: '' } };
    mockSources = {
      'anomalies-source': { setData: jasmine.createSpy('anomalies-source.setData') },
      'anomalies-signs-source': { setData: jasmine.createSpy('anomalies-signs-source.setData') },
      'draft-disruption-source': { setData: jasmine.createSpy('draft-disruption-source.setData') },
      'fleet-routes-source': { setData: jasmine.createSpy('fleet-routes-source.setData') },
      'fleet-vehicles-source': { setData: jasmine.createSpy('fleet-vehicles-source.setData') },
    };

    spyOn(window, 'matchMedia').and.callFake((query: string) => ({
      matches: query.includes('prefers-reduced-motion') && reducedMotion,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList);

    activeAnomaliesSignal.set([]);
    isDroppingOnMapSignal.set(false);
    draftDisruptionSignal.set(null);
    routesSignal.set([]);
    vehiclesSignal.set([]);
    selectedVehicleIdSignal.set(null);

    mockMap = {
      addControl: jasmine.createSpy('addControl'),
      on: jasmine.createSpy('on').and.callFake((...args: any[]) => {
        if (args.length === 2) {
          const [event, cb] = args;
          registeredMapEventHandlers[event] = cb;
          if (event === 'load' && autoFireLoad) {
            cb();
          }
        } else if (args.length === 3) {
          const [event, layer, cb] = args;
          registeredMapEventHandlers[`${event}:${layer}`] = cb;
        }
      }),
      remove: jasmine.createSpy('remove'),
      addSource: jasmine.createSpy('addSource'),
      getSource: jasmine.createSpy('getSource').and.callFake((id: string) => mockSources[id]),
      addLayer: jasmine.createSpy('addLayer'),
      getLayer: jasmine.createSpy('getLayer').and.returnValue(undefined),
      fitBounds: jasmine.createSpy('fitBounds'),
      setPadding: jasmine.createSpy('setPadding'),
      flyTo: jasmine.createSpy('flyTo'),
      jumpTo: jasmine.createSpy('jumpTo'),
      queryRenderedFeatures: jasmine.createSpy('queryRenderedFeatures').and.returnValue([]),
      getCanvas: jasmine.createSpy('getCanvas').and.returnValue(mockCanvas),
      hasImage: jasmine.createSpy('hasImage').and.returnValue(false),
      addImage: jasmine.createSpy('addImage'),
    };

    mockPopup = {
      setLngLat: jasmine.createSpy('setLngLat').and.callFake(() => mockPopup),
      setDOMContent: jasmine.createSpy('setDOMContent').and.callFake((el: HTMLElement) => {
        mockPopupContent = el;
        return mockPopup;
      }),
      addTo: jasmine.createSpy('addTo').and.callFake(() => mockPopup),
      remove: jasmine.createSpy('remove'),
    };

    spyOn(mapboxgl, 'Map').and.returnValue(mockMap);
    spyOn(mapboxgl, 'NavigationControl').and.returnValue({} as any);
    spyOn(mapboxgl, 'AttributionControl').and.returnValue({} as any);
    spyOn(mapboxgl, 'ScaleControl').and.returnValue({} as any);
    spyOn(mapboxgl, 'Popup').and.returnValue(mockPopup);
    spyOn(mapboxgl, 'Marker').and.callFake(function (opts?: any) {
      const markerObj = {
        element: opts?.element as HTMLElement,
        setLngLat: jasmine.createSpy('marker.setLngLat'),
        addTo: jasmine.createSpy('marker.addTo'),
        remove: jasmine.createSpy('marker.remove'),
      };
      markerObj.setLngLat.and.returnValue(markerObj);
      markerObj.addTo.and.returnValue(markerObj);
      mockMarkers.push(markerObj);
      return markerObj as any;
    } as any);

    anomalyServiceSpy = jasmine.createSpyObj('AnomalyService', [
      'fetchActiveAnomalies',
      'clearAnomaly',
      'setDroppingOnMap',
      'setSelectedCoordinates',
      'isWithinKlangValley',
    ]);
    (anomalyServiceSpy as any).activeAnomalies = activeAnomaliesSignal;
    (anomalyServiceSpy as any).isDroppingOnMap = isDroppingOnMapSignal;
    (anomalyServiceSpy as any).draftDisruption = draftDisruptionSignal;

    anomalyServiceSpy.fetchActiveAnomalies.and.returnValue(of([]));
    anomalyServiceSpy.clearAnomaly.and.returnValue(of(undefined));
    anomalyServiceSpy.isWithinKlangValley.and.callFake(
      (lng: number, lat: number) => lng >= 101.4 && lng <= 101.9 && lat >= 2.9 && lat <= 3.3
    );

    fleetServiceSpy = jasmine.createSpyObj('FleetTelemetryService', [
      'fetchFleetState',
      'selectVehicle',
    ]);
    (fleetServiceSpy as any).routes = routesSignal;
    (fleetServiceSpy as any).vehicles = vehiclesSignal;
    (fleetServiceSpy as any).selectedVehicleId = selectedVehicleIdSignal;
    fleetServiceSpy.fetchFleetState.and.returnValue(of(null));

    await TestBed.configureTestingModule({
      imports: [MapViewComponent],
      providers: [
        { provide: AnomalyService, useValue: anomalyServiceSpy },
        { provide: FleetTelemetryService, useValue: fleetServiceSpy },
        { provide: MAPBOX_TOKEN_RESOLVER, useValue: () => currentToken },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    fixture?.destroy();
    window.matchMedia = originalMatchMedia;
  });

  it('should initialize light-v11 map with controls beside the fleet panel, padding, and canvas icons', () => {
    createComponent();

    expect(mapboxgl.Map).toHaveBeenCalledWith(
      jasmine.objectContaining({
        style: 'mapbox://styles/mapbox/light-v11',
        attributionControl: false,
      })
    );
    expect(mapboxgl.NavigationControl).toHaveBeenCalledWith({ showCompass: false });
    expect(mapboxgl.AttributionControl).toHaveBeenCalledWith({ compact: true });
    expect(mapboxgl.ScaleControl).toHaveBeenCalledWith({ maxWidth: 120, unit: 'metric' });

    expect(mockMap.addControl).toHaveBeenCalledTimes(3);
    for (const call of mockMap.addControl.calls.all()) {
      expect(call.args[1]).toBe('top-left');
    }

    expect(mockMap.setPadding).toHaveBeenCalled();
    expect(mockMap.addImage).toHaveBeenCalledWith(
      'truck-arrow',
      jasmine.anything(),
      { pixelRatio: 2 }
    );
    expect(mockMap.addImage).toHaveBeenCalledWith(
      'hazard',
      jasmine.anything(),
      { pixelRatio: 2 }
    );
    expect(anomalyServiceSpy.fetchActiveAnomalies).toHaveBeenCalled();
    expect(fleetServiceSpy.fetchFleetState).toHaveBeenCalled();
  });

  it('should add all 5 GeoJSON sources and 9 layers with required styling', () => {
    mockMap.getSource.and.returnValue(undefined);
    createComponent();

    expect(mockMap.addSource.calls.allArgs().map((a: any[]) => a[0])).toEqual([
      'anomalies-source',
      'anomalies-signs-source',
      'draft-disruption-source',
      'fleet-routes-source',
      'fleet-vehicles-source',
    ]);

    const layers = mockMap.addLayer.calls.allArgs().map((a: any[]) => a[0]);
    expect(layers.map((l: any) => l.id)).toEqual([
      'anomalies-fill',
      'anomalies-line',
      'draft-disruption-line',
      'fleet-routes-line',
      'fleet-vehicles-halo',
      'fleet-vehicles-circle',
      'fleet-vehicles-arrows',
      'anomalies-signs',
      'fleet-vehicles-label',
    ]);

    expect(layers[0].paint['fill-color']).toBe(MAP_PAINT_COLORS.hazard);
    expect(layers[2].paint['line-dasharray']).toEqual([2, 1.5]);
    expect(layers[8].layout['text-size']).toBe(13);
    expect(layers[7].layout['text-size']).toBe(13);
  });

  it('should join FleetRoute with assigned FleetVehicle status and dim unselected routes', () => {
    createComponent();

    vehiclesSignal.set([
      mockVehicle,
      mockVehicle2,
      { ...mockVehicle, id: 'V-003', routeId: 'RT-003', status: 'INTERSECTED' },
      { ...mockVehicle, id: 'V-004', routeId: 'RT-004', status: 'REROUTING' },
      { ...mockVehicle, id: 'V-005', routeId: 'RT-005', status: 'IDLE' },
    ]);
    routesSignal.set([
      mockRoute,
      mockRoute2,
      { ...mockRoute, id: 'RT-003', vehicleId: 'V-003' },
      { ...mockRoute, id: 'RT-004', vehicleId: 'V-004' },
      { ...mockRoute, id: 'RT-005', vehicleId: 'V-005' },
    ]);
    selectedVehicleIdSignal.set('V-001');
    fixture.detectChanges();

    const latestCall = mockSources['fleet-routes-source'].setData.calls.mostRecent().args[0];
    const propsById = Object.fromEntries(
      latestCall.features.map((f: any) => [f.id, f.properties])
    );

    expect(propsById['RT-001'].status).toBe('NOMINAL');
    expect(propsById['RT-001'].dim).toBeFalse();
    expect(propsById['RT-002'].status).toBe('DISRUPTED');
    expect(propsById['RT-002'].dim).toBeTrue();
    expect(propsById['RT-003'].status).toBe('INTERSECTED');
    expect(propsById['RT-004'].status).toBe('REROUTING');
    expect(propsById['RT-005'].status).toBe('IDLE');
  });

  it('should render dashed draft preview ring only for valid in-bounds coordinates', () => {
    createComponent();

    draftDisruptionSignal.set({ longitude: 101.5833, latitude: 3.0833, radiusMeters: 600 });
    fixture.detectChanges();

    let draftData = mockSources['draft-disruption-source'].setData.calls.mostRecent().args[0];
    expect(draftData.features.length).toBe(1);
    expect(draftData.features[0].geometry.type).toBe('Polygon');

    draftDisruptionSignal.set({ longitude: 100.0, latitude: 3.0833, radiusMeters: 600 });
    fixture.detectChanges();

    draftData = mockSources['draft-disruption-source'].setData.calls.mostRecent().args[0];
    expect(draftData.features.length).toBe(0);

    draftDisruptionSignal.set(null);
    fixture.detectChanges();

    draftData = mockSources['draft-disruption-source'].setData.calls.mostRecent().args[0];
    expect(draftData.features.length).toBe(0);
  });

  it('should glide small truck updates outside NgZone and snap large jumps or reduced motion', async () => {
    createComponent();
    const ngZone = TestBed.inject(NgZone);
    const outsideSpy = spyOn(ngZone, 'runOutsideAngular').and.callThrough();

    // First update snaps immediately (no glide animation started)
    vehiclesSignal.set([mockVehicle]);
    fixture.detectChanges();
    expect((component as any).activeGlideAnimation).toBeNull();

    let vehicleData = mockSources['fleet-vehicles-source'].setData.calls.mostRecent().args[0];
    expect(vehicleData.features[0].geometry.coordinates).toEqual([101.5833, 3.0833]);

    // Small update (<= 0.03 deg) starts a motion glide outside NgZone
    outsideSpy.calls.reset();
    let frameInAngularZone: boolean | null = null;
    mockSources['fleet-vehicles-source'].setData.and.callFake(() => {
      if ((component as any).activeGlideAnimation) {
        frameInAngularZone = NgZone.isInAngularZone();
      }
    });

    vehiclesSignal.set([{ ...mockVehicle, longitude: 101.5853, latitude: 3.0843, bearing: 100 }]);
    fixture.detectChanges();
    expect(outsideSpy).toHaveBeenCalled();
    expect((component as any).activeGlideAnimation).not.toBeNull();

    // Initial glide frame starts at previous position instead of snapping
    vehicleData = mockSources['fleet-vehicles-source'].setData.calls.mostRecent().args[0];
    expect(vehicleData.features[0].geometry.coordinates).toEqual([101.5833, 3.0833]);

    // Wait one animation frame to confirm motion's onUpdate runs outside NgZone
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(frameInAngularZone).toBeFalse();

    // Large jump (> 0.03 deg) cancels glide and snaps synchronously
    mockSources['fleet-vehicles-source'].setData.and.stub();
    vehiclesSignal.set([{ ...mockVehicle, longitude: 101.65, latitude: 3.15, bearing: 200 }]);
    fixture.detectChanges();
    expect((component as any).activeGlideAnimation).toBeNull();
    vehicleData = mockSources['fleet-vehicles-source'].setData.calls.mostRecent().args[0];
    expect(vehicleData.features[0].geometry.coordinates).toEqual([101.65, 3.15]);

    // Reduced motion snaps even small updates
    reducedMotion = true;
    vehiclesSignal.set([{ ...mockVehicle, longitude: 101.652, latitude: 3.151, bearing: 205 }]);
    fixture.detectChanges();
    expect((component as any).activeGlideAnimation).toBeNull();
    vehicleData = mockSources['fleet-vehicles-source'].setData.calls.mostRecent().args[0];
    expect(vehicleData.features[0].geometry.coordinates).toEqual([101.652, 3.151]);
  });

  it('should fly once on selection, not re-fly on vehicle polls, and use jumpTo under reduced motion', () => {
    createComponent();

    vehiclesSignal.set([mockVehicle]);
    fixture.detectChanges();

    selectedVehicleIdSignal.set('V-001');
    fixture.detectChanges();

    expect(mockMap.flyTo).toHaveBeenCalledTimes(1);
    expect(mockMap.flyTo).toHaveBeenCalledWith(
      jasmine.objectContaining({
        center: [101.5833, 3.0833],
        zoom: 13.5,
        speed: 1.2,
        curve: 1.4,
        essential: true,
        padding: jasmine.any(Object),
      })
    );

    // Polling updates must not pull the camera back
    vehiclesSignal.set([{ ...mockVehicle, longitude: 101.586, latitude: 3.085 }]);
    fixture.detectChanges();
    expect(mockMap.flyTo).toHaveBeenCalledTimes(1);

    // Reduced motion uses jumpTo
    reducedMotion = true;
    selectedVehicleIdSignal.set(null);
    fixture.detectChanges();
    selectedVehicleIdSignal.set('V-001');
    fixture.detectChanges();
    expect(mockMap.jumpTo).toHaveBeenCalledWith(
      jasmine.objectContaining({
        center: [101.586, 3.085],
        zoom: 13.5,
        padding: jasmine.any(Object),
      })
    );
  });

  it('should not ripple initial disruptions but should ripple newly added ones and remove on animationend', () => {
    activeAnomaliesSignal.set([mockAnomaly]);
    anomalyServiceSpy.fetchActiveAnomalies.and.callFake(() => {
      activeAnomaliesSignal.set([mockAnomaly]);
      return of([mockAnomaly]);
    });

    createComponent();
    expect(mockMarkers.length).toBe(0);

    // Add a new disruption after initial load
    activeAnomaliesSignal.set([mockAnomaly, mockAnomaly2]);
    fixture.detectChanges();

    expect(mockMarkers.length).toBe(1);
    expect(mockMarkers[0].element.classList.contains('ripple')).toBeTrue();
    expect(mockMarkers[0].setLngLat).toHaveBeenCalledWith([101.662, 3.118]);

    mockMarkers[0].element.dispatchEvent(new Event('animationend'));
    expect(mockMarkers[0].remove).toHaveBeenCalled();
  });

  it('should handle picking click, truck click, and DOM-only disruption popup clear action', () => {
    createComponent();
    activeAnomaliesSignal.set([mockAnomaly]);
    fixture.detectChanges();

    const clickHandler = registeredMapEventHandlers['click'];
    expect(clickHandler).toBeDefined();

    // Picking mode
    isDroppingOnMapSignal.set(true);
    clickHandler({ lngLat: { lng: 101.62104, lat: 3.11806 }, point: { x: 10, y: 10 } });
    expect(anomalyServiceSpy.setSelectedCoordinates).toHaveBeenCalledWith([101.621, 3.1181]);
    expect(anomalyServiceSpy.setDroppingOnMap).toHaveBeenCalledWith(false);
    isDroppingOnMapSignal.set(false);

    // Truck click
    mockMap.queryRenderedFeatures.and.callFake((_pt: any, opts: any) => {
      if (opts.layers.includes('fleet-vehicles-circle')) {
        return [{ properties: { id: 'V-001' } }];
      }
      return [];
    });
    clickHandler({ lngLat: { lng: 101.5833, lat: 3.0833 }, point: { x: 20, y: 20 } });
    expect(fleetServiceSpy.selectVehicle).toHaveBeenCalledWith('V-001');

    // Disruption click -> DOM popup
    mockMap.queryRenderedFeatures.and.callFake((_pt: any, opts: any) => {
      if (opts.layers.includes('anomalies-fill')) {
        return [{ properties: { id: 'D-001' } }];
      }
      return [];
    });
    clickHandler({ lngLat: { lng: 101.621, lat: 3.118 }, point: { x: 30, y: 30 } });

    expect(mapboxgl.Popup).toHaveBeenCalledWith({ closeButton: false, maxWidth: '280px' });
    expect(mockPopupContent).not.toBeNull();
    expect(mockPopupContent?.querySelector('strong')?.textContent).toBe('Road closure');
    expect(mockPopupContent?.querySelector('dd.mono')?.textContent).toBe('D-001');
    expect(mockPopupContent?.querySelector('dd.num')?.textContent).toBe('600 m');

    const clearBtn = mockPopupContent?.querySelector('button.btn') as HTMLButtonElement;
    expect(clearBtn?.textContent).toBe('Clear disruption');
    fleetServiceSpy.fetchFleetState.calls.reset();
    clearBtn.click();

    expect(mockPopup.remove).toHaveBeenCalled();
    expect(anomalyServiceSpy.clearAnomaly).toHaveBeenCalledWith('D-001');
    expect(fleetServiceSpy.fetchFleetState).toHaveBeenCalled();
  });

  it('should show missing-token message without creating Mapbox map and still fetch disruptions', () => {
    currentToken = '';
    createComponent();

    expect(mapboxgl.Map).not.toHaveBeenCalled();
    expect(anomalyServiceSpy.fetchActiveAnomalies).toHaveBeenCalled();
    const problemText = fixture.nativeElement.querySelector('.problem')?.textContent;
    expect(problemText).toContain('The map could not load');
    expect(problemText).toContain('MAPBOX_ACCESS_TOKEN');
    expect(problemText).toContain('Truck status and activity still update.');

    fixture.destroy();

    currentToken = 'YOUR_MAPBOX_TOKEN_HERE';
    (mapboxgl.Map as unknown as jasmine.Spy).calls.reset();
    anomalyServiceSpy.fetchActiveAnomalies.calls.reset();
    createComponent();

    expect(mapboxgl.Map).not.toHaveBeenCalled();
    expect(anomalyServiceSpy.fetchActiveAnomalies).toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.problem')?.textContent).toContain('mapboxToken');
  });

  it('should show network-failure message on pre-load map error and still fetch disruptions', () => {
    autoFireLoad = false;
    createComponent();

    expect(anomalyServiceSpy.fetchActiveAnomalies).toHaveBeenCalled();
    registeredMapEventHandlers['error']?.({ error: new Error('Network down') });
    fixture.detectChanges();

    const problemText = fixture.nativeElement.querySelector('.problem')?.textContent;
    expect(problemText).toContain('The map could not load');
    expect(problemText).toContain('Mapbox is not reachable. Check the network connection, then reload.');
    expect(problemText).toContain('Truck status and activity still update.');
  });

  it('should clean up map and popup on destroy', () => {
    createComponent();
    component.ngOnDestroy();
    expect(mockMap.remove).toHaveBeenCalled();
  });
});
