import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  CARGO_LABELS,
  TRUCK_STATUS_DISPLAY,
  UI_ERRORS,
  buildFleetHeadline,
  formatBackendError,
} from '../../core/constants/display.constants';
import {
  CargoPriority,
  FleetRoute,
  FleetVehicle,
  VehicleStatus,
} from '../../core/models/fleet.model';
import { FleetTelemetryService } from '../../core/services/fleet-telemetry.service';

export type FleetFilterKey = 'ALL' | 'DISRUPTED' | 'REROUTING' | 'NOMINAL';

const FLEET_FILTERS: ReadonlyArray<{ key: FleetFilterKey; label: string }> = [
  { key: 'ALL', label: 'All' },
  { key: 'DISRUPTED', label: 'Disrupted' },
  { key: 'REROUTING', label: 'Rerouting' },
  { key: 'NOMINAL', label: 'On route' },
];

@Component({
  selector: 'app-fleet-telemetry-sidebar',
  standalone: true,
  templateUrl: './fleet-telemetry-sidebar.component.html',
  styleUrl: './fleet-telemetry-sidebar.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'fleet-body',
  },
})
export class FleetTelemetrySidebarComponent {
  readonly fleetService = inject(FleetTelemetryService);

  readonly filters = FLEET_FILTERS;
  readonly actionError = signal<string | null>(null);

  readonly headline = computed(() => buildFleetHeadline(this.fleetService.vehicles()));
  readonly hasVehicles = computed(() => this.fleetService.vehicles().length > 0);

  readonly filterCounts = computed<Record<FleetFilterKey, number>>(() => {
    const vehicles = this.fleetService.vehicles();
    let disrupted = 0;
    let rerouting = 0;
    let nominal = 0;

    for (const vehicle of vehicles) {
      if (vehicle.status === 'DISRUPTED' || vehicle.status === 'INTERSECTED') {
        disrupted++;
      } else if (vehicle.status === 'REROUTING') {
        rerouting++;
      } else if (vehicle.status === 'NOMINAL') {
        nominal++;
      }
    }

    return {
      ALL: vehicles.length,
      DISRUPTED: disrupted,
      REROUTING: rerouting,
      NOMINAL: nominal,
    };
  });

  readonly routeByKey = computed(() => {
    const map = new Map<string, FleetRoute>();
    for (const route of this.fleetService.routes?.() ?? []) {
      map.set(route.id, route);
      map.set(route.vehicleId, route);
    }
    return map;
  });

  readonly errorMessage = computed<string | null>(() => {
    const actionErr = this.actionError();
    if (actionErr) {
      return actionErr;
    }
    if (this.fleetService.hasCheckedBackend?.() && !this.fleetService.isBackendReachable?.()) {
      return UI_ERRORS.BACKEND_UNREACHABLE;
    }
    return null;
  });

  statusDisplay(status: VehicleStatus): { label: string; color: string } {
    return TRUCK_STATUS_DISPLAY[status];
  }

  cargoLabel(priority: CargoPriority): string {
    return CARGO_LABELS[priority];
  }

  formatSpeed(speedKmh: number): string {
    return `${Math.round(speedKmh)} km/h`;
  }

  formatHeading(bearing: number): string {
    return `${Math.round(bearing)}°`;
  }

  formatPosition(vehicle: FleetVehicle): string {
    return `${vehicle.latitude.toFixed(4)}, ${vehicle.longitude.toFixed(4)}`;
  }

  formatRouteLength(vehicle: FleetVehicle): string | null {
    const routes = this.routeByKey();
    const route = routes.get(vehicle.routeId) ?? routes.get(vehicle.id);
    if (!route || route.distanceMeters <= 0 || route.estimatedTimeMs <= 0) {
      return null;
    }
    const km = (route.distanceMeters / 1000).toFixed(1).replace(/\.0$/, '');
    const min = Math.max(1, Math.round(route.estimatedTimeMs / 60000));
    return `${km} km, about ${min} min`;
  }

  seedFleet(): void {
    this.actionError.set(null);
    this.fleetService.seedFleet().subscribe({
      next: () => this.actionError.set(null),
      error: (err) => {
        this.actionError.set(formatBackendError(err, 'Could not load demo trucks. Try again.'));
      },
    });
  }

  toggleSimulation(): void {
    this.actionError.set(null);
    const request$ = this.fleetService.isSimulationRunning()
      ? this.fleetService.pauseSimulation()
      : this.fleetService.startSimulation();

    request$.subscribe({
      next: () => this.actionError.set(null),
      error: (err) => {
        this.actionError.set(
          formatBackendError(err, 'Could not update truck movement. Try again.')
        );
      },
    });
  }

  resetSimulation(): void {
    this.actionError.set(null);
    this.fleetService.resetSimulation().subscribe({
      next: () => this.actionError.set(null),
      error: (err) => {
        this.actionError.set(formatBackendError(err, 'Could not remove trucks. Try again.'));
      },
    });
  }

  selectVehicle(id: string): void {
    this.fleetService.selectVehicle(this.fleetService.selectedVehicleId() === id ? null : id);
  }

  setFilter(filter: FleetFilterKey): void {
    this.fleetService.setStatusFilter(filter);
  }
}
