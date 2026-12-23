import { AnomalySeverity, AnomalyType } from '../models/anomaly.model';
import { EventCategory, LogEntry } from '../models/event-log.model';
import { CargoPriority, FleetVehicle, VehicleStatus } from '../models/fleet.model';

export const TRUCK_STATUS_DISPLAY: Record<VehicleStatus, { label: string; color: string }> = {
  NOMINAL: { label: 'On route', color: '#00633e' },
  INTERSECTED: { label: 'Disruption ahead', color: '#ac1b18' },
  DISRUPTED: { label: 'Disrupted', color: '#ac1b18' },
  REROUTING: { label: 'Rerouting', color: '#0d53af' },
  IDLE: { label: 'Idle', color: '#55655d' },
};

export const CARGO_LABELS: Record<CargoPriority, string> = {
  5: 'Medical',
  4: 'Cold chain',
  3: 'Express parcels',
  2: 'Retail restock',
  1: 'Bulk cargo',
};

export const DISRUPTION_TYPES: Record<AnomalyType, { label: string; iconPath: string }> = {
  ROAD_CLOSURE: { label: 'Road closure', iconPath: 'M5 12h14' },
  CONGESTION: { label: 'Congestion', iconPath: 'M7 7h10M7 12h10M7 17h10' },
  WEATHER: { label: 'Severe weather', iconPath: 'M9 6l-2 5M15 6l-2 5M11 14l-2 5M17 14l-2 5' },
  ACCIDENT: { label: 'Accident', iconPath: 'M12 5v8M12 18v.01' },
};

export const SEVERITY_LABELS: Record<AnomalySeverity, string> = {
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  CRITICAL: 'Critical',
};

export const ACTIVITY_CATEGORY_LABELS: Record<LogEntry['category'], string> = {
  NEGOTIATION: 'Right of way',
  REROUTE: 'Detour',
  ANOMALY: 'Disruption',
  TELEMETRY: 'Truck status',
  SYSTEM: 'Cleared',
};

export const ACTIVITY_FILTER_OPTIONS: ReadonlyArray<{ key: EventCategory; label: string }> = [
  { key: 'ALL', label: 'All' },
  { key: 'NEGOTIATION', label: 'Right of way' },
  { key: 'REROUTE', label: 'Detour' },
  { key: 'ANOMALY', label: 'Disruption' },
  { key: 'TELEMETRY', label: 'Truck status' },
];

export function buildFleetHeadline(vehicles: readonly Pick<FleetVehicle, 'status'>[]): string {
  const total = vehicles.length;
  if (total === 0) {
    return 'No trucks on the road';
  }

  const disrupted = vehicles.filter(
    (vehicle) => vehicle.status === 'DISRUPTED' || vehicle.status === 'INTERSECTED'
  ).length;
  const rerouting = vehicles.filter((vehicle) => vehicle.status === 'REROUTING').length;

  if (disrupted > 0 && rerouting > 0) {
    return `${disrupted} disrupted, ${rerouting} rerouting`;
  }
  if (disrupted > 0) {
    return `${disrupted} of ${total} trucks disrupted`;
  }
  if (rerouting > 0) {
    return `${rerouting} of ${total} trucks rerouting`;
  }
  return `All ${total} trucks on route`;
}

export const UI_ERRORS = {
  BACKEND_UNREACHABLE:
    'The ASTRA backend is not reachable. Check that it is running, then try again.',
  MISSING_COORDINATES:
    'Choose a trouble spot, pick a place on the map or type its coordinates.',
  OUT_OF_BOUNDS:
    'That place is outside the Klang Valley. Use latitude 2.90 to 3.30 and longitude 101.40 to 101.90.',
  ROUTING_UNAVAILABLE:
    'The routing service is not reachable. Check that it is running, then try again.',
} as const;

const UNREACHABLE_HTTP_STATUSES = new Set([0, 502, 504]);

export function isBackendUnreachableError(err: unknown): boolean {
  if (err instanceof TypeError) {
    return true;
  }
  if (err !== null && typeof err === 'object' && 'status' in err) {
    const status = (err as { status: unknown }).status;
    return typeof status === 'number' && UNREACHABLE_HTTP_STATUSES.has(status);
  }
  return false;
}

function cleanMessage(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed.startsWith('Http failure response') ||
    trimmed.startsWith('<')
  ) {
    return null;
  }
  return trimmed;
}

export function formatBackendError(
  err: unknown,
  fallback = 'Something went wrong. Try again in a moment.'
): string {
  if (isBackendUnreachableError(err)) {
    return UI_ERRORS.BACKEND_UNREACHABLE;
  }

  if (err !== null && typeof err === 'object') {
    const candidate = err as { status?: unknown; error?: unknown; message?: unknown };
    if (candidate.status === 503) {
      return UI_ERRORS.ROUTING_UNAVAILABLE;
    }

    const body = candidate.error;
    if (body !== null && typeof body === 'object') {
      const payload = body as { message?: unknown; detail?: unknown };
      const detail = cleanMessage(payload.message) ?? cleanMessage(payload.detail);
      if (detail) {
        return detail;
      }
    }

    const bodyText = cleanMessage(body);
    if (bodyText) {
      return bodyText;
    }

    const errMessage = cleanMessage(candidate.message);
    if (errMessage) {
      return errMessage;
    }
  }

  return fallback;
}
