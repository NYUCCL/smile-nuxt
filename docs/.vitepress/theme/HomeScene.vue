<script setup>
/**
 * The home page's scene: sky, clouds, a meadow, the SMILE letters and the
 * people around them. Every piece is its own vector file
 * (public/images/town/), placed here, so the scene can rearrange itself:
 *
 * - wide windows: the letters stand to the right of the hero text
 * - narrow windows: the letters are centered under it, and the people move in
 * - dark mode: the same scene at night
 *
 * Positions are in "letter units" (--town-u): the letters are 1350 units wide,
 * x is measured from their left edge and y down from their baseline. The
 * numbers come from the original artwork. `n: [x, y]` is where a piece goes in
 * the narrow layout when that differs.
 *
 * The lengths the hero text shares with the scene (--town-horizon and so on)
 * are set in custom.css.
 */
import { withBase } from 'vitepress'

const src = name => withBase(`/images/town/${name}.svg`)

// The people. w: width; shadow: the patch of shade under their feet.
const people = [
  { name: 'laptop', x: -174, y: 198, w: 224, n: [14, 292], shadow: [1.1, 0.5] },
  { name: 'walker', x: 119, y: 585, w: 207, n: [286, 640], shadow: [0.95, 0.5] },
  { name: 'girl', x: 420, y: 327, w: 170, n: [392, 334], shadow: [0.8, 0.45] },
  { name: 'cheer', x: 616, y: 115, w: 218, shadow: [0.75, 0.38] },
  { name: 'woman', x: 794, y: 460, w: 162, n: [676, 452], shadow: [1.1, 0.5] },
  { name: 'shake', x: 1068, y: 460, w: 407, n: [900, 652], shadow: [1.02, 0.52] },
  // Sits on the E: in front of the letters although his feet are above their baseline
  { name: 'sitter', x: 968, y: -14, w: 130, z: 1002 },
]

// Flowers and grass: [kind, x of the center, y, width]
const plants = [
  ['daisy', -506, 49, 55], ['daisy', -256, 299, 55], ['daisy', -36, 469, 55], ['daisy', 138, 139, 55],
  ['daisy', 314, 239, 55], ['daisy', 518, 479, 55], ['daisy', 711, 319, 60], ['daisy', 741, 664, 60],
  ['daisy', 1034, 569, 75], ['daisy', 1016, 969, 80],
  ['bud', -36, 319, 40], ['bud', -316, 474, 40], ['bud', -114, 544, 34], ['bud', -659, 554, 34],
  ['bud', 428, 154, 40], ['bud', 884, 544, 40], ['bud', 258, 764, 40], ['bud', -412, 849, 40],
  ['bud', 694, 1059, 40], ['bud', 584, 779, 40], ['bud', 1228, 644, 40], ['bud', 1256, 529, 34],
  ['bud', 798, 99, 32],
  ['tuft', -382, 144, 95], ['tuft', 1241, 1034, 80],
  ['sprig', 131, 319, 40], ['sprig', 616, 294, 48], ['sprig', 718, 764, 46], ['sprig', 304, 874, 46],
  ['sprig', 484, 964, 46], ['sprig', 814, 934, 46], ['sprig', 1134, 739, 46], ['sprig', 58, 749, 46],
  ['sprig', -214, 624, 48], ['sprig', 78, 514, 46], ['sprig', 554, 679, 46], ['sprig', 78, 994, 46],
  ['sprig', -422, 284, 46], ['sprig', -696, 179, 46], ['sprig', -256, 74, 46], ['sprig', 1018, 239, 46],
  ['sprig', 1418, 54, 46], ['sprig', 1394, 654, 46], ['sprig', 1198, 869, 46], ['sprig', 344, 594, 46],
].map(([kind, x, y, w]) => ({
  kind,
  file: kind === 'bud' ? 'daisy' : kind,
  x: x - w / 2,
  y,
  w,
  // Outside the narrow layout's width: left out there
  wideOnly: x < -40 || x > 1370,
}))

// Grass along the foot of the letters
const footGrass = [30, 150, 262, 372, 520, 640, 742, 868, 1010, 1100, 1212, 1318].map((x, i) => ({
  x,
  w: i % 3 === 0 ? 50 : 38,
  flip: i % 2 === 1,
}))

// Clouds: left edge in % of the window, height above the horizon and width in
// letter units, and how long one drift takes
const clouds = [
  { name: 'a', left: 54, up: 470, w: 620, drift: 95 },
  { name: 'b', left: 74, up: 900, w: 500, drift: 120 },
  { name: 'c', left: 78, up: 660, w: 400, drift: 80 },
  { name: 'd', left: 33, up: 860, w: 330, drift: 105 },
  { name: 'e', left: 3, up: 110, w: 230, drift: 130 },
  { name: 'f', left: 14, up: 760, w: 170, drift: 150 },
  { name: 'g', left: 88, up: 250, w: 240, drift: 110 },
  { name: 'g', left: 44, up: 190, w: 230, drift: 140 },
]

/** A small repeatable random number generator, so the server and the browser draw the same sky */
function rng(seed) {
  let a = seed
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rand = rng(7)
const stars = Array.from({ length: 90 }, () => {
  const y = rand() ** 1.5 * 100
  return {
    x: +(rand() * 100).toFixed(2),
    y: +y.toFixed(2),
    r: +(0.6 + rand() ** 3 * 1.5).toFixed(2),
    // Fainter toward the horizon
    o: +((0.35 + rand() * 0.65) * (1 - y / 130)).toFixed(2),
    twinkle: rand() < 0.3,
    delay: +(rand() * 6).toFixed(1),
  }
})

const fireflies = Array.from({ length: 9 }, () => ({
  x: Math.round(-600 + rand() * 2000),
  y: Math.round(60 + rand() * 700),
  delay: +(rand() * 7).toFixed(1),
  time: +(5 + rand() * 5).toFixed(1),
}))
</script>

<template>
  <div
    class="town"
    aria-hidden="true"
  >
    <!-- Moonlight: the tint the night gives everything on the ground -->
    <svg
      class="town-defs"
      width="0"
      height="0"
    >
      <filter
        id="town-night"
        color-interpolation-filters="sRGB"
      >
        <feColorMatrix
          type="matrix"
          values="0.40 0.04 0 0 0  0.02 0.48 0.02 0 0.01  0 0.06 0.70 0 0.04  0 0 0 1 0"
        />
      </filter>
    </svg>

    <div class="town-sky town-sky-day" />
    <div class="town-sky town-sky-night">
      <div
        v-for="(s, i) in stars"
        :key="i"
        class="town-star"
        :class="{ 'is-twinkling': s.twinkle }"
        :style="{ 'left': `${s.x}%`, 'top': `${s.y}%`, 'width': `${s.r * 2}px`, 'height': `${s.r * 2}px`, '--o': s.o, 'animationDelay': `${s.delay}s` }"
      />
      <div class="town-moon">
        <svg viewBox="0 0 100 100">
          <defs>
            <mask id="town-crescent">
              <rect
                width="100"
                height="100"
                fill="#fff"
              />
              <circle
                cx="66"
                cy="40"
                r="40"
              />
            </mask>
          </defs>
          <circle
            cx="50"
            cy="50"
            r="44"
            fill="#f6ecc4"
            mask="url(#town-crescent)"
          />
        </svg>
      </div>
    </div>

    <div
      v-for="(c, i) in clouds"
      :key="`c${i}`"
      class="town-cloud"
      :style="{
        'left': `${c.left}%`,
        '--up': c.up,
        '--w': c.w,
        '--mask': `url(${src(`cloud-${c.name}`)})`,
        'animationDuration': `${c.drift}s`,
        'animationDelay': `${-c.drift * ((i * 0.37) % 1)}s`,
      }"
    />

    <!-- Trees along the horizon: the ground is drawn over their feet -->
    <img
      class="town-far-bush"
      :src="src('bush')"
      alt=""
    >
    <div class="town-stage">
      <img
        class="town-it"
        :src="src('tree')"
        alt=""
        style="--x: -289; --y: 79; --w: 305; --xn: -130; z-index: 1"
      >
      <img
        class="town-it"
        :src="src('bush')"
        alt=""
        style="--x: -78; --y: -40; --w: 310; --xn: 60; z-index: 2"
      >
      <img
        class="town-it"
        :src="src('bush')"
        alt=""
        style="--x: 1222; --y: -44; --w: 270; --xn: 1130; z-index: 1"
      >
    </div>

    <div class="town-ground">
      <div class="town-glow" />
    </div>

    <div class="town-stage">
      <div class="town-letter-shade" />
      <img
        class="town-it town-letters"
        :src="src('letters')"
        alt=""
        style="--x: 0; --y: -3; --w: 1350; z-index: 1000"
      >
      <img
        v-for="(g, i) in footGrass"
        :key="`g${i}`"
        class="town-it town-foot-grass"
        :class="{ 'is-flipped': g.flip }"
        :src="src('tuft')"
        alt=""
        :style="{ '--x': g.x - g.w / 2, '--y': 5, '--w': g.w, 'zIndex': 1001 }"
      >

      <img
        v-for="(p, i) in plants"
        :key="`p${i}`"
        class="town-it town-plant"
        :class="[`is-${p.kind}`, { 'is-wide-only': p.wideOnly }]"
        :src="src(p.file)"
        alt=""
        :style="{ '--x': p.x, '--y': p.y, '--w': p.w }"
      >

      <span
        v-for="p in people"
        :key="p.name"
        class="town-it town-person"
        :class="{ 'has-shadow': p.shadow }"
        :style="{
          '--x': p.x,
          '--y': p.y,
          '--w': p.w,
          '--xn': p.n?.[0],
          '--yn': p.n?.[1],
          '--z': p.z,
          '--sw': p.shadow?.[0],
          '--sh': p.shadow?.[1],
        }"
      >
        <img
          :src="src(p.name)"
          alt=""
        >
      </span>

      <span
        v-for="(f, i) in fireflies"
        :key="`f${i}`"
        class="town-firefly"
        :style="{ '--x': f.x, '--y': f.y, 'animationDelay': `${-f.delay}s`, 'animationDuration': `${f.time}s` }"
      />
    </div>
  </div>
</template>

<style>
.town {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
  background: #5f842d;
}

.town-defs {
  position: absolute;
}

/* --- Sky --- */
.town-sky {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: var(--town-horizon);
}

.town-sky-day {
  background: linear-gradient(to bottom, #57b1d2 0%, #6bb8cf 22%, #7ebfcd 41%, #a7cec8 67%, #c0d7c5 88%, #cadbc4 100%);
}

.town-sky-night {
  background: linear-gradient(to bottom, #080c1f 0%, #0e1533 30%, #182349 58%, #28365f 82%, #3a4871 100%);
  opacity: 0;
}

.dark .town-sky-night {
  opacity: 1;
}

.town-star {
  position: absolute;
  border-radius: 50%;
  background: #fdf8e4;
  opacity: var(--o);
}

.town-star.is-twinkling {
  animation: town-twinkle 5s ease-in-out infinite;
}

@keyframes town-twinkle {
  0%,
  100% {
    opacity: var(--o);
  }

  50% {
    opacity: calc(var(--o) * 0.25);
  }
}

.town-moon {
  position: absolute;
  top: clamp(72px, 14%, 120px);
  right: clamp(24px, 9vw, 150px);
  width: clamp(44px, 6vw, 76px);
  aspect-ratio: 1;
  border-radius: 50%;
  /* The halo */
  box-shadow: 0 0 60px 30px rgba(246, 236, 196, 0.07), 0 0 140px 70px rgba(150, 170, 230, 0.08);
}

.town-moon svg {
  display: block;
  width: 100%;
  height: 100%;
  transform: rotate(-18deg);
}

/* --- Clouds: one shape each, colored here so the night can dim them --- */
.town-cloud {
  position: absolute;
  top: calc(var(--town-horizon) - var(--town-u) * var(--up));
  width: calc(var(--town-u) * var(--w));
  aspect-ratio: 3.1;
  background-color: #e1e8db;
  -webkit-mask: var(--mask) center bottom / contain no-repeat;
  mask: var(--mask) center bottom / contain no-repeat;
  transform: translateY(-100%);
  animation: town-drift linear infinite alternate;
}

.dark .town-cloud {
  background-color: #3a4a78;
  opacity: 0.75;
}

@keyframes town-drift {
  from {
    transform: translate(-2.5vw, -100%);
  }

  to {
    transform: translate(2.5vw, -100%);
  }
}

/* --- Ground --- */
.town-ground {
  position: absolute;
  top: var(--town-horizon);
  left: 0;
  right: 0;
  bottom: 0;
  background: linear-gradient(to bottom, #90a933 0, #8ca632 calc(var(--town-u) * 260), #819e31 calc(var(--town-u) * 620), #688b2e calc(var(--town-u) * 1350), #5f842d calc(var(--town-u) * 2100));
}

.dark .town-ground {
  background: linear-gradient(to bottom, #2b4a33 0, #254230 calc(var(--town-u) * 260), #1f3a2e calc(var(--town-u) * 620), #17302a calc(var(--town-u) * 1350), #122725 calc(var(--town-u) * 2100));
}

/* At night the letters are lit, and light the grass in front of them */
.town-glow {
  position: absolute;
  left: calc(var(--town-logo-left) - var(--town-u) * 260);
  top: calc(var(--town-u) * -40);
  width: calc(var(--town-u) * 1870);
  height: calc(var(--town-u) * 520);
  background: radial-gradient(closest-side, rgba(255, 205, 96, 0.3), rgba(255, 205, 96, 0.1) 55%, rgba(255, 205, 96, 0));
  opacity: 0;
}

.dark .town-glow {
  opacity: 1;
}

/* --- The stage: a point at the left end of the letters' baseline --- */
.town-stage {
  position: absolute;
  left: var(--town-logo-left);
  top: calc(var(--town-horizon) + var(--town-u) * 84);
  width: 0;
  height: 0;
}

.town-it {
  position: absolute;
  left: calc(var(--town-u) * var(--x));
  bottom: calc(var(--town-u) * var(--y) * -1);
  width: calc(var(--town-u) * var(--w));
  max-width: none;
  z-index: var(--z, calc(1000 + var(--y)));
}

.town-it img {
  display: block;
  width: 100%;
}

/* A bush between the hero's buttons and the tree: placed from the text, not from the letters */
.town-far-bush {
  position: absolute;
  left: calc(var(--town-text-left, 64px) + 330px);
  top: calc(var(--town-horizon) + var(--town-u) * 34);
  width: calc(var(--town-u) * 390);
  max-width: none;
  transform: translateY(-100%);
}

.town-letter-shade {
  position: absolute;
  left: calc(var(--town-u) * -6);
  top: calc(var(--town-u) * -9);
  width: calc(var(--town-u) * 1372);
  height: calc(var(--town-u) * 17);
  border-radius: 50%;
  background: #4b7427;
  z-index: 999;
}

.town-foot-grass.is-flipped {
  transform: scaleX(-1);
}

.town-plant.is-sprig {
  opacity: 0.75;
}

/* The shade under someone's feet */
.town-person.has-shadow::before {
  content: '';
  position: absolute;
  left: 50%;
  bottom: calc(var(--town-u) * var(--w) * var(--sh) * -0.12);
  width: calc(100% * var(--sw));
  height: calc(var(--town-u) * var(--w) * var(--sh) * 0.3);
  min-height: calc(var(--town-u) * 30);
  border-radius: 50%;
  background: #6c8a26;
  opacity: 0.42;
  transform: translateX(-50%);
}

.town-person img {
  position: relative;
}

/* --- Night --- */
.dark .town-stage img,
.dark .town-far-bush {
  filter: url(#town-night);
}

.dark .town-stage img.town-letters {
  filter: drop-shadow(0 0 calc(var(--town-u) * 26) rgba(255, 196, 70, 0.45)) drop-shadow(0 0 calc(var(--town-u) * 90) rgba(255, 180, 60, 0.25));
}

.dark .town-letter-shade {
  background: #1c3a22;
}

.dark .town-person.has-shadow::before {
  background: #0d1f1c;
  opacity: 0.5;
}

.town-firefly {
  display: none;
  position: absolute;
  left: calc(var(--town-u) * var(--x));
  top: calc(var(--town-u) * var(--y));
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #f4f1a0;
  box-shadow: 0 0 6px 2px rgba(238, 240, 130, 0.55);
  z-index: 3000;
  animation: town-firefly ease-in-out infinite;
}

.dark .town-firefly {
  display: block;
}

@keyframes town-firefly {
  0%,
  100% {
    opacity: 0;
    transform: translate(0, 0);
  }

  30% {
    opacity: 1;
  }

  50% {
    opacity: 0.2;
    transform: translate(14px, -18px);
  }

  70% {
    opacity: 0.9;
  }
}

/* --- Narrow windows: the letters are centered and the people move in --- */
@media (max-width: 959px) {
  .town-it {
    left: calc(var(--town-u) * var(--xn, var(--x)));
    bottom: calc(var(--town-u) * var(--yn, var(--y)) * -1);
    z-index: var(--z, calc(1000 + var(--yn, var(--y))));
  }

  .town-it.is-wide-only {
    display: none;
  }

  .town-far-bush {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .town-cloud,
  .town-star.is-twinkling,
  .town-firefly {
    animation: none;
  }

  .town-cloud {
    transform: translateY(-100%);
  }

  .town-firefly {
    opacity: 0.7;
  }
}
</style>
