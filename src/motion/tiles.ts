import { EASE_IN_OUT, EASE_OUT, flags, onScreen, pageEl, still } from "./core";
import { pressedEl } from "./tilt";

// ---------------------------------------------------------------------------
// Live tiles: flip and cycle
// ---------------------------------------------------------------------------

// A flip tile has two faces on a .tile-flipper; its resting state is the
// .is-flipped class (metro.css turns the flipper over), and the turn
// between the two is animated here, always the same way round like the
// phone's, so going back to the front carries on through 360 degrees.
export interface Flip {
	back: boolean;
	anim: Animation | null;
	due: number; // when it next turns by itself
	hover: boolean;
}
export const flips = new WeakMap<Element, Flip>();

export const FLIP_MS = 680;
export const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

export function flipOf(tile: Element): Flip {
	let f = flips.get(tile);
	if (!f) {
		f = {
			back: tile.classList.contains("is-flipped"),
			anim: null,
			// the first turn comes early for some, late for others
			due: performance.now() + rand(2500, 16000),
			hover: false,
		};
		flips.set(tile, f);
	}
	return f;
}

// the flipper's current rotateX in [0, 360), from its computed matrix
function angleOf(card: HTMLElement): number | null {
	const m = getComputedStyle(card).transform;
	if (!m || m === "none") return 0;
	const v = m.match(/\(([^)]+)\)/)?.[1].split(",").map(Number);
	if (!v) return null;
	// rotateX: matrix3d m22 = cos, m23 = sin; a 2D matrix(a,b,c,d,e,f) means
	// it's edge-on or flat, d = cos (sin is lost, but then it's 0 or 180)
	const [cos, sin] = v.length === 16 ? [v[5], v[6]] : [v[3], 0];
	const deg = (Math.atan2(sin, cos) * 180) / Math.PI;
	return deg < 0 ? deg + 360 : deg;
}

export function flipTo(tile: HTMLElement, back: boolean) {
	const f = flipOf(tile);
	if (f.back === back) return;
	const card = tile.querySelector<HTMLElement>(".tile-flipper");
	if (!card) return;
	const running = f.anim;
	const midTurn = running?.playState === "running";
	// where it is now, if it's caught mid-turn: read off the card itself,
	// since a turn that was itself an interruption has its own duration
	// and starting point
	let from = back ? 0 : 180;
	if (midTurn) {
		const at = angleOf(card);
		if (at !== null) from = at;
	}
	running?.cancel();
	f.back = back;
	tile.classList.toggle("is-flipped", back);
	if (still() || typeof card.animate !== "function") return;
	// The front is 0, not 360, even coming round from the back (-180 to
	// 0): a turn that ends on rotateX(360deg) hands over to the resting
	// `none` badly in WebKit, which showed a frame of it half turned.
	const to = back ? 180 : 0;
	if (!midTurn) {
		// from rest, always the same way round
		if (!back) from -= 360;
	} else if (!back && from > 180) {
		// caught mid-turn (pointed at and away again quickly): head back
		// the short way rather than carrying on round, which spun it most
		// of a full turn every time
		from -= 360;
	}
	const dist = Math.abs(to - from);
	if (dist < 0.5) return;
	f.anim = card.animate(
		[{ transform: `rotateX(${from}deg)` }, { transform: `rotateX(${to}deg)` }],
		{ duration: FLIP_MS * (dist / 180), easing: EASE_IN_OUT }
	);
}

// A cycle tile shows one .tile-slide at a time; the next one pushes up
// from the bottom edge and the old one out of the top, the way Windows 8
// tiles took an update.
export const cycles = new WeakMap<Element, { due: number; busy: boolean }>();

export function cycle(tile: HTMLElement) {
	const slides = Array.from(tile.querySelectorAll<HTMLElement>(".tile-slide"));
	if (slides.length < 2) return;
	let at = slides.findIndex((s) => s.classList.contains("is-current"));
	if (at < 0) at = 0;
	const cur = slides[at];
	const next = slides[(at + 1) % slides.length];
	const state = cycles.get(tile)!;
	const settle = () => {
		cur.classList.remove("is-current");
		next.classList.remove("is-entering");
		next.classList.add("is-current");
		state.busy = false;
	};
	if (still() || typeof cur.animate !== "function") return settle();
	state.busy = true;
	next.classList.add("is-entering");
	const timing = { duration: 620, easing: EASE_OUT };
	cur.animate(
		[
			{ transform: "translate3d(0, 0, 0)" },
			{ transform: "translate3d(0, -100%, 0)" },
		],
		timing
	);
	const anim = next.animate(
		[
			{ transform: "translate3d(0, 100%, 0)" },
			{ transform: "translate3d(0, 0, 0)" },
		],
		timing
	);
	anim.onfinish = anim.oncancel = settle;
}

// One slow clock for all of them: tiles turn when their time is up, if
// they're on screen and nobody is in the middle of using them.
export function tickTiles() {
	if (document.hidden || still() || flags.busy) return;
	const page = pageEl();
	if (!page) return;
	const now = performance.now();
	for (const tile of page.querySelectorAll<HTMLElement>("[data-m-flip]")) {
		const f = flipOf(tile);
		if (now < f.due || f.hover || pressedEl() === tile) continue;
		if (!onScreen(tile.getBoundingClientRect())) continue;
		// the back is the caption: it's shown for a few seconds, then the
		// picture gets the tile back for a good while
		f.due = now + (f.back ? rand(7000, 17000) : rand(3800, 5600));
		flipTo(tile, !f.back);
	}
	for (const tile of page.querySelectorAll<HTMLElement>("[data-m-cycle]")) {
		let c = cycles.get(tile);
		if (!c)
			cycles.set(tile, (c = { due: now + rand(3500, 6500), busy: false }));
		if (now < c.due || c.busy) continue;
		if (!onScreen(tile.getBoundingClientRect())) continue;
		c.due = now + rand(5200, 8200);
		cycle(tile);
	}
}

// with a mouse, pointing at a flip tile turns it over to read the back
export function hoverFlip(e: PointerEvent, inside: boolean) {
	if (e.pointerType !== "mouse") return;
	const tile = (e.target as Element | null)?.closest?.<HTMLElement>(
		"[data-m-flip]"
	);
	if (!tile || tile.contains(e.relatedTarget as Node | null)) return;
	const f = flipOf(tile);
	f.hover = inside;
	f.due = performance.now() + rand(6000, 14000);
	flipTo(tile, inside);
}
