import { joinRoom } from "trystero"
import { Group, Quaternion, Vector3 } from "three"
import {
  BYE,
  FLAG_GEAR_DOWN,
  FLAG_ON_GROUND,
  FLAG_PAUSED,
  ACTUATORS,
  NetState,
  PING,
  PONG,
  STATE,
  angleBetween,
  decodeState,
  encodeState,
  predict,
} from "./netState.js"
import RemoteAircraft from "./remoteAircraft.js"
import { aircraftTouch } from "./collision.js"

/*
 * Multiplayer: the players who open the simulator with the same ?room=
 * see each other fly. Each one flies their own aircraft, and sends its
 * state to the others (see NetState), straight from browser to browser over
 * WebRTC - found through Trystero, which pairs them up over public Nostr
 * relays, so there is no server of our own.
 *
 * Kept quick, by:
 *
 * 1. Predicting, not buffering: each other aircraft is drawn where its last
 *    state predicts it is now - see RemoteAircraft.
 * 2. Sending when it matters: a state goes out when the one sent last,
 *    predicted the same way, has drifted from the aircraft by more than
 *    POSITION_TOLERANCE or ANGLE_TOLERANCE - or a switch or control surface
 *    has moved - and at least every HEARTBEAT. Up to MAX_RATE a second in
 *    hard manoeuvring, a few in steady flight. Sent from the simulation's
 *    newest step, as soon as it is done.
 * 3. A short path: straight between the players, on a data channel of our
 *    own - unordered, never resent, as a lost state is soon replaced by a
 *    newer one, and waiting for it would hold up those - in a small binary
 *    message. Trystero's own channel, ordered and reliable, carries the
 *    callsigns, and the states too while ours isn't open.
 * 4. Clocks in step: each player's clock is measured against each other's,
 *    as NTP does - see clockSync - so a state's age is known, and it is
 *    predicted forward by just that much.
 * 5. Effort where it shows: the tolerances and the heartbeat grow with the
 *    distance to each player beyond NEAR_DISTANCE - a few meters' error is
 *    less than a pixel kilometres off - so the far ones get fewer states.
 *
 * A room takes MAX_PLAYERS. Each player tells the others when it joined,
 * in its hello, and so each one ranks them all the same way, earliest
 * first: one ranked beyond MAX_PLAYERS leaves the room, and is passed over
 * by the others until it has.
 *
 * Two aircraft that touch (see collision.js) both crash: the player who
 * sees it first crashes, and tells the other, who crashes too, if it hasn't
 * already - see checkCollision.
 *
 * A lost connection: a player not heard from for DISCONNECT_TIME is given
 * up - its aircraft, flown on along its path until then (see predict),
 * fades out over FADE_TIME, and is gone for good - and a player who has
 * heard from none of the others for that long has lost its own connection:
 * it is told so, and flies on alone, out of the room. A player who leaves
 * says so (see BYE), and its aircraft fades out over FADE_TIME at once.
 *
 * A player with no callsign of its own gets
 * one of CALLSIGNS - the first not taken - and, should a player ranked
 * before it have the same, it takes another one.
 */

// For Trystero to find the players of this simulator - any string unique
// to it
const APP_ID = "f16-norway-flightsimulator-multiplayer"
// our own data channel's - see 3 above. Negotiated: both players make it,
// with the same id, so it needs no further signalling.
const CHANNEL_LABEL = "aircraft-state"
const CHANNEL_ID = 42

// see above
const MAX_PLAYERS = 4
const CALLSIGNS = ["Alpha", "Bravo", "Charlie", "Delta"]
// how long the notice that the room is full is shown
const FULL_NOTICE_TIME = 8000 // ms
// see above - a player sends states at least every MAX_HEARTBEAT, and pings
// every PING_INTERVAL
const DISCONNECT_TIME = 10000 // ms
const FADE_TIME = 2000 // ms
const LOST_NOTICE_TIME = 2000 // ms

// see 2 and 5 above
const POSITION_TOLERANCE = 0.5 // m
const ANGLE_TOLERANCE = 1 * (Math.PI / 180)
const ACTUATOR_TOLERANCE = 0.5 // degrees
const GEAR_TOLERANCE = 0.05 // of its travel
const STRUT_TOLERANCE = 0.02 // m
const POWER_TOLERANCE = 2 // percent
const HEARTBEAT = 250 // ms
const MAX_HEARTBEAT = 1000 // ms
const MAX_RATE = 30 // a second
const NEAR_DISTANCE = 1000 // m
// how far the tolerances grow at most, as a multiple
const MAX_SCALE = 20

// See 4 above. A ping is answered at once with the time it got there; of
// the last CLOCK_SAMPLES, the one with the shortest round trip gives the
// offset between the clocks - it was held up the least, and evenly.
const PING_INTERVAL = 2000 // ms
const FIRST_PINGS = 4 // sent PING_INTERVAL_FIRST apart, to sync quickly
const PING_INTERVAL_FIRST = 250 // ms
const CLOCK_SAMPLES = 8

// the clock everything here is on: ms since the epoch, to a fraction of one
const clock = () => performance.timeOrigin + performance.now()

const toView = (data) =>
  data instanceof ArrayBuffer ? new DataView(data) : ArrayBuffer.isView(data) ? new DataView(data.buffer, data.byteOffset, data.byteLength) : null

const predictedPosition = new Vector3()
const predictedQuaternion = new Quaternion()

export default class Multiplayer {
  /**
   * @param roomName  the players in the same room see each other
   * @param callsign  the name shown for this player
   * @param models    see AircraftModels
   */
  constructor(roomName, callsign, models) {
    // see MAX_PLAYERS - when this player joined, and a random number to
    // rank it by should another have joined the same moment
    this.joinedAt = Date.now()
    this.tieBreak = Math.random()
    // out of the room for good - see leaveRoom
    this.ended = false
    // see CALLSIGNS
    this.autoCallsign = !callsign
    this.callsign = (callsign || CALLSIGNS[0]).slice(0, 16)
    this.models = models
    // the other aircraft - put this in the aircraft's scene
    this.group = new Group()
    this.group.name = "multiplayer"
    // peerId -> see join
    this.peers = new Map()
    // the players given up, or gone - not taken back, should they turn up
    // again (see DISCONNECT_TIME)
    this.gone = new Set()
    this.own = new NetState()
    this.received = new NetState()

    // each tab its own player - not one per browser, as Trystero has it by
    // default - so a room can be tried out in two tabs
    this.room = joinRoom({ appId: APP_ID, identity: "none" }, roomName)
    console.log("Multiplayer: joining room %s as %s", roomName, this.callsign)

    const hello = this.room.makeAction("hello")
    this.sendHello = hello.send
    hello.onMessage((data, { peerId }) => {
      const peer = this.peers.get(peerId)
      if (!peer || typeof data?.callsign !== "string" || !Number.isFinite(data.joinedAt)) return
      peer.heardAt = clock()
      const first = !peer.hello
      peer.hello = { joinedAt: data.joinedAt, tieBreak: Number(data.tieBreak) || 0, auto: !!data.auto }
      peer.aircraft.callsign = data.callsign.slice(0, 16)
      if (first) console.log("Multiplayer: %s joined", peer.aircraft.callsign)
      this.rank()
    })

    // see checkCollision - called with the other player's callsign
    this.onCollision = null
    const collided = this.room.makeAction("collided")
    this.sendCollided = collided.send
    collided.onMessage((_, { peerId }) => {
      const peer = this.peers.get(peerId)
      if (peer && !peer.excluded && peer.leftAt === null && peer.aircraft.fade === null) this.onCollision?.(peer.aircraft.callsign)
    })

    const state = this.room.makeAction("state")
    this.sendReliable = state.send
    state.onMessage((data, { peerId }) => this.receive(peerId, data))

    this.room.onPeerJoin(({ peerId }) => this.join(peerId))
    // A connection dropped - perhaps for a moment: the aircraft flies on,
    // until the player has been silent for DISCONNECT_TIME, or says it has
    // left (see BYE). Should the connection come back before then, join
    // takes it up.
    this.room.onPeerLeave(({ peerId }) => {
      const peer = this.peers.get(peerId)
      if (!peer) return
      peer.channel?.close()
      peer.channel = null
    })
    this.room.onError((error) => console.log("Multiplayer: %s - %s", error.code, error.message))
    window.addEventListener("pagehide", () => this.leaveRoom())
  }

  join(peerId) {
    if (this.ended || this.gone.has(peerId)) return
    const known = this.peers.get(peerId)
    if (known) {
      // its connection back, before it was given up - see onPeerLeave
      known.channel?.close()
      this.openChannel(known)
      return
    }
    const peer = {
      peerId,
      aircraft: new RemoteAircraft(this.group, this.models),
      channel: null,
      // the state sent last, and when - see 2 above
      sent: null,
      sentAt: -Infinity,
      // the newest state's time, on the player's clock - an older one,
      // overtaken on the unordered channel, is dropped
      newest: -Infinity,
      // see 4 above: the samples, [round trip, offset], and the best one's
      // offset - the player's clock less this one's - null until measured
      clockSamples: [],
      clockOffset: null,
      pings: 0,
      pingedAt: -Infinity,
      // see MAX_PLAYERS: its hello - when it joined - and whether it is
      // ranked beyond the limit
      hello: null,
      excluded: false,
      // see checkCollision: whether the two have been clear of each other
      clear: false,
      // when anything last came from it - see DISCONNECT_TIME - and when it
      // said it was leaving, see BYE
      heardAt: clock(),
      leftAt: null,
    }
    this.peers.set(peerId, peer)
    this.openChannel(peer)
    this.hello(peerId)
  }

  // see 3 above - only for a player connected directly, not relayed
  openChannel(peer) {
    peer.channel = null
    const peerId = peer.peerId
    const connection = this.room.getPeers()[peerId]?.connection
    if (connection) {
      try {
        const channel = connection.createDataChannel(CHANNEL_LABEL, {
          negotiated: true,
          id: CHANNEL_ID,
          ordered: false,
          maxRetransmits: 0,
        })
        channel.binaryType = "arraybuffer"
        channel.onmessage = (event) => this.receive(peerId, event.data)
        channel.onopen = () => console.log("Multiplayer: direct channel open to %s", peer.aircraft.callsign || peerId)
        peer.channel = channel
      } catch (error) {
        console.log("Multiplayer: no direct channel - %s", error.message)
      }
    }
  }

  // this player's callsign, and when it joined - to one player, or all
  hello(peerId) {
    const message = { callsign: this.callsign, joinedAt: this.joinedAt, tieBreak: this.tieBreak, auto: this.autoCallsign }
    this.sendHello(message, peerId ? { target: peerId } : undefined)
  }

  // See MAX_PLAYERS: ranks the players heard from, and leaves the room if
  // this one is beyond the limit - or passes over those that are. Then
  // picks this player's callsign, if it is to have one of CALLSIGNS.
  rank() {
    if (this.ended) return
    const self = { joinedAt: this.joinedAt, tieBreak: this.tieBreak, auto: this.autoCallsign, callsign: this.callsign }
    const players = [self]
    for (const peer of this.peers.values()) {
      if (peer.hello) players.push(Object.assign(peer.hello, { peer, callsign: peer.aircraft.callsign }))
    }
    players.sort((a, b) => a.joinedAt - b.joinedAt || a.tieBreak - b.tieBreak)

    if (players.indexOf(self) >= MAX_PLAYERS) {
      this.leaveFull()
      return
    }
    for (const player of players.slice(MAX_PLAYERS)) player.peer.excluded = true
    const members = players.slice(0, MAX_PLAYERS)
    for (const player of members) if (player.peer) player.peer.excluded = false

    if (!this.autoCallsign) return
    // taken by a player ranked before this one, or by one who chose it
    const before = members.slice(0, members.indexOf(self))
    const others = members.filter((player) => player !== self)
    const clash = others.some((player) => player.callsign === this.callsign && (before.includes(player) || !player.auto))
    if (!clash) return
    const free = CALLSIGNS.find((name) => !others.some((player) => player.callsign === name))
    if (!free || free === this.callsign) return
    this.callsign = free
    console.log("Multiplayer: callsign %s", this.callsign)
    this.hello()
  }

  // see MAX_PLAYERS
  leaveFull() {
    if (this.ended) return
    console.log("Multiplayer: the room is full - %d players at most", MAX_PLAYERS)
    this.leaveRoom()
    notice(`Multiplayer: the room is full (${MAX_PLAYERS} players at most) - flying alone`, FULL_NOTICE_TIME)
  }

  // see DISCONNECT_TIME - heard from none of the others
  connectionLost() {
    if (this.ended) return
    console.log("Multiplayer: lost the connection to the other players")
    this.leaveRoom()
    notice("Multiplayer: lost the connection to the other players - flying alone", LOST_NOTICE_TIME)
  }

  // Out of the room for good, and no other aircraft left - telling the
  // others first, in case they can still hear (see BYE)
  leaveRoom() {
    if (this.ended) return
    this.ended = true
    const bye = new Uint8Array([BYE]).buffer
    for (const peer of this.peers.values()) {
      try {
        this.send(peer, bye)
      } catch {
        // gone already
      }
    }
    this.room.leave()
    for (const peerId of [...this.peers.keys()]) this.leave(peerId)
  }

  leave(peerId) {
    const peer = this.peers.get(peerId)
    if (!peer) return
    if (!this.ended) console.log("Multiplayer: %s left", peer.aircraft.callsign || peerId)
    peer.channel?.close()
    peer.aircraft.remove()
    this.peers.delete(peerId)
    this.gone.add(peerId)
  }

  // a message to a player - on our channel if it is open, see 3 above
  send(peer, buffer) {
    if (peer.channel?.readyState === "open") {
      try {
        peer.channel.send(buffer)
        return
      } catch {
        // full, or closing - the reliable channel takes it
      }
    }
    this.sendReliable(new Uint8Array(buffer), { target: peer.peerId }).catch(() => {})
  }

  receive(peerId, data) {
    const peer = this.peers.get(peerId)
    const view = toView(data)
    if (!peer || !view || view.byteLength < 1) return
    const now = clock()
    // see DISCONNECT_TIME - nothing more taken from a player given up, or
    // leaving
    if (peer.leftAt !== null || now - peer.heardAt > DISCONNECT_TIME) return
    peer.heardAt = now
    const type = view.getUint8(0)
    if (type === BYE) {
      peer.leftAt = now
      return
    }
    if (peer.excluded) return

    if (type === PING && view.byteLength >= 9) {
      // answered at once, with when it came
      const reply = new DataView(new ArrayBuffer(17))
      reply.setUint8(0, PONG)
      reply.setFloat64(1, view.getFloat64(1, true), true)
      reply.setFloat64(9, now, true)
      this.send(peer, reply.buffer)
    } else if (type === PONG && view.byteLength >= 17) {
      this.clockSync(peer, view.getFloat64(1, true), view.getFloat64(9, true), now)
    } else if (type === STATE && decodeState(view, this.received)) {
      if (this.received.time <= peer.newest) return
      peer.newest = this.received.time
      // until the clocks are measured, taken as just sent
      const offset = peer.clockOffset ?? this.received.time - now
      peer.aircraft.receive(this.received, this.received.time - offset, now)
    }
  }

  // see 4 above: a ping sent at sent, which got there at arrived on the
  // player's clock, and back at returned
  clockSync(peer, sent, arrived, returned) {
    const roundTrip = returned - sent
    if (!(roundTrip >= 0) || !Number.isFinite(arrived)) return
    peer.clockSamples.push([roundTrip, arrived - (sent + returned) / 2])
    if (peer.clockSamples.length > CLOCK_SAMPLES) peer.clockSamples.shift()
    const best = peer.clockSamples.reduce((a, b) => (b[0] < a[0] ? b : a))
    peer.clockOffset = best[1]
    peer.roundTrip = best[0]
  }

  /**
   * Sends the aircraft's state to the players it is due for - see 2 above.
   * Call every frame, once the simulation has run up to it.
   *
   * @param state        the simulation's newest StateVector
   * @param actuators    see NetState.fromSimulation
   * @param strutTravel  see NetState.fromSimulation
   * @param switches     { gearDown, onGround, paused }
   * @param age          s, how long ago state was the aircraft's
   */
  sendState(state, actuators, strutTravel, switches, age) {
    if (this.peers.size === 0) return
    const now = clock()
    const flags =
      (switches.gearDown ? FLAG_GEAR_DOWN : 0) | (switches.onGround ? FLAG_ON_GROUND : 0) | (switches.paused ? FLAG_PAUSED : 0)
    const own = this.own.fromSimulation(state, actuators, strutTravel, flags, switches.paused ? now : now - age * 1000)

    let message = null
    for (const peer of this.peers.values()) {
      if (peer.excluded) continue
      this.ping(peer, now)

      if (now - peer.sentAt < 1000 / MAX_RATE) continue
      // see 5 above - from where the player was last drawn here
      const position = peer.aircraft.position
      const scale = position ? Math.min(MAX_SCALE, Math.max(1, position.distanceTo(own.position) / NEAR_DISTANCE)) : 1
      if (!(now - peer.sentAt >= Math.min(HEARTBEAT * scale, MAX_HEARTBEAT) || this.drifted(peer.sent, own, scale))) continue

      message ??= encodeState(own)
      this.send(peer, message)
      peer.sent = (peer.sent ?? new NetState()).copy(own)
      peer.sentAt = now
    }
  }

  // whether the state the player has, predicted to now, is too far off the
  // aircraft's - see 2 above
  drifted(sent, own, scale) {
    if (!sent || sent.flags !== own.flags) return true
    predict(sent, (own.time - sent.time) / 1000, predictedPosition, predictedQuaternion)
    if (predictedPosition.distanceTo(own.position) > POSITION_TOLERANCE * scale) return true
    if (angleBetween(predictedQuaternion, own.quaternion) > ANGLE_TOLERANCE * scale) return true
    for (const key of ACTUATORS) {
      const tolerance = key === "gear" ? GEAR_TOLERANCE : ACTUATOR_TOLERANCE * scale
      if (Math.abs(sent.actuators[key] - own.actuators[key]) > tolerance) return true
    }
    for (const key in own.strutTravel) {
      if (Math.abs(sent.strutTravel[key] - own.strutTravel[key]) > STRUT_TOLERANCE) return true
    }
    return Math.abs(sent.power - own.power) > POWER_TOLERANCE
  }

  // see 4 above
  ping(peer, now) {
    const interval = peer.pings < FIRST_PINGS ? PING_INTERVAL_FIRST : PING_INTERVAL
    if (now - peer.pingedAt < interval) return
    const ping = new DataView(new ArrayBuffer(9))
    ping.setUint8(0, PING)
    ping.setFloat64(1, now, true)
    this.send(peer, ping.buffer)
    peer.pingedAt = now
    peer.pings++
  }

  /**
   * Whether the player's aircraft touches another - and if so, tells that
   * player and calls onCollision. Only once the two have been clear of each
   * other: players who start in the same place don't crash there. Nor with
   * a paused one, which isn't flying. Call every frame while flying.
   *
   * @param position    the player's aircraft's, in the scene
   * @param quaternion  and its attitude
   */
  checkCollision(position, quaternion) {
    const now = clock()
    for (const peer of this.peers.values()) {
      const aircraft = peer.aircraft
      if (peer.excluded || peer.leftAt !== null || !aircraft.live || aircraft.state.flags & FLAG_PAUSED) continue
      const touching = aircraftTouch(position, quaternion, aircraft.object.position, aircraft.object.quaternion)
      if (!touching) {
        peer.clear = true
        continue
      }
      // not into where it was, when its states have stopped coming - see
      // RemoteAircraft.trusted
      if (!peer.clear || !aircraft.trusted(now)) continue
      console.log(
        "Multiplayer: collided with %s - state %d ms old, correction %s m",
        aircraft.callsign,
        Math.round(now - aircraft.stateTime),
        aircraft.positionError.length().toFixed(2),
      )
      this.sendCollided(null, { target: peer.peerId }).catch(() => {})
      this.onCollision?.(aircraft.callsign)
      return
    }
  }

  /**
   * The other aircraft, as placed this frame - see update - for the radar
   * (see RadarDisplay): { id, position, quaternion, velocity } - the
   * velocity in its own axes.
   */
  *targets() {
    for (const peer of this.peers.values()) {
      const aircraft = peer.aircraft
      if (peer.excluded || !aircraft.live || aircraft.fade !== null) continue
      yield { id: peer.peerId, position: aircraft.object.position, quaternion: aircraft.object.quaternion, velocity: aircraft.state.velocity }
    }
  }

  /**
   * Places the other aircraft for the frame - see RemoteAircraft.update -
   * and gives up the players not heard from, see DISCONNECT_TIME.
   */
  update(camera, dt, adaptation, pixelRatio, lightLevel) {
    if (this.ended) return
    const now = clock()
    const members = [...this.peers.values()].filter((peer) => !peer.excluded && peer.leftAt === null)
    if (members.length > 0 && members.every((peer) => now - peer.heardAt > DISCONNECT_TIME)) {
      this.connectionLost()
      return
    }
    for (const peer of [...this.peers.values()]) {
      const aircraft = peer.aircraft
      // see FADE_TIME - from when it left, or was given up
      const fadeFrom = peer.leftAt ?? peer.heardAt + DISCONNECT_TIME
      if (now > fadeFrom + FADE_TIME) {
        if (peer.leftAt === null) console.log("Multiplayer: lost the connection to %s", aircraft.callsign || peer.peerId)
        this.leave(peer.peerId)
        this.rank()
        continue
      }
      if (peer.excluded) {
        aircraft.hide()
        continue
      }
      if (now > fadeFrom) aircraft.fadeOut((now - fadeFrom) / FADE_TIME)
      aircraft.update(now, dt, camera, adaptation, lightLevel, pixelRatio)
    }
  }
}

// a brief notice at the top of the screen, for duration ms
function notice(text, duration) {
  const element = document.createElement("div")
  element.textContent = text
  element.style.cssText =
    "position:fixed;top:16px;left:50%;transform:translateX(-50%);padding:8px 14px;pointer-events:none;" +
    "font:14px monospace;color:#fff;background:rgba(0,0,0,0.6);border-radius:4px;z-index:10"
  document.body.append(element)
  setTimeout(() => element.remove(), duration)
}
