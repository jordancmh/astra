import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import {
  ACTIVITY_CATEGORY_LABELS,
  ACTIVITY_FILTER_OPTIONS,
} from '../../core/constants/display.constants';
import { EventCategory, LogEntry } from '../../core/models/event-log.model';
import { EventLogService } from '../../core/services/event-log.service';
import { GlassPanelDirective } from '../../shared/glass-panel.directive';

@Component({
  selector: 'app-event-log',
  standalone: true,
  imports: [GlassPanelDirective],
  templateUrl: './event-log.component.html',
  styleUrl: './event-log.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'event-panel',
  },
})
export class EventLogComponent {
  readonly logService = inject(EventLogService);
  readonly filterOptions = ACTIVITY_FILTER_OPTIONS;

  categoryLabel(category: LogEntry['category']): string {
    return ACTIVITY_CATEGORY_LABELS[category];
  }

  categoryCount(category: EventCategory): number {
    return this.logService.categoryCounts()[category] ?? 0;
  }

  formatTime(timestamp: Date | string): string {
    const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${hours}:${minutes}:${seconds}`;
  }

  onToggleDrawer(): void {
    this.logService.toggleDrawer();
  }

  onFilterSelect(category: EventCategory): void {
    this.logService.setCategoryFilter(category);
  }

  onClearLog(): void {
    this.logService.clearLocalLog();
  }
}
