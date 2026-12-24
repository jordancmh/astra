import { HttpErrorResponse } from '@angular/common/http';
import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { UI_ERRORS } from '../../core/constants/display.constants';
import { FleetRoute, FleetVehicle, SimulationStatus } from '../../core/models/fleet.model';
import { FleetTelemetryService } from '../../core/services/fleet-telemetry.service';
import { FleetFilterKey, FleetTelemetrySidebarComponent } from './fleet-telemetry-sidebar.component';

describe('FleetTelemetrySidebarComponent', () => {
  let component: FleetTelemetrySidebarComponent;
  let fixture: ComponentFixture<FleetTelemetrySidebarComponent>;
  let mockFleetService: jasmine.SpyObj<FleetTelemetryService>;

  const vehiclesSignal = signal<FleetVehicle[]>([]);
  const routesSignal = signal<FleetRoute[]>([]);
  const selectedVehicleIdSignal = signal<string | null>(null);
  const isSimulationRunningSignal = signal<boolean>(false);
  const isLoadingSignal = signal<boolean>(false);
  const statusFilterSignal = signal<FleetFilterKey>('ALL');
  const hasCheckedBackendSignal = signal<boolean>(false);
  const isBackendReachableSignal = signal<boolean>(true);

  const filteredVehiclesSignal = computed(() => {
    const filter = statusFilterSignal();
    const vehicles = vehiclesSignal();
    if (filter === 'ALL') return vehicles;
    if (filter === 'DISRUPTED') {
      return vehicles.filter((v) => v.status === 'DISRUPTED' || v.status === 'INTERSECTED');
    }
    return vehicles.filter((v) => v.status === filter);
  });

  const makeVehicle = (overrides: Partial<FleetVehicle> = {}): FleetVehicle => ({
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
    ...overrides,
  });

  const sampleRoute: FleetRoute = {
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

  beforeEach(async () => {
    vehiclesSignal.set([]);
    routesSignal.set([]);
    selectedVehicleIdSignal.set(null);
    isSimulationRunningSignal.set(false);
    isLoadingSignal.set(false);
    statusFilterSignal.set('ALL');
    hasCheckedBackendSignal.set(false);
    isBackendReachableSignal.set(true);

    mockFleetService = jasmine.createSpyObj('FleetTelemetryService', [
      'seedFleet',
      'startSimulation',
      'pauseSimulation',
      'resetSimulation',
      'selectVehicle',
      'setStatusFilter',
    ]);

    mockFleetService.selectVehicle.and.callFake((id: string | null) =>
      selectedVehicleIdSignal.set(id)
    );
    mockFleetService.setStatusFilter.and.callFake((filter: FleetFilterKey) =>
      statusFilterSignal.set(filter)
    );
    mockFleetService.seedFleet.and.returnValue(
      of({ running: false, vehicleCount: 5, tickCount: 0, message: 'Seeded' } as SimulationStatus)
    );
    mockFleetService.startSimulation.and.returnValue(
      of({ running: true, vehicleCount: 5, tickCount: 1, message: 'Running' } as SimulationStatus)
    );
    mockFleetService.pauseSimulation.and.returnValue(
      of({ running: false, vehicleCount: 5, tickCount: 2, message: 'Paused' } as SimulationStatus)
    );
    mockFleetService.resetSimulation.and.returnValue(
      of({ running: false, vehicleCount: 0, tickCount: 0, message: 'Reset' } as SimulationStatus)
    );

    (mockFleetService as any).vehicles = vehiclesSignal;
    (mockFleetService as any).routes = routesSignal;
    (mockFleetService as any).filteredVehicles = filteredVehiclesSignal;
    (mockFleetService as any).selectedVehicleId = selectedVehicleIdSignal;
    (mockFleetService as any).isSimulationRunning = isSimulationRunningSignal;
    (mockFleetService as any).isLoading = isLoadingSignal;
    (mockFleetService as any).statusFilter = statusFilterSignal;
    (mockFleetService as any).hasCheckedBackend = hasCheckedBackendSignal;
    (mockFleetService as any).isBackendReachable = isBackendReachableSignal;

    await TestBed.configureTestingModule({
      imports: [FleetTelemetrySidebarComponent],
      providers: [{ provide: FleetTelemetryService, useValue: mockFleetService }],
    }).compileComponents();

    fixture = TestBed.createComponent(FleetTelemetrySidebarComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should render the No trucks yet state and hide filters', () => {
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h2')?.textContent?.trim()).toBe('No trucks on the road');
    expect(el.querySelector('.filters')).toBeNull();
    expect(el.querySelector('footer .empty')?.textContent?.trim()).toBe(
      'Load five demo trucks on real Klang Valley routes to start a simulation.'
    );

    const loadBtn = el.querySelector('footer button.primary') as HTMLButtonElement;
    expect(loadBtn.disabled).toBeFalse();
    expect(loadBtn.textContent?.trim()).toBe('Load demo trucks');
    loadBtn.click();
    expect(mockFleetService.seedFleet).toHaveBeenCalled();
  });

  it('should render the Loading trucks state with a disabled button', () => {
    isLoadingSignal.set(true);
    fixture.detectChanges();

    const loadBtn = fixture.nativeElement.querySelector('footer button.primary') as HTMLButtonElement;
    expect(loadBtn.disabled).toBeTrue();
    expect(loadBtn.textContent?.trim()).toBe('Loading trucks');
  });

  it('should count both DISRUPTED and INTERSECTED under headline and Disrupted filter', () => {
    vehiclesSignal.set([
      makeVehicle({ id: 'V-001', status: 'DISRUPTED', intersectedAnomalyId: 'D-001' }),
      makeVehicle({ id: 'V-002', status: 'INTERSECTED', intersectedAnomalyId: 'D-002' }),
      makeVehicle({ id: 'V-003', status: 'NOMINAL' }),
      makeVehicle({ id: 'V-004', status: 'NOMINAL' }),
      makeVehicle({ id: 'V-005', status: 'NOMINAL' }),
    ]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h2')?.textContent?.trim()).toBe('2 of 5 trucks disrupted');

    const filterButtons = Array.from(el.querySelectorAll('.filters button')) as HTMLButtonElement[];
    expect(filterButtons.map((b) => b.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'All 5',
      'Disrupted 2',
      'Rerouting 0',
      'On route 3',
    ]);
    expect(filterButtons[0].getAttribute('aria-pressed')).toBe('true');

    filterButtons[1].click();
    fixture.detectChanges();
    expect(filterButtons[1].getAttribute('aria-pressed')).toBe('true');

    const stateLabels = Array.from(el.querySelectorAll('.vehicle-card .state')).map((n) => ({
      text: n.textContent?.trim(),
      color: (n as HTMLElement).style.color,
    }));
    expect(stateLabels).toEqual([
      { text: 'Disrupted', color: 'rgb(172, 27, 24)' },
      { text: 'Disruption ahead', color: 'rgb(172, 27, 24)' },
    ]);
  });

  it('should render Trucks rerouting and Disrupted and rerouting headlines', () => {
    vehiclesSignal.set([
      makeVehicle({ id: 'V-001', status: 'REROUTING' }),
      makeVehicle({ id: 'V-002', status: 'REROUTING' }),
      makeVehicle({ id: 'V-003', status: 'NOMINAL' }),
      makeVehicle({ id: 'V-004', status: 'NOMINAL' }),
      makeVehicle({ id: 'V-005', status: 'NOMINAL' }),
    ]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('h2')?.textContent?.trim()).toBe(
      '2 of 5 trucks rerouting'
    );
    expect(fixture.nativeElement.querySelector('.vehicle-card .state')?.textContent?.trim()).toBe(
      'Rerouting'
    );

    vehiclesSignal.set([
      makeVehicle({ id: 'V-001', status: 'INTERSECTED', intersectedAnomalyId: 'D-001' }),
      makeVehicle({ id: 'V-002', status: 'REROUTING' }),
      makeVehicle({ id: 'V-003', status: 'REROUTING' }),
    ]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('h2')?.textContent?.trim()).toBe(
      '1 disrupted, 2 rerouting'
    );
  });

  it('should toggle inline details when selecting a truck and omit unavailable rows', () => {
    vehiclesSignal.set([makeVehicle({ bearing: 90, speedKmh: 60, cargoPriority: 5 })]);
    routesSignal.set([sampleRoute]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const card = el.querySelector('button.vehicle-card') as HTMLButtonElement;
    expect(card.getAttribute('aria-expanded')).toBe('false');
    expect(card.querySelector('svg.marker path')?.getAttribute('style')).toContain('rotate: 90deg');
    expect(card.querySelector('.id.mono')?.textContent?.trim()).toBe('V-001');
    expect(card.querySelector('.speed.num')?.textContent?.trim()).toBe('60 km/h');
    expect(card.querySelector('.cargo')?.textContent?.trim()).toBe('P5 Medical');
    expect(card.querySelector('.state')?.textContent?.trim()).toBe('On route');
    expect(el.querySelector('dl')).toBeNull();

    // Select truck
    card.click();
    fixture.detectChanges();
    expect(card.getAttribute('aria-expanded')).toBe('true');
    expect(card.classList.contains('selected')).toBeTrue();

    const dts = Array.from(el.querySelectorAll('dl dt')).map((n) => n.textContent?.trim());
    const dds = Array.from(el.querySelectorAll('dl dd')).map((n) => n.textContent?.trim());
    expect(dts).toEqual(['Route', 'Length', 'Heading', 'Position']);
    expect(dds).toEqual(['RT-001', '5 km, about 5 min', '90°', '3.0833, 101.5833']);

    // Omit Length when route is missing
    routesSignal.set([]);
    fixture.detectChanges();
    expect(Array.from(el.querySelectorAll('dl dt')).map((n) => n.textContent?.trim())).toEqual([
      'Route',
      'Heading',
      'Position',
    ]);

    // Click again to close
    card.click();
    fixture.detectChanges();
    expect(selectedVehicleIdSignal()).toBeNull();
    expect(el.querySelector('dl')).toBeNull();
  });

  it('should show Blocked by first in details when the selected truck is blocked', () => {
    vehiclesSignal.set([
      makeVehicle({ id: 'V-003', routeId: 'RT-003', status: 'DISRUPTED', intersectedAnomalyId: 'D-001' }),
    ]);
    selectedVehicleIdSignal.set('V-003');
    fixture.detectChanges();

    const firstDt = fixture.nativeElement.querySelector('dl dt') as HTMLElement;
    const firstDd = fixture.nativeElement.querySelector('dl dd') as HTMLElement;
    expect(firstDt.textContent?.trim()).toBe('Blocked by');
    expect(firstDd.classList.contains('mono')).toBeTrue();
    expect(firstDd.textContent?.trim()).toBe('D-001');
  });

  it('should explain when a filter matches no trucks', () => {
    vehiclesSignal.set([makeVehicle({ status: 'NOMINAL' })]);
    statusFilterSignal.set('DISRUPTED');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('li.empty')?.textContent?.trim()).toBe(
      'No trucks have this status right now.'
    );
  });

  it('should toggle Move trucks / Pause trucks and Remove trucks actions', () => {
    vehiclesSignal.set([makeVehicle()]);
    fixture.detectChanges();

    const footerButtons = () =>
      Array.from(fixture.nativeElement.querySelectorAll('footer button')) as HTMLButtonElement[];

    expect(footerButtons()[0].textContent?.trim()).toBe('Move trucks');
    footerButtons()[0].click();
    expect(mockFleetService.startSimulation).toHaveBeenCalled();

    isSimulationRunningSignal.set(true);
    fixture.detectChanges();
    expect(footerButtons()[0].textContent?.trim()).toBe('Pause trucks');
    footerButtons()[0].click();
    expect(mockFleetService.pauseSimulation).toHaveBeenCalled();

    expect(footerButtons()[1].textContent?.trim()).toBe('Remove trucks');
    footerButtons()[1].click();
    expect(mockFleetService.resetSimulation).toHaveBeenCalled();
  });

  it('should render readable formatBackendError alerts on request failures and unreachable backend', () => {
    hasCheckedBackendSignal.set(true);
    isBackendReachableSignal.set(false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('p.error[role="alert"]')?.textContent?.trim()).toBe(
      UI_ERRORS.BACKEND_UNREACHABLE
    );

    isBackendReachableSignal.set(true);
    mockFleetService.seedFleet.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 503, statusText: 'Service Unavailable' }))
    );
    component.seedFleet();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('p.error[role="alert"]')?.textContent?.trim()).toBe(
      UI_ERRORS.ROUTING_UNAVAILABLE
    );

    vehiclesSignal.set([makeVehicle()]);
    mockFleetService.startSimulation.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 0, statusText: 'Unknown Error' }))
    );
    component.toggleSimulation();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('p.error[role="alert"]')?.textContent?.trim()).toBe(
      UI_ERRORS.BACKEND_UNREACHABLE
    );

    mockFleetService.resetSimulation.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 500, error: { message: 'Could not reset right now.' } }))
    );
    component.resetSimulation();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('p.error[role="alert"]')?.textContent?.trim()).toBe(
      'Could not reset right now.'
    );
  });
});
