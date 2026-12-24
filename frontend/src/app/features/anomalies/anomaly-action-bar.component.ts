import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  HostListener,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  DISRUPTION_TYPES,
  SEVERITY_LABELS,
  UI_ERRORS,
  formatBackendError,
} from '../../core/constants/display.constants';
import {
  AnomalyInjectRequest,
  AnomalyPreset,
  AnomalySeverity,
  AnomalyType,
  CORRIDOR_PRESETS,
  NetworkAnomaly,
} from '../../core/models/anomaly.model';
import { AnomalyService } from '../../core/services/anomaly.service';
import { FleetTelemetryService } from '../../core/services/fleet-telemetry.service';
import { GlassPanelDirective } from '../../shared/glass-panel.directive';
import { HazardSignComponent } from '../../shared/hazard-sign.component';

const LEAVING_FALLBACK_MS = 260;

interface LeavingAnomalyEntry {
  anomaly: NetworkAnomaly;
  index: number;
}

@Component({
  selector: 'app-anomaly-action-bar',
  standalone: true,
  imports: [GlassPanelDirective, HazardSignComponent],
  templateUrl: './anomaly-action-bar.component.html',
  styleUrls: ['./anomaly-action-bar.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'anomaly-panel',
  },
})
export class AnomalyActionBarComponent {
  readonly anomalyService = inject(AnomalyService);
  private readonly fleetService = inject(FleetTelemetryService);
  private readonly destroyRef = inject(DestroyRef);

  readonly presets = CORRIDOR_PRESETS;
  readonly anomalyTypes: readonly AnomalyType[] = [
    'ROAD_CLOSURE',
    'CONGESTION',
    'WEATHER',
    'ACCIDENT',
  ];
  readonly severities: readonly AnomalySeverity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

  readonly isFormOpen = signal<boolean>(false);
  readonly selectedPresetId = signal<string | null>(CORRIDOR_PRESETS[0].id);
  readonly selectedType = signal<AnomalyType>(CORRIDOR_PRESETS[0].type);
  readonly selectedSeverity = signal<AnomalySeverity>(CORRIDOR_PRESETS[0].severity);
  readonly radiusMeters = signal<number>(CORRIDOR_PRESETS[0].radiusMeters);
  readonly latitude = signal<number | null>(CORRIDOR_PRESETS[0].latitude);
  readonly longitude = signal<number | null>(CORRIDOR_PRESETS[0].longitude);

  readonly isSubmitting = signal<boolean>(false);
  readonly successMessage = signal<string | null>(null);
  readonly errorMessage = signal<string | null>(null);

  private readonly leavingMap = signal<Map<string, LeavingAnomalyEntry>>(new Map());
  private readonly leaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

  readonly showClearAll = computed(
    () => !this.isFormOpen() && this.anomalyService.activeAnomalies().length > 1
  );

  readonly displayedAnomalies = computed<NetworkAnomaly[]>(() => {
    const active = [...this.anomalyService.activeAnomalies()];
    const leaving = this.leavingMap();
    if (leaving.size === 0) {
      return active;
    }

    const activeIds = new Set(active.map((item) => item.id));
    const missing = [...leaving.values()]
      .filter((entry) => !activeIds.has(entry.anomaly.id))
      .sort((a, b) => a.index - b.index);

    for (const entry of missing) {
      const insertAt = Math.min(Math.max(0, entry.index), active.length);
      active.splice(insertAt, 0, entry.anomaly);
    }

    return active;
  });

  constructor() {
    // Reactively accept coordinates picked on the map
    effect(() => {
      const coords = this.anomalyService.selectedCoordinates?.() ?? null;
      if (!coords) {
        return;
      }
      const lng = Number(coords[0].toFixed(4));
      const lat = Number(coords[1].toFixed(4));
      this.longitude.set(lng);
      this.latitude.set(lat);
      this.selectedPresetId.set(null);
      this.errorMessage.set(null);
      if (this.isFormOpen()) {
        this.syncDraftDisruption();
      }
    });

    // Clear stale success text if a disruption is cleared elsewhere (e.g. map popup)
    this.anomalyService.anomalyEvents$
      ?.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (event.eventType === 'CLEARED') {
          this.successMessage.set(null);
        }
      });

    this.destroyRef.onDestroy(() => {
      for (const timer of this.leaveTimers.values()) {
        clearTimeout(timer);
      }
      this.leaveTimers.clear();
      if (this.isFormOpen()) {
        this.anomalyService.setDraftDisruption?.(null);
        this.anomalyService.setDroppingOnMap(false);
      }
    });
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.anomalyService.isDroppingOnMap()) {
      this.anomalyService.setDroppingOnMap(false);
    }
  }

  typeLabel(type: AnomalyType): string {
    return DISRUPTION_TYPES[type].label;
  }

  severityLabel(severity: AnomalySeverity): string {
    return SEVERITY_LABELS[severity];
  }

  isLeaving(id: string): boolean {
    return this.leavingMap().has(id);
  }

  openForm(): void {
    const defaultPreset = CORRIDOR_PRESETS[0];
    this.selectedPresetId.set(defaultPreset.id);
    this.selectedType.set(defaultPreset.type);
    this.selectedSeverity.set(defaultPreset.severity);
    this.radiusMeters.set(defaultPreset.radiusMeters);
    this.latitude.set(defaultPreset.latitude);
    this.longitude.set(defaultPreset.longitude);
    this.clearMessages();
    this.isFormOpen.set(true);
    this.syncDraftDisruption();
  }

  cancelForm(): void {
    this.isFormOpen.set(false);
    this.anomalyService.setDroppingOnMap(false);
    this.anomalyService.setDraftDisruption?.(null);
    this.errorMessage.set(null);
  }

  applyPreset(preset: AnomalyPreset): void {
    this.selectedPresetId.set(preset.id);
    this.selectedType.set(preset.type);
    this.selectedSeverity.set(preset.severity);
    this.radiusMeters.set(preset.radiusMeters);
    this.latitude.set(preset.latitude);
    this.longitude.set(preset.longitude);
    this.errorMessage.set(null);
    this.syncDraftDisruption();
  }

  selectType(type: AnomalyType): void {
    this.selectedType.set(type);
    this.errorMessage.set(null);
    this.syncDraftDisruption();
  }

  selectSeverity(severity: AnomalySeverity): void {
    this.selectedSeverity.set(severity);
    this.errorMessage.set(null);
    this.syncDraftDisruption();
  }

  onRadiusInput(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    if (!Number.isNaN(value)) {
      this.radiusMeters.set(value);
    }
    this.errorMessage.set(null);
    this.syncDraftDisruption();
  }

  onLatitudeInput(event: Event): void {
    const raw = (event.target as HTMLInputElement).value.trim();
    const parsed = raw === '' || Number.isNaN(Number(raw)) ? null : Number(raw);
    this.latitude.set(parsed);
    this.selectedPresetId.set(null);
    this.errorMessage.set(null);
    this.syncDraftDisruption();
  }

  onLongitudeInput(event: Event): void {
    const raw = (event.target as HTMLInputElement).value.trim();
    const parsed = raw === '' || Number.isNaN(Number(raw)) ? null : Number(raw);
    this.longitude.set(parsed);
    this.selectedPresetId.set(null);
    this.errorMessage.set(null);
    this.syncDraftDisruption();
  }

  togglePickOnMap(): void {
    this.anomalyService.setDroppingOnMap(!this.anomalyService.isDroppingOnMap());
  }

  onSubmit(event?: Event): void {
    event?.preventDefault();
    this.clearMessages();

    const lat = this.latitude();
    const lng = this.longitude();

    if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      this.errorMessage.set(UI_ERRORS.MISSING_COORDINATES);
      return;
    }

    if (!this.anomalyService.isWithinKlangValley(lng, lat)) {
      this.errorMessage.set(UI_ERRORS.OUT_OF_BOUNDS);
      return;
    }

    const request: AnomalyInjectRequest = {
      anomalyType: this.selectedType(),
      severity: this.selectedSeverity(),
      latitude: lat,
      longitude: lng,
      radiusMeters: this.radiusMeters(),
    };

    this.isSubmitting.set(true);
    this.anomalyService.injectAnomaly(request).subscribe({
      next: (res) => {
        this.isSubmitting.set(false);
        this.isFormOpen.set(false);
        this.anomalyService.setDroppingOnMap(false);
        this.anomalyService.setDraftDisruption?.(null);

        const label = DISRUPTION_TYPES[res.anomalyType]?.label ?? res.anomalyType;
        const count = res.affectedRouteIds?.length ?? 0;
        const routesWord =
          count === 0 ? 'No routes' : count === 1 ? '1 route' : `${count} routes`;
        this.successMessage.set(`${label} ${res.anomalyId} added. ${routesWord} affected.`);

        this.fleetService.fetchFleetState().subscribe();
      },
      error: (err) => {
        this.isSubmitting.set(false);
        this.errorMessage.set(formatBackendError(err, 'Could not add disruption. Try again.'));
      },
    });
  }

  clearDisruption(anomaly: NetworkAnomaly): void {
    if (this.isLeaving(anomaly.id)) {
      return;
    }
    this.clearMessages();

    const activeIndex = this.anomalyService
      .activeAnomalies()
      .findIndex((item) => item.id === anomaly.id);
    const nextLeaving = new Map(this.leavingMap());
    nextLeaving.set(anomaly.id, {
      anomaly,
      index: activeIndex >= 0 ? activeIndex : 0,
    });
    this.leavingMap.set(nextLeaving);

    this.anomalyService.clearAnomaly(anomaly.id).subscribe({
      next: () => {
        this.fleetService.fetchFleetState().subscribe();

        if (this.prefersReducedMotion()) {
          this.finishLeaving(anomaly.id);
          return;
        }

        const timer = setTimeout(() => this.finishLeaving(anomaly.id), LEAVING_FALLBACK_MS);
        this.leaveTimers.set(anomaly.id, timer);
      },
      error: (err) => {
        this.finishLeaving(anomaly.id);
        this.errorMessage.set(formatBackendError(err, 'Could not clear disruption. Try again.'));
      },
    });
  }

  onRowAnimationEnd(_event: Event, id: string): void {
    if (this.isLeaving(id)) {
      this.finishLeaving(id);
    }
  }

  finishLeaving(id: string): void {
    const timer = this.leaveTimers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.leaveTimers.delete(id);
    }
    const current = this.leavingMap();
    if (!current.has(id)) {
      return;
    }
    const next = new Map(current);
    next.delete(id);
    this.leavingMap.set(next);
  }

  clearAll(): void {
    this.clearMessages();
    this.anomalyService.clearAllAnomalies().subscribe({
      next: (res) => {
        for (const timer of this.leaveTimers.values()) {
          clearTimeout(timer);
        }
        this.leaveTimers.clear();
        this.leavingMap.set(new Map());
        this.successMessage.set(`All disruptions cleared (${res.clearedCount}).`);
        this.fleetService.fetchFleetState().subscribe();
      },
      error: (err) => {
        this.errorMessage.set(formatBackendError(err, 'Could not clear disruptions. Try again.'));
      },
    });
  }

  private syncDraftDisruption(): void {
    if (!this.isFormOpen()) {
      this.anomalyService.setDraftDisruption?.(null);
      return;
    }

    const lat = this.latitude();
    const lng = this.longitude();
    const radiusMeters = this.radiusMeters();

    if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      this.anomalyService.setDraftDisruption?.(null);
      return;
    }

    this.anomalyService.setDraftDisruption?.({
      longitude: lng,
      latitude: lat,
      radiusMeters,
    });
  }

  private prefersReducedMotion(): boolean {
    return (
      typeof window !== 'undefined' &&
      !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    );
  }

  private clearMessages(): void {
    this.successMessage.set(null);
    this.errorMessage.set(null);
  }
}
