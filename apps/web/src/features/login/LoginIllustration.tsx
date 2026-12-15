/**
 * Login illustration: the transparent cut-out of the student with 3D icons
 * orbiting around him on a tilted ring. On the far half of the ring an icon is
 * stacked under the photo (hidden where it passes behind him) and drawn a bit
 * smaller and dimmer; on the near half it is stacked over the photo.
 *
 * Icons: Fluent Emoji 3D (MIT, see assets/orbit/LICENSE-fluentui-emoji.txt).
 * Positions are written straight to the DOM from requestAnimationFrame (no
 * React re-render per frame; transform/opacity only). With
 * prefers-reduced-motion the icons stay still at their starting places.
 */
import { useEffect, useRef } from 'react';
import loginHero from '../../assets/login-hero.webp';
import books from '../../assets/orbit/books.webp';
import calendar from '../../assets/orbit/calendar.webp';
import graduationCap from '../../assets/orbit/graduation-cap.webp';
import memo from '../../assets/orbit/memo.webp';
import speechBalloon from '../../assets/orbit/speech-balloon.webp';

const ORBIT_ICONS = [graduationCap, speechBalloon, books, calendar, memo];
/** One full turn. Slow enough to stay in the background of a form. */
const PERIOD_MS = 30_000;
/** Ring tilt (radians): rises to the right, like the laptop. */
const TILT = (-12 * Math.PI) / 180;

interface Geometry {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  size: number;
}

function measure(box: HTMLElement, img: HTMLImageElement): Geometry | null {
  const b = box.getBoundingClientRect();
  const r = img.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const size = Math.round(Math.min(80, Math.max(40, r.height * 0.11)));
  // Ring around the head and shoulders. Measured from the photo's alpha: the
  // head/neck spans 30–59 % of its width down to 35 % of its height, the
  // shoulders widen below. The ring's sides (where an icon switches between
  // front and back) fall outside that outline, so nothing pops in or out over
  // the body; front icons cross the chest, back ones pass behind the head.
  const cx = r.left - b.left + r.width * 0.45;
  const room = Math.min(cx, b.width - cx) + size * 0.3;
  return {
    cx,
    cy: r.top - b.top + r.height * 0.3,
    rx: Math.min(r.width * 0.5, room - size / 2),
    ry: r.height * 0.14,
    size,
  };
}

function place(icons: (HTMLImageElement | null)[], g: Geometry, turn: number): void {
  const n = icons.length;
  icons.forEach((el, i) => {
    if (!el) return;
    const a = turn * 2 * Math.PI + (i * 2 * Math.PI) / n;
    const ex = g.rx * Math.cos(a);
    const ey = g.ry * Math.sin(a);
    const x = g.cx + ex * Math.cos(TILT) - ey * Math.sin(TILT);
    const y = g.cy + ex * Math.sin(TILT) + ey * Math.cos(TILT);
    // depth: +1 nearest the viewer (bottom of the ring), −1 farthest (top).
    const depth = Math.sin(a);
    const near = (depth + 1) / 2;
    el.style.transform = `translate3d(${(x - g.size / 2).toFixed(1)}px, ${(y - g.size / 2).toFixed(1)}px, 0) scale(${(0.78 + 0.27 * near).toFixed(3)})`;
    el.style.opacity = (0.72 + 0.28 * near).toFixed(3);
    el.style.zIndex = depth > 0 ? '3' : '1';
  });
}

export function LoginIllustration() {
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const iconRefs = useRef<(HTMLImageElement | null)[]>([]);

  useEffect(() => {
    const box = boxRef.current;
    const img = imgRef.current;
    if (!box || !img) return;
    const icons = iconRefs.current;
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animated = !still && typeof window.requestAnimationFrame === 'function';
    // Starting angle chosen so no icon sits exactly on a side when still.
    let turn = 0.06;
    let geo: Geometry | null = null;

    const update = () => {
      geo = measure(box, img);
      if (!geo) return;
      box.style.setProperty('--orbit-icon', `${geo.size}px`);
      place(icons, geo, turn);
      for (const el of icons) if (el) el.style.visibility = 'visible';
    };
    update();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    ro?.observe(box);
    ro?.observe(img);
    img.addEventListener('load', update);

    let raf = 0;
    let last: number | null = null;
    const tick = (now: number) => {
      if (last !== null) turn = (turn + Math.min(now - last, 100) / PERIOD_MS) % 1;
      last = now;
      if (geo) place(icons, geo, turn);
      raf = requestAnimationFrame(tick);
    };
    if (animated) raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      img.removeEventListener('load', update);
    };
  }, []);

  return (
    <div
      ref={boxRef}
      className="relative isolate mx-auto flex h-70 w-full max-w-lg items-end justify-center lg:h-auto lg:max-h-160 lg:max-w-none lg:self-stretch"
    >
      <img
        ref={imgRef}
        src={loginHero}
        alt=""
        aria-hidden="true"
        loading="eager"
        decoding="async"
        width={689}
        height={910}
        className="relative z-2 h-full max-h-160 w-auto object-contain object-bottom lg:h-auto lg:max-w-full"
      />
      {ORBIT_ICONS.map((src, i) => (
        <img
          key={src}
          ref={(el) => {
            iconRefs.current[i] = el;
          }}
          src={src}
          alt=""
          aria-hidden="true"
          draggable={false}
          width={160}
          height={160}
          data-orbit-icon=""
          className="pointer-events-none invisible absolute top-0 left-0 size-(--orbit-icon,3.5rem) origin-center select-none will-change-transform filter-[drop-shadow(0_10px_10px_rgb(40_30_90/0.2))]"
        />
      ))}
    </div>
  );
}
