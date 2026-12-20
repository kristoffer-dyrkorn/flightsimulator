import { Frustum, MathUtils, Matrix4, Mesh, MeshStandardMaterial, Object3D, Quaternion, Sphere, Vector3 } from "three"
import { ACTUATORS, NetState, predict } from "./netState.js"
import F16Lights from "../graphics/f16Lights.js"

/*
 * Another player's aircraft, drawn where it is now - not where its last
 * state put it, which is the network's delay old: that state is predicted
 * forward to now (see predict in netState.js), every frame.
 *
 * A new state moves the prediction, but the aircraft doesn't jump to it:
 * the difference - what was shown, less what the new state predicts - is
 * kept, and shrinks away over CORRECTION_TIME. Unless it is beyond
 * SNAP_DISTANCE, as after a restart, when it jumps.
 *
 * How it is drawn depends on how large it is on screen - see FULL_PIXELS:
 * close up, the full model; further off, the simplified one (see
 * f16Simplified.js), down to under a pixel; and beyond that, not at all.
 * The full model is only loaded once the aircraft first comes within
 * LOAD_DISTANCE: the simplified one is shared by all, so a player who never
 * comes close costs next to nothing.
 *
 * In the dark, its lights are on (see f16Lights.js) - also when the
 * aircraft itself is too small to draw: at night they are how it is seen.
 *
 * With its player's connection lost, it flies on along its path (see
 * predict) until it is given up, and then fades away - greyed out and half
 * transparent, down to nothing - see fade.
 */

const CORRECTION_TIME = 0.25 // s, time constant
const SNAP_DISTANCE = 200 // m
// the control surfaces and the gear, as they come in, smoothed over this -
// the states come at a few a second when little changes
const ACTUATOR_TIME = 0.1 // s, time constant
// It can only be crashed into while it is shown where it is (see trusted):
// from a state no older than TRUSTED_AGE - predicted on further, it drifts
// from where the player is - and once a new state's correction (see
// CORRECTION_TIME) has shrunk to TRUSTED_ERROR, as until then it sweeps
// across to where it is. Nor once it is fading away.
const TRUSTED_AGE = 1000 // ms
const TRUSTED_ERROR = 3 // m
// see fade - how transparent it is as it starts to fade
const GREY_OPACITY = 0.5
// The full model is drawn while the aircraft is longer than FULL_PIXELS on
// screen - where the simplified one's coarser shape (see CELL in
// f16Simplified.js) would show - the simplified one down to MIN_PIXELS, and
// nothing below that. The level changes only once the size is HYSTERESIS
// past the limit, so it doesn't flicker between two.
const AIRCRAFT_LENGTH = 15 // m
const FULL_PIXELS = 150
const MIN_PIXELS = 1
const HYSTERESIS = 1.15
// the lights are drawn out to this
const LIGHTS_DISTANCE = 40000 // m
// see above - well beyond where the full model is drawn, so it has loaded
// by then, even closing at twice the speed of sound. Once loaded, it stays.
const LOAD_DISTANCE = 2000 // m
// Out of view, nothing is drawn: the full model's parts are never culled
// on their own (see F16Rig)
const BOUNDING_RADIUS = 10 // m

const IDENTITY = new Quaternion()
const shownPosition = new Vector3()
const shownQuaternion = new Quaternion()
const predictedPosition = new Vector3()
const predictedQuaternion = new Quaternion()
const frustum = new Frustum()
const viewProjection = new Matrix4()
const sphere = new Sphere()

export default class RemoteAircraft {
  /**
   * @param parent  where the aircraft is put - the aircraft's scene
   * @param models  see AircraftModels
   */
  constructor(parent, models) {
    this.object = new Object3D()
    this.object.visible = false
    parent.add(this.object)
    // see above - on an object of their own, as the aircraft's is hidden
    // when it is too small to draw. Each one's strobe flashes at its own time.
    this.lightsObject = new Object3D()
    this.lightsObject.visible = false
    parent.add(this.lightsObject)
    this.lights = new F16Lights(this.lightsObject)
    this.strobePhase = Math.random()

    this.state = new NetState()
    this.hasState = false
    // when the state was the aircraft's, and when it came, on this clock, ms
    this.stateTime = 0
    this.receivedAt = 0
    this.positionError = new Vector3()
    this.rotationError = new Quaternion()
    this.actuators = Object.fromEntries(ACTUATORS.map((key) => [key, 0]))

    // see FULL_PIXELS - "full", "simplified" or "none"
    this.level = "none"
    // whether it is placed this frame - it has a state
    this.live = false
    // see fade - null until its player's connection is lost
    this.fade = null
    this.greyMaterial = null

    this.models = models
    this.rig = null
    // see LOAD_DISTANCE
    this.loading = false
    this.simplified = null
    this.removed = false
    models.ready().then(({ simplified }) => {
      if (this.removed) return
      // the shared geometries and materials, gear up and down
      this.simplified = Object.fromEntries(
        Object.entries(simplified).map(([gear, { geometry, materials }]) => {
          const mesh = new Mesh(geometry, materials)
          mesh.visible = false
          this.object.add(mesh)
          return [gear, mesh]
        }),
      )
    })

    // the player's, for the crash screen and the log
    this.callsign = ""
  }

  // see LOAD_DISTANCE
  loadFull() {
    this.loading = true
    this.models.load(this.object, (rig) => {
      if (this.removed) return
      this.rig = rig
      rig.object.visible = false
      // no shadows: the shadow map is the player's own aircraft's
      rig.object.traverse((mesh) => {
        if (mesh.isMesh) mesh.castShadow = mesh.receiveShadow = false
      })
    })
  }

  /** Takes it out of the scene - once its player has left. */
  remove() {
    this.removed = true
    this.object.removeFromParent()
    this.lightsObject.removeFromParent()
    this.greyMaterial?.dispose()
  }

  /**
   * Its player's connection lost: greyed out, half transparent, and fading
   * on to nothing as amount goes from 0 to 1. Not to be crashed into.
   */
  fadeOut(amount) {
    this.fade = Math.min(1, Math.max(0, amount))
  }

  // see fadeOut - the lit parts in one grey material, the rest (the
  // nozzle's glow, the lights' cones) hidden. Each frame, for any part
  // loaded since.
  greyOut() {
    this.greyMaterial ??= new MeshStandardMaterial({ color: 0x8a8a8a, roughness: 0.6, metalness: 0.2, transparent: true })
    this.greyMaterial.opacity = GREY_OPACITY * (1 - this.fade)
    this.object.traverse((mesh) => {
      if (!mesh.isMesh || mesh.userData.greyed) return
      mesh.userData.greyed = true
      const lit = [mesh.material].flat().every((material) => material.isMeshStandardMaterial)
      if (lit) mesh.material = Array.isArray(mesh.material) ? mesh.material.map(() => this.greyMaterial) : this.greyMaterial
      else mesh.userData.greyHidden = true
    })
    this.object.traverse((mesh) => {
      if (mesh.userData.greyHidden) mesh.visible = false
    })
  }

  /** The aircraft's position as last drawn - or null before its first state. */
  get position() {
    return this.hasState ? this.object.position : null
  }

  /**
   * Whether it is shown where it is, near enough to crash into - see
   * TRUSTED_AGE.
   *
   * @param now  ms, on this clock
   */
  trusted(now) {
    return this.live && this.fade === null && now - this.stateTime <= TRUSTED_AGE && this.positionError.length() <= TRUSTED_ERROR
  }

  // where it is shown at now, ms on this clock
  shown(now, position, quaternion) {
    predict(this.state, (now - this.stateTime) / 1000, position, quaternion)
    position.add(this.positionError)
    quaternion.premultiply(this.rotationError)
  }

  /**
   * A new state from the player.
   *
   * @param stateTime  when it was the aircraft's, on this clock, ms
   * @param now        ms, on this clock
   */
  receive(state, stateTime, now) {
    const first = !this.hasState
    if (!first) this.shown(now, shownPosition, shownQuaternion)
    this.state.copy(state)
    this.stateTime = stateTime
    this.receivedAt = now
    this.hasState = true

    // see CORRECTION_TIME
    predict(this.state, (now - stateTime) / 1000, predictedPosition, predictedQuaternion)
    if (first || shownPosition.distanceTo(predictedPosition) > SNAP_DISTANCE) {
      this.positionError.set(0, 0, 0)
      this.rotationError.identity()
      Object.assign(this.actuators, state.actuators)
    } else {
      this.positionError.subVectors(shownPosition, predictedPosition)
      this.rotationError.copy(shownQuaternion).multiply(predictedQuaternion.invert())
    }
  }

  /**
   * Places it for the frame.
   *
   * @param now         ms, on this clock
   * @param dt          s, since the last frame
   * @param camera      the camera the frame is drawn with
   * @param adaptation  the sky's exposure - see F16Rig.setEngine
   * @param lightLevel  how far on the lights are, 0 to 1 - see F16Lights
   * @param pixelRatio  the renderer's
   */
  update(now, dt, camera, adaptation, lightLevel, pixelRatio) {
    this.live = this.hasState && this.fade !== 1
    if (!this.live) {
      this.hide()
      return
    }

    const decay = Math.exp(-dt / CORRECTION_TIME)
    this.positionError.multiplyScalar(decay)
    this.rotationError.slerp(IDENTITY, 1 - decay)
    this.shown(now, this.object.position, this.object.quaternion)

    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(viewProjection)
    const inView = frustum.intersectsSphere(sphere.set(this.object.position, BOUNDING_RADIUS))
    const distance = this.object.position.distanceTo(camera.position)
    const smoothing = 1 - Math.exp(-dt / ACTUATOR_TIME)
    for (const key of ACTUATORS) this.actuators[key] += (this.state.actuators[key] - this.actuators[key]) * smoothing

    // see FULL_PIXELS - its length on screen, in CSS pixels
    const pixels = (AIRCRAFT_LENGTH / (distance * 2 * Math.tan(camera.fov * MathUtils.DEG2RAD * 0.5))) * window.innerHeight
    const full = FULL_PIXELS * (this.level === "full" ? 1 / HYSTERESIS : 1)
    const min = MIN_PIXELS * (this.level === "none" ? HYSTERESIS : 1)
    this.level = pixels > full ? "full" : pixels > min ? "simplified" : "none"
    if (!this.loading && (distance < LOAD_DISTANCE || this.level === "full")) this.loadFull()
    // until the models are in, whichever there is - or nothing
    let level = this.level
    if (level === "full" && !this.rig) level = this.simplified ? "simplified" : "none"
    if (level === "simplified" && !this.simplified) level = this.rig ? "full" : "none"

    this.object.visible = inView && level !== "none"
    if (this.rig) this.rig.object.visible = level === "full"
    if (this.simplified) {
      this.simplified.up.visible = level === "simplified" && this.actuators.gear < 0.5
      this.simplified.down.visible = level === "simplified" && this.actuators.gear >= 0.5
    }

    if (this.object.visible && level === "full") {
      this.rig.setControls(this.actuators)
      this.rig.update(this.actuators.gear, this.actuators.noseSteer, this.state.strutTravel, this.state.velocity.y, dt)
      this.rig.setEngine(this.state.power, adaptation)
    }
    if (this.fade !== null) this.greyOut()

    // see above
    this.lightsObject.position.copy(this.object.position)
    this.lightsObject.quaternion.copy(this.object.quaternion)
    this.lightsObject.visible = lightLevel > 0 && distance < LIGHTS_DISTANCE && this.fade === null
    // the strobe's time on this page's own clock, not now: seconds since
    // the epoch are too large for the shader's 32-bit floats to keep any
    // fraction of, and the strobe would never flash
    this.lights.update(lightLevel, true, this.actuators.gear, performance.now() / 1000 + this.strobePhase, pixelRatio)
  }

  /** Not drawn this frame - neither it nor its lights. */
  hide() {
    this.object.visible = false
    this.lightsObject.visible = false
  }
}
