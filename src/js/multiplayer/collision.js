import { Vector3 } from "three"

/*
 * Whether two aircraft touch - each one's airframe taken as three capsules
 * (a line segment, and everything within a radius of it), in the aircraft
 * object's frame (x right, y forward, z up, from its reference point; the
 * F-16 model reaches from y -6.1 at the tail to 9.2 at the nose, 4.8 out
 * to either wing tip, and 3.4 up to the top of the fin):
 *
 * - the fuselage, tail to nose
 * - the wings, tip to tip, at about the middle of their chord
 * - the fin
 *
 * Close to the airframe's shape, within a few tens of centimetres - less
 * than how far apart where each player sees the other can be (see
 * RemoteAircraft) - and quick: nine segment-to-segment distances.
 */

const CAPSULES = [
  // its rounded ends at the tail and at the nose's tip
  { a: new Vector3(0, -5.0, 0.2), b: new Vector3(0, 8.1, 0.2), radius: 1.1 },
  { a: new Vector3(-4.2, -1.5, 0), b: new Vector3(4.2, -1.5, 0), radius: 0.8 },
  { a: new Vector3(0, -4.6, 1.3), b: new Vector3(0, -5.9, 3.0), radius: 0.5 },
]

// how far apart, at most, two aircraft that touch can be: twice the
// furthest any capsule reaches from the reference point
export const COLLISION_REACH = 2 * Math.max(...CAPSULES.flatMap(({ a, b, radius }) => [a.length() + radius, b.length() + radius]))

const ends = CAPSULES.map(() => [new Vector3(), new Vector3(), new Vector3(), new Vector3()])
const offset = new Vector3()

/**
 * Whether aircraft A, at positionA turned by quaternionA, and aircraft B
 * touch - see CAPSULES. Positions in the scene, m.
 */
export function aircraftTouch(positionA, quaternionA, positionB, quaternionB) {
  // in A's position's frame, so the numbers stay small
  offset.subVectors(positionB, positionA)
  if (offset.length() > COLLISION_REACH) return false
  CAPSULES.forEach(({ a, b }, i) => {
    const [a1, b1, a2, b2] = ends[i]
    a1.copy(a).applyQuaternion(quaternionA)
    b1.copy(b).applyQuaternion(quaternionA)
    a2.copy(a).applyQuaternion(quaternionB).add(offset)
    b2.copy(b).applyQuaternion(quaternionB).add(offset)
  })
  for (let i = 0; i < CAPSULES.length; i++) {
    for (let j = 0; j < CAPSULES.length; j++) {
      const reach = CAPSULES[i].radius + CAPSULES[j].radius
      if (segmentDistance(ends[i][0], ends[i][1], ends[j][2], ends[j][3]) < reach) return true
    }
  }
  return false
}

const d1 = new Vector3()
const d2 = new Vector3()
const r = new Vector3()
const c1 = new Vector3()
const c2 = new Vector3()

// the shortest distance between segments p1-q1 and p2-q2 (see Ericson,
// Real-Time Collision Detection, 5.1.9)
function segmentDistance(p1, q1, p2, q2) {
  d1.subVectors(q1, p1)
  d2.subVectors(q2, p2)
  r.subVectors(p1, p2)
  const a = d1.dot(d1)
  const e = d2.dot(d2)
  const f = d2.dot(r)
  const c = d1.dot(r)
  const b = d1.dot(d2)
  const denominator = a * e - b * b
  let s = denominator > 1e-9 ? clamp01((b * f - c * e) / denominator) : 0
  let t = (b * s + f) / e
  if (t < 0) {
    t = 0
    s = clamp01(-c / a)
  } else if (t > 1) {
    t = 1
    s = clamp01((b - c) / a)
  }
  c1.copy(p1).addScaledVector(d1, s)
  c2.copy(p2).addScaledVector(d2, t)
  return c1.distanceTo(c2)
}

const clamp01 = (x) => Math.max(0, Math.min(1, x))
