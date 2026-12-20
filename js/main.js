/** Runs one window: its balls, its walls and its panel. */
import { calibrate, enterFrom, findPortals, getWindowBounds, leaveThrough, OPPOSITE } from './geometry.js';
import { advance, clamp, collidePair, flickVelocity, GRAVITY, keepInside, MAX_SPEED, RADIUS, separate } from './physics.js';
import { HEARTBEAT, Network } from './network.js';
import { Court } from './court.js';
import { Trails } from './trail.js';

const MAX_BALLS = 12; // across all windows
const GRAB_DISTANCE = RADIUS * 2.5; // generous, because the ball is moving
const GHOST_LIFE = 80; // ms to keep drawing the last known ghost
const DISCOVERY_TIME = 400; // wait this long before deciding we are alone
const LONGEST_FRAME = 0.05; // seconds; a stalled tab should not jump ahead
const PUSH = 260; // speed added by one arrow key press

const $ = (id) => document.getElementById(id);
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** A clock with sub-millisecond detail that reads the same in every window. */
const sharedNow = () => performance.timeOrigin + performance.now();

const id = crypto.randomUUID();
const court = new Court($('court'));
const ghosts = new Map(); // ball id -> { x, y, angle, until }
const trails = new Trails();
let balls = [];
let bounds = getWindowBounds(id);
let portals = [];
let held = null; // { ball, samples, pointer }
let settings = { isPaused: false, hasGravity: false, changedAt: 0 }; // the same in every window

/* ---------- Other windows ---------- */

const network = new Network({
  id,
  channel: new BroadcastChannel('portaltab-sync'),
  now: sharedNow,
  describe: () => ({ bounds, isVisible: !document.hidden, balls: balls.length, settings }),
  onPeersChange: updatePortals,

  /** Settings come with every heartbeat, so a window that opens later catches up too. */
  onSettings(theirs) {
    if (theirs.changedAt <= settings.changedAt) return;
    settings = theirs;
    updatePanel();
  },

  onArrive({ crossing, ball, sentAt }) {
    const arrived = { ...ball, ...enterFrom(crossing, bounds) };
    balls.push(arrived);
    ghosts.delete(ball.id);
    // It kept moving while the message was on its way.
    advance(arrived, bounds, portals, Math.min((sharedNow() - sentAt) / 1000, LONGEST_FRAME), gravity());
    say(`Ball in from the ${OPPOSITE[crossing.side]}`);
    ballsChanged();
  },

  /** Nobody took the ball, so treat the edge as a wall and bounce it back. */
  onReturn({ crossing, ball }) {
    const axis = crossing.side === 'left' || crossing.side === 'right' ? 'vx' : 'vy';
    const returned = { ...ball, [axis]: -ball[axis] };
    keepInside(returned, bounds);
    balls.push(returned);
    updatePanel();
  },

  onDuplicate(ballId) {
    balls = balls.filter((ball) => ball.id !== ballId);
    updatePanel();
  },

  onGhost({ crossing, ball }) {
    ghosts.set(ball.id, { ...enterFrom(crossing, bounds), angle: ball.angle, until: sharedNow() + GHOST_LIFE });
  },

  onClear: removeBalls,

  onAdopt(adopted) {
    for (const ball of adopted) {
      keepInside(ball, bounds);
      balls.push(ball);
    }
    if (adopted.length) say('That window closed, so its ball came here');
    updatePanel();
  },
});

function updatePortals() {
  const visible = [...network.peers.values()].filter((peer) => peer.isVisible).map((peer) => peer.bounds);
  portals = findPortals(bounds, visible, RADIUS * 4);
  updatePanel();
}

/** Windows can be dragged without any event firing, so compare on every frame. */
function checkBounds() {
  const next = getWindowBounds(id);
  if (['x', 'y', 'width', 'height'].every((key) => next[key] === bounds[key])) return;
  bounds = next;
  network.announce();
  updatePortals();
}

/** Changes a setting here and, through the announcement, everywhere else. */
function change(setting) {
  settings = { ...settings, ...setting, changedAt: sharedNow() };
  network.announce();
  updatePanel();
}

const gravity = () => (settings.hasGravity ? GRAVITY : 0);

/* ---------- Balls ---------- */

/** Tells everyone at once, so the counters do not wait for the next heartbeat. */
function ballsChanged() {
  network.announce();
  updatePanel();
}

function spawnBall() {
  const direction = Math.random() < 0.5 ? -1 : 1;
  balls.push({
    id: crypto.randomUUID(),
    x: bounds.width / 2,
    y: bounds.height / 2,
    vx: direction * (320 + Math.random() * 120),
    vy: (Math.random() - 0.5) * 360,
    angle: 0,
  });
  ballsChanged();
}

function removeBalls() {
  balls = [];
  ghosts.clear();
  trails.clear();
  held = null;
  updatePanel();
}

function moveBalls(seconds) {
  // Work through a copy, because a ball that leaves is taken out of the list.
  for (const ball of [...balls]) {
    if (ball === held?.ball) continue;
    const exit = advance(ball, bounds, portals, seconds, gravity());
    if (exit) {
      // Remove first, then send. On the next step this window has no such ball,
      // so it cannot cross, or be sent, a second time.
      balls = balls.filter((other) => other !== ball);
      const crossing = leaveThrough(exit.side, ball, bounds);
      ghosts.set(ball.id, { x: ball.x, y: ball.y, angle: ball.angle, until: sharedNow() + GHOST_LIFE });
      network.handOff(exit.peerId, crossing, ball);
      ballsChanged();
    }
  }
  for (let i = 0; i < balls.length; i++) {
    for (let j = i + 1; j < balls.length; j++) {
      collidePair(balls[i], balls[j]);
      if (settings.hasGravity && balls[i] !== held?.ball && balls[j] !== held?.ball) separate(balls[i], balls[j]);
    }
  }
}

/** While a ball straddles an edge, the other window draws the rest of it. */
function sendGhosts() {
  for (const ball of balls) {
    for (const { side, peerId, from, to } of portals) {
      const crossing = leaveThrough(side, ball, bounds);
      const along = side === 'left' || side === 'right' ? ball.y : ball.x;
      // The shadow reaches a little further than the ball itself.
      if (crossing.depth > -RADIUS - 12 && along >= from && along <= to) {
        network.sendGhost(peerId, crossing, { id: ball.id, angle: ball.angle });
      }
    }
  }
}

/* ---------- Frame ---------- */

let lastTime = performance.now();
let frame = requestAnimationFrame(function tick(time) {
  frame = requestAnimationFrame(tick);
  const seconds = clamp((time - lastTime) / 1000, 0, LONGEST_FRAME);
  lastTime = time;

  checkBounds();
  if (!settings.isPaused) moveBalls(seconds);
  sendGhosts();
  const now = sharedNow();
  trails.record(calmMotion.matches ? [] : balls, now);
  for (const [key, ghost] of ghosts) if (ghost.until < now) ghosts.delete(key);
  const glow = calmMotion.matches ? 0.5 : (Math.sin(time / 280) + 1) / 2;
  court.draw({ bounds, portals, balls, ghosts: ghosts.values(), trail: trails.pieces(now), glow });
  updateSpeed();
});

const heartbeat = setInterval(() => {
  checkBounds();
  network.announce();
  network.tick();
}, HEARTBEAT);

/* ---------- Grab and flick ---------- */

const canvas = $('court');

function nearestBall(x, y) {
  let nearest = null;
  let best = GRAB_DISTANCE;
  for (const ball of balls) {
    const distance = Math.hypot(ball.x - x, ball.y - y);
    if (distance < best) [nearest, best] = [ball, distance];
  }
  return nearest;
}

canvas.addEventListener('pointerdown', (event) => {
  calibrate(event);
  const ball = event.button === 0 && nearestBall(event.clientX, event.clientY);
  if (!ball) return;
  canvas.setPointerCapture(event.pointerId);
  held = { ball, samples: [], pointer: event.pointerId };
  Object.assign(ball, { vx: 0, vy: 0 });
  moveHeld(event);
});

canvas.addEventListener('pointermove', (event) => {
  calibrate(event);
  if (held?.pointer === event.pointerId) moveHeld(event);
  else canvas.classList.toggle('can-grab', Boolean(nearestBall(event.clientX, event.clientY)));
});

function moveHeld(event) {
  held.samples.push({ x: event.clientX, y: event.clientY, time: event.timeStamp });
  if (held.samples.length > 40) held.samples.shift();
  Object.assign(held.ball, { x: event.clientX, y: event.clientY });
  keepInside(held.ball, bounds);
}

function release(event) {
  if (held?.pointer !== event.pointerId) return;
  Object.assign(held.ball, flickVelocity(held.samples, event.timeStamp));
  held = null;
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);

addEventListener('keydown', (event) => {
  const push = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!push || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  for (const ball of balls) {
    ball.vx = clamp(ball.vx + push[0] * PUSH, -MAX_SPEED, MAX_SPEED);
    ball.vy = clamp(ball.vy + push[1] * PUSH, -MAX_SPEED, MAX_SPEED);
  }
});

/* ---------- Panel ---------- */

const SIDE_TEXT = { left: 'on the left', right: 'on the right', top: 'above', bottom: 'below' };
const shortId = (windowId) => windowId.slice(0, 4).toUpperCase();

function updatePanel() {
  const peers = [...network.peers];
  const count = peers.length;
  $('window-id').textContent = shortId(id);
  $('status').textContent = count ? `Connected to ${count} other window${count > 1 ? 's' : ''}` : 'Looking for other windows';
  $('status').classList.toggle('connected', count > 0);

  $('peers').replaceChildren(...peers.map(([peerId, peer]) => {
    const item = document.createElement('li');
    const portal = portals.find((p) => p.peerId === peerId);
    let place = 'too far away, move it next to this one';
    if (!peer.isVisible) place = 'hidden';
    else if (portal) place = `${SIDE_TEXT[portal.side]}, edge open`;
    item.textContent = `${shortId(peerId)}: ${place}`;
    item.classList.toggle('open', Boolean(portal));
    return item;
  }));

  const elsewhere = peers.reduce((sum, [, peer]) => sum + peer.balls, 0);
  $('here').textContent = balls.length;
  $('elsewhere').textContent = elsewhere;
  $('spawn').disabled = balls.length + elsewhere >= MAX_BALLS;
  $('second').hidden = count > 0;
  $('pause').textContent = settings.isPaused ? 'Resume' : 'Pause';
  $('gravity').textContent = settings.hasGravity ? 'Gravity on' : 'Gravity off';
  // Keep the panel clear of an open left edge, where balls come in.
  const isOpen = (side) => portals.some((p) => p.side === side);
  $('panel').classList.toggle('on-right', isOpen('left') && !isOpen('right'));
}

function updateSpeed() {
  const fastest = settings.isPaused ? 0 : Math.max(0, ...balls.map((ball) => Math.hypot(ball.vx, ball.vy)));
  $('speed').textContent = Math.round(fastest / 10) * 10;
}

let messageTimer = 0;
function say(text, duration = 2500, isAtLeft = false) {
  $('message').textContent = text;
  $('message').classList.toggle('at-left', isAtLeft);
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => { $('message').textContent = ''; }, duration);
}

$('spawn').addEventListener('click', spawnBall);
$('pause').addEventListener('click', () => change({ isPaused: !settings.isPaused }));
$('gravity').addEventListener('click', () => change({ hasGravity: !settings.hasGravity }));
$('reset').addEventListener('click', () => {
  network.clearAll();
  removeBalls();
  spawnBall();
});

/** Opens another window in whatever space is free beside this one. */
$('second').addEventListener('click', () => {
  const desk = { left: screen.availLeft ?? 0, top: screen.availTop ?? 0, width: screen.availWidth, height: screen.availHeight };
  const roomRight = desk.left + desk.width - (screenX + outerWidth);
  const roomLeft = screenX - desk.left;
  const smallest = 320;
  let place = { left: desk.left + desk.width / 2, top: desk.top, width: desk.width / 2, height: desk.height };
  let hasRoom = true;
  if (roomRight >= smallest) place = { left: screenX + outerWidth, top: screenY, width: roomRight, height: outerHeight };
  else if (roomLeft >= smallest) place = { left: desk.left, top: screenY, width: roomLeft, height: outerHeight };
  else hasRoom = false;

  const features = Object.entries(place).map(([key, value]) => `${key}=${Math.round(value)}`).join(',');
  const opened = window.open(location.href, '_blank', `popup,${features}`);
  if (!opened) say('The browser blocked it. Open this page in a second window yourself, then put them side by side.', 9000);
  else if (!hasRoom) {
    // The new window covers the right half of this one, so keep to the left.
    say('Now click here, then move this window to the left half of the screen. On Windows, press Win + Left arrow.', 20000, true);
  }
});

/* ---------- Start and finish ---------- */

addEventListener('resize', () => {
  court.resize();
  checkBounds();
  for (const ball of balls) keepInside(ball, bounds);
});
document.addEventListener('visibilitychange', () => {
  lastTime = performance.now();
  network.announce();
});

const discovery = setTimeout(() => { if (!network.peers.size && !balls.length) spawnBall(); }, DISCOVERY_TIME);

// pagehide is the dependable form of beforeunload: it also fires on phones, and
// it does not fire when the user is asked to stay and does.
addEventListener('pagehide', () => {
  cancelAnimationFrame(frame);
  clearInterval(heartbeat);
  clearTimeout(discovery);
  network.close(balls);
});
// Coming back with the Back button can restore this page with its channel closed.
addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });

court.resize();
updatePortals();
