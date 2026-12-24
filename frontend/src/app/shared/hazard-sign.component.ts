import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { AnomalyType } from '../core/models/anomaly.model';
import { DISRUPTION_TYPES } from '../core/constants/display.constants';

@Component({
  selector: 'app-hazard-sign',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="sign" aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="3"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path [attr.d]="iconPath()" />
      </svg>
    </span>
  `,
})
export class HazardSignComponent {
  readonly type = input.required<AnomalyType>();
  protected readonly iconPath = computed(() => DISRUPTION_TYPES[this.type()].iconPath);
}
