# PortalTab

Put two browser windows side by side and flick a tennis ball out of one and into the other.

Built for Script Wars 2026 (Task 03) with plain HTML, CSS and JavaScript. No libraries, no server, no build step.

**Live demo:** https://maneesh-30.github.io/portaltab/

![A ball flicked from the left window into the right one, which sits lower on the screen](screenshots/demo.gif)

## Set it up

1. Open the [live demo](https://maneesh-30.github.io/portaltab/) in its own window.
2. Press **Open a second window**. It opens in the free space beside the first. If there is none, snap the first window to the left half of the screen (Windows key + Left arrow on Windows).
3. The two facing edges glow. Grab the ball, flick it at the glow, and let go.

You can also open the same address in any second window and drag it into place. Use the same browser for both, at 100% zoom.

Then try these:
- Slide one window down. The opening shrinks to the part the two windows still share, and the rest is wall again.
- Put one window above the other, or open a third.
- Close a window while it has the ball. The ball moves to one that is still open.

![The ball halfway through the edge, drawn half in each window](screenshots/crossing.png)

Both windows were recorded at the same time and placed as they were on the screen. The title bars in the pictures are drawn on.

## Features

**Checkpoint 1: physics and discovery**
- Delta-time movement with bounces, gentle drag and a rolling ball
- Grab and flick, with direction and speed taken from your hand
- Windows find each other over a `BroadcastChannel`, and the panel shows who is connected and where

**Checkpoint 2: handoff and heartbeat**
- The ball crosses at the same height on the screen, with the same velocity and angle
- Open edges glow, only along the part the two windows share
- Closing a window turns the edge back into a wall at once. If it crashes instead, the heartbeat notices in about 1.5 seconds

**Optional extras from the brief**
- Top and bottom edges work too
- Three or more windows, each with its own openings

**Beyond the brief**
- **One court behind all the windows.** The lines are fixed to the desktop, so each window is a view of the same court, and lines carry on from one to the next
- **No popping.** While the ball is on the edge, each window draws its half
- Several balls at once, and they bounce off each other
- **Gravity** and **Pause** work in every window at once, and a window you open later joins in
- A fast ball leaves a streak behind it, unless you have asked your system for less motion

Arrow keys push the balls in the window you are using.

## User stories

Every story in the brief is done, with the optional ones:

- [x] Two windows find each other, and the panel shows the connection and the window's ID
- [x] Smooth movement based on elapsed time, with bounces off every closed edge
- [x] Grab the ball and flick it: direction and speed come from your hand
- [x] Window positions converted to shared desktop coordinates, allowing for the browser's own bars
- [x] The ball crosses with the same speed and at the same height on the screen: slide one window down and try again
- [x] The open edge glows
- [x] Close one window and the edge is a wall again within 2 seconds
- [x] **Reset ball** and **Spawn ball**
- [x] No console errors
- [x] Optional: top and bottom edges, and three or more windows
- [x] Set-up steps, pictures and both questions answered in this file

## How it works

| File | Job |
|---|---|
| `js/geometry.js` | Window positions, openings, and converting between desktop and window coordinates |
| `js/physics.js` | Movement, bounces and flicks |
| `js/network.js` | Messages, heartbeat, and making sure a ball exists exactly once |
| `js/court.js` | Drawing |
| `js/trail.js` | The streak behind a fast ball |
| `js/main.js` | The frame loop, user input and the panel |
| `tests/portaltab.test.js` | Tests for everything that does not need a browser |

**Where the page really is.** `screenY + outerHeight - innerHeight` is close, but Windows adds invisible borders, so it can be a few pixels off. `calibrate()` gets the exact answer from the mouse: every pointer event knows its position on the screen *and* on the page, and the difference is where the page starts.

**Heartbeat.** Each window announces itself every 250 ms, and right away when it moves. A window that has been silent for 1.5 seconds is dropped. A window that closes normally says goodbye first. That runs on `pagehide`, which is like `beforeunload` but also works on phones. It also stops the frame loop and the timer, and closes the channel.

## Questions from the brief

### 1. What is sent when the ball crosses, and where is y adjusted?

This is a real message, recorded with the right window 60px lower than the left one (ids shortened):

```js
{
  type: 'handoff',
  from: '4cff0616…', to: '396aaea7…',
  transfer: 'cb4bcf0e…',       // unique to this handoff
  sentAt: 1797714641356.8,     // a clock both windows share
  crossing: {
    side: 'right',
    depth: 0.477,              // px past the edge
    across: 357.56             // y in desktop coordinates
  },
  ball: { id: '41aae2fd…', x: 878.48, y: 270.56, vx: 363.40, vy: -66.51, angle: 16.90 }
}
```

The y position is adjusted in two steps, both in [js/geometry.js](js/geometry.js):

```js
// leaveThrough(), in window A: window to desktop
across: ball.y + bounds.y       // 270.56 + 87 = 357.56

// enterFrom(), in window B: desktop to window
y: across - bounds.y            // 357.56 - 147 = 210.56
```

Window A's page starts 87px down the screen and window B's starts at 147px. The ball goes from y = 270.56 in one to y = 210.56 in the other, which is the same height on your screen. `vx`, `vy` and `angle` are copied unchanged.

### 2. The frame where the ball hits the edge, and why it can't be sent twice

Each frame, `moveBalls()` in [js/main.js](js/main.js) calls `advance()`, which moves the ball in steps of 1/240 second. After each step:

1. `collide()` sees that the ball touches the right wall, and looks for an opening at that height.
2. If there is none, the ball bounces.
3. If there is one, the ball carries on. When its **centre** passes the edge, `advance()` stops and returns the opening.
4. `moveBalls()` takes the ball out of `balls`.
5. Only then does `network.handOff()` send the message.

Steps 4 and 5 run one after the other in the same frame. JavaScript does not let anything else run in between, so by the next step this window has no such ball. There is nothing left to cross, or to send, again. No "already sent" flag is needed.

The other cases are covered in [js/network.js](js/network.js):

| What could go wrong | What happens |
|---|---|
| The same message arrives twice | `#received` remembers transfer ids, so the second is ignored |
| The other window has frozen | After 600 ms without an answer, the ball bounces back |
| It wakes up and reads the old message | Handoffs older than 250 ms are refused |
| It accepted, but the answer was slow | The sender removes the copy it had taken back |

In a 12-second test with two real windows, the ball crossed seven times. That took exactly seven handoff messages, each accepted once, and there was one ball at the end.

## Run it locally

The code uses JavaScript modules, which browsers only load over HTTP, so open it through any static server:

```
python -m http.server 8000
```

Then visit `http://localhost:8000`.

To run the tests (Node 20 or later, nothing to install):

```
node --test
```
