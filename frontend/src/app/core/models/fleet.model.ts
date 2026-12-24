import { GeoJsonLineString } from './route.model';

export type VehicleStatus = 'NOMINAL' | 'INTERSECTED' | 'DISRUPTED' | 'REROUTING' | 'IDLE';

export type CargoPriority = 1 | 2 | 3 | 4 | 5;

export interface FleetVehicle {
  id: string;
  routeId: string;
  latitude: number;
  longitude: number;
  bearing: number;
  speedKmh: number;
  cargoPriority: CargoPriority;
  status: VehicleStatus;
  intersectedAnomalyId: string | null;
  updatedAt: string;
}

export interface FleetRoute {
  id: string;
  vehicleId: string;
  status: string;
  geometry: GeoJsonLineString;
  distanceMeters: number;
  estimatedTimeMs: number;
}

export interface FleetSummary {
  total: number;
  nominal: number;
  rerouting: number;
  disrupted: number;
}

export interface FleetStateResponse {
  summary: FleetSummary;
  vehicles: FleetVehicle[];
  routes: FleetRoute[];
  timestamp: string;
}

export interface SimulationStatus {
  running: boolean;
  vehicleCount: number;
  tickCount: number;
  message: string;
}

export interface FleetEvent {
  id: string;
  vehicleId: string;
  eventType: 'STATUS_CHANGE' | 'ANOMALY_DETECTED' | 'REROUTED' | 'SEEDED';
  previousStatus?: VehicleStatus;
  currentStatus: VehicleStatus;
  message: string;
  timestamp: Date;
}

export const CARGO_PRIORITY_CONFIG: Record<
  CargoPriority,
  { label: string; desc: string; color: string }
> = {
  5: {
    label: 'P5 Medical',
    desc: 'Medical',
    color: '#ef4444',
  },
  4: {
    label: 'P4 Cold chain',
    desc: 'Cold chain',
    color: '#f59e0b',
  },
  3: {
    label: 'P3 Express parcels',
    desc: 'Express parcels',
    color: '#3b82f6',
  },
  2: {
    label: 'P2 Retail restock',
    desc: 'Retail restock',
    color: '#94a3b8',
  },
  1: {
    label: 'P1 Bulk cargo',
    desc: 'Bulk cargo',
    color: '#64748b',
  },
};

export const VEHICLE_STATUS_CONFIG: Record<
  VehicleStatus,
  { label: string; color: string }
> = {
  NOMINAL: {
    label: 'On route',
    color: '#00633e',
  },
  INTERSECTED: {
    label: 'Disruption ahead',
    color: '#ac1b18',
  },
  DISRUPTED: {
    label: 'Disrupted',
    color: '#ac1b18',
  },
  REROUTING: {
    label: 'Rerouting',
    color: '#0d53af',
  },
  IDLE: {
    label: 'Idle',
    color: '#55655d',
  },
};
