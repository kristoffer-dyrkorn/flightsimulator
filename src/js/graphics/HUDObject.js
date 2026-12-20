import { MathUtils } from "three"

// on the ground, knots - see update()
const GROUND_SPEED_BELOW_KT = 40
const AIRSPEED_ABOVE_KT = 80
const AOA_SHOWN_ABOVE_KT = 40
const FLIGHT_PATH_SHOWN_ABOVE_KT = 10

// landing approach angle of attack bracket, degrees - see drawAoaBracket()
const APPROACH_AOA_MIN = 11
const APPROACH_AOA_MAX = 15
// time constant, seconds, of the low pass filter on the angle of attack
// that places the bracket - see update()
const BRACKET_AOA_TAU = 0.5

// the speed shown jitters with every bit of turbulence, and its number with
// it - see update. Time constant of its low pass filter, seconds, and how
// far, knots, it has to move from the number shown before that changes.
const SPEED_TAU = 0.5
const SPEED_HYSTERESIS = 0.75

// how far from the canvas centre, in pixels, pitch ladder lines are still
// drawn - short of the canvas edge at 400, so the labels fit too
const LADDER_EXTENT = 370

// a pitch bar's halves, pixels: the gap either side of the centre to their
// inner ends, their length, and the tick at the inner end - see drawPitchBar
const PITCH_BAR_GAP = 50
const PITCH_BAR_LENGTH = 100
const PITCH_BAR_TICK = 15
// how far each half is tilted, as a share of the bar's pitch angle
const PITCH_BAR_TILT = 0.25
// and how far from its outer ends the middle of its numbers is - below the
// bars above the horizon, and above those below it
const PITCH_LABEL_OFFSET_POSITIVE = 25
const PITCH_LABEL_OFFSET_NEGATIVE = 23

// the gun cross's arms: from the centre, pixels, where they start and end
const GUN_CROSS_GAP = 6
const GUN_CROSS_ARM = 22

// The radar's locked aircraft - see drawTarget: the box's half size, how far
// in from the canvas's edges it is still drawn, pixels, and how long the
// line pointing to it is, from the centre, when it is beyond them
const TARGET_BOX = 22
const TARGET_MARGIN = 10
const TARGET_LINE = 150
const NAUTICAL_MILE = 1852 // m
const KNOT = NAUTICAL_MILE / 3600 // m/s
// The locked aircraft's closing speed is shown anew only this often, so it
// can be read - not a new number every frame
const CLOSURE_INTERVAL = 500 // ms
const FOOT = 0.3048 // m

// the pitch ladder's extra line with the gear down, degrees
const APPROACH_PITCH_LINE = -2.5

// how far out from the centre the speed and altitude boxes point, pixels -
// beyond the horizon line's ends, at 350
const SIDE_LABEL_OFFSET = 380

// how far the readouts down the left side start from the centre, pixels
const LEFT_COLUMN = 385
// With less fuel aboard than this, FUEL blinks under the throttle, once
// every BINGO_PERIOD - as the F-16's FUEL advisory comes on below the bingo
// fuel the pilot has set
const BINGO_FUEL = 1000 // lb
const BINGO_PERIOD = 2000 // ms

// The moving scales (VAH, in the real aircraft's terms) behind the speed,
// altitude and heading boxes: pixels per knot, foot and degree, how far
// each reaches either side of its box, pixels, and their labels' font
const SPEED_SCALE = 2
const ALTITUDE_SCALE = 0.2
const HEADING_SCALE = 10
const SCALE_REACH = 150
const SCALE_FONT = "1.5em Verdana"

// The glow round the symbology, as a phosphor's: its colour (#10ee30, as the
// canvas's own colours are taken - see hudTexture in index.js), how strong it is at the symbols' edge, 0 to 1, and how far it
// reaches - a Gaussian's sigma, in canvas pixels. Laid under the symbols when
// the HUD's canvas is drawn on screen (see hudMaterial in index.js), not with
// the canvas's own shadowBlur: that blurred every line and every piece of
// text on its own, and the canvas, redrawn every frame, cost a couple of
// milliseconds of GPU time more for it.
export const HUD_GLOW = { color: [0x10 / 255, 0xee / 255, 0x30 / 255], strength: 1, sigma: 1 }

// The vertical velocity scale shown with the gear down (VV, in the real
// aircraft's terms - see drawVerticalVelocityScale): from VV_MAX ft/min
// climbing to VV_MIN sinking, a tick every VV_STEP and a longer, labelled
// one every VV_MAJOR, pixels per ft/min, and how far inside the altitude
// scale it stands, pixels
const VV_MAX = 1000
const VV_MIN = -2000
const VV_STEP = 500
const VV_MAJOR = 1000
const VV_SCALE = 0.06
const VV_INSET = 75

// calibrated airspeed, from the static pressure and Mach number - see
// calibratedAirspeed
const SEA_LEVEL_PRESSURE = 2116.22 // lb/ft^2
const SEA_LEVEL_SOUND_SPEED = 661.47 // knots

// The airspeed an airspeed indicator shows - calibrated airspeed, knots -
// from the static pressure, lb/ft^2, and the Mach number. The indicator
// measures the impact pressure (the pitot's pressure less the static) and
// reads it as the speed that would give that pressure at sea level, so it
// reads less than the true speed through the air the higher the aircraft
// flies - some 7% less at 5000 ft. Above Mach 1 the pitot sits behind a
// shock wave, which the impact pressure is worked out through.
function calibratedAirspeed(staticPressure, mach) {
  const impactRatio =
    mach < 1 ? (1 + 0.2 * mach * mach) ** 3.5 - 1 : (166.92158 * mach ** 7) / (7 * mach * mach - 1) ** 2.5 - 1
  const impactPressure = staticPressure * impactRatio
  return SEA_LEVEL_SOUND_SPEED * Math.sqrt(5 * ((impactPressure / SEA_LEVEL_PRESSURE + 1) ** (2 / 7) - 1))
}

export default class HUDObject {
  constructor(canvas) {
    this.canvas = canvas

    // wider than it is tall, for the speed and altitude boxes either side,
    // well out from the centre - see SIDE_LABEL_OFFSET. The panel it is drawn
    // on has the same shape (see index.js).
    this.width = 1080
    this.height = 800

    this.canvas.width = this.width
    this.canvas.height = this.height

    this.ctx = this.canvas.getContext("2d")
    this.ctx.lineWidth = 3
    // no glow here - see HUD_GLOW
    this.ctx.font = "2.2em Verdana"
    this.ctx.textBaseline = "middle"
    this.ctx.fillStyle = "#10ee30"
    this.ctx.strokeStyle = "#10ee30"

    // see setGeometry - until it is called, the angle the HUD has always
    // covered, centred on the line of sight
    this.setGeometry(2 * Math.atan(0.5 / 2.2), 0)

    // raw sink rate is a per-step derivative and jitters between frames -
    // smoothed for display by averaging over a trailing 1 second window,
    // { time, value } samples, oldest first
    this.sinkRateSamples = []

    // filtered angle of attack for the approach bracket, and when it was
    // last updated - see update()
    this.bracketAoa = null
    this.bracketAoaTime = 0

    // the radar's locked aircraft - see setTarget
    this.target = null
    // the closing speed shown, knots, and when it was, ms - see CLOSURE_INTERVAL
    this.closureShown = null
    this.closureShownAt = 0

    // the filtered speed, and when it was last updated - see update
    this.speedExact = null
    this.speedTime = 0
    this.speed = 0
  }

  // trailing 1 second average of the raw sink rate, for a HUD readout that
  // does not jitter between frames the way the underlying derivative does
  smoothedSinkRate(sinkRate) {
    const now = performance.now()
    this.sinkRateSamples.push({ time: now, value: sinkRate })

    while (this.sinkRateSamples[0].time <= now - 1000) {
      this.sinkRateSamples.shift()
    }

    const total = this.sinkRateSamples.reduce((sum, sample) => sum + sample.value, 0)
    return total / this.sinkRateSamples.length
  }

  /**
   * @param airplaneState  current state of the aircraft
   * @param compassOffset  grid convergence at the aircraft's position, degrees.
   *                       psi is measured against grid north, so this converts
   *                       it to a true heading.
   */
  update(
    airplaneState,
    airplaneControlInput,
    atmosphericModel,
    compassOffset,
    weightOnWheels = false,
    gearDown = false,
    landingMode = false,
    fuel = Infinity,
  ) {
    // see BINGO_FUEL - lb aboard
    this.bingo = fuel < BINGO_FUEL
    // the gun cross, where the nose points - in the flight control system's
    // landing mode, as in the real aircraft with the gear down
    this.showGunCross = landingMode

    // the heading as it is, for the heading scale to move smoothly with, and
    // to the whole degree, for the number in its box
    this.headingExact = MathUtils.RAD2DEG * airplaneState.psi + compassOffset
    this.headingExact = ((this.headingExact % 360) + 360) % 360
    this.heading = Math.round(this.headingExact)

    // wrap into 0..359
    this.heading = ((this.heading % 360) + 360) % 360

    // airspeed, as an airspeed indicator reads: what the aircraft is doing
    // through the air, not over the ground - calibrated airspeed, see
    // calibratedAirspeed. On the ground at taxi speeds that is mostly the
    // wind, so there it shows ground speed instead - blended over to
    // airspeed between GROUND_SPEED_BELOW_KT and AIRSPEED_ABOVE_KT, so it
    // never jumps by the wind speed on a take off roll, and reads zero when
    // the aircraft is standing still. The letter by it says which it is, as
    // in the real aircraft: C for calibrated, G for ground speed.
    const airspeed = 0.592484 * airplaneState.airspeed
    const calibrated = calibratedAirspeed(atmosphericModel.ps, atmosphericModel.rmach)
    const groundSpeed = 0.592484 * airplaneState.vt
    const blend = weightOnWheels
      ? MathUtils.clamp((groundSpeed - GROUND_SPEED_BELOW_KT) / (AIRSPEED_ABOVE_KT - GROUND_SPEED_BELOW_KT), 0, 1)
      : 1
    // Smoothed, for the speed scale to move with: turbulence jiggles the
    // airspeed by fractions of a knot all the time. The number in the speed
    // box is that to the whole knot - changed only once the speed has
    // moved SPEED_HYSTERESIS from it, so that a speed sitting near a half
    // knot doesn't make it flicker between two values.
    const speed = groundSpeed + blend * (calibrated - groundSpeed)
    const now = performance.now()
    if (this.speedExact === null) {
      this.speedExact = speed
    } else {
      const dt = (now - this.speedTime) / 1000
      this.speedExact += (speed - this.speedExact) * (1 - Math.exp(-dt / SPEED_TAU))
    }
    this.speedTime = now
    if (Math.abs(this.speedExact - this.speed) >= SPEED_HYSTERESIS) this.speed = Math.round(this.speedExact)
    this.speedKind = blend < 0.5 ? "G" : "C"

    // on approach the flight path marker sits low in the HUD, where the
    // heading normally is - with the gear down the heading moves to the
    // top instead, as in the real aircraft's landing mode
    this.headingAtTop = gearDown

    // standing still or taxiing slowly, an angle of attack vane just swings
    // about in whatever wind there is, and the flight path is undefined
    this.showAoa = !weightOnWheels || airspeed >= AOA_SHOWN_ABOVE_KT
    this.showFlightPath = groundSpeed >= FLIGHT_PATH_SHOWN_ABOVE_KT
    this.showAoaBracket = gearDown && this.showAoa
    this.showVerticalVelocity = gearDown
    // the 2.5 degree dive line, between the horizon and the 5 degree one,
    // as in the real aircraft with the gear down: a flight path marker on
    // it is a glide path near enough to a runway's 3 degrees
    this.showApproachPitchLine = gearDown
    this.mach = atmosphericModel.rmach.toFixed(2)
    this.altitudeFeet = Math.round(airplaneState.alt)

    this.altitude = this.altitudeFeet.toLocaleString(undefined, {
      maximumFractionDigits: 0,
    })

    this.throttle = Math.round(100 * airplaneControlInput.throttle)
    this.pitch = airplaneState.theta
    this.roll = airplaneState.phi
    // angle of attack against the air, as the aircraft's vane reads it
    this.aoa = airplaneState.airAlpha

    // the approach bracket is placed by the difference between the angle of
    // attack and the flight path marker's angle. In gusty air the first
    // jumps with every gust while the second hardly moves, so unfiltered
    // the bracket would jump with every gust too - it gets a first order
    // low pass filtered angle of attack instead, the same smoothing the
    // real aircraft's air data gives its displays
    if (this.bracketAoa === null) {
      this.bracketAoa = this.aoa
    } else {
      const dt = (now - this.bracketAoaTime) / 1000
      this.bracketAoa += (this.aoa - this.bracketAoa) * (1 - Math.exp(-dt / BRACKET_AOA_TAU))
    }
    this.bracketAoaTime = now

    // the flight path marker shows where the aircraft is actually going, so
    // it sits at the angle between the nose and the velocity over the
    // ground - not the angle of attack, which in gusty air jumps around
    // with every gust while the flight path itself hardly changes
    this.flightPathAngle = airplaneState.alpha
    this.flightPathSideslip = airplaneState.beta

    this.g = airplaneState.nz

    // climbing positive, ft/min - averaged, see smoothedSinkRate
    this.verticalVelocity = -this.smoothedSinkRate(airplaneState.sinkRate)
  }

  getTextBoundingBox(text) {
    const textMetrics = this.ctx.measureText(text)
    return [textMetrics.width + 5, textMetrics.fontBoundingBoxAscent + textMetrics.fontBoundingBoxDescent]
  }

  // a boxed label: the text, aligned at x, and a box round it - big enough
  // for boxText, which defaults to the text itself
  drawText(text, align, x, y, boxText = text) {
    this.ctx.textAlign = align

    // centred on the glyphs' own measured extent rather than the "middle"
    // baseline, which browsers place differently - Safari draws it a few
    // pixels lower than Chrome and Firefox do, so the text sat low in its
    // box there. The box below is centred 2 pixels above y. Measured on a
    // digit, not the text itself: the altitude's thousands separator
    // reaches below the digits, and would lift them higher in their box
    // than the speed's digits sit in theirs.
    this.ctx.textBaseline = "alphabetic"
    const glyphs = this.ctx.measureText("0")
    const baseline = y - 2 + (glyphs.actualBoundingBoxAscent - glyphs.actualBoundingBoxDescent) / 2
    this.ctx.fillText(text, x, baseline)
    this.ctx.textBaseline = "middle"

    const box = this.getTextBoundingBox(boxText)

    this.ctx.beginPath()

    switch (align) {
      case "right":
        this.ctx.moveTo(x - box[0], y - box[1] / 2 - 2)
        this.ctx.lineTo(x, y - box[1] / 2 - 2)
        this.ctx.lineTo(x + 12, y - box[1] / 2 - 1.5 + box[1] / 2)
        this.ctx.lineTo(x, y - box[1] / 2 - 1.5 + box[1])
        this.ctx.lineTo(x - box[0], y - box[1] / 2 - 1.5 + box[1])
        this.ctx.lineTo(x - box[0], y - box[1] / 2 - 1.5)
        break
      case "center":
        this.ctx.rect(x - box[0] / 2 - 5, y - box[1] / 2 - 2, box[0] + 10, box[1])
        break
      case "left":
        this.ctx.moveTo(x, y - box[1] / 2 - 2)
        this.ctx.lineTo(x + box[0], y - box[1] / 2 - 2)
        this.ctx.lineTo(x + box[0], y - box[1] / 2 - 1.5 + box[1])
        this.ctx.lineTo(x, y - box[1] / 2 - 1.5 + box[1])
        this.ctx.lineTo(x - 12, y - box[1] / 2 - 1.5 + box[1] / 2)
        this.ctx.lineTo(x, y - box[1] / 2 - 1.5)
        break
    }

    this.ctx.stroke()
  }

  /**
   * Where the canvas sits, seen from the pilot's eyes, once it is drawn on
   * the HUD panel: the angle it covers across its width (and height - it is
   * square), and how far the panel's centre is above the line of sight
   * straight ahead. The pitch ladder and the flight path marker are placed
   * from these, relative to where the line of sight crosses the canvas
   * (boresightY), so they line up with the world outside.
   *
   * @param fieldOfView     radians
   * @param centreTangent   height of the panel's centre above the line of
   *                        sight, divided by its distance from the eyes
   */
  setGeometry(fieldOfView, centreTangent) {
    this.pixelsPerTangent = this.height / 2 / Math.tan(fieldOfView / 2)
    this.boresightY = this.height / 2 + this.pixelsPerTangent * centreTangent
  }

  // How far from the centre of the HUD, in pixels, something an angle away
  // from straight ahead is drawn. The HUD is a flat panel, so that goes with
  // the tangent of the angle, not with the angle itself.
  angleToPixels(degrees) {
    return this.pixelsPerTangent * Math.tan(degrees * MathUtils.DEG2RAD)
  }

  drawPitchLadder() {
    this.ctx.translate(this.width / 2, this.boresightY)
    this.ctx.rotate(-this.roll)

    const pitch = this.pitch * MathUtils.RAD2DEG

    this.ctx.beginPath()

    // draw normal lines above horizon
    for (let deg = 0; deg <= 90; deg += 5) {
      const offset = -this.angleToPixels(deg - pitch)

      // only draw pitch lines that fit on the HUD
      if (Math.abs(offset + this.boresightY - this.height / 2) < LADDER_EXTENT) {
        if (deg === 0) {
          // horizon lines are extra wide
          this.ctx.moveTo(-350, offset)
          this.ctx.lineTo(-50, offset)

          this.ctx.moveTo(50, offset)
          this.ctx.lineTo(350, offset)
        } else {
          this.drawPitchBar(deg, offset)
        }
      }
    }

    this.ctx.stroke()

    this.ctx.beginPath()

    // draw stippled lines below horizon
    this.ctx.setLineDash([17, 7])

    for (let deg = -90; deg < 0; deg += 5) {
      const offset = -this.angleToPixels(deg - pitch)

      // only draw pitch lines that fit on the HUD
      if (Math.abs(offset + this.boresightY - this.height / 2) < LADDER_EXTENT) {
        this.drawPitchBar(deg, offset)
      }
    }

    // see showApproachPitchLine - shorter than the others, without the
    // bent ends or numbers
    if (this.showApproachPitchLine) {
      const offset = -this.angleToPixels(APPROACH_PITCH_LINE - pitch)
      if (Math.abs(offset + this.boresightY - this.height / 2) < LADDER_EXTENT) {
        this.ctx.moveTo(-110, offset)
        this.ctx.lineTo(-50, offset)
        this.ctx.moveTo(50, offset)
        this.ctx.lineTo(110, offset)
      }
    }
    this.ctx.stroke()

    // reset line style and transform
    this.ctx.setLineDash([])
    this.ctx.setTransform(1, 0, 0, 1, 0, 0)
  }

  // One pitch bar, deg above the horizon (below if negative), offset pixels
  // down from the boresight - into the current path, with its numbers. Each
  // half is tilted by PITCH_BAR_TILT of the bar's angle about its inner
  // end, the outer end away from the horizon, so any one bar shows which way
  // the horizon is, and roughly how far: the 90 degree bars' halves are 135
  // degrees apart. The tick at the inner end points towards the horizon,
  // square to its half.
  drawPitchBar(deg, offset) {
    const tilt = Math.abs(deg) * PITCH_BAR_TILT * MathUtils.DEG2RAD
    // the horizon is down the HUD from a bar above it, up from one below
    const towards = Math.sign(deg)
    const cos = Math.cos(tilt)
    const sin = Math.sin(tilt)
    // how far the outer ends come in, and down or up, from where a flat bar's are
    const inward = PITCH_BAR_LENGTH * (1 - cos)
    const drop = -towards * PITCH_BAR_LENGTH * sin

    for (const side of [-1, 1]) {
      const innerX = side * PITCH_BAR_GAP
      this.ctx.moveTo(innerX + side * PITCH_BAR_LENGTH * cos, offset + drop)
      this.ctx.lineTo(innerX, offset)
      this.ctx.lineTo(innerX + side * PITCH_BAR_TICK * sin, offset + towards * PITCH_BAR_TICK * cos)
    }

    const label = Math.abs(deg)
    const left = (label >= 10 ? -180 : -165) + inward
    const right = (label >= 10 ? 135 : 140) - inward
    // below the bars above the horizon, above those below it
    const labelY = offset + drop + (deg > 0 ? PITCH_LABEL_OFFSET_POSITIVE : -PITCH_LABEL_OFFSET_NEGATIVE)
    this.ctx.fillText(label, left, labelY)
    this.ctx.fillText(label, right, labelY)
  }

  // The flight path marker is where the velocity over the ground points, as
  // seen through the HUD: below the nose by the angle of attack, and to the
  // side by the sideslip - which in a crosswind is the drift, so the marker
  // shows where the aircraft is actually tracking. On the HUD panel a
  // velocity (u, v, w) in body axes lands at (v / u, w / u) in tangent
  // units, which in angles is tan(sideslip) / cos(angle of attack) across,
  // and tan(angle of attack) down.
  flightPathMarkerX() {
    const across = (this.pixelsPerTangent * Math.tan(this.flightPathSideslip)) / Math.cos(this.flightPathAngle)
    return this.width / 2 + across
  }

  drawFlightPathMarker() {
    const offset = this.angleToPixels(MathUtils.RAD2DEG * this.flightPathAngle)
    const x = this.flightPathMarkerX()

    this.ctx.beginPath()
    this.ctx.arc(x, offset + this.boresightY, 15, 0, 2 * Math.PI)
    this.ctx.stroke()

    this.ctx.beginPath()
    this.ctx.moveTo(x, offset + this.boresightY - 15)
    this.ctx.lineTo(x, offset + this.boresightY - 30)

    this.ctx.moveTo(x - 40, offset + this.boresightY)
    this.ctx.lineTo(x - 15, offset + this.boresightY)

    this.ctx.moveTo(x + 15, offset + this.boresightY)
    this.ctx.lineTo(x + 40, offset + this.boresightY)

    this.ctx.stroke()
  }

  // With the gear down, a bracket left of the flight path marker shows the
  // angle of attack to fly on a landing approach. As in the real aircraft
  // it is placed relative to the marker, not the boresight: the marker
  // lines up with the top of the bracket at APPROACH_AOA_MIN, with the
  // bottom at APPROACH_AOA_MAX, and is centred in it halfway between. So
  // the bracket stays next to the marker wherever that is on the HUD, and
  // since it is driven by the vane's angle of attack against the air
  // rather than the marker's angle against the velocity over the ground,
  // it still reads true in wind. It follows the marker sideways too.
  drawAoaBracket() {
    const x = this.flightPathMarkerX() - 50
    const marker = MathUtils.RAD2DEG * this.flightPathAngle
    const aoa = MathUtils.RAD2DEG * this.bracketAoa
    const top = this.boresightY + this.angleToPixels(marker + APPROACH_AOA_MIN - aoa)
    const bottom = this.boresightY + this.angleToPixels(marker + APPROACH_AOA_MAX - aoa)

    this.ctx.beginPath()
    this.ctx.moveTo(x + 18, top)
    this.ctx.lineTo(x, top)
    this.ctx.lineTo(x, bottom)
    this.ctx.lineTo(x + 18, bottom)
    this.ctx.stroke()
  }

  // A moving scale, up the HUD's side: ticks every step, longer and labelled
  // every major step, moving past the box's pointer at x, y as the value
  // changes. side is -1 with the ticks to the left of x and the labels to
  // its right, 1 the other way round. Labels next to the box are left out,
  // as it covers the value there.
  drawVerticalScale(x, y, value, pixelsPer, step, major, side, label) {
    const ctx = this.ctx
    const boxHalfHeight = this.getTextBoundingBox("0")[1] / 2
    const reach = SCALE_REACH / pixelsPer

    ctx.save()
    ctx.font = SCALE_FONT
    ctx.textAlign = side < 0 ? "left" : "right"
    ctx.beginPath()

    for (let v = Math.ceil((value - reach) / step) * step; v <= value + reach; v += step) {
      if (v < 0) continue
      const tickY = y - (v - value) * pixelsPer
      const isMajor = v % major === 0
      ctx.moveTo(x + side * 2, tickY)
      ctx.lineTo(x + side * (isMajor ? 20 : 12), tickY)
      if (isMajor && Math.abs(tickY - y) > boxHalfHeight + 14) ctx.fillText(label(v), x - side * 8, tickY)
    }

    ctx.stroke()
    ctx.restore()
  }

  // speed, every 10 knots, labelled every 50 in tens of knots, as in the
  // real aircraft ("45" for 450) - its ticks on the inside of the speed
  // box's pointer, the labels above and below the box
  drawSpeedScale() {
    const x = this.width / 2 - SIDE_LABEL_OFFSET
    this.drawVerticalScale(x, 0.5 * this.height, this.speedExact, SPEED_SCALE, 10, 50, 1, (knots) => String(knots / 10))
  }

  // altitude, every 100 ft, labelled every 500 in thousands of feet to one
  // decimal, as in the real aircraft ("16,5" for 16,500) - mirroring the
  // speed's, with an index line reaching in from it at the box, as the
  // speed's notch under the C does
  drawAltitudeScale() {
    const x = this.width / 2 + SIDE_LABEL_OFFSET
    const y = 0.5 * this.height
    const label = (feet) => `${Math.floor(feet / 1000)},${(feet % 1000) / 100}`
    this.drawVerticalScale(x, y, this.altitudeFeet, ALTITUDE_SCALE, 100, 500, -1, label)

    this.ctx.beginPath()
    this.ctx.moveTo(x - 2, y)
    this.ctx.lineTo(x - 34, y)
    this.ctx.stroke()
  }

  // With the gear down, the climb or sink rate on a fixed scale just inside
  // the altitude scale, as the real aircraft's VV scale: zero level with the
  // altitude box, climbing up and sinking down, a tick every VV_STEP ft/min
  // and a longer one, labelled in thousands, every VV_MAJOR - and a pointer
  // on its altitude side, held at the scale's end beyond it
  drawVerticalVelocityScale() {
    const ctx = this.ctx
    const x = this.width / 2 + SIDE_LABEL_OFFSET - VV_INSET
    const y = 0.5 * this.height

    ctx.save()
    ctx.font = SCALE_FONT
    ctx.textAlign = "right"
    ctx.beginPath()
    for (let v = VV_MIN; v <= VV_MAX; v += VV_STEP) {
      const tickY = y - v * VV_SCALE
      const isMajor = v % VV_MAJOR === 0
      ctx.moveTo(x, tickY)
      ctx.lineTo(x - (isMajor ? 16 : 9), tickY)
      if (isMajor) ctx.fillText(String(v / 1000), x - 22, tickY)
    }
    ctx.stroke()

    const pointerY = y - MathUtils.clamp(this.verticalVelocity, VV_MIN, VV_MAX) * VV_SCALE
    ctx.beginPath()
    ctx.moveTo(x + 3, pointerY)
    ctx.lineTo(x + 17, pointerY - 7)
    ctx.lineTo(x + 17, pointerY + 7)
    ctx.closePath()
    ctx.stroke()
    ctx.restore()
  }

  // heading, every 5 degrees, labelled every 10 in tens of degrees, as a
  // compass card is - on the side of the heading box towards the HUD's
  // centre, wherever the box is (see headingAtTop)
  drawHeadingScale(boxY) {
    const ctx = this.ctx
    const centre = this.width / 2
    const inwards = this.headingAtTop ? 1 : -1
    const edge = boxY + inwards * (this.getTextBoundingBox("0")[1] / 2 + 4)
    const reach = SCALE_REACH / HEADING_SCALE

    ctx.save()
    ctx.font = SCALE_FONT
    ctx.textAlign = "center"
    ctx.beginPath()

    for (let d = Math.ceil((this.headingExact - reach) / 5) * 5; d <= this.headingExact + reach; d += 5) {
      const x = centre + (d - this.headingExact) * HEADING_SCALE
      const isMajor = d % 10 === 0
      ctx.moveTo(x, edge)
      ctx.lineTo(x, edge + inwards * (isMajor ? 18 : 10))
      if (isMajor) {
        const heading = (((d % 360) + 360) % 360) / 10
        ctx.fillText(String(heading).padStart(2, "0"), x, edge + inwards * 34)
      }
    }

    ctx.stroke()
    ctx.restore()
  }

  /**
   * The aircraft the radar is locked on to (see RadarDisplay.track), or
   * null: { direction: unit Vector3 in the aircraft's own axes (x right,
   * y forward, z up), range: m, closure: m/s } - see drawTarget.
   */
  setTarget(target) {
    if (!target) this.closureShown = null
    this.target = target
  }

  // The locked aircraft (see setTarget): a box round it - the target
  // designator - where it is seen through the HUD, or, when it is beyond
  // the HUD's edges, a line from the gun cross pointing to it, with how far
  // off the nose it is, degrees, at its end. And its range and closing
  // speed, knots, at the bottom right: ending level with the angle of
  // attack's line on the left, as far right of the centre as that starts
  // left of it - see targetRange.
  drawTarget(right, y) {
    const { direction, range, closure } = this.target
    const ctx = this.ctx
    const centreX = this.width / 2
    // on the HUD panel, a direction lands at (x / y, z / y) in tangent units
    const x = direction.y > 0 ? centreX + (this.pixelsPerTangent * direction.x) / direction.y : NaN
    const boxY = direction.y > 0 ? this.boresightY - (this.pixelsPerTangent * direction.z) / direction.y : NaN
    const inside =
      x > TARGET_BOX + TARGET_MARGIN &&
      x < this.width - TARGET_BOX - TARGET_MARGIN &&
      boxY > TARGET_BOX + TARGET_MARGIN &&
      boxY < this.height - TARGET_BOX - TARGET_MARGIN
    ctx.beginPath()
    if (inside) {
      ctx.rect(x - TARGET_BOX, boxY - TARGET_BOX, 2 * TARGET_BOX, 2 * TARGET_BOX)
    } else {
      // the way to it, across the HUD - in tangent units, as anything on it
      const angle = Math.atan2(-direction.z, direction.x)
      const endX = centreX + TARGET_LINE * Math.cos(angle)
      const endY = this.boresightY + TARGET_LINE * Math.sin(angle)
      ctx.moveTo(centreX + GUN_CROSS_ARM * Math.cos(angle), this.boresightY + GUN_CROSS_ARM * Math.sin(angle))
      ctx.lineTo(endX, endY)
      ctx.save()
      ctx.textAlign = "center"
      const offNose = Math.round(MathUtils.RAD2DEG * Math.acos(MathUtils.clamp(direction.y, -1, 1)))
      ctx.fillText(`${offNose}`, endX + 30 * Math.cos(angle), endY + 30 * Math.sin(angle))
      ctx.restore()
    }
    ctx.stroke()

    // see CLOSURE_INTERVAL - none yet until the radar has measured it
    const now = performance.now()
    if (closure !== null && (this.closureShown === null || now - this.closureShownAt >= CLOSURE_INTERVAL)) {
      this.closureShown = Math.round(closure / KNOT)
      this.closureShownAt = now
    }

    // the range, and the closing speed below it, unlabelled and
    // right-aligned - as the F-16's HUD has them with no missile's launch
    // zone shown
    ctx.save()
    ctx.textAlign = "right"
    ctx.fillText(targetRange(range), right, y - 0.05 * this.height)
    if (this.closureShown !== null) ctx.fillText(`${this.closureShown}`, right, y)
    ctx.restore()
  }

  draw() {
    this.ctx.clearRect(0, 0, this.width, this.height)

    const hText = ("" + this.heading).padStart(3, "0")

    const headingY = (this.headingAtTop ? 0.03 : 0.97) * this.height
    this.drawText(hText, "center", 0.5 * this.width, headingY)
    this.drawHeadingScale(headingY)
    // the speed's box with room for one more character left of its first
    // digit, and the altitude's for five digits, whatever the altitude -
    // with the thousands separator the browser's own number format uses
    const centre = this.width / 2
    const speed = String(this.speed)
    this.drawText(speed, "right", centre - SIDE_LABEL_OFFSET - 12, 0.5 * this.height, "0" + speed)
    const longest = (88888).toLocaleString(undefined, { maximumFractionDigits: 0 })
    const altitudeBox = this.altitude.length > longest.length ? this.altitude : longest
    this.drawText(this.altitude, "left", centre + SIDE_LABEL_OFFSET + 12, 0.5 * this.height, altitudeBox)

    // C or G (see update), as in the real aircraft: on the inside of the
    // speed scale, level with the box, standing on a short notch line that
    // reaches in from the scale and points out the speed on it. Placed by
    // its own measured height, not the "middle" baseline, which Safari
    // places lower than other browsers do - see drawText.
    const pointer = centre - SIDE_LABEL_OFFSET
    const speedY = 0.5 * this.height
    this.ctx.beginPath()
    this.ctx.moveTo(pointer + 2, speedY)
    this.ctx.lineTo(pointer + 46, speedY)
    this.ctx.stroke()
    this.ctx.save()
    this.ctx.font = "2em Verdana"
    this.ctx.textAlign = "center"
    this.ctx.textBaseline = "alphabetic"
    const letter = this.ctx.measureText(this.speedKind)
    this.ctx.fillText(this.speedKind, pointer + 32, speedY - 5 - letter.actualBoundingBoxDescent)
    this.ctx.restore()

    this.drawSpeedScale()
    this.drawAltitudeScale()
    if (this.showVerticalVelocity) this.drawVerticalVelocityScale()

    const aoaText = this.showAoa ? Math.round(this.aoa * MathUtils.RAD2DEG) : "--"

    const left = centre - LEFT_COLUMN
    this.ctx.textAlign = "left"
    this.ctx.fillText(`AOA ${aoaText}`, left, 0.8 * this.height)
    this.ctx.fillText(`M ${this.mach}`, left, 0.85 * this.height)
    this.ctx.fillText(`THR ${this.throttle}`, left, 0.9 * this.height)

    if (this.throttle > 77) {
      this.ctx.fillText(`AB`, left + 160, 0.9 * this.height)
    }
    // see BINGO_FUEL - on for the first half of each period
    if (this.bingo && performance.now() % BINGO_PERIOD < BINGO_PERIOD / 2) this.ctx.fillText("FUEL", left, 0.95 * this.height)

    if (this.target) this.drawTarget(centre + LEFT_COLUMN, 0.9 * this.height)

    const gText = "" + this.g.toFixed(1)

    this.ctx.fillText(`${gText} G`, left, 0.2 * this.height)

    this.drawPitchLadder()
    if (this.showFlightPath) this.drawFlightPathMarker()
    if (this.showAoaBracket) this.drawAoaBracket()
    if (this.showGunCross) this.drawGunCross()
  }

  // A cross on the aircraft's nose direction - the boresight, where the
  // pitch ladder's lines are read against: fixed in the HUD, so it moves
  // over the ladder with the pitch, and against the flight path marker by
  // the angle of attack and sideslip
  drawGunCross() {
    const x = this.width / 2
    const y = this.boresightY
    this.ctx.beginPath()
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      this.ctx.moveTo(x + GUN_CROSS_GAP * dx, y + GUN_CROSS_GAP * dy)
      this.ctx.lineTo(x + GUN_CROSS_ARM * dx, y + GUN_CROSS_ARM * dy)
    }
    this.ctx.stroke()
  }
}

// The locked aircraft's range, m, as the F-16's HUD shows it: "F" - ranged
// by the radar - and from 1 NM, nautical miles to a tenth in four digits
// ("F002.1"), and below, hundreds of feet in three ("F 045")
function targetRange(range) {
  const miles = range / NAUTICAL_MILE
  if (miles >= 1) return "F" + miles.toFixed(1).padStart(5, "0")
  return "F " + String(Math.round(range / FOOT / 100)).padStart(3, "0")
}
