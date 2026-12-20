/**
 * Draws the court, the portals and the balls.
 *
 * The court is fixed to the desktop, not to the window. Each window shows the
 * part of it that lies behind, so two windows side by side look like two holes
 * cut in the same sheet, and the painted lines carry on from one to the next.
 */
import { isHorizontal } from './geometry.js';
import { RADIUS } from './physics.js';

const COLORS = { surround: '#3f7d5b', court: '#2a5ba8', line: '#f4f7fb', net: '#12233f', portal: '#e3ff3d', ball: '#dcf52a', ballEdge: '#a6bd12' };

/** Half of a real court's proportions: 23.77m long, 10.97m wide for doubles. */
const COURT_RATIO = 23.77 / 10.97;
const SINGLES_INSET = 1.37 / 10.97;
const SERVICE_LINE = 6.4 / 23.77;

export class Court {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
  }

  resize() {
    const ratio = devicePixelRatio || 1;
    this.canvas.width = Math.round(innerWidth * ratio);
    this.canvas.height = Math.round(innerHeight * ratio);
    this.ratio = ratio;
  }

  draw({ bounds, portals, balls, ghosts, trail, glow }) {
    const ctx = this.context;
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.#drawCourt(bounds);
    for (const portal of portals) this.#drawPortal(portal, bounds, glow);
    for (const piece of trail) this.#drawTrail(piece);
    for (const ball of ghosts) this.#drawBall(ball);
    for (const ball of balls) this.#drawBall(ball);
  }

  #drawCourt(bounds) {
    const ctx = this.context;
    ctx.fillStyle = COLORS.surround;
    ctx.fillRect(0, 0, bounds.width, bounds.height);

    // The largest court that fits the screen, in this window's coordinates.
    const desk = { x: screen.availLeft ?? 0, y: screen.availTop ?? 0, width: screen.availWidth, height: screen.availHeight };
    const width = Math.min(desk.width * 0.88, desk.height * 0.8 * COURT_RATIO);
    const height = width / COURT_RATIO;
    const left = desk.x + (desk.width - width) / 2 - bounds.x;
    const top = desk.y + (desk.height - height) / 2 - bounds.y;

    ctx.fillStyle = COLORS.court;
    ctx.fillRect(left, top, width, height);

    const inset = height * SINGLES_INSET;
    const service = width * SERVICE_LINE;
    const middle = left + width / 2;
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = 5;
    ctx.strokeRect(left, top, width, height);
    ctx.beginPath();
    for (const y of [top + inset, top + height - inset]) line(ctx, left, y, left + width, y);
    for (const x of [middle - service, middle + service]) line(ctx, x, top + inset, x, top + height - inset);
    line(ctx, middle - service, top + height / 2, middle + service, top + height / 2);
    line(ctx, left, top + height / 2, left + 14, top + height / 2);
    line(ctx, left + width, top + height / 2, left + width - 14, top + height / 2);
    ctx.stroke();

    ctx.strokeStyle = COLORS.net;
    ctx.lineWidth = 8;
    ctx.beginPath();
    line(ctx, middle, top - 24, middle, top + height + 24);
    ctx.stroke();
  }

  /** A solid strip on the edge, with light spilling onto the court. */
  #drawPortal({ side, from, to }, bounds, glow) {
    const ctx = this.context;
    const reach = 46 + glow * 26;
    const length = to - from;
    ctx.save();
    // Work in a frame where the edge runs along x and the window is below it.
    if (side === 'left') ctx.transform(0, 1, 1, 0, 0, 0);
    if (side === 'right') ctx.transform(0, 1, -1, 0, bounds.width, 0);
    if (side === 'bottom') ctx.transform(1, 0, 0, -1, 0, bounds.height);
    const light = ctx.createLinearGradient(0, 0, 0, reach);
    light.addColorStop(0, `${COLORS.portal}b0`);
    light.addColorStop(1, `${COLORS.portal}00`);
    ctx.fillStyle = light;
    ctx.fillRect(from, 0, length, reach);
    ctx.fillStyle = COLORS.portal;
    ctx.fillRect(from, 0, length, 6);
    // Posts mark where the opening ends and the solid wall begins.
    if (from > 0) ctx.fillRect(from - 4, 0, 8, 26);
    if (to < (isHorizontal(side) ? bounds.height : bounds.width)) ctx.fillRect(to - 4, 0, 8, 26);
    ctx.restore();
  }

  #drawTrail({ from, to, strength }) {
    const ctx = this.context;
    ctx.globalAlpha = strength * 0.4;
    ctx.strokeStyle = COLORS.ball;
    ctx.lineWidth = RADIUS * 1.7 * strength;
    ctx.beginPath();
    line(ctx, from.x, from.y, to.x, to.y);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  #drawBall({ x, y, angle }) {
    const ctx = this.context;
    ctx.fillStyle = '#0b1a3059';
    ctx.beginPath();
    ctx.ellipse(x + 7, y + 10, RADIUS, RADIUS * 0.92, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = COLORS.ball;
    ctx.beginPath();
    ctx.arc(0, 0, RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.clip();
    ctx.rotate(angle);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    for (const sideways of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(sideways * RADIUS * 1.5, 0, RADIUS * 1.12, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    ctx.strokeStyle = COLORS.ballEdge;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, RADIUS - 1, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function line(ctx, x1, y1, x2, y2) {
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
}
