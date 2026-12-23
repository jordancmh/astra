import {
  AfterViewInit,
  DestroyRef,
  Directive,
  ElementRef,
  NgZone,
  inject,
  input,
} from '@angular/core';
import { createLiquidGlass, type LiquidGlassHandle } from '@avenra/liquid-glass';
import { animate, type AnimationPlaybackControlsWithThen } from 'motion';

@Directive({
  selector: '[appGlass]',
  standalone: true,
  host: {
    class: 'glass',
  },
})
export class GlassPanelDirective implements AfterViewInit {
  private readonly elementRef = inject(ElementRef<HTMLElement>);
  private readonly ngZone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);

  readonly animateEntrance = input<boolean>(true);

  private glassHandle: LiquidGlassHandle | null = null;
  private entranceAnimation: AnimationPlaybackControlsWithThen | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.glassHandle?.destroy();
      this.glassHandle = null;
      this.entranceAnimation?.stop();
      this.entranceAnimation = null;
    });
  }

  ngAfterViewInit(): void {
    const el = this.elementRef.nativeElement;

    this.ngZone.runOutsideAngular(() => {
      const reduceTransparency =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches;

      if (!reduceTransparency) {
        try {
          this.glassHandle = createLiquidGlass(el, {
            bezelWidth: 12,
            glassThickness: 40,
            blur: 6,
            saturation: 1.2,
            specularSlope: 0.15,
          });
        } catch {
          el.style.backdropFilter = 'blur(8px)';
        }
      }

      const reduceMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      if (this.animateEntrance() && !reduceMotion) {
        this.entranceAnimation = animate(
          el,
          { transform: ['translateY(28px) scale(0.97)', 'translateY(0px) scale(1)'] },
          { duration: 0.7, ease: [0.22, 1.25, 0.36, 1] }
        );
      }
    });
  }
}
