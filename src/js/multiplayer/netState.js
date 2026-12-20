import { Quaternion, Vector3 } from "three"
import SimulationConstants from "../hifimodel/simulationconstants.js"

/*
 * An aircraft's state as the players send it to each other - what it takes
 * to draw it, and to predict where it goes next (see predict) - and its
 * binary form on the wire, STATE_BYTES long: small enough for one packet.
 *
 * Everything in the scene's frame: the position in UTM meters (east, north,
 * up), the attitude as the aircraft object's quaternion, and the velocity
 * and the turn rates in the aircraft's own axes (x right, y forward, z up),
 * where they stay much the same through a manoeuvre - so the prediction
 * follows a turn, not a straight line.
 */

export const FLAG_GEAR_DOWN = 1
export const FLAG_ON_GROUND = 2
export const FLAG_PAUSED = 4

// the message types - the first byte of each message
export const STATE = 1
export const PING = 2 // see Multiplayer's clock sync
export const PONG = 3
export const BYE = 4 // the player is leaving - see Multiplayer.leaveRoom

export const ACTUATORS = ["elevator", "aileron", "rudder", "lef", "tef", "speedbrake", "stabilatorDiff", "gear", "noseSteer"]
const STRUTS = ["nose", "mainL", "mainR"]

// fixed point scales: the actuators in hundredths (of a degree, or of the
// gear's travel), the struts' travel in millimetres, the engine's power in
// hundredths of a percent
const ACTUATOR_SCALE = 100
const STRUT_SCALE = 1000
const POWER_SCALE = 100
const QUATERNION_SCALE = 32767

export const STATE_BYTES = 88

// the prediction's step, in a turn - longer for a long prediction, so it
// takes no more than MAX_STEPS: with the states held up, the aircraft is
// predicted on along its path, turning as it was, until it is given up (see
// DISCONNECT_TIME in multiplayer.js)
const PREDICTION_STEP = 0.05 // s
const MAX_STEPS = 200
// it rolls on for no longer than this - about as long as a state takes to
// come, at most - and from then on holds its bank, turning or climbing as
// it was: with the states held up, it doesn't roll on and on
const ROLL_TIME = 1 // s

export class NetState {
  constructor() {
    this.time = 0 // ms, on the sender's clock
    this.position = new Vector3()
    this.quaternion = new Quaternion()
    this.velocity = new Vector3() // m/s, aircraft axes
    this.rates = new Vector3() // rad/s, aircraft axes
    this.actuators = Object.fromEntries(ACTUATORS.map((key) => [key, 0]))
    this.strutTravel = Object.fromEntries(STRUTS.map((key) => [key, 0])) // m
    this.power = 0 // percent
    this.flags = 0
  }

  copy(other) {
    this.time = other.time
    this.position.copy(other.position)
    this.quaternion.copy(other.quaternion)
    this.velocity.copy(other.velocity)
    this.rates.copy(other.rates)
    Object.assign(this.actuators, other.actuators)
    Object.assign(this.strutTravel, other.strutTravel)
    this.power = other.power
    this.flags = other.flags
    return this
  }

  /**
   * This, from the simulation's state.
   *
   * @param state        the simulation's StateVector
   * @param actuators    the control surfaces etc, as ActuatorModel has them
   * @param strutTravel  how far each strut is pushed in, m
   * @param flags        see FLAG_GEAR_DOWN
   * @param time         ms, when the state was the aircraft's
   */
  fromSimulation(state, actuators, strutTravel, flags, time) {
    const feet = SimulationConstants.FEET_TO_METERS
    this.time = time
    this.position.set(state.epos * feet, state.npos * feet, state.alt * feet)
    // as StateVector.updateAircraftModel: the simulation's body axes (x
    // forward, y right, z down) are the aircraft object's y, x and -z
    this.quaternion.set(state.q2, state.q1, -state.q3, state.q0)
    const u = state.vt * Math.cos(state.alpha) * Math.cos(state.beta)
    const v = state.vt * Math.sin(state.beta)
    const w = state.vt * Math.sin(state.alpha) * Math.cos(state.beta)
    this.velocity.set(v, u, -w).multiplyScalar(feet)
    this.rates.set(state.q, state.p, -state.r)
    for (const key of ACTUATORS) this.actuators[key] = actuators[key]
    for (const key of STRUTS) this.strutTravel[key] = strutTravel[key] ?? 0
    this.power = state.pow
    this.flags = flags
    return this
  }
}

const clampInt16 = (value) => Math.max(-32767, Math.min(32767, Math.round(value)))
const clampUint16 = (value) => Math.max(0, Math.min(65535, Math.round(value)))

/** A state's message. */
export function encodeState(state) {
  const buffer = new ArrayBuffer(STATE_BYTES)
  const view = new DataView(buffer)
  view.setUint8(0, STATE)
  view.setUint8(1, state.flags)
  view.setFloat64(2, state.time, true)
  view.setFloat64(10, state.position.x, true)
  view.setFloat64(18, state.position.y, true)
  view.setFloat32(26, state.position.z, true)
  // the same rotation either sign - the one with w positive
  const q = state.quaternion
  const sign = q.w < 0 ? -1 : 1
  view.setInt16(30, clampInt16(sign * q.x * QUATERNION_SCALE), true)
  view.setInt16(32, clampInt16(sign * q.y * QUATERNION_SCALE), true)
  view.setInt16(34, clampInt16(sign * q.z * QUATERNION_SCALE), true)
  view.setInt16(36, clampInt16(sign * q.w * QUATERNION_SCALE), true)
  state.velocity.toArray().forEach((value, i) => view.setFloat32(38 + 4 * i, value, true))
  state.rates.toArray().forEach((value, i) => view.setFloat32(50 + 4 * i, value, true))
  ACTUATORS.forEach((key, i) => view.setInt16(62 + 2 * i, clampInt16(state.actuators[key] * ACTUATOR_SCALE), true))
  STRUTS.forEach((key, i) => view.setUint16(80 + 2 * i, clampUint16(state.strutTravel[key] * STRUT_SCALE), true))
  view.setUint16(86, clampUint16(state.power * POWER_SCALE), true)
  return buffer
}

/**
 * Reads a state's message into state - false, and state as it was, if it
 * isn't a whole and sensible one.
 */
export function decodeState(view, state) {
  if (view.byteLength < STATE_BYTES || view.getUint8(0) !== STATE) return false
  const numbers = [2, 10, 18].map((offset) => view.getFloat64(offset, true))
  const floats = [26, 38, 42, 46, 50, 54, 58].map((offset) => view.getFloat32(offset, true))
  if (![...numbers, ...floats].every(Number.isFinite)) return false
  const quaternion = [30, 32, 34, 36].map((offset) => view.getInt16(offset, true) / QUATERNION_SCALE)
  const length = Math.hypot(...quaternion)
  if (length < 0.5) return false

  state.flags = view.getUint8(1)
  state.time = numbers[0]
  state.position.set(numbers[1], numbers[2], floats[0])
  state.quaternion.set(...quaternion.map((c) => c / length))
  state.velocity.set(floats[1], floats[2], floats[3])
  state.rates.set(floats[4], floats[5], floats[6])
  ACTUATORS.forEach((key, i) => (state.actuators[key] = view.getInt16(62 + 2 * i, true) / ACTUATOR_SCALE))
  STRUTS.forEach((key, i) => (state.strutTravel[key] = view.getUint16(80 + 2 * i, true) / STRUT_SCALE))
  state.power = view.getUint16(86, true) / POWER_SCALE
  return true
}

const halfStep = new Quaternion()
const axis = new Vector3()
const worldVelocity = new Vector3()
const noRoll = new Vector3()

/**
 * Where the aircraft of a state is dt seconds after it: turning at the
 * state's rates, about its own axes, with its velocity turning with it - a
 * steady turn, roll or pull, as an aircraft's motion is over a fraction of
 * a second - and after ROLL_TIME, no longer rolling. Into position and
 * quaternion.
 */
export function predict(state, dt, position, quaternion) {
  position.copy(state.position)
  quaternion.copy(state.quaternion)
  if (state.flags & FLAG_PAUSED || !(dt > 0)) return
  const rolling = Math.min(dt, ROLL_TIME)
  const steps = Math.min(Math.ceil(dt / PREDICTION_STEP), MAX_STEPS)
  const rollingSteps = Math.max(1, Math.round((steps * rolling) / dt))
  advance(state.velocity, state.rates, rolling, rollingSteps, position, quaternion)
  // the roll rate is about the aircraft's y axis
  if (dt > rolling) advance(state.velocity, noRoll.copy(state.rates).setY(0), dt - rolling, Math.max(1, steps - rollingSteps), position, quaternion)
}

// see predict - on from position and quaternion, for dt, in steps
function advance(velocity, rates, dt, steps, position, quaternion) {
  const h = dt / steps
  const rate = rates.length()
  const turning = rate > 1e-6
  if (turning) halfStep.setFromAxisAngle(axis.copy(rates).divideScalar(rate), 0.5 * rate * h)
  for (let i = 0; i < steps; i++) {
    // each step moves along the velocity as it is halfway through it
    if (turning) quaternion.multiply(halfStep)
    position.addScaledVector(worldVelocity.copy(velocity).applyQuaternion(quaternion), h)
    if (turning) quaternion.multiply(halfStep)
  }
}

/** The angle between two attitudes, radians. */
export function angleBetween(a, b) {
  return 2 * Math.acos(Math.min(1, Math.abs(a.dot(b))))
}
