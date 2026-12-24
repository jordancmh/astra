import { Component, NgZone, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { GlassPanelDirective } from './glass-panel.directive';

@Component({
  standalone: true,
  imports: [GlassPanelDirective],
  template: `<div class="panel" appGlass [animateEntrance]="animateEntrance()">Content</div>`,
})
class TestHostComponent {
  readonly animateEntrance = signal(true);
}

describe('GlassPanelDirective', () => {
  let originalMatchMedia: typeof window.matchMedia;

  function stubMatchMedia(flags: { reducedMotion?: boolean; reducedTransparency?: boolean }): void {
    spyOn(window, 'matchMedia').and.callFake((query: string) => {
      const matches =
        (query.includes('prefers-reduced-motion') && !!flags.reducedMotion) ||
        (query.includes('prefers-reduced-transparency') && !!flags.reducedTransparency);

      return {
        matches,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      } as MediaQueryList;
    });
  }

  beforeEach(() => {
    originalMatchMedia = window.matchMedia;
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  async function createHost(animate = true): Promise<ComponentFixture<TestHostComponent>> {
    await TestBed.configureTestingModule({
      imports: [TestHostComponent],
    }).compileComponents();

    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.componentInstance.animateEntrance.set(animate);
    fixture.detectChanges();
    return fixture;
  }

  it('should add the glass host class and run setup outside NgZone', async () => {
    stubMatchMedia({ reducedMotion: false, reducedTransparency: false });

    await TestBed.configureTestingModule({
      imports: [TestHostComponent],
    }).compileComponents();

    const ngZone = TestBed.inject(NgZone);
    const outsideSpy = spyOn(ngZone, 'runOutsideAngular').and.callThrough();

    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();

    const panel = fixture.nativeElement.querySelector('.panel') as HTMLElement;
    expect(panel.classList.contains('glass')).toBeTrue();
    expect(outsideSpy).toHaveBeenCalled();

    fixture.destroy();
  });

  it('should skip glass layer when prefers-reduced-transparency is enabled', async () => {
    stubMatchMedia({ reducedMotion: true, reducedTransparency: true });

    const fixture = await createHost(true);
    const panel = fixture.nativeElement.querySelector('.panel') as HTMLElement;

    expect(panel.classList.contains('glass')).toBeTrue();
    expect(panel.querySelector('.lg-inner')).toBeNull();
    expect(panel.style.backdropFilter).toBe('');

    fixture.destroy();
  });

  it('should skip entrance animation when animateEntrance is false', async () => {
    stubMatchMedia({ reducedMotion: false, reducedTransparency: true });

    const fixture = await createHost(false);
    const panel = fixture.nativeElement.querySelector('.panel') as HTMLElement;

    expect(panel.getAnimations?.().length ?? 0).toBe(0);
    fixture.destroy();
  });

  it('should skip entrance animation when prefers-reduced-motion is enabled', async () => {
    stubMatchMedia({ reducedMotion: true, reducedTransparency: true });

    const fixture = await createHost(true);
    const panel = fixture.nativeElement.querySelector('.panel') as HTMLElement;

    expect(panel.getAnimations?.().length ?? 0).toBe(0);
    fixture.destroy();
  });

  it('should clean up cleanly on destroy', async () => {
    stubMatchMedia({ reducedMotion: false, reducedTransparency: false });

    const fixture = await createHost(true);
    expect(() => fixture.destroy()).not.toThrow();
  });
});
