import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FleetTelemetryService } from './fleet-telemetry.service';
import { FleetEvent, FleetStateResponse, SimulationStatus } from '../models/fleet.model';
import { environment } from '../../../environments/environment';

describe('FleetTelemetryService', () => {
  let service: FleetTelemetryService;
  let httpMock: HttpTestingController;

  const mockResponse: FleetStateResponse = {
    summary: { total: 2, nominal: 1, rerouting: 0, disrupted: 1 },
    vehicles: [
      {
        id: 'V-001',
        routeId: 'RT-001',
        latitude: 3.0833,
        longitude: 101.5833,
        bearing: 90.0,
        speedKmh: 60.0,
        cargoPriority: 5,
        status: 'DISRUPTED',
        intersectedAnomalyId: 'D-001',
        updatedAt: '2026-11-23T14:30:00Z',
      },
      {
        id: 'V-002',
        routeId: 'RT-002',
        latitude: 3.1085,
        longitude: 101.6035,
        bearing: 180.0,
        speedKmh: 55.0,
        cargoPriority: 4,
        status: 'NOMINAL',
        intersectedAnomalyId: null,
        updatedAt: '2026-11-23T14:30:00Z',
      },
    ],
    routes: [
      {
        id: 'RT-001',
        vehicleId: 'V-001',
        status: 'OPTIMAL',
        geometry: {
          type: 'LineString',
          coordinates: [
            [101.58, 3.08],
            [101.60, 3.10],
          ],
        },
        distanceMeters: 5000,
        estimatedTimeMs: 300000,
      },
    ],
    timestamp: '2026-11-23T14:30:00Z',
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [FleetTelemetryService, provideHttpClient(), provideHttpClientTesting()],
    });

    service = TestBed.inject(FleetTelemetryService);
    httpMock = TestBed.inject(HttpTestingController);

    // Drain initial constructor calls
    const initialReqs = httpMock.match((req) => req.url.includes('/api/v1/'));
    initialReqs.forEach((r) => r.flush(null));
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should initialize with default signals', () => {
    expect(service.vehicles()).toEqual([]);
    expect(service.routes()).toEqual([]);
    expect(service.summary().total).toBe(0);
    expect(service.selectedVehicleId()).toBeNull();
    expect(service.isSimulationRunning()).toBeFalse();
    expect(service.hasCheckedBackend()).toBeFalse();
    expect(service.isBackendReachable()).toBeFalse();
  });

  it('should update signals on fetchFleetState', () => {
    service.fetchFleetState().subscribe();

    const req = httpMock.expectOne(`${environment.apiBaseUrl}/v1/fleet`);
    expect(req.request.method).toBe('GET');
    req.flush(mockResponse);

    expect(service.vehicles().length).toBe(2);
    expect(service.routes().length).toBe(1);
    expect(service.summary().total).toBe(2);
    expect(service.summary().disrupted).toBe(1);
    expect(service.lastSyncedAt()).not.toBeNull();
    expect(service.hasCheckedBackend()).toBeTrue();
    expect(service.isBackendReachable()).toBeTrue();
  });

  it('should filter vehicles reactively by status including INTERSECTED under DISRUPTED', () => {
    service.fetchFleetState().subscribe();
    const req = httpMock.expectOne(`${environment.apiBaseUrl}/v1/fleet`);
    req.flush({
      ...mockResponse,
      vehicles: [
        ...mockResponse.vehicles,
        {
          ...mockResponse.vehicles[0],
          id: 'V-003',
          routeId: 'RT-003',
          status: 'INTERSECTED',
          intersectedAnomalyId: 'D-002',
        },
      ],
    });

    expect(service.filteredVehicles().length).toBe(3);

    service.setStatusFilter('DISRUPTED');
    expect(service.filteredVehicles().map((v) => v.id)).toEqual(['V-001', 'V-003']);

    service.setStatusFilter('NOMINAL');
    expect(service.filteredVehicles().length).toBe(1);
    expect(service.filteredVehicles()[0].id).toBe('V-002');
  });

  it('should reset statusFilter to ALL on resetSimulation', () => {
    service.setStatusFilter('DISRUPTED');
    service.selectVehicle('V-001');

    service.resetSimulation().subscribe();
    const resetReq = httpMock.expectOne(`${environment.apiBaseUrl}/v1/simulation/reset`);
    resetReq.flush({ running: false, vehicleCount: 0, tickCount: 0, message: 'Reset' } as SimulationStatus);

    expect(service.statusFilter()).toBe('ALL');
    expect(service.selectedVehicleId()).toBeNull();
  });

  it('should select vehicle and compute selectedVehicle signal', () => {
    service.fetchFleetState().subscribe();
    const req = httpMock.expectOne(`${environment.apiBaseUrl}/v1/fleet`);
    req.flush(mockResponse);

    service.selectVehicle('V-001');
    expect(service.selectedVehicle()?.id).toBe('V-001');
    expect(service.selectedVehicle()?.cargoPriority).toBe(5);

    service.selectVehicle(null);
    expect(service.selectedVehicle()).toBeNull();
  });

  it('should trigger startSimulation and pauseSimulation', () => {
    service.startSimulation().subscribe();
    const startReq = httpMock.expectOne(`${environment.apiBaseUrl}/v1/simulation/start`);
    startReq.flush({ running: true, vehicleCount: 5, tickCount: 1, message: 'Running' } as SimulationStatus);
    expect(service.isSimulationRunning()).toBeTrue();

    service.pauseSimulation().subscribe();
    const stopReq = httpMock.expectOne(`${environment.apiBaseUrl}/v1/simulation/stop`);
    stopReq.flush({ running: false, vehicleCount: 5, tickCount: 5, message: 'Paused' } as SimulationStatus);
    expect(service.isSimulationRunning()).toBeFalse();
    expect(service.hasCheckedBackend()).toBeTrue();
    expect(service.isBackendReachable()).toBeTrue();
  });

  it('should mark backend unreachable when fleet fetch and fallback both fail', () => {
    service.fetchFleetState().subscribe();

    const primary = httpMock.expectOne(`${environment.apiBaseUrl}/v1/fleet`);
    primary.error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });

    const fallback = httpMock.expectOne(`${environment.apiBaseUrl}/fleet`);
    fallback.error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });

    expect(service.hasCheckedBackend()).toBeTrue();
    expect(service.isBackendReachable()).toBeFalse();
  });

  it('should emit plain-language seeded event and mark backend reachable on seedFleet', () => {
    const events: FleetEvent[] = [];
    service.fleetEvents$.subscribe((e) => events.push(e));

    service.seedFleet().subscribe();
    const seedReq = httpMock.expectOne(`${environment.apiBaseUrl}/v1/simulation/seed`);
    seedReq.flush({ running: false, vehicleCount: 5, tickCount: 0, message: 'Seeded' } as SimulationStatus);

    expect(service.hasCheckedBackend()).toBeTrue();
    expect(service.isBackendReachable()).toBeTrue();
    expect(events.length).toBe(1);
    expect(events[0].message).toBe('5 demo trucks loaded');

    const followUp = httpMock.expectOne(`${environment.apiBaseUrl}/v1/fleet`);
    followUp.flush(mockResponse);
  });

  it('should mark backend unreachable when simulation actions get gateway errors', () => {
    service.seedFleet().subscribe({ error: () => undefined });
    httpMock
      .expectOne(`${environment.apiBaseUrl}/v1/simulation/seed`)
      .error(new ProgressEvent('error'), { status: 502, statusText: 'Bad Gateway' });
    expect(service.hasCheckedBackend()).toBeTrue();
    expect(service.isBackendReachable()).toBeFalse();

    service.startSimulation().subscribe({ error: () => undefined });
    httpMock
      .expectOne(`${environment.apiBaseUrl}/v1/simulation/start`)
      .error(new ProgressEvent('error'), { status: 504, statusText: 'Gateway Timeout' });
    expect(service.isBackendReachable()).toBeFalse();
  });

  it('should emit plain-language fleet transition messages', () => {
    const events: FleetEvent[] = [];
    service.fleetEvents$.subscribe((e) => events.push(e));

    const emitFleet = (status1: FleetStateResponse['vehicles'][0]['status'], anomalyId: string | null) => {
      service.fetchFleetState().subscribe();
      httpMock.expectOne(`${environment.apiBaseUrl}/v1/fleet`).flush({
        ...mockResponse,
        vehicles: [{ ...mockResponse.vehicles[0], status: status1, intersectedAnomalyId: anomalyId }],
      });
    };

    emitFleet('NOMINAL', null);
    emitFleet('DISRUPTED', 'D-001');
    emitFleet('INTERSECTED', null);
    emitFleet('REROUTING', null);
    emitFleet('NOMINAL', null);
    emitFleet('IDLE', null);

    expect(events.map((e) => e.message)).toEqual([
      'V-001 has disruption D-001 on its route',
      'V-001 has a disruption on its route',
      'V-001 is taking a detour',
      'V-001 is now on route',
      'V-001 is idle',
    ]);
  });
});
