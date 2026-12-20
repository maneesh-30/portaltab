/**
 * Ball movement inside one window. Pure functions, no DOM.
 *
 * ball: { id, x, y, vx, vy, angle }  positions in px, speeds in px per second
 */
import { isHorizontal } from './geometry.js';

export const RADIUS = 26;
export const MAX_SPEED = 2800;
export const GRAVITY = 1400; // px per second, per second, when it is switched on
const CRUISE_SPEED = 220; // drag stops here, so a rally never quite dies
const DRAG = 0.22; // share of the extra speed lost per second
const BOUNCE = 0.96;
const STEP = 1 / 240;

/**
 * Moves one ball forward. Time is cut into small equal steps, so the path is
 * the same at 60 or 144 frames per second and a fast ball cannot skip a wall.
 *
 * @returns the portal the ball's centre went through, or null
 */
export function advance(ball, size, portals, seconds, gravity = 0) {
  let left = seconds;
  while (left > 0) {
    const dt = Math.min(STEP, left);
    left -= dt;
    applyDrag(ball, dt);
    ball.vy += gravity * dt;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.angle += (ball.vx / RADIUS) * dt;

    const exit = collide(ball, 'left', size, portals)
      ?? collide(ball, 'right', size, portals)
      ?? collide(ball, 'top', size, portals)
      ?? collide(ball, 'bottom', size, portals);
    if (exit) return exit;
  }
  return null;
}

/** Bounces off one wall, or lets the ball through if there is an opening. */
function collide(ball, side, size, portals) {
  const axis = isHorizontal(side) ? 'x' : 'y';
  const along = axis === 'x' ? 'y' : 'x';
  const [v, vAlong] = [`v${axis}`, `v${along}`];
  const isFarSide = side === 'right' || side === 'bottom';
  const wall = isFarSide ? (axis === 'x' ? size.width : size.height) : 0;
  const outward = isFarSide ? 1 : -1;

  const centrePast = (ball[axis] - wall) * outward;
  if (centrePast + RADIUS <= 0) return null; // not touching this wall

  const portal = portals.find((p) => p.side === side && ball[along] >= p.from && ball[along] <= p.to);
  const isLeaving = ball[v] * outward > 0;
  if (!portal) {
    // A ball that has just arrived is still halfway through the edge, so only
    // push back one that is heading out.
    if (isLeaving) {
      ball[axis] = wall - outward * RADIUS;
      ball[v] *= -BOUNCE;
    }
    return null;
  }

  // Halfway through an opening, its ends act like goalposts. (A window's own
  // corner is not a post: the other wall already deals with that.)
  const low = portal.from + RADIUS;
  const high = portal.to - RADIUS;
  if (ball[along] < low && ball[vAlong] < 0) [ball[along], ball[vAlong]] = [low, -ball[vAlong] * BOUNCE];
  if (ball[along] > high && ball[vAlong] > 0) [ball[along], ball[vAlong]] = [high, -ball[vAlong] * BOUNCE];

  return centrePast > 0 && isLeaving ? portal : null;
}

function applyDrag(ball, dt) {
  const speed = Math.hypot(ball.vx, ball.vy);
  if (speed <= CRUISE_SPEED) return;
  const slower = CRUISE_SPEED + (speed - CRUISE_SPEED) * (1 - DRAG * dt);
  ball.vx *= slower / speed;
  ball.vy *= slower / speed;
}

/** Equal balls swap the part of their speed that points at each other. */
export function collidePair(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.hypot(dx, dy);
  if (distance >= RADIUS * 2 || distance === 0) return;
  const [nx, ny] = [dx / distance, dy / distance];
  const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
  if (closing <= 0) return; // already moving apart
  a.vx -= closing * nx;
  a.vy -= closing * ny;
  b.vx += closing * nx;
  b.vy += closing * ny;
}

/** Moves overlapping balls apart. Without this, gravity would sink a pile into itself. */
export function separate(a, b) {
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  const overlap = RADIUS * 2 - distance;
  if (overlap <= 0 || distance === 0) return;
  const [x, y] = [((b.x - a.x) / distance) * overlap / 2, ((b.y - a.y) / distance) * overlap / 2];
  a.x -= x;
  a.y -= y;
  b.x += x;
  b.y += y;
}

/** Keeps a ball inside after the window has been made smaller. */
export function keepInside(ball, size) {
  ball.x = clamp(ball.x, RADIUS, Math.max(RADIUS, size.width - RADIUS));
  ball.y = clamp(ball.y, RADIUS, Math.max(RADIUS, size.height - RADIUS));
}

const FLICK_WINDOW = 90; // ms of movement that count towards a throw

/**
 * Speed of a flick, from recent pointer positions [{ x, y, time }].
 * Only the last moments count: hold still before letting go and the ball drops.
 */
export function flickVelocity(samples, now) {
  const recent = samples.filter((sample) => now - sample.time <= FLICK_WINDOW);
  if (recent.length < 2) return { vx: 0, vy: 0 };
  const first = recent[0];
  const last = recent.at(-1);
  const seconds = Math.max(now - first.time, 8) / 1000;
  const vx = (last.x - first.x) / seconds;
  const vy = (last.y - first.y) / seconds;
  const scale = Math.min(1, MAX_SPEED / (Math.hypot(vx, vy) || 1));
  return { vx: vx * scale, vy: vy * scale };
}

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
