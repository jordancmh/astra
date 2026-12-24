import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { EventLogService } from '../../core/services/event-log.service';
import { EventLogComponent } from './event-log.component';

describe('EventLogComponent', () => {
  let component: EventLogComponent;
  let fixture: ComponentFixture<EventLogComponent>;
  let logService: EventLogService;
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [EventLogComponent],
      providers: [EventLogService, provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    logService = TestBed.inject(EventLogService);
    fixture = TestBed.createComponent(EventLogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();

    const initialReqs = httpMock.match(
      (req) =>
        req.url.includes('/events') ||
        req.url.includes('/fleet') ||
        req.url.includes('/simulation')
    );
    for (const req of initialReqs) {
      req.flush([]);
    }
  });

  afterEach(() => {
    fixture?.destroy();
    httpMock.verify();
  });

  it('should render glass Activity panel collapsed by default with empty message', () => {
    const el = fixture.nativeElement as HTMLElement;
    const section = el.querySelector('section.glass');
    expect(section?.getAttribute('aria-label')).toBe('Activity');

    const ticker = el.querySelector('button.ticker-bar') as HTMLButtonElement;
    expect(ticker).not.toBeNull();
    expect(ticker.type).toBe('button');
    expect(ticker.getAttribute('aria-expanded')).toBe('false');
    expect(ticker.querySelector('.title')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Activity 0'
    );
    expect(ticker.querySelector('.latest')?.textContent?.trim()).toBe('Nothing has happened yet');
    expect(ticker.querySelector('svg')?.classList.contains('open')).toBeFalse();
    expect(el.querySelector('.drawer-body')).toBeNull();
  });

  it('should show count and newest message when closed', () => {
    logService.addEntry({
      id: 'e-1',
      timestamp: new Date(2026, 10, 23, 14, 5, 9),
      category: 'ANOMALY',
      message: 'Road closure added, routes affected: 2',
      severity: 'HIGH',
      source: 'ANOMALY_SERVICE',
    });
    logService.addEntry({
      id: 'e-2',
      timestamp: new Date(2026, 10, 23, 14, 6, 12),
      category: 'REROUTE',
      message: 'V-001 is taking a detour',
      severity: 'MEDIUM',
      source: 'FLEET_SERVICE',
    });
    fixture.detectChanges();

    const ticker = fixture.nativeElement.querySelector('button.ticker-bar') as HTMLButtonElement;
    expect(ticker.querySelector('.title')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Activity 2'
    );
    expect(ticker.querySelector('.latest')?.textContent?.trim()).toBe('V-001 is taking a detour');
  });

  it('should render Activity, nothing yet state when opened with no events', () => {
    const el = fixture.nativeElement as HTMLElement;
    const ticker = el.querySelector('button.ticker-bar') as HTMLButtonElement;

    ticker.click();
    fixture.detectChanges();

    expect(ticker.getAttribute('aria-expanded')).toBe('true');
    expect(ticker.querySelector('.latest')).toBeNull();
    expect(ticker.querySelector('svg')?.classList.contains('open')).toBeTrue();

    const pills = Array.from(el.querySelectorAll('.filter-pill')) as HTMLButtonElement[];
    expect(pills.map((p) => p.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'All 0',
      'Right of way 0',
      'Detour 0',
      'Disruption 0',
      'Truck status 0',
    ]);
    expect(pills[0].getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('.clear-btn')?.textContent?.trim()).toBe('Clear list');

    const list = el.querySelector('ol') as HTMLOListElement;
    expect(list.getAttribute('tabindex')).toBe('0');
    expect(list.getAttribute('aria-label')).toBe('Events, newest first');
    expect(list.querySelector('li.empty')?.textContent?.trim()).toBe(
      'Nothing here yet. Detours and right-of-way decisions appear as trucks make them.'
    );
  });

  it('should render 3-column rows, plain category labels including Cleared, filter pills, and Clear list', () => {
    logService.setDrawerOpen(true);
    logService.addEntry({
      id: 'e-1',
      timestamp: new Date(2026, 10, 23, 8, 5, 3),
      category: 'NEGOTIATION',
      message: 'Right-of-way granted to V-001',
      severity: 'HIGH',
      source: 'BACKEND',
    });
    logService.addEntry({
      id: 'e-2',
      timestamp: new Date(2026, 10, 23, 8, 6, 4),
      category: 'REROUTE',
      message: 'V-005 is taking a detour',
      severity: 'MEDIUM',
      source: 'FLEET_SERVICE',
    });
    logService.addEntry({
      id: 'e-3',
      timestamp: new Date(2026, 10, 23, 8, 7, 5),
      category: 'ANOMALY',
      message: 'Road closure added, routes affected: 2',
      severity: 'HIGH',
      source: 'ANOMALY_SERVICE',
    });
    logService.addEntry({
      id: 'e-4',
      timestamp: new Date(2026, 10, 23, 8, 8, 6),
      category: 'TELEMETRY',
      message: 'V-001 is now on route',
      severity: 'LOW',
      source: 'FLEET_SERVICE',
    });
    logService.addEntry({
      id: 'e-5',
      timestamp: new Date(2026, 10, 23, 8, 9, 7),
      category: 'SYSTEM',
      message: 'Disruption D-001 cleared',
      severity: 'LOW',
      source: 'ANOMALY_SERVICE',
    });
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const pills = Array.from(el.querySelectorAll('.filter-pill')) as HTMLButtonElement[];
    expect(pills.map((p) => p.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'All 5',
      'Right of way 1',
      'Detour 1',
      'Disruption 1',
      'Truck status 1',
    ]);

    const rows = Array.from(el.querySelectorAll('ol li')) as HTMLLIElement[];
    expect(rows.length).toBe(5);

    expect(rows[0].querySelector('time.num')?.textContent?.trim()).toBe('08:09:07');
    expect(rows[0].querySelector('.category')?.getAttribute('data-category')).toBe('SYSTEM');
    expect(rows[0].querySelector('.category')?.textContent?.trim()).toBe('Cleared');
    expect(rows[0].querySelector('.message')?.textContent?.trim()).toBe('Disruption D-001 cleared');

    expect(rows[4].querySelector('.category')?.textContent?.trim()).toBe('Right of way');
    expect(rows[3].querySelector('.category')?.textContent?.trim()).toBe('Detour');
    expect(rows[2].querySelector('.category')?.textContent?.trim()).toBe('Disruption');
    expect(rows[1].querySelector('.category')?.textContent?.trim()).toBe('Truck status');

    // Filter to Right of way
    pills[1].click();
    fixture.detectChanges();
    expect(pills[1].getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelectorAll('ol li').length).toBe(1);
    expect(el.querySelector('ol li .message')?.textContent?.trim()).toBe(
      'Right-of-way granted to V-001'
    );

    // Clear list keeps drawer open and shows empty message
    (el.querySelector('.clear-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(logService.isDrawerOpen()).toBeTrue();
    expect(logService.totalCount()).toBe(0);
    expect(el.querySelector('ol li.empty')?.textContent?.trim()).toBe(
      'Nothing here yet. Detours and right-of-way decisions appear as trucks make them.'
    );
  });
});
