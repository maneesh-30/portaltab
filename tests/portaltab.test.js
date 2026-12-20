import test from 'node:test';
import assert from 'node:assert/strict';
import { enterFrom, findPortals, leaveThrough } from '../js/geometry.js';
import { advance, collidePair, flickVelocity, GRAVITY, MAX_SPEED, RADIUS, separate } from '../js/physics.js';
import { Trails, TRAIL_TIME } from '../js/trail.js';
import { ACCEPT_WITHIN, GIVE_UP_AFTER, Network, PEER_TIMEOUT } from '../js/network.js';

const box = (id, x, y, width = 800, height = 600) => ({ id, x, y, width, height });
const ballAt = (x, y, vx, vy) => ({ id: 'ball', x, y, vx, vy, angle: 0 });

test('side-by-side windows open the facing edges, along the shared part only', () => {
  const a = box('a', 0, 0);
  const b = box('b', 810, 200);
  assert.deepEqual(findPortals(a, [b], 100), [{ side: 'right', peerId: 'b', from: 200, to: 600 }]);
  assert.deepEqual(findPortals(b, [a], 100), [{ side: 'left', peerId: 'a', from: 0, to: 400 }]);
});

test('windows above and below join too, and far or barely touching ones do not', () => {
  const a = box('a', 0, 0);
  assert.equal(findPortals(a, [box('b', 100, 640)], 100)[0].side, 'bottom');
  assert.equal(findPortals(a, [box('b', 100, -640)], 100)[0].side, 'top');
  assert.deepEqual(findPortals(a, [box('b', 1000, 0)], 100), []);
  assert.deepEqual(findPortals(a, [box('b', 800, 560)], 100), []);
});

test('one window can have several neighbours', () => {
  const portals = findPortals(box('a', 0, 0), [box('b', 800, 0, 800, 300), box('c', 800, 300, 800, 300), box('d', -800, 0)], 100);
  assert.deepEqual(portals.map((p) => [p.side, p.peerId, p.from, p.to]), [['right', 'b', 0, 300], ['right', 'c', 300, 600], ['left', 'd', 0, 600]]);
});

test('a ball keeps its height on the desktop when the other window is lower', () => {
  const [a, b] = [box('a', 0, 100), box('b', 800, 180)];
  const ball = ballAt(803, 250, 500, 30);
  const arrived = enterFrom(leaveThrough('right', ball, a), b);
  assert.deepEqual(arrived, { x: 3, y: 170 });
  assert.equal(arrived.y + b.y, ball.y + a.y);
});

test('crossing and coming straight back changes nothing, on every side', () => {
  const a = box('a', 50, 70);
  const neighbours = { right: box('b', 850, 90), left: box('b', -750, 90), bottom: box('b', 80, 670), top: box('b', 80, -530) };
  const exits = { right: ballAt(802, 200), left: ballAt(-2, 200), bottom: ballAt(300, 602), top: ballAt(300, -2) };
  const opposite = { right: 'left', left: 'right', bottom: 'top', top: 'bottom' };
  for (const side of Object.keys(exits)) {
    const there = enterFrom(leaveThrough(side, exits[side], a), neighbours[side]);
    const back = enterFrom(leaveThrough(opposite[side], there, neighbours[side]), a);
    assert.deepEqual(back, { x: exits[side].x, y: exits[side].y }, side);
  }
});

test('walls bounce, openings let the ball through once', () => {
  const size = { width: 800, height: 600 };
  const walled = ballAt(700, 300, 600, 0);
  assert.equal(advance(walled, size, [], 0.5), null);
  assert.ok(walled.vx < 0 && walled.x <= 800 - RADIUS);

  const portals = [{ side: 'right', peerId: 'b', from: 200, to: 600 }];
  const through = ballAt(700, 300, 600, 40);
  assert.equal(advance(through, size, portals, 0.5), portals[0]);
  assert.ok(through.x > 800 && through.x < 803, 'stops just past the edge');

  const tooHigh = ballAt(700, 100, 600, 0);
  assert.equal(advance(tooHigh, size, portals, 0.5), null);
  assert.ok(tooHigh.vx < 0);
});

test('the path does not depend on the frame rate', () => {
  const run = (fps) => {
    const ball = ballAt(300, 200, 900, 700);
    for (let i = 0; i < fps * 2; i++) advance(ball, { width: 800, height: 600 }, [], 1 / fps);
    return ball;
  };
  const [slow, fast] = [run(60), run(240)];
  assert.ok(Math.hypot(slow.x - fast.x, slow.y - fast.y) < 0.01);
});

test('a ball arriving through an edge is not pushed back out', () => {
  const ball = ballAt(2, 300, 400, 0);
  advance(ball, { width: 800, height: 600 }, [], 0.1);
  assert.ok(ball.x > 30 && ball.vx > 0);
});

test('a flick uses recent movement only and is capped', () => {
  const samples = [{ x: 0, y: 0, time: 0 }, { x: 10, y: 0, time: 950 }, { x: 60, y: 20, time: 1000 }];
  assert.deepEqual(flickVelocity(samples, 1000), { vx: 1000, vy: 400 });
  assert.deepEqual(flickVelocity(samples, 1500), { vx: 0, vy: 0 });
  const wild = flickVelocity([{ x: 0, y: 0, time: 0 }, { x: 9000, y: 0, time: 20 }], 20);
  assert.ok(Math.abs(wild.vx - MAX_SPEED) < 1e-6);
});

test('two balls swap speed head on', () => {
  const [a, b] = [ballAt(100, 100, 200, 0), ballAt(140, 100, -100, 0)];
  collidePair(a, b);
  assert.deepEqual([a.vx, b.vx], [-100, 200]);
});

/* ---------- Messages between windows ---------- */

/** Windows joined by a pretend channel with a clock we control. */
function createRoom() {
  const room = { time: 1000, members: [], isCut: false, log: [] };
  room.join = (id) => {
    const events = [];
    const channel = {
      close() { room.members = room.members.filter((m) => m !== channel); },
      postMessage(data) {
        room.log.push(data);
        if (room.isCut) return;
        for (const member of room.members) if (member !== channel) member.onmessage?.({ data: structuredClone(data) });
      },
    };
    room.members.push(channel);
    const on = (name) => (value) => events.push([name, value]);
    const network = new Network({
      id, channel, now: () => room.time, describe: () => ({ bounds: box(id, 0, 0), isVisible: true, balls: 0 }),
      onPeersChange() {}, onArrive: on('arrive'), onReturn: on('return'), onDuplicate: on('duplicate'),
      onGhost() {}, onClear: on('clear'), onAdopt: on('adopt'),
    });
    return { network, events, channel };
  };
  return room;
}

test('windows find each other, and a silent one is dropped within 2 seconds', () => {
  const room = createRoom();
  const [a, b] = [room.join('a'), room.join('b')];
  assert.deepEqual([[...a.network.peers.keys()], [...b.network.peers.keys()]], [['b'], ['a']]);
  room.time += PEER_TIMEOUT - 1;
  a.network.tick();
  assert.equal(a.network.peers.size, 1);
  room.time += 2;
  a.network.tick();
  assert.equal(a.network.peers.size, 0);
  assert.ok(PEER_TIMEOUT < 2000);
});

test('a handoff arrives once, even if the message is repeated', () => {
  const room = createRoom();
  const [a, b] = [room.join('a'), room.join('b')];
  a.network.handOff('b', {}, { id: 'ball' });
  const message = room.log.find((m) => m.type === 'handoff');
  b.channel.onmessage({ data: message });
  assert.equal(b.events.filter(([name]) => name === 'arrive').length, 1);
  room.time += GIVE_UP_AFTER * 2;
  a.network.tick();
  assert.deepEqual(a.events, [], 'it was accepted, so it does not come back');
});

test('an unanswered handoff comes back, and a late one is refused', () => {
  const room = createRoom();
  const [a, b] = [room.join('a'), room.join('b')];
  room.isCut = true;
  a.network.handOff('b', {}, { id: 'ball' });
  room.isCut = false;
  const message = room.log.at(-1);
  room.time += GIVE_UP_AFTER + 1;
  a.network.tick();
  a.network.tick();
  assert.deepEqual(a.events.map(([name]) => name), ['return']);
  assert.ok(GIVE_UP_AFTER > ACCEPT_WITHIN);
  b.channel.onmessage({ data: message });
  assert.deepEqual(b.events, []);
});

test('if the answer itself is late, the returned copy is removed', () => {
  const room = createRoom();
  const [a, b] = [room.join('a'), room.join('b')];
  room.isCut = true;
  a.network.handOff('b', {}, { id: 'ball' });
  const message = room.log.at(-1);
  b.channel.onmessage({ data: message });
  const answer = room.log.at(-1);
  room.time += GIVE_UP_AFTER + 1;
  a.network.tick();
  a.channel.onmessage({ data: answer });
  assert.deepEqual(a.events.map(([name]) => name), ['return', 'duplicate']);
});

test('when a window closes, exactly one other adopts its balls', () => {
  const room = createRoom();
  const [a, b, c] = ['a', 'b', 'c'].map(room.join);
  a.network.close([{ id: 'ball' }]);
  const adopted = [b, c].flatMap((w) => w.events.filter(([name]) => name === 'adopt'));
  assert.equal(adopted.length, 1);
  assert.equal(b.network.peers.has('a'), false);

  const before = room.log.length;
  a.network.announce();
  assert.equal(room.log.length, before, 'a closed window stays quiet');
});

test('gravity brings a ball to rest on the floor, and through an opening below', () => {
  const size = { width: 800, height: 600 };
  const ball = ballAt(400, 100, 0, 0);
  for (let i = 0; i < 60 * 60; i++) advance(ball, size, [], 1 / 60, GRAVITY);
  assert.ok(Math.abs(ball.y - (600 - RADIUS)) < 1, `rests at ${ball.y}`);
  const below = [{ side: 'bottom', peerId: 'b', from: 0, to: 800 }];
  assert.equal(advance(ballAt(400, 100, 0, 0), size, below, 2, GRAVITY), below[0]);
});

test('a ball resting on another does not sink into it', () => {
  const size = { width: 800, height: 600 };
  const [low, high] = [ballAt(400, 574, 0, 0), ballAt(400, 522, 0, 0)];
  for (let i = 0; i < 600; i++) {
    for (const ball of [low, high]) advance(ball, size, [], 1 / 60, GRAVITY);
    collidePair(low, high);
    separate(low, high);
  }
  assert.ok(low.y - high.y > RADIUS * 2 - 3, `${low.y - high.y} apart`);
});

test('a trail fades after its ball has gone', () => {
  const trails = new Trails();
  trails.record([{ id: 'a', x: 0, y: 0 }], 0);
  trails.record([{ id: 'a', x: 10, y: 0 }], 16);
  assert.equal([...trails.pieces(16)].length, 1);
  assert.equal([...trails.pieces(16)][0].strength, 1);
  trails.record([], 17 + TRAIL_TIME);
  assert.equal([...trails.pieces(17 + TRAIL_TIME)].length, 0);
});
