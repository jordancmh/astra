import { HttpErrorResponse } from '@angular/common/http';
import {
  ACTIVITY_CATEGORY_LABELS,
  ACTIVITY_FILTER_OPTIONS,
  buildFleetHeadline,
  CARGO_LABELS,
  DISRUPTION_TYPES,
  formatBackendError,
  isBackendUnreachableError,
  MAP_PAINT_COLORS,
  SEVERITY_LABELS,
  TRUCK_STATUS_DISPLAY,
  UI_ERRORS,
} from './display.constants';
import { VehicleStatus } from '../models/fleet.model';

describe('display.constants', () => {
  describe('TRUCK_STATUS_DISPLAY', () => {
    it('should map every vehicle status to plain words without using hazard yellow', () => {
      const expected: Record<VehicleStatus, { label: string; color: string }> = {
        NOMINAL: { label: 'On route', color: '#00633e' },
        INTERSECTED: { label: 'Disruption ahead', color: '#ac1b18' },
        DISRUPTED: { label: 'Disrupted', color: '#ac1b18' },
        REROUTING: { label: 'Rerouting', color: '#0d53af' },
        IDLE: { label: 'Idle', color: '#55655d' },
      };

      expect(TRUCK_STATUS_DISPLAY).toEqual(expected);

      for (const entry of Object.values(TRUCK_STATUS_DISPLAY)) {
        expect(entry.color.toLowerCase()).not.toBe('#f6cb1f');
      }
    });

    it('should define MAP_PAINT_COLORS matching road-sign tokens with hazard distinct from truck statuses', () => {
      expect(MAP_PAINT_COLORS).toEqual({
        onRoute: '#00633e',
        rerouting: '#0d53af',
        disrupted: '#ac1b18',
        idle: '#55655d',
        ink: '#12261d',
        hazard: '#f6cb1f',
        hazardInk: '#2f2604',
        white: '#ffffff',
      });

      const truckColors = Object.values(TRUCK_STATUS_DISPLAY).map((entry) =>
        entry.color.toLowerCase()
      );
      expect(truckColors).not.toContain(MAP_PAINT_COLORS.hazard.toLowerCase());
    });
  });

  describe('label maps', () => {
    it('should define plain cargo, disruption, severity, and activity labels', () => {
      expect(CARGO_LABELS[5]).toBe('Medical');
      expect(CARGO_LABELS[1]).toBe('Bulk cargo');
      expect(DISRUPTION_TYPES.ROAD_CLOSURE.label).toBe('Road closure');
      expect(DISRUPTION_TYPES.WEATHER.label).toBe('Severe weather');
      expect(SEVERITY_LABELS.CRITICAL).toBe('Critical');
      expect(ACTIVITY_CATEGORY_LABELS.NEGOTIATION).toBe('Right of way');
      expect(ACTIVITY_CATEGORY_LABELS.REROUTE).toBe('Detour');
      expect(ACTIVITY_CATEGORY_LABELS.ANOMALY).toBe('Disruption');
      expect(ACTIVITY_CATEGORY_LABELS.TELEMETRY).toBe('Truck status');
      expect(ACTIVITY_FILTER_OPTIONS.map((o) => o.key)).toEqual([
        'ALL',
        'NEGOTIATION',
        'REROUTE',
        'ANOMALY',
        'TELEMETRY',
      ]);
    });
  });

  describe('buildFleetHeadline', () => {
    it('should return empty headline when there are no trucks', () => {
      expect(buildFleetHeadline([])).toBe('No trucks on the road');
    });

    it('should return all on route when no trucks are disrupted or rerouting', () => {
      expect(
        buildFleetHeadline([
          { status: 'NOMINAL' },
          { status: 'NOMINAL' },
          { status: 'IDLE' },
        ])
      ).toBe('All 3 trucks on route');
    });

    it('should count both DISRUPTED and INTERSECTED as disrupted', () => {
      expect(
        buildFleetHeadline([
          { status: 'DISRUPTED' },
          { status: 'INTERSECTED' },
          { status: 'NOMINAL' },
          { status: 'NOMINAL' },
          { status: 'NOMINAL' },
        ])
      ).toBe('2 of 5 trucks disrupted');
    });

    it('should return rerouting headline when trucks are taking detours', () => {
      expect(
        buildFleetHeadline([
          { status: 'REROUTING' },
          { status: 'REROUTING' },
          { status: 'NOMINAL' },
        ])
      ).toBe('2 of 3 trucks rerouting');
    });

    it('should name both counts when trucks are disrupted and rerouting', () => {
      expect(
        buildFleetHeadline([
          { status: 'INTERSECTED' },
          { status: 'REROUTING' },
          { status: 'REROUTING' },
          { status: 'NOMINAL' },
        ])
      ).toBe('1 disrupted, 2 rerouting');
    });
  });

  describe('isBackendUnreachableError and formatBackendError', () => {
    it('should treat HTTP statuses 0, 502, and 504 and TypeError as unreachable', () => {
      for (const status of [0, 502, 504]) {
        const err = new HttpErrorResponse({ status, statusText: 'Gateway error' });
        expect(isBackendUnreachableError(err)).toBeTrue();
        expect(formatBackendError(err)).toBe(UI_ERRORS.BACKEND_UNREACHABLE);
      }

      const typeErr = new TypeError('Failed to fetch');
      expect(isBackendUnreachableError(typeErr)).toBeTrue();
      expect(formatBackendError(typeErr)).toBe(UI_ERRORS.BACKEND_UNREACHABLE);
    });

    it('should return routing unavailable message for HTTP 503', () => {
      const err = new HttpErrorResponse({ status: 503, statusText: 'Service Unavailable' });
      expect(isBackendUnreachableError(err)).toBeFalse();
      expect(formatBackendError(err)).toBe(UI_ERRORS.ROUTING_UNAVAILABLE);
    });

    it('should use backend JSON error.message or error.detail when provided', () => {
      const msgErr = new HttpErrorResponse({
        status: 400,
        error: { message: 'Radius must be between 200 and 2000 metres.' },
      });
      expect(formatBackendError(msgErr)).toBe('Radius must be between 200 and 2000 metres.');

      const detailErr = new HttpErrorResponse({
        status: 422,
        error: { detail: 'Coordinates could not be parsed.' },
      });
      expect(formatBackendError(detailErr)).toBe('Coordinates could not be parsed.');
    });

    it('should strip Angular Http failure response text and use fallback on HTTP 500', () => {
      const err = new HttpErrorResponse({
        status: 500,
        statusText: 'Internal Server Error',
        url: 'http://localhost:8080/api/v1/anomalies',
      });
      expect(formatBackendError(err, 'Could not add disruption. Try again.')).toBe(
        'Could not add disruption. Try again.'
      );
    });

    it('should return plain Error message', () => {
      expect(formatBackendError(new Error(UI_ERRORS.OUT_OF_BOUNDS))).toBe(UI_ERRORS.OUT_OF_BOUNDS);
    });
  });
});
