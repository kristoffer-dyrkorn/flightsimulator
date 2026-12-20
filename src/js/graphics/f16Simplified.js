import { BufferAttribute, BufferGeometry, Matrix3, Matrix4, MeshStandardMaterial, Vector3 } from "three"

/*
 * A simplified aircraft, for drawing it at medium distances (see
 * remoteAircraft.js): the model as posed, all of it one mesh in the aircraft
 * frame, with no bones - one draw per material, not one per part - and
 * fewer triangles:
 *
 * - parts smaller than SMALL_PART across are left out - the antennas, the
 *   pitot tube, the small fittings - as is everything hidden in that pose
 *   (the gear, with it up) and the afterburner's flames
 * - the vertices are clustered: all those in the same CELL-sized cube are
 *   made one, at their average, and the triangles that shrink to a line or a
 *   point dropped. Vertices on either side of a texture seam (more than
 *   UV_CELL apart in the texture), or of a sharp edge (facing different
 *   ways), are kept apart, so the texture and the shading stay as they were
 *   - only the shape is coarser, by less than a pixel at the distances it is
 *   drawn from.
 *
 * Its materials are plain copies of the model's - the same textures, but
 * without the shader changes the full model's have (the nozzle's motion,
 * the engine's glow).
 */

const SMALL_PART = 0.15 // m, the part's bounding sphere's radius
const CELL = 0.1 // m
const UV_CELL = 1 / 32

const skin = new Matrix4()
const boneMatrix = new Matrix4()
const vertexMatrix = new Matrix4()
const normalMatrix = new Matrix3()
const p = new Vector3()
const n = new Vector3()

// whether an object is shown - it and all its parents, up to root
function shown(object, root) {
  for (let o = object; o; o = o.parent) {
    if (!o.visible) return false
    if (o === root) return true
  }
  return true
}

// a vertex's matrix to the aircraft frame, as posed - with its bones', as
// three.js skins it
function poseMatrix(mesh, i, toAircraft, out) {
  out.multiplyMatrices(toAircraft, mesh.matrixWorld)
  if (!mesh.isSkinnedMesh) return out
  const indices = mesh.geometry.attributes.skinIndex
  const weights = mesh.geometry.attributes.skinWeight
  const { bones, boneInverses } = mesh.skeleton
  skin.elements.fill(0)
  for (let k = 0; k < 4; k++) {
    const weight = weights.getComponent(i, k)
    if (weight === 0) continue
    const bone = indices.getComponent(i, k)
    boneMatrix.multiplyMatrices(bones[bone].matrixWorld, boneInverses[bone])
    for (let e = 0; e < 16; e++) skin.elements[e] += weight * boneMatrix.elements[e]
  }
  return out.multiply(mesh.bindMatrixInverse).multiply(skin).multiply(mesh.bindMatrix)
}

// a plain copy of a material - see above
function plainCopy(material) {
  return new MeshStandardMaterial({
    name: material.name,
    color: material.color,
    map: material.map ?? null,
    roughness: material.roughness ?? 1,
    roughnessMap: material.roughnessMap ?? null,
    metalness: material.metalness ?? 0,
    metalnessMap: material.metalnessMap ?? null,
    transparent: material.transparent,
    opacity: material.opacity,
    depthWrite: material.depthWrite,
    alphaTest: material.alphaTest,
    side: material.side,
  })
}

// See CELL: the triangles' vertices, clustered - the triangles as three
// vertices each, in flat arrays.
function cluster(positions, normals, uvs) {
  const ids = new Map()
  const sums = [] // per cluster: x, y, z, nx, ny, nz, u, v, count
  const index = []
  const vertexIds = new Int32Array(positions.length / 3)
  for (let i = 0; i < vertexIds.length; i++) {
    const x = positions[3 * i]
    const y = positions[3 * i + 1]
    const z = positions[3 * i + 2]
    const nx = normals[3 * i]
    const ny = normals[3 * i + 1]
    const nz = normals[3 * i + 2]
    // which way it faces: the axis it is most along, and which way along it
    const ax = Math.abs(nx)
    const ay = Math.abs(ny)
    const az = Math.abs(nz)
    const facing = ax >= ay && ax >= az ? (nx > 0 ? 0 : 1) : ay >= az ? (ny > 0 ? 2 : 3) : nz > 0 ? 4 : 5
    const key =
      `${Math.floor(x / CELL)},${Math.floor(y / CELL)},${Math.floor(z / CELL)},` +
      `${Math.floor(uvs[2 * i] / UV_CELL)},${Math.floor(uvs[2 * i + 1] / UV_CELL)},${facing}`
    let id = ids.get(key)
    if (id === undefined) {
      id = sums.length / 9
      ids.set(key, id)
      sums.push(0, 0, 0, 0, 0, 0, 0, 0, 0)
    }
    const s = 9 * id
    sums[s] += x
    sums[s + 1] += y
    sums[s + 2] += z
    sums[s + 3] += nx
    sums[s + 4] += ny
    sums[s + 5] += nz
    sums[s + 6] += uvs[2 * i]
    sums[s + 7] += uvs[2 * i + 1]
    sums[s + 8]++
    vertexIds[i] = id
  }
  for (let t = 0; t < vertexIds.length; t += 3) {
    const a = vertexIds[t]
    const b = vertexIds[t + 1]
    const c = vertexIds[t + 2]
    if (a !== b && b !== c && a !== c) index.push(a, b, c)
  }

  const count = sums.length / 9
  const outPositions = new Float32Array(3 * count)
  const outNormals = new Float32Array(3 * count)
  const outUvs = new Float32Array(2 * count)
  for (let id = 0; id < count; id++) {
    const s = 9 * id
    const k = sums[s + 8]
    outPositions.set([sums[s] / k, sums[s + 1] / k, sums[s + 2] / k], 3 * id)
    n.set(sums[s + 3], sums[s + 4], sums[s + 5]).normalize()
    outNormals.set([n.x, n.y, n.z], 3 * id)
    outUvs.set([sums[s + 6] / k, sums[s + 7] / k], 2 * id)
  }
  return { positions: outPositions, normals: outNormals, uvs: outUvs, index }
}

/**
 * The simplified aircraft of a rig, as posed with the gear at gearPosition
 * and the control surfaces centred.
 *
 * @param rig     an F16Rig, not drawn - it is posed for this
 * @param holder  the object the rig is on - the aircraft frame
 * @return        { geometry, materials, triangles: [before, after] }
 */
export function bakeSimplified(rig, holder, gearPosition) {
  rig.setControls(null)
  rig.update(gearPosition)
  holder.updateMatrixWorld(true)
  const toAircraft = new Matrix4().copy(holder.matrixWorld).invert()

  // material -> its triangles' vertices
  const parts = new Map()
  let before = 0
  rig.object.traverse((mesh) => {
    if (!mesh.isMesh || !shown(mesh, holder)) return
    const geometry = mesh.geometry
    if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    if (geometry.boundingSphere.radius * mesh.matrixWorld.getMaxScaleOnAxis() < SMALL_PART) return
    const materials = [mesh.material].flat()
    if (materials.some((m) => !m.isMeshStandardMaterial)) return

    // each vertex as posed
    const position = geometry.attributes.position
    const normal = geometry.attributes.normal
    const uv = geometry.attributes.uv
    const posed = new Float32Array(3 * position.count)
    const posedNormals = new Float32Array(3 * position.count)
    for (let i = 0; i < position.count; i++) {
      poseMatrix(mesh, i, toAircraft, vertexMatrix)
      p.fromBufferAttribute(position, i).applyMatrix4(vertexMatrix)
      posed.set([p.x, p.y, p.z], 3 * i)
      if (normal) {
        n.fromBufferAttribute(normal, i).applyNormalMatrix(normalMatrix.getNormalMatrix(vertexMatrix))
        posedNormals.set([n.x, n.y, n.z], 3 * i)
      }
    }

    const vertex = (i) => (geometry.index ? geometry.index.getX(i) : i)
    const groups = geometry.groups.length > 0 ? geometry.groups : [{ start: 0, count: geometry.index?.count ?? position.count, materialIndex: 0 }]
    for (const group of groups) {
      const material = materials[group.materialIndex ?? 0]
      if (!material?.visible) continue
      if (!parts.has(material)) parts.set(material, { positions: [], normals: [], uvs: [] })
      const part = parts.get(material)
      const end = Math.min(group.start + group.count, geometry.index?.count ?? position.count)
      for (let t = group.start; t + 2 < end; t += 3) {
        for (let k = 0; k < 3; k++) {
          const i = vertex(t + k)
          part.positions.push(posed[3 * i], posed[3 * i + 1], posed[3 * i + 2])
          part.normals.push(posedNormals[3 * i], posedNormals[3 * i + 1], posedNormals[3 * i + 2])
          part.uvs.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0)
        }
        before++
      }
    }
  })

  // the clustered parts, one after another in one geometry, a group each
  const clustered = [...parts].map(([material, part]) => ({ material, ...cluster(part.positions, part.normals, part.uvs) }))
  const vertexCount = clustered.reduce((sum, c) => sum + c.positions.length / 3, 0)
  const indexCount = clustered.reduce((sum, c) => sum + c.index.length, 0)
  const positions = new Float32Array(3 * vertexCount)
  const normals = new Float32Array(3 * vertexCount)
  const uvs = new Float32Array(2 * vertexCount)
  const index = new Uint32Array(indexCount)
  const geometry = new BufferGeometry()
  const materials = []
  let vertexOffset = 0
  let indexOffset = 0
  clustered.forEach((c, k) => {
    positions.set(c.positions, 3 * vertexOffset)
    normals.set(c.normals, 3 * vertexOffset)
    uvs.set(c.uvs, 2 * vertexOffset)
    for (let i = 0; i < c.index.length; i++) index[indexOffset + i] = c.index[i] + vertexOffset
    geometry.addGroup(indexOffset, c.index.length, k)
    materials.push(plainCopy(c.material))
    vertexOffset += c.positions.length / 3
    indexOffset += c.index.length
  })
  geometry.setAttribute("position", new BufferAttribute(positions, 3))
  geometry.setAttribute("normal", new BufferAttribute(normals, 3))
  geometry.setAttribute("uv", new BufferAttribute(uvs, 2))
  geometry.setIndex(new BufferAttribute(index, 1))
  geometry.computeBoundingSphere()
  return { geometry, materials, triangles: [before, indexCount / 3] }
}
