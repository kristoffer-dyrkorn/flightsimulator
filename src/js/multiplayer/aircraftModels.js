import { Object3D } from "three"
import { shareResources, shareTextures } from "../graphics/f16Model.js"
import { bakeSimplified } from "../graphics/f16Simplified.js"

/*
 * The other players' aircraft models, sharing what they can: one model -
 * the template, loaded when the first player joins, and never drawn - holds
 * the geometries and textures, and each aircraft's own model uses them (see
 * shareResources), keeping only its bones and the few materials that change
 * as it flies. The template takes the textures of the player's own aircraft,
 * so there is one set of them in all.
 *
 * And from the template, the simplified aircraft for medium distances (see
 * f16Simplified.js) - one with the gear up, one with it down - shared by all.
 */
export default class AircraftModels {
  /**
   * @param loadRig  (object, onLoad) - loads an aircraft's model, without the
   *                 cockpit, onto object, and calls onLoad with its F16Rig
   * @param ownRig   () => the player's own aircraft's F16Rig, or null while
   *                 it is loading
   */
  constructor(loadRig, ownRig) {
    this.loadRig = loadRig
    this.ownRig = ownRig
    this.template = null
  }

  /** The template, and the simplified aircraft: { rig, simplified: { up, down } }. */
  ready() {
    this.template ??= new Promise((resolve) => {
      const holder = new Object3D()
      this.loadRig(holder, (rig) => {
        const own = this.ownRig()
        if (own) shareTextures(rig, own)
        const up = bakeSimplified(rig, holder, 0)
        const down = bakeSimplified(rig, holder, 1)
        resolve({ rig, simplified: { up, down } })
      })
    })
    return this.template
  }

  /** An aircraft's model, onto object - onLoad is called with its F16Rig. */
  load(object, onLoad) {
    this.ready().then((template) =>
      this.loadRig(object, (rig) => {
        shareResources(rig, template.rig)
        onLoad(rig)
      }),
    )
  }
}
