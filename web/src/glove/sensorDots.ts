import * as THREE from 'three'

import {
  FINGER_VISUAL_COLUMNS,
  HAND_LAYOUT,
  assignSurfacePoint,
  fingerVisualColF,
} from './layout'
import { GLOVE_PARTS } from './protocol'
import type { GlovePartKey } from './protocol'

// Sampling of the visual sensor dots on the right-hand model surface.
// Pure geometry: each dot carries fractional matrix coordinates (rowF, colF);
// per-hand taxel bindings are derived later (see binding.ts), so the same
// dot cloud serves both hands (the left hand mirrors positions and columns).
//
// The glove measures fingertip pads and the palm, so dots are projected onto
// the palmar surface (-Y side) instead of the back of the hand.

export const GRID_STEP = 0.14
const FINGER_GRID_STEP = 0.14
const SURFACE_LIFT = 0.012
const MIN_SURFACE_ALIGNMENT = 0.18
const FINGER_TIP_CAP_ROWS = 4

interface DigitRenderProfile {
  phiMax: number
  basePhiMax: number
  tipPhiMax: number
  /** wrap angle covered by the physical taxel columns (col 0..cols-1) */
  sensorPhiMax: number
  baseInset: number
  baseTaperStart: number
  tipRings: number[]
  tipAlongMax: number
}

const THUMB_RENDER_PROFILE: DigitRenderProfile = {
  phiMax: (96 * Math.PI) / 180,
  basePhiMax: (68 * Math.PI) / 180,
  tipPhiMax: (96 * Math.PI) / 180,
  // The flexible taxel sheet hugs the thumb pad; ±60° matches its footprint
  // better than a full half-wrap. Dots beyond it clamp to the edge columns.
  sensorPhiMax: (60 * Math.PI) / 180,
  baseInset: 0.18,
  baseTaperStart: 0.72,
  tipRings: [25, 50, 75],
  // fixed extent (not tied to GRID_STEP) so densifying the lattice
  // does not shrink the thumb-tip cap
  tipAlongMax: 0.26,
}

export interface SensorDot {
  x: number
  y: number
  z: number
  part: GlovePartKey
  rowF: number
  colF: number
}

/**
 * Samples the visual dot cloud on the (right-hand) mesh: a regular lattice
 * on the palm, parallel heightfield columns on the fingers, and a
 * cylindrical wrap with a spherical cap on the thumb.
 */
export function buildSensorDots(mesh: THREE.Mesh, bbox: THREE.Box3): SensorDot[] {
  const dots: SensorDot[] = []
  const raycaster = new THREE.Raycaster()
  const rayUp = new THREE.Vector3(0, 1, 0)
  const normalMatrix = new THREE.Matrix3()
  const normal = new THREE.Vector3()
  const hitDirection = new THREE.Vector3()

  const hitFacesDirection = (hit: THREE.Intersection, dx: number, dy: number, dz: number) => {
    if (!hit.face) return true
    normalMatrix.getNormalMatrix(hit.object.matrixWorld)
    normal.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize()
    hitDirection.set(dx, dy, dz).normalize()
    return normal.dot(hitDirection) > MIN_SURFACE_ALIGNMENT
  }

  // --- palm: regular XZ lattice snapped onto the surface ---
  const palmPatch = HAND_LAYOUT.find((p) => p.part === 'palm')!
  {
    const [tx, tz] = palmPatch.tip
    const [bx, bz] = palmPatch.base
    const len = Math.hypot(bx - tx, bz - tz)
    const ux = (bx - tx) / len
    const uz = (bz - tz) / len
    const halfReach = palmPatch.width / 2 + palmPatch.sideMargin
    for (let u = -palmPatch.tipExtend; u <= len + palmPatch.baseExtend; u += GRID_STEP) {
      for (let s = -halfReach; s <= halfReach; s += GRID_STEP) {
        const x = tx + ux * u + -uz * s
        const z = tz + uz * u + ux * s
        const a = assignSurfacePoint(x, z)
        if (!a || a.part !== 'palm') continue
        raycaster.set(new THREE.Vector3(x, bbox.min.y - 5, z), rayUp)
        const hit = raycaster.intersectObject(mesh, false)[0]
        if (!hit) continue
        dots.push({ x, y: hit.point.y - SURFACE_LIFT, z, part: 'palm', rowF: a.rowF, colF: a.colF })
      }
    }
  }

  // --- fingers: parallel heightfield columns; the model silhouette defines
  // the fingertip curvature ---
  for (const patch of HAND_LAYOUT) {
    if (patch.part === 'palm' || patch.part === 'thumb') continue
    const spec = GLOVE_PARTS.find((p) => p.key === patch.part)!
    const [tx, tz] = patch.tip
    const [bx, bz] = patch.base
    const len = Math.hypot(bx - tx, bz - tz)
    const ux = (bx - tx) / len
    const uz = (bz - tz) / len
    const px = -uz
    const pz = ux
    const halfReach = patch.width / 2 + patch.sideMargin
    const capStep = patch.tipExtend / FINGER_TIP_CAP_ROWS
    for (let u = -patch.tipExtend; u < 0; u += capStep) {
      const capT = Math.min(1, Math.max(0, (u + patch.tipExtend) / patch.tipExtend))
      const capHalfReach = halfReach * Math.sin((capT * Math.PI) / 2)
      const capColumns = Math.max(3, Math.round(FINGER_VISUAL_COLUMNS * capHalfReach / halfReach))
      for (let c = 0; c < capColumns; c++) {
        const t = capColumns === 1 ? 0.5 : c / (capColumns - 1)
        const s = (t * 2 - 1) * capHalfReach
        const x = tx + ux * u + px * s
        const z = tz + uz * u + pz * s
        const a = assignSurfacePoint(x, z)
        if (!a || a.part !== patch.part) continue
        raycaster.set(new THREE.Vector3(x, bbox.min.y - 5, z), rayUp)
        const hit = raycaster.intersectObject(mesh, false)[0]
        if (!hit) continue
        dots.push({ x, y: hit.point.y - SURFACE_LIFT, z, part: patch.part, rowF: a.rowF, colF: a.colF })
      }
    }
    for (let u = 0; u <= len + patch.baseExtend; u += FINGER_GRID_STEP) {
      for (let c = 0; c < FINGER_VISUAL_COLUMNS; c++) {
        // Visual columns span the full silhouette (width + sideMargin) for a
        // dense look, but the physical columns only span `width`: bind via
        // assignSurfacePoint so flank dots clamp to the edge columns instead
        // of stretching the matrix across the margins.
        const visT = fingerVisualColF(c) / (spec.cols - 1)
        const s = (visT * 2 - 1) * halfReach
        const x = tx + ux * u + px * s
        const z = tz + uz * u + pz * s
        const a = assignSurfacePoint(x, z)
        if (!a || a.part !== patch.part) continue
        raycaster.set(new THREE.Vector3(x, bbox.min.y - 5, z), rayUp)
        const hit = raycaster.intersectObject(mesh, false)[0]
        if (!hit) continue
        dots.push({ x, y: hit.point.y - SURFACE_LIFT, z, part: patch.part, rowF: a.rowF, colF: a.colF })
      }
    }
  }

  // --- thumb: cylindrical wrap + spherical fingertip cap ---
  {
    const patch = HAND_LAYOUT.find((p) => p.part === 'thumb')!
    const spec = GLOVE_PARTS.find((p) => p.key === 'thumb')!
    const [tx, tz] = patch.tip
    const [bx, bz] = patch.base
    const len = Math.hypot(bx - tx, bz - tz)
    const ux = (bx - tx) / len
    const uz = (bz - tz) / len
    const px = -uz
    const pz = ux
    const r = patch.width / 2 + 0.12
    const profile = THUMB_RENDER_PROFILE
    const phiStep = GRID_STEP / r

    const castInward = (
      cx: number, cy: number, cz: number,
      dx: number, dy: number, dz: number,
    ): THREE.Vector3 | null => {
      raycaster.set(
        new THREE.Vector3(cx + dx * r * 2.5, cy + dy * r * 2.5, cz + dz * r * 2.5),
        new THREE.Vector3(-dx, -dy, -dz),
      )
      const hit = raycaster.intersectObject(mesh, false)[0]
      if (!hit) return null
      if (!hitFacesDirection(hit, dx, dy, dz)) return null
      const ox = hit.point.x - cx
      const oy = hit.point.y - cy
      const oz = hit.point.z - cz
      if (ox * ox + oy * oy + oz * oz > (r * 1.7) ** 2) return null
      return hit.point
    }
    const colFromPhi = (phi: number) =>
      Math.min(Math.max((phi / profile.sensorPhiMax + 1) / 2, 0), 1) * (spec.cols - 1)

    let tipCy: number | null = null
    const sensorLen = Math.max(GRID_STEP, len - profile.baseInset)
    for (let u = 0; u <= sensorLen; u += GRID_STEP) {
      const ax = tx + ux * u
      const az = tz + uz * u
      raycaster.set(new THREE.Vector3(ax, bbox.min.y - 5, az), rayUp)
      const under = raycaster.intersectObject(mesh, false)[0]
      if (!under) continue
      const cy = under.point.y + r
      if (tipCy === null) tipCy = cy
      const rowT = u / sensorLen
      const rowF = rowT * (spec.rows - 1)
      const taper = Math.min(
        Math.max((rowT - profile.baseTaperStart) / (1 - profile.baseTaperStart), 0),
        1,
      )
      const currentPhiMax = profile.phiMax + (profile.basePhiMax - profile.phiMax) * taper
      for (let phi = -currentPhiMax; phi <= currentPhiMax; phi += phiStep) {
        const dx = px * Math.sin(phi)
        const dy = -Math.cos(phi) // phi=0 faces the palm (-Y)
        const dz = pz * Math.sin(phi)
        const hit = castInward(ax, cy, az, dx, dy, dz)
        if (!hit) continue
        dots.push({
          x: hit.x + dx * SURFACE_LIFT,
          y: hit.y + dy * SURFACE_LIFT,
          z: hit.z + dz * SURFACE_LIFT,
          part: 'thumb',
          rowF,
          colF: colFromPhi(phi),
        })
      }
    }

    if (tipCy !== null) {
      const fx = -ux
      const fz = -uz
      for (const thetaDeg of profile.tipRings) {
        const theta = (thetaDeg * Math.PI) / 180
        const ringScale = Math.cos(theta)
        const steps = Math.max(3, Math.round((2 * profile.tipPhiMax * r * ringScale) / GRID_STEP))
        for (let i = 0; i <= steps; i++) {
          const phi = -profile.tipPhiMax + (2 * profile.tipPhiMax * i) / steps
          const dx = fx * Math.sin(theta) + px * Math.sin(phi) * ringScale
          const dy = -Math.cos(phi) * ringScale
          const dz = fz * Math.sin(theta) + pz * Math.sin(phi) * ringScale
          const hit = castInward(tx, tipCy, tz, dx, dy, dz)
          if (!hit) continue
          const tipAlong = (hit.x - tx) * ux + (hit.z - tz) * uz
          if (tipAlong > profile.tipAlongMax) continue
          dots.push({
            x: hit.x + dx * SURFACE_LIFT,
            y: hit.y + dy * SURFACE_LIFT,
            z: hit.z + dz * SURFACE_LIFT,
            part: 'thumb',
            rowF: 0,
            colF: colFromPhi(phi),
          })
        }
      }
      const pole = castInward(tx, tipCy, tz, fx, 0, fz)
      if (pole) {
        const tipAlong = (pole.x - tx) * ux + (pole.z - tz) * uz
        if (tipAlong <= profile.tipAlongMax) {
          dots.push({
            x: pole.x + fx * SURFACE_LIFT,
            y: pole.y,
            z: pole.z + fz * SURFACE_LIFT,
            part: 'thumb',
            rowF: 0,
            colF: (spec.cols - 1) / 2,
          })
        }
      }
    }
  }

  return dots
}
