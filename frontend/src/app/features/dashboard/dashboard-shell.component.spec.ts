import { signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import mapboxgl from 'mapbox-gl';
import { Subject, of } from 'rxjs';
import { AnomalyEvent, NetworkAnomaly } from '../../core/models/anomaly.model';
import { EventCategory, LogEntry } from '../../core/models/event-log.model';
import { FleetRoute, FleetVehicle } from '../../core/models/fleet.model';
import { AnomalyService } from '../../core/services/anomaly.service';
import { EventLogService } from '../../core/services/event-log.service';
import { FleetTelemetryService } from '../../core/services/fleet-telemetry.service';
import { DashboardShellComponent } from './dashboard-shell.component';

describe('DashboardShellComponent', () => {
  let component: DashboardShellComponent;
  let fixture: ComponentFixture<DashboardShellComponent> | undefined;
  let anomalyServiceSpy: jasmine.SpyObj<AnomalyService>;
  let fleetServiceSpy: jasmine.SpyObj<FleetTelemetryService>;
  let eventLogServiceSpy: jasmine.SpyObj<EventLogService>;
  let originalMatchMedia: typeof window.matchMedia;

  const activeAnomaliesSignal = signal<NetworkAnomaly[]>([]);
  const anomalyCountSignal = signal<number>(0);
  const hasActiveAnomaliesSignal = signal<boolean>(false);
  const isDroppingOnMapSignal = signal<boolean>(false);
  const selectedCoordinatesSignal = signal<[number, number] | null>(null);
  const draftDisruptionSignal = signal<{
    longitude: number;
    latitude: number;
    radiusMeters: number;
  } | null>(null);
  const anomalyLoadingSignal = signal<boolean>(false);

  const vehiclesSignal = signal<FleetVehicle[]>([]);
  const routesSignal = signal<FleetRoute[]>([]);
  const filteredVehiclesSignal = signal<FleetVehicle[]>([]);
  const selectedVehicleIdSignal = signal<string | null>(null);
  const isSimulationRunningSignal = signal<boolean>(false);
  const fleetLoadingSignal = signal<boolean>(false);
  const statusFilterSignal = signal<'ALL' | 'NOMINAL' | 'DISRUPTED' | 'REROUTING'>('ALL');
  const lastSyncedAtSignal = signal<Date | null>(null);
  const hasCheckedBackendSignal = signal<boolean>(false);
  const isBackendReachableSignal = signal<boolean>(false);

  const eventsSignal = signal<LogEntry[]>([]);
  const filteredEventsSignal = signal<LogEntry[]>([]);
  const latestEventSignal = signal<LogEntry | null>(null);
  const totalCountSignal = signal<number>(0);
  const categoryFilterSignal = signal<EventCategory>('ALL');
  const categoryCountsSignal = signal<Record<string, number>>({ ALL: 0 });
  const isDrawerOpenSignal = signal<boolean>(false);

  function createShell(): ComponentFixture<DashboardShellComponent> {
    fixture = TestBed.createComponent(DashboardShellComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(async () => {
    originalMatchMedia = window.matchMedia;
    spyOn(window, 'matchMedia').and.callFake((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList);

    activeAnomaliesSignal.set([]);
    anomalyCountSignal.set(0);
    hasActiveAnomaliesSignal.set(false);
    isDroppingOnMapSignal.set(false);
    selectedCoordinatesSignal.set(null);
    draftDisruptionSignal.set(null);
    anomalyLoadingSignal.set(false);

    vehiclesSignal.set([]);
    routesSignal.set([]);
    filteredVehiclesSignal.set([]);
    selectedVehicleIdSignal.set(null);
    isSimulationRunningSignal.set(false);
    fleetLoadingSignal.set(false);
    statusFilterSignal.set('ALL');
    lastSyncedAtSignal.set(null);
    hasCheckedBackendSignal.set(false);
    isBackendReachableSignal.set(false);

    eventsSignal.set([]);
    filteredEventsSignal.set([]);
    latestEventSignal.set(null);
    totalCountSignal.set(0);
    categoryFilterSignal.set('ALL');
    categoryCountsSignal.set({ ALL: 0 });
    isDrawerOpenSignal.set(false);

    spyOn(mapboxgl, 'Map').and.returnValue({
      addControl: jasmine.createSpy('addControl'),
      on: jasmine.createSpy('on'),
      remove: jasmine.createSpy('remove'),
      addSource: jasmine.createSpy('addSource'),
      getSource: jasmine.createSpy('getSource').and.returnValue(undefined),
      addLayer: jasmine.createSpy('addLayer'),
      getLayer: jasmine.createSpy('getLayer').and.returnValue(undefined),
      fitBounds: jasmine.createSpy('fitBounds'),
      setPadding: jasmine.createSpy('setPadding'),
      getCanvas: jasmine.createSpy('getCanvas').and.returnValue({ style: { cursor: '' } }),
    } as any);
    spyOn(mapboxgl, 'NavigationControl').and.returnValue({} as any);
    spyOn(mapboxgl, 'AttributionControl').and.returnValue({} as any);
    spyOn(mapboxgl, 'ScaleControl').and.returnValue({} as any);

    anomalyServiceSpy = jasmine.createSpyObj('AnomalyService', [
      'injectAnomaly',
      'clearAnomaly',
      'clearAllAnomalies',
      'setDroppingOnMap',
      'setSelectedCoordinates',
      'setDraftDisruption',
      'isWithinKlangValley',
      'fetchActiveAnomalies',
    ]);
    (anomalyServiceSpy as any).activeAnomalies = activeAnomaliesSignal;
    (anomalyServiceSpy as any).anomalyCount = anomalyCountSignal;
    (anomalyServiceSpy as any).hasActiveAnomalies = hasActiveAnomaliesSignal;
    (anomalyServiceSpy as any).isDroppingOnMap = isDroppingOnMapSignal;
    (anomalyServiceSpy as any).selectedCoordinates = selectedCoordinatesSignal;
    (anomalyServiceSpy as any).draftDisruption = draftDisruptionSignal;
    (anomalyServiceSpy as any).isLoading = anomalyLoadingSignal;
    (anomalyServiceSpy as any).anomalyEvents$ = new Subject<AnomalyEvent>();
    anomalyServiceSpy.fetchActiveAnomalies.and.returnValue(of([]));
    anomalyServiceSpy.isWithinKlangValley.and.returnValue(true);
    anomalyServiceSpy.setDroppingOnMap.and.callFake((val: boolean) =>
      isDroppingOnMapSignal.set(val)
    );

    fleetServiceSpy = jasmine.createSpyObj('FleetTelemetryService', [
      'fetchFleetState',
      'selectVehicle',
      'setStatusFilter',
      'seedFleet',
      'startSimulation',
      'pauseSimulation',
      'resetSimulation',
    ]);
    (fleetServiceSpy as any).vehicles = vehiclesSignal;
    (fleetServiceSpy as any).routes = routesSignal;
    (fleetServiceSpy as any).filteredVehicles = filteredVehiclesSignal;
    (fleetServiceSpy as any).selectedVehicleId = selectedVehicleIdSignal;
    (fleetServiceSpy as any).isSimulationRunning = isSimulationRunningSignal;
    (fleetServiceSpy as any).isLoading = fleetLoadingSignal;
    (fleetServiceSpy as any).statusFilter = statusFilterSignal;
    (fleetServiceSpy as any).lastSyncedAt = lastSyncedAtSignal;
    (fleetServiceSpy as any).hasCheckedBackend = hasCheckedBackendSignal;
    (fleetServiceSpy as any).isBackendReachable = isBackendReachableSignal;
    fleetServiceSpy.fetchFleetState.and.returnValue(of(null));

    eventLogServiceSpy = jasmine.createSpyObj('EventLogService', [
      'toggleDrawer',
      'setCategoryFilter',
      'clearLocalLog',
    ]);
    (eventLogServiceSpy as any).events = eventsSignal;
    (eventLogServiceSpy as any).filteredEvents = filteredEventsSignal;
    (eventLogServiceSpy as any).latestEvent = latestEventSignal;
    (eventLogServiceSpy as any).totalCount = totalCountSignal;
    (eventLogServiceSpy as any).categoryFilter = categoryFilterSignal;
    (eventLogServiceSpy as any).categoryCounts = categoryCountsSignal;
    (eventLogServiceSpy as any).isDrawerOpen = isDrawerOpenSignal;

    await TestBed.configureTestingModule({
      imports: [DashboardShellComponent],
      providers: [
        { provide: AnomalyService, useValue: anomalyServiceSpy },
        { provide: FleetTelemetryService, useValue: fleetServiceSpy },
        { provide: EventLogService, useValue: eventLogServiceSpy },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    fixture?.destroy();
    fixture = undefined;
    window.matchMedia = originalMatchMedia;
  });

  it('should render full-viewport map and three floating glass panels without legacy chrome', () => {
    const f = createShell();
    const el = f.nativeElement as HTMLElement;

    const mapViewport = el.querySelector('main.map-viewport') as HTMLElement;
    expect(mapViewport).not.toBeNull();
    expect(mapViewport.getAttribute('aria-label')).toBe('Live map of the Klang Valley');
    expect(getComputedStyle(mapViewport).isolation).toBe('isolate');
    expect(mapViewport.querySelector('app-map-view')).not.toBeNull();

    const panels = el.querySelector('.panels') as HTMLElement;
    expect(panels).not.toBeNull();
    expect(panels.querySelector('aside.fleet.glass[aria-label="Fleet"]')).not.toBeNull();
    expect(panels.querySelector('.brand-mark')).not.toBeNull();
    expect(panels.querySelector('h1.brand-name')?.textContent?.trim()).toBe('ASTRA');
    expect(panels.querySelector('p.region-tag')?.textContent?.trim()).toBe('Klang Valley');
    expect(panels.querySelector('time.num')).not.toBeNull();
    expect(panels.querySelector('p.connection[role="status"]')).not.toBeNull();
    expect(panels.querySelector('app-fleet-telemetry-sidebar.fleet-body')).not.toBeNull();
    expect(panels.querySelector('app-anomaly-action-bar.anomaly-panel')).not.toBeNull();
    expect(panels.querySelector('app-event-log.event-panel')).not.toBeNull();

    expect(el.querySelector('.header-bar')).toBeNull();
    expect(el.querySelector('.sidebar')).toBeNull();
    expect(el.querySelector('.legend-panel')).toBeNull();
    expect(el.querySelector('.map-hud-badge')).toBeNull();
    expect(el.textContent).not.toContain('SYSTEM OPERATIONAL');
  });

  it('should show Connecting before the first backend check', () => {
    hasCheckedBackendSignal.set(false);
    const f = createShell();
    const conn = f.nativeElement.querySelector('.connection') as HTMLElement;

    expect(conn.textContent?.trim()).toBe('Connecting');
    expect(conn.classList.contains('down')).toBeFalse();
  });

  it('should show Backend not reachable when the backend cannot be reached', () => {
    hasCheckedBackendSignal.set(true);
    isBackendReachableSignal.set(false);
    const f = createShell();
    const conn = f.nativeElement.querySelector('.connection') as HTMLElement;

    expect(conn.textContent?.trim()).toBe('Backend not reachable');
    expect(conn.classList.contains('down')).toBeTrue();
  });

  it('should show Live when backend is reachable and data is fresh', () => {
    hasCheckedBackendSignal.set(true);
    isBackendReachableSignal.set(true);
    lastSyncedAtSignal.set(new Date());
    const f = createShell();
    const conn = f.nativeElement.querySelector('.connection') as HTMLElement;

    expect(conn.textContent?.trim()).toBe('Live');
    expect(conn.classList.contains('down')).toBeFalse();
  });

  it('should tick the clock every second, count stale updates up, and clean up interval on destroy', fakeAsync(() => {
    const start = new Date(2026, 10, 23, 14, 0, 10);
    jasmine.clock().mockDate(start);

    hasCheckedBackendSignal.set(true);
    isBackendReachableSignal.set(true);
    lastSyncedAtSignal.set(new Date(start.getTime() - 8000));

    const f = createShell();
    const el = f.nativeElement as HTMLElement;
    const timeEl = el.querySelector('time.num') as HTMLElement;
    const connEl = el.querySelector('.connection') as HTMLElement;

    expect(timeEl.textContent?.trim()).toBe('14:00:10');
    expect(connEl.textContent?.trim()).toBe('No update for 8 s');
    expect(connEl.classList.contains('down')).toBeTrue();

    tick(1000);
    f.detectChanges();

    expect(timeEl.textContent?.trim()).toBe('14:00:11');
    expect(connEl.textContent?.trim()).toBe('No update for 9 s');
    expect(connEl.classList.contains('down')).toBeTrue();

    f.destroy();
    fixture = undefined;
  }));

  it('should toggle .picking class and .pick-hint pill and cancel map picking', () => {
    const f = createShell();
    const el = f.nativeElement as HTMLElement;
    const shell = el.querySelector('.shell') as HTMLElement;

    expect(shell.classList.contains('picking')).toBeFalse();
    expect(el.querySelector('.pick-hint')).toBeNull();

    isDroppingOnMapSignal.set(true);
    f.detectChanges();

    expect(shell.classList.contains('picking')).toBeTrue();
    const hint = el.querySelector('.pick-hint[role="status"]') as HTMLElement;
    expect(hint).not.toBeNull();
    expect(hint.textContent).toContain('Choose where the disruption is');

    const cancelBtn = hint.querySelector('button.btn') as HTMLButtonElement;
    expect(cancelBtn.textContent?.trim()).toBe('Cancel');
    cancelBtn.click();
    f.detectChanges();

    expect(anomalyServiceSpy.setDroppingOnMap).toHaveBeenCalledWith(false);
    expect(shell.classList.contains('picking')).toBeFalse();
    expect(el.querySelector('.pick-hint')).toBeNull();
  });
});
