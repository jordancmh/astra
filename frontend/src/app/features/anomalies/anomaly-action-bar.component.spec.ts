import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { UI_ERRORS } from '../../core/constants/display.constants';
import {
  AnomalyEvent,
  AnomalyInjectResponse,
  CORRIDOR_PRESETS,
  NetworkAnomaly,
} from '../../core/models/anomaly.model';
import { AnomalyService } from '../../core/services/anomaly.service';
import { FleetTelemetryService } from '../../core/services/fleet-telemetry.service';
import { AnomalyActionBarComponent } from './anomaly-action-bar.component';

describe('AnomalyActionBarComponent', () => {
  let component: AnomalyActionBarComponent;
  let fixture: ComponentFixture<AnomalyActionBarComponent>;
  let anomalyServiceSpy: jasmine.SpyObj<AnomalyService>;
  let fleetServiceSpy: jasmine.SpyObj<FleetTelemetryService>;
  let anomalyEvents$: Subject<AnomalyEvent>;
  let originalMatchMedia: typeof window.matchMedia;

  const activeAnomaliesSignal = signal<NetworkAnomaly[]>([]);
  const isDroppingOnMapSignal = signal<boolean>(false);
  const selectedCoordinatesSignal = signal<[number, number] | null>(null);
  const isLoadingSignal = signal<boolean>(false);

  const mockAnomaly1: NetworkAnomaly = {
    id: 'D-001',
    anomalyType: 'ROAD_CLOSURE',
    severity: 'HIGH',
    radiusMeters: 600,
    center: [101.5833, 3.0833],
    polygon: { type: 'Polygon', coordinates: [] },
    injectedAt: '2026-10-12T08:34:12Z',
  };

  const mockAnomaly2: NetworkAnomaly = {
    id: 'D-002',
    anomalyType: 'ACCIDENT',
    severity: 'CRITICAL',
    radiusMeters: 400,
    center: [101.662, 3.118],
    polygon: { type: 'Polygon', coordinates: [] },
    injectedAt: '2026-10-12T08:35:00Z',
  };

  const mockInjectResponse: AnomalyInjectResponse = {
    anomalyId: 'D-001',
    anomalyType: 'ROAD_CLOSURE',
    severity: 'HIGH',
    affectedRouteIds: ['RT-001'],
    affectedVehicleIds: ['V-001'],
    injectedAt: '2026-10-12T08:34:12Z',
  };

  beforeEach(async () => {
    originalMatchMedia = window.matchMedia;
    spyOn(window, 'matchMedia').and.callFake((query: string) => ({
      matches: false,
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
    selectedCoordinatesSignal.set(null);
    isLoadingSignal.set(false);
    anomalyEvents$ = new Subject<AnomalyEvent>();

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
    (anomalyServiceSpy as any).isDroppingOnMap = isDroppingOnMapSignal;
    (anomalyServiceSpy as any).selectedCoordinates = selectedCoordinatesSignal;
    (anomalyServiceSpy as any).isLoading = isLoadingSignal;
    (anomalyServiceSpy as any).anomalyEvents$ = anomalyEvents$;

    anomalyServiceSpy.isWithinKlangValley.and.callFake(
      (lng: number, lat: number) => lng >= 101.4 && lng <= 101.9 && lat >= 2.9 && lat <= 3.3
    );
    anomalyServiceSpy.injectAnomaly.and.returnValue(of(mockInjectResponse));
    anomalyServiceSpy.clearAnomaly.and.callFake((id: string) => {
      activeAnomaliesSignal.update((list) => list.filter((a) => a.id !== id));
      return of(undefined);
    });
    anomalyServiceSpy.clearAllAnomalies.and.callFake(() => {
      const count = activeAnomaliesSignal().length;
      activeAnomaliesSignal.set([]);
      return of({ clearedCount: count, timestamp: '' });
    });
    anomalyServiceSpy.fetchActiveAnomalies.and.returnValue(of([]));
    anomalyServiceSpy.setDroppingOnMap.and.callFake((val: boolean) => {
      isDroppingOnMapSignal.set(val);
    });

    fleetServiceSpy = jasmine.createSpyObj('FleetTelemetryService', ['fetchFleetState']);
    fleetServiceSpy.fetchFleetState.and.returnValue(of(null));

    await TestBed.configureTestingModule({
      imports: [AnomalyActionBarComponent],
      providers: [
        { provide: AnomalyService, useValue: anomalyServiceSpy },
        { provide: FleetTelemetryService, useValue: fleetServiceSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AnomalyActionBarComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture?.destroy();
    window.matchMedia = originalMatchMedia;
  });

  it('should render glass Disruptions list first with empty message and hide Clear all', () => {
    const el = fixture.nativeElement as HTMLElement;
    const section = el.querySelector('section.glass');
    expect(section?.getAttribute('aria-label')).toBe('Disruptions');
    expect(el.querySelector('h2')?.textContent?.trim()).toBe('Disruptions');
    expect(el.querySelector('form')).toBeNull();
    expect(el.querySelector('.clear-all-btn')).toBeNull();
    expect(el.querySelector('li.empty')?.textContent?.trim()).toBe(
      'The network is clear. Add a disruption to see how trucks find a way around it.'
    );
    expect(el.querySelector('button.primary.wide')?.textContent?.trim()).toBe('Add disruption');
  });

  it('should render a single disruption with hazard sign, animate .leaving on Clear, and refresh fleet', () => {
    activeAnomaliesSignal.set([mockAnomaly1]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.clear-all-btn')).toBeNull();
    expect(el.querySelector('app-hazard-sign')).not.toBeNull();
    expect(el.querySelector('.name')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Road closure D-001'
    );
    expect(el.querySelector('.detail')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'High severity, 600 m radius'
    );

    const clearBtn = el.querySelector('li button.btn.quiet') as HTMLButtonElement;
    expect(clearBtn.getAttribute('aria-label')).toBe('Clear Road closure D-001');

    clearBtn.click();
    fixture.detectChanges();

    const row = el.querySelector('li') as HTMLElement;
    expect(row.classList.contains('leaving')).toBeTrue();
    expect(anomalyServiceSpy.clearAnomaly).toHaveBeenCalledWith('D-001');
    expect(fleetServiceSpy.fetchFleetState).toHaveBeenCalled();

    row.dispatchEvent(new Event('animationend'));
    fixture.detectChanges();
    expect(el.querySelector('li.empty')).not.toBeNull();
  });

  it('should show Clear all only when more than one disruption is active', () => {
    activeAnomaliesSignal.set([mockAnomaly1, mockAnomaly2]);
    fixture.detectChanges();

    const clearAllBtn = fixture.nativeElement.querySelector('.clear-all-btn') as HTMLButtonElement;
    expect(clearAllBtn).not.toBeNull();
    expect(clearAllBtn.textContent?.trim()).toBe('Clear all');

    clearAllBtn.click();
    fixture.detectChanges();

    expect(anomalyServiceSpy.clearAllAnomalies).toHaveBeenCalled();
    expect(fleetServiceSpy.fetchFleetState).toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      'All disruptions cleared (2).'
    );
  });

  it('should open form, keep radios visually hidden, sync draft ring live, and clear draft on Cancel', () => {
    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('button.primary.wide') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(el.querySelector('h2')?.textContent?.trim()).toBe('Add a disruption');
    expect(anomalyServiceSpy.setDraftDisruption).toHaveBeenCalledWith({
      longitude: CORRIDOR_PRESETS[0].longitude,
      latitude: CORRIDOR_PRESETS[0].latitude,
      radiusMeters: CORRIDOR_PRESETS[0].radiusMeters,
    });

    const typeRadios = Array.from(
      el.querySelectorAll('input[type="radio"][name="type"]')
    ) as HTMLInputElement[];
    const sevRadios = Array.from(
      el.querySelectorAll('input[type="radio"][name="sev"]')
    ) as HTMLInputElement[];
    expect(typeRadios.length).toBe(4);
    expect(sevRadios.length).toBe(4);
    expect(getComputedStyle(typeRadios[0]).display).not.toBe('none');
    expect(getComputedStyle(sevRadios[0]).display).not.toBe('none');

    // Preset selection updates fields and draft
    const npePreset = CORRIDOR_PRESETS[2];
    const presetButtons = Array.from(el.querySelectorAll('button.option')) as HTMLButtonElement[];
    presetButtons[2].click();
    fixture.detectChanges();
    expect(presetButtons[2].getAttribute('aria-pressed')).toBe('true');
    expect(anomalyServiceSpy.setDraftDisruption).toHaveBeenCalledWith({
      longitude: npePreset.longitude,
      latitude: npePreset.latitude,
      radiusMeters: npePreset.radiusMeters,
    });

    // Type and severity radio changes update draft
    anomalyServiceSpy.setDraftDisruption.calls.reset();
    typeRadios[1].click();
    fixture.detectChanges();
    expect(component.selectedType()).toBe('CONGESTION');
    expect(anomalyServiceSpy.setDraftDisruption).toHaveBeenCalled();

    anomalyServiceSpy.setDraftDisruption.calls.reset();
    sevRadios[0].click();
    fixture.detectChanges();
    expect(component.selectedSeverity()).toBe('LOW');
    expect(anomalyServiceSpy.setDraftDisruption).toHaveBeenCalled();

    // Radius change updates draft
    const radiusInput = el.querySelector('input[name="r"]') as HTMLInputElement;
    radiusInput.value = '1200';
    radiusInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelector('output')?.textContent?.trim()).toBe('1200 m');
    expect(anomalyServiceSpy.setDraftDisruption).toHaveBeenCalledWith({
      longitude: npePreset.longitude,
      latitude: npePreset.latitude,
      radiusMeters: 1200,
    });

    // Typing coordinates clears preset aria-pressed and updates draft
    const latInput = el.querySelector('input[name="lat"]') as HTMLInputElement;
    latInput.value = '3.1234';
    latInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(presetButtons[2].getAttribute('aria-pressed')).toBe('false');
    expect(anomalyServiceSpy.setDraftDisruption).toHaveBeenCalledWith({
      longitude: npePreset.longitude,
      latitude: 3.1234,
      radiusMeters: 1200,
    });

    // Cancel brings back list and clears draft
    anomalyServiceSpy.setDraftDisruption.calls.reset();
    const cancelBtn = el.querySelector('.actions button.quiet') as HTMLButtonElement;
    cancelBtn.click();
    fixture.detectChanges();
    expect(el.querySelector('form')).toBeNull();
    expect(el.querySelector('h2')?.textContent?.trim()).toBe('Disruptions');
    expect(anomalyServiceSpy.setDraftDisruption).toHaveBeenCalledWith(null);
    expect(anomalyServiceSpy.setDroppingOnMap).toHaveBeenCalledWith(false);
  });

  it('should toggle Pick on map, cancel on Escape, and round picked coordinates to 4 decimals', () => {
    component.openForm();
    fixture.detectChanges();

    const pickBtn = fixture.nativeElement.querySelector('form > button.btn.wide') as HTMLButtonElement;
    expect(pickBtn.getAttribute('aria-pressed')).toBe('false');
    expect(pickBtn.textContent?.trim()).toBe('Pick on map');

    pickBtn.click();
    fixture.detectChanges();
    expect(anomalyServiceSpy.setDroppingOnMap).toHaveBeenCalledWith(true);
    expect(pickBtn.getAttribute('aria-pressed')).toBe('true');
    expect(pickBtn.textContent?.trim()).toBe('Choose a spot on the map');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(anomalyServiceSpy.setDroppingOnMap).toHaveBeenCalledWith(false);

    selectedCoordinatesSignal.set([101.62104, 3.11806]);
    fixture.detectChanges();
    expect(component.longitude()).toBe(101.621);
    expect(component.latitude()).toBe(3.1181);
    expect(component.selectedPresetId()).toBeNull();
    expect(anomalyServiceSpy.setDraftDisruption).toHaveBeenCalledWith({
      longitude: 101.621,
      latitude: 3.1181,
      radiusMeters: 600,
    });
  });

  it('should show exact mockup errors for missing and out-of-range coordinates', () => {
    component.openForm();
    component.latitude.set(null);
    component.longitude.set(null);
    fixture.detectChanges();

    component.onSubmit();
    fixture.detectChanges();
    expect(anomalyServiceSpy.injectAnomaly).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      UI_ERRORS.MISSING_COORDINATES
    );

    component.latitude.set(4.5);
    component.longitude.set(101.5833);
    component.onSubmit();
    fixture.detectChanges();
    expect(anomalyServiceSpy.injectAnomaly).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      UI_ERRORS.OUT_OF_BOUNDS
    );
  });

  it('should submit disruption, clear draft, refresh fleet, sync popup clear, and format HTTP errors', () => {
    component.openForm();
    component.latitude.set(3.118);
    component.longitude.set(101.621);
    component.radiusMeters.set(600);
    component.selectedType.set('ROAD_CLOSURE');
    component.selectedSeverity.set('HIGH');
    fixture.detectChanges();

    component.onSubmit();
    fixture.detectChanges();

    expect(anomalyServiceSpy.injectAnomaly).toHaveBeenCalledWith({
      anomalyType: 'ROAD_CLOSURE',
      severity: 'HIGH',
      latitude: 3.118,
      longitude: 101.621,
      radiusMeters: 600,
    });
    expect(component.isFormOpen()).toBeFalse();
    expect(anomalyServiceSpy.setDraftDisruption).toHaveBeenCalledWith(null);
    expect(fleetServiceSpy.fetchFleetState).toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      'Road closure D-001 added. 1 route affected.'
    );

    // Clearing from map popup clears stale success banner
    anomalyEvents$.next({
      id: 'evt-clear',
      eventType: 'CLEARED',
      anomalyId: 'D-001',
      severity: 'LOW',
      message: 'Disruption D-001 cleared',
      timestamp: new Date(),
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="status"]')).toBeNull();

    // Unreachable backend HTTP 0
    component.openForm();
    anomalyServiceSpy.injectAnomaly.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 0, statusText: 'Unknown Error' }))
    );
    component.onSubmit();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      UI_ERRORS.BACKEND_UNREACHABLE
    );
  });
});
