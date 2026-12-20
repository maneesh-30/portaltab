/**
 * Where windows are on the desktop, and which of their edges touch.
 * Everything here is in CSS pixels. Desktop coordinates are shared by all
 * windows; local coordinates start at the top left of one window's page.
 */

/** How far apart (or overlapped) two edges may be and still join. */
export const PORTAL_REACH = 120;

export const OPPOSITE = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };

/**
 * The exact gap between the window frame and the page, learned from the mouse.
 * A pointer event knows its place on the screen and on the page, so the
 * difference is precisely where the page begins.
 */
let measured = null;

export function calibrate(event) {
  const frame = { width: outerWidth - innerWidth, height: outerHeight - innerHeight };
  const x = event.screenX - event.clientX - screenX;
  const y = event.screenY - event.clientY - screenY;
  const isPlausible = x >= -1 && y >= -1 && x <= frame.width + 1 && y <= frame.height + 1;
  if (isPlausible) measured = { x, y, frame };
}

/** This window's page area on the desktop. */
export function getWindowBounds(id) {
  const frameWidth = outerWidth - innerWidth;
  const frameHeight = outerHeight - innerHeight;

  // Until the mouse has told us, assume equal borders left, right and bottom,
  // with the tabs and address bar taking up the rest at the top.
  // A side border is never wider than 8px, so anything more is a docked panel,
  // such as the developer tools.
  let offsetX = Math.min(8, Math.max(0, frameWidth / 2));
  let offsetY = Math.max(0, frameHeight - offsetX);
  if (measured && measured.frame.width === frameWidth && measured.frame.height === frameHeight) {
    offsetX = measured.x;
    offsetY = measured.y;
  }
  return { id, x: screenX + offsetX, y: screenY + offsetY, width: innerWidth, height: innerHeight };
}

/**
 * Finds the openings in this window's walls.
 *
 * Two windows join where their facing edges are close together, and only along
 * the stretch that they share. If the other window sits 200px lower, the top
 * 200px of the edge is still a solid wall.
 *
 * @returns {{side, peerId, from, to}[]} from and to are local coordinates along the edge
 */
export function findPortals(me, peers, minimumLength) {
  const portals = [];
  for (const peer of peers) {
    const sides = [
      { side: 'right', gap: peer.x - (me.x + me.width), isBeyond: middleX(peer) > middleX(me) },
      { side: 'left', gap: me.x - (peer.x + peer.width), isBeyond: middleX(peer) < middleX(me) },
      { side: 'bottom', gap: peer.y - (me.y + me.height), isBeyond: middleY(peer) > middleY(me) },
      { side: 'top', gap: me.y - (peer.y + peer.height), isBeyond: middleY(peer) < middleY(me) },
    ];
    // Windows can be near each other at a corner, so take the longest shared edge.
    let best = null;
    for (const { side, gap, isBeyond } of sides) {
      if (!isBeyond || Math.abs(gap) > PORTAL_REACH) continue;
      const [start, size, peerStart, peerSize] = isHorizontal(side)
        ? [me.y, me.height, peer.y, peer.height]
        : [me.x, me.width, peer.x, peer.width];
      const from = Math.max(0, peerStart - start);
      const to = Math.min(size, peerStart + peerSize - start);
      const length = to - from;
      if (length < minimumLength) continue;
      if (!best || length > best.to - best.from) best = { side, peerId: peer.id, from, to };
    }
    if (best) portals.push(best);
  }
  return portals;
}

/** True for the left and right edges, which a ball crosses horizontally. */
export const isHorizontal = (side) => side === 'left' || side === 'right';

/**
 * Describes a ball relative to the edge it is crossing.
 *   depth   how far the centre is past the edge (negative: not there yet)
 *   across  its position along the edge, in desktop coordinates
 */
export function leaveThrough(side, ball, bounds) {
  const depth = {
    right: ball.x - bounds.width,
    left: -ball.x,
    bottom: ball.y - bounds.height,
    top: -ball.y,
  }[side];
  return { side, depth, across: isHorizontal(side) ? ball.y + bounds.y : ball.x + bounds.x };
}

/**
 * The reverse: turns that description into a position in the receiving window.
 * Subtracting this window's own y is what keeps the ball level on the screen
 * when one window sits lower than the other.
 */
export function enterFrom({ side, depth, across }, bounds) {
  if (isHorizontal(side)) {
    return { x: side === 'right' ? depth : bounds.width - depth, y: across - bounds.y };
  }
  return { x: across - bounds.x, y: side === 'bottom' ? depth : bounds.height - depth };
}

const middleX = (box) => box.x + box.width / 2;
const middleY = (box) => box.y + box.height / 2;
