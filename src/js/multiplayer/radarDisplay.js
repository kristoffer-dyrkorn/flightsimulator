import { CanvasTexture, MathUtils, Quaternion, SRGBColorSpace, Vector3 } from "three"

/*
 * A simple air-to-air radar, shown on the left display in the cockpit (see
 * F16Rig.setRadarDisplay) while flying with others, as a B-scope: bearing
 * across, from SCAN_LIMIT left to SCAN_LIMIT right of the nose, and range
 * up, from the aircraft at the bottom edge to the range scale (see RANGES)
 * at the top.
 *
 * Searching (RWS), the antenna sweeps from side to side at SWEEP_RATE, and
 * each other aircraft in its beam - ahead, within SCAN_LIMIT of the nose to
 * either side and ELEVATION_LIMIT up or down, and closer than
 * DETECTION_RANGE - is painted where it is as the beam passes over it: a
 * brick, which fades until the beam comes back. Under the brick, its
 * altitude in thousands of feet.
 *
 * In the dogfight mode (ACM - see toggleLock), it sweeps the same way, and
 * locks on to the first aircraft it sees within ACQUIRE_RANGE. Locked, the
 * antenna stops sweeping and follows that one aircraft (single target
 * track, STT): the scope shows it alone, as a circle with a line the way it
 * is heading, and its altitude, and the HUD shows where it is (see track).
 * The lock holds as long as the radar can still see it: within GIMBAL_LIMIT
 * of the nose - as far as the antenna can turn - and DETECTION_RANGE. Lost,
 * the radar searches again, and locks on to the next one it sees.
 *
 * Bearing and elevation are measured level - from the nose's heading, and
 * from the horizon - as the real radar's are, stabilised against the
 * aircraft's roll and pitch. Unlike the real one, it sees through the
 * terrain, and an aircraft flying across its line of sight is not lost.
 */

const NAUTICAL_MILE = 1852 // m
const FEET = 0.3048 // m
// the range scales, nautical miles - see cycleRange
const RANGES = [10, 20, 40, 80]
const DEFAULT_RANGE = 1
const SCAN_LIMIT = 60 // degrees, either side of the nose
const ELEVATION_LIMIT = 30 // degrees, up or down
const DETECTION_RANGE = 40 * NAUTICAL_MILE
const SWEEP_RATE = 60 // degrees a second
// how long a brick takes to fade away - about a sweep there and back
const FADE_TIME = 4.5 // s
// see above: the dogfight mode's reach, and how far off the nose a lock holds
const ACQUIRE_RANGE = 10 * NAUTICAL_MILE
const GIMBAL_LIMIT = 60 // degrees
// the closing speed is the range's rate of change, smoothed over this - the
// positions come over the network, a few a second, so the rate from one
// frame to the next jumps about
const CLOSURE_TIME = 1 // s, time constant
// the canvas, pixels square, and how often it is redrawn
const SIZE = 512
const DRAW_INTERVAL = 1 / 30 // s

// the picture's edges: the scope inside, and the labels around it
const LEFT = 64
const RIGHT = SIZE - 40
const TOP = 70
const BOTTOM = SIZE - 64

const SYMBOL = "#4cff6a"
const BRICK = "#ffffff"
// The horizon line: how far it moves up or down with the pitch, pixels a
// degree - as far as the bearing's, across - its two halves' length, the gap
// between them, and the ticks at its ends, on the ground side
const HORIZON_SCALE = (RIGHT - LEFT) / (2 * SCAN_LIMIT)
const HORIZON_HALF = 150
const HORIZON_GAP = 40
const HORIZON_TICK = 12
// the locked aircraft's circle, and the line from it the way it heads
const TRACK_RADIUS = 14
const TRACK_HEADING_LINE = 40
const FONT = "bold 34px monospace"
const SMALL_FONT = "bold 28px monospace"

const forward = new Vector3()
const right = new Vector3()
const relative = new Vector3()
const targetVelocity = new Vector3()
const toBody = new Quaternion()

export default class RadarDisplay {
  constructor() {
    this.canvas = document.createElement("canvas")
    this.canvas.width = this.canvas.height = SIZE
    this.context = this.canvas.getContext("2d")
    this.texture = new CanvasTexture(this.canvas)
    this.texture.colorSpace = SRGBColorSpace
    this.texture.anisotropy = 4

    this.range = DEFAULT_RANGE
    // the antenna's bearing, degrees, and which way it sweeps
    this.antenna = -SCAN_LIMIT
    this.direction = 1
    this.time = 0 // s
    // id -> { bearing, range, altitude, at } - the bricks, where last painted
    this.contacts = new Map()
    // the aircraft's pitch and bank, radians, for the horizon line
    this.pitch = 0
    this.bank = 0
    this.sinceDrawn = Infinity

    // see toggleLock - the dogfight mode, and the aircraft locked on to
    this.dogfight = false
    this.lockedId = null
    /**
     * The locked aircraft, for the HUD - or null:
     * { direction: unit Vector3 in the aircraft's own axes (x right,
     *   y forward, z up), range: m, closure: m/s, closing positive,
     *   bearing, heading: degrees from the nose's heading, altitude: ft }
     */
    this.track = null
  }

  /** The next range scale - see RANGES. */
  cycleRange() {
    this.range = (this.range + 1) % RANGES.length
    this.sinceDrawn = Infinity
  }

  /** Into the dogfight mode, which locks on (see above) - or back to searching. */
  toggleLock() {
    this.dogfight = !this.dogfight
    this.unlock()
  }

  // back to sweeping, from where the antenna is
  unlock() {
    this.lockedId = null
    this.track = null
    this.sinceDrawn = Infinity
  }

  /**
   * Sweeps the antenna on for dt - or follows the locked aircraft - paints
   * the aircraft it passes over, and redraws the picture when due.
   *
   * @param dt          s, since the last frame
   * @param position    the player's own aircraft's, in the scene (m: east, north, up)
   * @param quaternion  and its attitude - the aircraft object's
   * @param targets     the other aircraft: iterable of { id, position,
   *                    quaternion, velocity } - its velocity in its own axes
   * @param shown       whether the display is seen - only then redrawn
   */
  update(dt, position, quaternion, targets, shown) {
    this.time += dt
    forward.set(0, 1, 0).applyQuaternion(quaternion)
    const heading = Math.atan2(forward.x, forward.y)
    right.set(1, 0, 0).applyQuaternion(quaternion)
    this.pitch = Math.asin(MathUtils.clamp(forward.z, -1, 1))
    // positive banked right: the right wing down
    this.bank = Math.atan2(-right.z, Math.hypot(right.x, right.y))
    toBody.copy(quaternion).invert()

    // where each one is, seen from here
    const seen = []
    for (const target of targets) {
      relative.subVectors(target.position, position)
      const level = Math.hypot(relative.x, relative.y)
      const range = relative.length()
      targetVelocity.copy(target.velocity).applyQuaternion(target.quaternion)
      seen.push({
        id: target.id,
        range,
        bearing: MathUtils.RAD2DEG * wrap(Math.atan2(relative.x, relative.y) - heading),
        elevation: MathUtils.RAD2DEG * Math.atan2(relative.z, level),
        heading: MathUtils.RAD2DEG * wrap(Math.atan2(targetVelocity.x, targetVelocity.y) - heading),
        altitude: target.position.z / FEET,
        direction: relative.clone().applyQuaternion(toBody).normalize(),
      })
    }

    if (this.lockedId !== null) this.follow(seen, dt)
    if (this.lockedId === null) this.sweep(seen, dt)
    for (const [id, contact] of this.contacts) if (this.time - contact.at > FADE_TIME) this.contacts.delete(id)

    this.sinceDrawn += dt
    if (!shown || this.sinceDrawn < DRAW_INTERVAL) return
    this.sinceDrawn = 0
    this.draw()
    this.texture.needsUpdate = true
  }

  // searching: see above
  sweep(seen, dt) {
    const from = this.antenna
    this.antenna += this.direction * SWEEP_RATE * dt
    if (Math.abs(this.antenna) >= SCAN_LIMIT) {
      this.antenna = Math.sign(this.antenna) * SCAN_LIMIT
      this.direction = -this.direction
    }
    const low = Math.min(from, this.antenna)
    const high = Math.max(from, this.antenna)

    for (const target of seen) {
      const { id, range, bearing, elevation } = target
      if (range > DETECTION_RANGE || Math.abs(bearing) > SCAN_LIMIT || Math.abs(elevation) > ELEVATION_LIMIT) continue
      if (bearing < low || bearing > high) continue
      this.contacts.set(id, { bearing, range, altitude: target.altitude, at: this.time })
      // the dogfight mode's lock - the first one it sees, close enough
      if (this.dogfight && this.lockedId === null && range <= ACQUIRE_RANGE) {
        this.lockedId = id
        this.track = null
        this.contacts.clear()
        this.follow(seen, 0)
        return
      }
    }
  }

  // locked: the antenna on the locked aircraft, as long as it can see it
  follow(seen, dt) {
    const target = seen.find(({ id }) => id === this.lockedId)
    const offNose = target ? MathUtils.RAD2DEG * Math.acos(MathUtils.clamp(target.direction.y, -1, 1)) : Infinity
    if (!target || target.range > DETECTION_RANGE || offNose > GIMBAL_LIMIT) {
      this.unlock()
      return
    }
    const previous = this.track
    // from the first rate there is, so it doesn't start from 0
    let closure = previous?.closure ?? null
    if (previous && dt > 0) {
      const rate = (previous.range - target.range) / dt
      closure = closure === null ? rate : closure + (rate - closure) * (1 - Math.exp(-dt / CLOSURE_TIME))
    }
    this.track = { ...target, closure }
    this.antenna = MathUtils.clamp(target.bearing, -SCAN_LIMIT, SCAN_LIMIT)
  }

  draw() {
    const c = this.context
    const range = RANGES[this.range] * NAUTICAL_MILE
    const x = (bearing) => LEFT + ((bearing + SCAN_LIMIT) / (2 * SCAN_LIMIT)) * (RIGHT - LEFT)
    const y = (distance) => BOTTOM - (Math.min(distance, range) / range) * (BOTTOM - TOP)

    c.fillStyle = "#000"
    c.fillRect(0, 0, SIZE, SIZE)
    c.lineWidth = 3
    c.strokeStyle = SYMBOL
    c.fillStyle = SYMBOL

    // the range marks, at the quarters of the scale, on both sides
    c.beginPath()
    for (let k = 1; k < 4; k++) {
      const h = y((k / 4) * range)
      c.moveTo(LEFT, h)
      c.lineTo(LEFT + 14, h)
      c.moveTo(RIGHT, h)
      c.lineTo(RIGHT - 14, h)
    }
    c.stroke()

    // the horizon, as seen ahead: lower as the nose is raised, and tilted
    // against the bank - two halves, with the gap in the middle, and ticks
    // at their outer ends pointing to the ground side
    c.save()
    c.beginPath()
    c.rect(LEFT, TOP, RIGHT - LEFT, BOTTOM - TOP)
    c.clip()
    c.translate((LEFT + RIGHT) / 2, (TOP + BOTTOM) / 2 + MathUtils.RAD2DEG * this.pitch * HORIZON_SCALE)
    c.rotate(-this.bank)
    c.beginPath()
    for (const side of [-1, 1]) {
      c.moveTo(side * HORIZON_GAP, 0)
      c.lineTo(side * (HORIZON_GAP + HORIZON_HALF), 0)
      c.lineTo(side * (HORIZON_GAP + HORIZON_HALF), HORIZON_TICK)
    }
    c.stroke()
    c.restore()

    // the antenna's bearing: a T below the scope, as the real one's
    const a = x(this.antenna)
    c.beginPath()
    c.moveTo(a - 12, BOTTOM + 10)
    c.lineTo(a + 12, BOTTOM + 10)
    c.moveTo(a, BOTTOM + 10)
    c.lineTo(a, BOTTOM + 34)
    c.stroke()

    // the labels: the mode, and the range scale, top left
    c.font = FONT
    c.textBaseline = "middle"
    c.textAlign = "left"
    c.fillText(this.dogfight ? "ACM" : "RWS", LEFT + 40, TOP - 40)
    c.textAlign = "right"
    c.fillText(`${RANGES[this.range]}`, LEFT - 8, TOP)

    c.font = SMALL_FONT
    c.textAlign = "center"
    c.textBaseline = "top"

    // locked: the aircraft alone, a circle with a line the way it heads -
    // straight up is the way this one heads - and its altitude under it
    if (this.track) {
      const tx = x(MathUtils.clamp(this.track.bearing, -SCAN_LIMIT, SCAN_LIMIT))
      const ty = y(this.track.range)
      const turn = MathUtils.DEG2RAD * this.track.heading
      c.beginPath()
      c.arc(tx, ty, TRACK_RADIUS, 0, 2 * Math.PI)
      c.moveTo(tx + TRACK_RADIUS * Math.sin(turn), ty - TRACK_RADIUS * Math.cos(turn))
      c.lineTo(tx + (TRACK_RADIUS + TRACK_HEADING_LINE) * Math.sin(turn), ty - (TRACK_RADIUS + TRACK_HEADING_LINE) * Math.cos(turn))
      c.stroke()
      c.fillText(`${Math.max(0, Math.round(this.track.altitude / 1000))}`, tx, ty + TRACK_RADIUS + 6)
      return
    }

    // searching: the bricks, fading, each with its altitude under it
    for (const contact of this.contacts.values()) {
      if (contact.range > range) continue
      const bx = x(contact.bearing)
      const by = y(contact.range)
      c.globalAlpha = 1 - (this.time - contact.at) / FADE_TIME
      c.fillStyle = BRICK
      c.fillRect(bx - 12, by - 7, 24, 14)
      c.fillStyle = SYMBOL
      c.fillText(`${Math.max(0, Math.round(contact.altitude / 1000))}`, bx, by + 12)
    }
    c.globalAlpha = 1
  }
}

// an angle, radians, to within -pi..pi
function wrap(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}
