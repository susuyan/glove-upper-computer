// @vitest-environment node

/// <reference types="node" />

import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

import { HAND_LAYOUT, assignSurfacePoint } from './layout'
import { GLOVE_PARTS } from './protocol'
import { buildSensorDots } from './sensorDots'

const SURFACE_LIFT = 0.012

describe('buildSensorDots', () => {
  it('projects fingertip and palm taxels onto the palmar surface', async () => {
    const mesh = await loadHandMesh()
    const bbox = new THREE.Box3().setFromObject(mesh)
    const raycaster = new THREE.Raycaster()
    const rayUp = new THREE.Vector3(0, 1, 0)

    const dots = buildSensorDots(mesh, bbox)
    const palmarDots = dots.filter((dot) => dot.part === 'palm' || dot.part === 'index')

    expect(palmarDots.length).toBeGreaterThan(20)
    for (const dot of palmarDots) {
      raycaster.set(new THREE.Vector3(dot.x, bbox.min.y - 5, dot.z), rayUp)
      const hit = raycaster.intersectObject(mesh, false)[0]

      expect(hit).toBeDefined()
      expect(dot.y).toBeCloseTo(hit.point.y - SURFACE_LIFT, 5)
    }
  })

  it('binds finger dots with the same clamp semantics as assignSurfacePoint', async () => {
    const mesh = await loadHandMesh()
    const bbox = new THREE.Box3().setFromObject(mesh)

    const dots = buildSensorDots(mesh, bbox)
    const fingerDots = dots.filter(
      (dot) => dot.part !== 'palm' && dot.part !== 'thumb',
    )

    expect(fingerDots.length).toBeGreaterThan(50)
    for (const dot of fingerDots) {
      const a = assignSurfacePoint(dot.x, dot.z)
      expect(a?.part).toBe(dot.part)
      expect(dot.colF).toBeCloseTo(a!.colF, 6)
      expect(dot.rowF).toBeCloseTo(a!.rowF, 6)
    }
  })

  it('clamps flank finger dots to the edge physical columns', async () => {
    const mesh = await loadHandMesh()
    const bbox = new THREE.Box3().setFromObject(mesh)

    const dots = buildSensorDots(mesh, bbox)
    const spec = GLOVE_PARTS.find((p) => p.key === 'middle')!
    const middleCols = dots.filter((d) => d.part === 'middle').map((d) => d.colF)

    // physical columns stay inside [0, cols-1] and both edges are reached
    expect(Math.min(...middleCols)).toBe(0)
    expect(Math.max(...middleCols)).toBe(spec.cols - 1)
    // interior visual columns compress toward the physical span instead of
    // spreading uniformly across width + margins (the old uniform grid had
    // no colF strictly between 0 and 0.375)
    expect(middleCols.some((c) => c > 0 && c < 0.375)).toBe(true)
  })

  it('rounds the ordinary fingertips instead of ending them as flat rectangular rows', async () => {
    const mesh = await loadHandMesh()
    const bbox = new THREE.Box3().setFromObject(mesh)
    const dots = buildSensorDots(mesh, bbox)

    for (const part of ['index', 'middle', 'ring', 'little'] as const) {
      const patch = HAND_LAYOUT.find((p) => p.part === part)!
      const projected = dots
        .filter((dot) => dot.part === part)
        .map((dot) => fingerProjection(dot.x, dot.z, patch))
      const capRows = bucketByAlong(projected.filter((point) => point.along < 0), 0.04)
        .filter((row) => row.length >= 3)
        .sort((a, b) => average(a.map((point) => point.along)) - average(b.map((point) => point.along)))
      const bodyRows = bucketByAlong(projected.filter((point) => point.along >= 0.28), 0.12)
        .filter((row) => row.length >= 6)

      expect(capRows.length, part).toBeGreaterThan(1)
      const tipSpan = sideSpan(capRows[0])
      const bodySpan = Math.max(...bodyRows.map(sideSpan))
      expect(tipSpan, part).toBeLessThan(bodySpan * 0.72)
    }
  })
})

function fingerProjection(x: number, z: number, patch: { tip: [number, number]; base: [number, number] }) {
  const [tx, tz] = patch.tip
  const [bx, bz] = patch.base
  const len = Math.hypot(bx - tx, bz - tz)
  const ux = (bx - tx) / len
  const uz = (bz - tz) / len
  const dx = x - tx
  const dz = z - tz
  return {
    along: dx * ux + dz * uz,
    side: dx * -uz + dz * ux,
  }
}

function bucketByAlong<T extends { along: number }>(points: readonly T[], step: number): T[][] {
  const buckets = new Map<number, T[]>()
  for (const point of points) {
    const key = Math.round(point.along / step)
    buckets.set(key, [...(buckets.get(key) ?? []), point])
  }
  return [...buckets.values()]
}

function sideSpan(points: readonly { side: number }[]): number {
  const sides = points.map((point) => point.side)
  return Math.max(...sides) - Math.min(...sides)
}

function average(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

async function loadHandMesh(): Promise<THREE.Mesh> {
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
  return new THREE.Mesh(srcMesh.geometry, new THREE.MeshBasicMaterial())
}
