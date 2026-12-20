/**
 * Talks to the other windows over a BroadcastChannel.
 *
 * Messages (every one also carries `from`, the sender's window id):
 *   hello     just opened; everyone answers with presence
 *   presence  { bounds, isVisible, balls, settings }  sent every HEARTBEAT ms and on any move
 *   handoff   { to, transfer, sentAt, crossing, ball }  ball goes through a portal
 *   accepted  { to, transfer }  the ball arrived
 *   ghost     { to, crossing, ball }  where to draw a ball that is halfway through
 *   clear     remove every ball
 *   goodbye   { balls }  closing; one of the others adopts the balls
 */
export const HEARTBEAT = 250;
export const PEER_TIMEOUT = 1500; // silent for this long means closed or crashed
export const ACCEPT_WITHIN = 250; // a handoff older than this is refused
export const GIVE_UP_AFTER = 600; // then the sender takes its ball back

export class Network {
  peers = new Map(); // id -> { bounds, isVisible, balls, lastSeen }
  #sent = new Map(); // transfer id -> { handoff, returned }
  #received = new Set(); // transfer ids already taken in
  #isClosed = false;

  /**
   * @param options.channel something with postMessage, onmessage and close
   * @param options.now a clock in ms that all windows share
   * @param options.describe () => this window's presence details
   */
  constructor({ id, channel, now, describe, ...handlers }) {
    Object.assign(this, { id, channel, now, describe, handlers });
    channel.onmessage = ({ data }) => this.#receive(data);
    this.#post({ type: 'hello' });
    this.announce();
  }

  announce() { this.#post({ type: 'presence', ...this.describe() }); }

  /** Call often: drops silent peers and recovers balls that were not accepted. */
  tick() {
    const now = this.now();
    for (const [id, peer] of this.peers) {
      if (now - peer.lastSeen > PEER_TIMEOUT) this.#forget(id);
    }
    for (const [transfer, sent] of this.#sent) {
      const age = now - sent.handoff.sentAt;
      if (!sent.returned && age > GIVE_UP_AFTER) {
        sent.returned = true;
        this.handlers.onReturn(sent.handoff);
      }
      if (age > GIVE_UP_AFTER * 20) this.#sent.delete(transfer);
    }
  }

  /**
   * Sends a ball to another window. The caller has already removed it from its
   * own list, so there is nothing left to send a second time.
   */
  handOff(to, crossing, ball) {
    const handoff = { type: 'handoff', to, transfer: crypto.randomUUID(), sentAt: this.now(), crossing, ball };
    this.#sent.set(handoff.transfer, { handoff, returned: false });
    this.#post(handoff);
  }

  sendGhost(to, crossing, ball) { this.#post({ type: 'ghost', to, crossing, ball }); }

  clearAll() {
    this.#sent.clear();
    this.#post({ type: 'clear' });
  }

  close(balls) {
    this.#post({ type: 'goodbye', balls });
    this.#isClosed = true; // a closing page can still fire visibilitychange
    this.channel.onmessage = null;
    this.channel.close();
  }

  #post(message) {
    if (!this.#isClosed) this.channel.postMessage({ ...message, from: this.id });
  }

  #receive(message) {
    if (message.to && message.to !== this.id) return;
    const { type, from } = message;

    if (type === 'hello') this.announce();
    else if (type === 'presence') {
      const { bounds, isVisible, balls } = message;
      const isNew = !this.peers.has(from);
      this.peers.set(from, { bounds, isVisible, balls, lastSeen: this.now() });
      if (isNew) this.announce();
      if (message.settings) this.handlers.onSettings(message.settings);
      this.handlers.onPeersChange();
    } else if (type === 'handoff') this.#accept(message);
    else if (type === 'accepted') {
      // Arrived after we had already taken the ball back? Then it exists twice,
      // and ours is the one to go.
      const sent = this.#sent.get(message.transfer);
      if (sent?.returned) this.handlers.onDuplicate(sent.handoff.ball.id);
      this.#sent.delete(message.transfer);
    } else if (type === 'ghost') this.handlers.onGhost(message);
    else if (type === 'clear') {
      this.#sent.clear();
      this.handlers.onClear();
    } else if (type === 'goodbye') {
      this.#forget(from);
      // Everyone hears this, so agree on one adopter: the lowest id left, with
      // windows that can be seen going before tabs in the background.
      const place = (isVisible, id) => `${isVisible ? 0 : 1} ${id}`;
      const mine = place(this.describe().isVisible, this.id);
      const isFirst = [...this.peers].every(([id, peer]) => mine < place(peer.isVisible, id));
      if (isFirst) this.handlers.onAdopt(message.balls);
    }
  }

  #accept(message) {
    const isLate = this.now() - message.sentAt > ACCEPT_WITHIN;
    if (isLate || this.#received.has(message.transfer)) return;
    this.#received.add(message.transfer);
    if (this.#received.size > 200) this.#received.delete(this.#received.values().next().value);
    this.#post({ type: 'accepted', to: message.from, transfer: message.transfer });
    this.handlers.onArrive(message);
  }

  #forget(id) {
    if (this.peers.delete(id)) this.handlers.onPeersChange();
  }
}
