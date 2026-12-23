import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { AnomalyService } from '../../core/services/anomaly.service';
import { FleetTelemetryService } from '../../core/services/fleet-telemetry.service';
import { GlassPanelDirective } from '../../shared/glass-panel.directive';
import { AnomalyActionBarComponent } from '../anomalies/anomaly-action-bar.component';
import { EventLogComponent } from '../events/event-log.component';
import { FleetTelemetrySidebarComponent } from '../fleet/fleet-telemetry-sidebar.component';
import { MapViewComponent } from '../map/map-view.component';

const STALE_THRESHOLD_MS = 6000;

@Component({
  selector: 'app-dashboard-shell',
  standalone: true,
  imports: [
    MapViewComponent,
    FleetTelemetrySidebarComponent,
    AnomalyActionBarComponent,
    EventLogComponent,
    GlassPanelDirective,
  ],
  templateUrl: './dashboard-shell.component.html',
  styleUrl: './dashboard-shell.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardShellComponent {
  readonly anomalyService = inject(AnomalyService);
  readonly fleetService = inject(FleetTelemetryService);
  private readonly destroyRef = inject(DestroyRef);

  readonly now = signal<Date>(new Date());

  readonly clockText = computed<string>(() => {
    const date = this.now();
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${hours}:${minutes}:${seconds}`;
  });

  readonly connectionState = computed<{ text: string; down: boolean }>(() => {
    const currentNow = this.now();

    if (!this.fleetService.hasCheckedBackend()) {
      return { text: 'Connecting', down: false };
    }

    if (!this.fleetService.isBackendReachable()) {
      return { text: 'Backend not reachable', down: true };
    }

    const lastSynced = this.fleetService.lastSyncedAt();
    if (lastSynced) {
      const elapsedMs = currentNow.getTime() - lastSynced.getTime();
      if (elapsedMs > STALE_THRESHOLD_MS) {
        return {
          text: `No update for ${Math.floor(elapsedMs / 1000)} s`,
          down: true,
        };
      }
    }

    return { text: 'Live', down: false };
  });

  constructor() {
    const clockInterval = setInterval(() => {
      this.now.set(new Date());
    }, 1000);

    this.destroyRef.onDestroy(() => {
      clearInterval(clockInterval);
    });
  }

  cancelPicking(): void {
    this.anomalyService.setDroppingOnMap(false);
  }
}
