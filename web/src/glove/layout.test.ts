// @vitest-environment node

/// <reference types="node" />

import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

import {
  FINGER_VISUAL_COLUMNS,
  HAND_LAYOUT,
  assignSurfacePoint,
  fingerVisualColF,
} from './layout'
import { GLOVE_PARTS } from './protocol'

const MODEL_DERIVED_FINGER_CENTERS = [
  { part: 'index', x: 15.31, z: 6.45 },
  { part: 'middle', x: 16.76, z: 7.06 },
  { part: 'ring', x: 18.27, z: 6.26 },
  { part: 'little', x: 19.79, z: 4.19 },
] as const

describe('HAND_LAYOUT', () => {
  it('maps model-derived fingertip pad centers to the middle columns', () => {
    for (const center of MODEL_DERIVED_FINGER_CENTERS) {
      const assignment = assignSurfacePoint(center.x, center.z)

      expect(assignment?.part).toBe(center.part)
      expect(assignment?.colF).toBeGreaterThan(1)
      expect(assignment?.colF).toBeLessThan(2)
    }
  })

  it('resamples finger taxels into 9 vendor-style visual columns', () => {
    expect(FINGER_VISUAL_COLUMNS).toBe(9)

    const cols = Array.from({ length: FINGER_VISUAL_COLUMNS }, (_, col) => fingerVisualColF(col))

    expect(cols).toEqual([0, 0.375, 0.75, 1.125, 1.5, 1.875, 2.25, 2.625, 3])
  })

  it('keeps the middle finger visual grid balanced on the model surface', async () => {
    const colHits = await countFingerSurfaceHits('middle')

    expect(colHits[0]).toBeGreaterThan(0)
    expect(colHits[8]).toBeGreaterThan(0)
    expect(Math.abs(colHits[0] - colHits[8])).toBeLessThanOrEqual(2)
  })
})

async function countFingerSurfaceHits(part: 'middle'): Promise<number[]> {
  const loader = new GLTFLoader()
  const modelUrl = new URL('../../public/real_man_hand.glb', import.meta.url)
  const bytes = await readFile(modelUrl)
  const gltf = await new Promise<THREE.Group>((resolve, reject) => {
    loader.parse(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      '',
      (result) => resolve(result.scene),
      reject,
    )
  })
  let srcMesh: THREE.Mesh | undefined
  gltf.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !srcMesh) srcMesh = obj
  })
  if (!srcMesh) throw new Error('real_man_hand.glb has no mesh')

  const sourceMesh: THREE.Mesh = srcMesh
  const rightMesh = new THREE.Mesh(sourceMesh.geometry, new THREE.MeshBasicMaterial())
  rightMesh.updateMatrixWorld(true)
  const bbox = new THREE.Box3().setFromObject(rightMesh)
  const raycaster = new THREE.Raycaster()
  const rayUp = new THREE.Vector3(0, 1, 0)
  const patch = HAND_LAYOUT.find((p) => p.part === part)!
  const spec = GLOVE_PARTS.find((p) => p.key === part)!
  const [tx, tz] = patch.tip
  const [bx, bz] = patch.base
  const len = Math.hypot(bx - tx, bz - tz)
  const ux = (bx - tx) / len
  const uz = (bz - tz) / len
  const px = -uz
  const pz = ux
  const halfReach = patch.width / 2 + patch.sideMargin
  const colHits = Array.from({ length: FINGER_VISUAL_COLUMNS }, () => 0)

  for (let u = -patch.tipExtend; u <= len + patch.baseExtend; u += 0.14) {
    for (let col = 0; col < FINGER_VISUAL_COLUMNS; col++) {
      const colF = fingerVisualColF(col)
      const colT = colF / (spec.cols - 1)
      const s = (colT * 2 - 1) * halfReach
      const x = tx + ux * u + px * s
      const z = tz + uz * u + pz * s
      const assignment = assignSurfacePoint(x, z)
      if (!assignment || assignment.part !== part) continue
      raycaster.set(new THREE.Vector3(x, bbox.min.y - 5, z), rayUp)
      if (raycaster.intersectObject(rightMesh, false)[0]) colHits[col]++
    }
  }

  return colHits
}
