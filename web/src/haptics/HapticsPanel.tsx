import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

import { computeDotBinding, mirrorsColumns, sampleBinding } from '../glove/binding'
import type { DotBinding } from '../glove/binding'
import { calibrationKey, defaultCalibration, orientationForHandPart } from '../glove/calibration'
import type { HandCalibration } from '../glove/calibration'
import { HEAT_LUT, pressureToHeatValue } from '../glove/colormap'
import { HANDS } from '../glove/live'
import type { GloveLive, Hand } from '../glove/live'
import { combineWithOverlay } from '../glove/overlay'
import { GLOVE_PARTS } from '../glove/protocol'
import type { GlovePartKey } from '../glove/protocol'
import { buildSensorDots } from '../glove/sensorDots'
import type { SensorDot } from '../glove/sensorDots'
import { hapticsDisplayFrame, mirrorsDisplayGeometry } from './hapticsDisplay'
import { dominantTaxel, formatTaxelLabel, sameTaxel } from './hapticsInspect'
import type { TaxelInspect } from './hapticsInspect'
import { SENSOR_RADIUS } from './hapticsPointCloud'

const HAND_MODEL_URL = '/real_man_hand.glb'
// half-distance between the two hands (model-local units)
const HAND_OFFSET = 6.4
// Resting topology and tactile dots share one visible violet base so the
// whole hand reads as a continuous point lattice.
const TACTILE_IDLE_COLOR: [number, number, number] = [88 / 255, 82 / 255, 190 / 255]
const TACTILE_IDLE_HEX = 0x5852be
const HAND_SCAFFOLD_COLOR = TACTILE_IDLE_HEX
const HAND_SCAFFOLD_NODE_COLOR: [number, number, number] = TACTILE_IDLE_COLOR
const HAND_SCAFFOLD_NODE_RADIUS = SENSOR_RADIUS
const TACTILE_GRID_COLOR = TACTILE_IDLE_HEX
const HEAT_PATCH_RADIUS = SENSOR_RADIUS * 4.8
const HEAT_PATCH_MIN = 34
const HEAT_PATCH_MAX_SCALE = 1.45
// picking radius in screen pixels and the hovered-dot scale factor
const PICK_RADIUS_PX = 10
const HOVER_SCALE = 1
// dots dominated by an injected taxel grow so the calibration target is
// visible; kept small so neighboring enlarged dots do not overlap
const INJECT_SCALE = 1
const CAMERA_POSE_STORAGE_KEY = 'glove-upper-computer.haptics-camera-pose.v1'

const DEFAULT_CALIBRATION = defaultCalibration()
const SPEC_BY_KEY = new Map(GLOVE_PARTS.map((p) => [p.key, p]))

type VectorTuple = [number, number, number]

interface HapticsCameraPose {
  position: VectorTuple
  target: VectorTuple
  zoom: number
}

function poseStorageKey(visibleHandsKey: string) {
  return `${CAMERA_POSE_STORAGE_KEY}:${visibleHandsKey}`
}

function finiteTuple(value: unknown): VectorTuple | null {
  if (!Array.isArray(value) || value.length !== 3) return null
  const tuple = value.map(Number)
  return tuple.every(Number.isFinite) ? (tuple as VectorTuple) : null
}

function loadCameraPose(visibleHandsKey: string): HapticsCameraPose | null {
  try {
    const raw = window.localStorage.getItem(poseStorageKey(visibleHandsKey))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<HapticsCameraPose>
    const position = finiteTuple(parsed.position)
    const target = finiteTuple(parsed.target)
    const zoom = Number(parsed.zoom)
    if (!position || !target || !Number.isFinite(zoom) || zoom <= 0) return null
    return { position, target, zoom }
  } catch {
    return null
  }
}

function vectorTuple(vector: THREE.Vector3): VectorTuple {
  return [vector.x, vector.y, vector.z].map((value) => Number(value.toFixed(4))) as VectorTuple
}

function saveCameraPose(
  visibleHandsKey: string,
  camera: THREE.OrthographicCamera,
  controls: OrbitControls,
) {
  try {
    const pose: HapticsCameraPose = {
      position: vectorTuple(camera.position),
      target: vectorTuple(controls.target),
      zoom: Number(camera.zoom.toFixed(4)),
    }
    window.localStorage.setItem(poseStorageKey(visibleHandsKey), JSON.stringify(pose))
  } catch {
    // Ignore storage failures; the live preview should keep rendering.
  }
}

function clearCameraPose(visibleHandsKey: string) {
  try {
    window.localStorage.removeItem(poseStorageKey(visibleHandsKey))
  } catch {
    // Ignore storage failures; reset still works for the current view.
  }
}

function applyCameraPose(
  pose: HapticsCameraPose,
  camera: THREE.OrthographicCamera,
  controls: OrbitControls,
) {
  camera.position.set(...pose.position)
  camera.zoom = pose.zoom
  controls.target.set(...pose.target)
  camera.lookAt(controls.target)
  camera.updateProjectionMatrix()
  controls.update()
}

interface Props {
  lives: Record<Hand, GloveLive>
  /** Display gain applied to raw taxel values before the color ramp. */
  gain?: number
  /** Hands currently rendered; pass one hand while tuning physical mapping. */
  visibleHands?: readonly Hand[]
  /** Orientation calibration; falls back to the built-in defaults. */
  calibration?: HandCalibration
  /** Calibration injections, combined into the ramp via max(). */
  overlays?: Record<Hand, GloveLive>
  /** Reports the physical taxel under the cursor, null when none. */
  onInspect?: (taxel: TaxelInspect | null) => void
}

export function HapticsPanel({
  lives,
  gain = 1,
  visibleHands = HANDS,
  calibration,
  overlays,
  onInspect,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const livesRef = useRef(lives)
  livesRef.current = lives
  const gainRef = useRef(gain)
  gainRef.current = gain
  const calibrationRef = useRef(calibration)
  calibrationRef.current = calibration
  const overlaysRef = useRef(overlays)
  overlaysRef.current = overlays
  const onInspectRef = useRef(onInspect)
  onInspectRef.current = onInspect
  const visibleHandsKey = visibleHands.join('|')
  const [rendererError, setRendererError] = useState<string | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch (error) {
      setRendererError(error instanceof Error ? error.message : '3D renderer unavailable')
      return undefined
    }

    setRendererError(null)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 0.92
    container.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const visibleHandSet = new Set(visibleHandsKey.split('|') as Hand[])
    const renderedHands = HANDS.filter((hand) => visibleHandSet.has(hand))
    const showSingleHand = renderedHands.length === 1
    const frame = hapticsDisplayFrame(renderedHands.length)
    const activeCalibration = () => calibrationRef.current ?? DEFAULT_CALIBRATION

    // Presentation palmar view: palms face the viewer with a slight top tilt.
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 300)
    camera.up.set(0, 0, 1)
    camera.position.set(...frame.cameraPosition)
    camera.lookAt(...frame.target)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.target.set(...frame.target)
    controls.saveState()
    const savedPose = loadCameraPose(visibleHandsKey)
    if (savedPose) applyCameraPose(savedPose, camera, controls)

    // no lights: every rendered material is a MeshBasicMaterial
    const group = new THREE.Group()
    scene.add(group)

    const sensorsByHand: Partial<Record<Hand, THREE.InstancedMesh>> = {}
    const heatPatchesByHand: Partial<Record<Hand, THREE.InstancedMesh>> = {}
    const bindingsByHand: Partial<Record<Hand, DotBinding[]>> = {}
    // world-space dot centers per hand, for cursor picking
    const worldPositionsByHand: Partial<Record<Hand, Float32Array>> = {}
    const innerOffsetByHand: Partial<Record<Hand, THREE.Vector3>> = {}
    // post-gain heat per dot; dot scale composes pressure with hover/injection
    const sensorHeatByHand: Partial<Record<Hand, Float32Array>> = {}
    const lastRevision: Record<Hand, number> = { right: -1, left: -1 }
    const lastOverlayRevision: Record<Hand, number> = { right: -1, left: -1 }
    let lastGain = gainRef.current
    let lastCalibrationKey = calibrationKey(activeCalibration())
    let rebuildBindings: (() => void) | null = null
    let disposed = false
    const disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = []
    const debugWindow = window as unknown as Record<string, unknown>
    let debugHandle: Record<string, unknown> | null = null

    const loader = new GLTFLoader()
    loader.load(HAND_MODEL_URL, (gltf) => {
      if (disposed) {
        disposeObject3DResources(gltf.scene)
        return
      }
      let srcMesh: THREE.Mesh | null = null
      gltf.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) srcMesh = obj
      })
      if (!srcMesh) {
        disposeObject3DResources(gltf.scene)
        return
      }
      const sourceGeo = (srcMesh as THREE.Mesh).geometry as THREE.BufferGeometry
      disposeObject3DResources(gltf.scene, new Set([sourceGeo]))
      const samplingMaterial = new THREE.MeshBasicMaterial()

      // The asset's palmar view is the left hand. Sample once on the source
      // geometry; the right hand mirrors only display geometry and dot X.
      const sourceMesh = new THREE.Mesh(sourceGeo, samplingMaterial)
      sourceMesh.updateMatrixWorld(true)
      const bbox = new THREE.Box3().setFromObject(sourceMesh)
      const dots = buildSensorDots(sourceMesh, bbox)
      const anchoredDots = snapSensorDotsToTopologyEdges(dots, sourceGeo)

      const center = bbox.getCenter(new THREE.Vector3())
      const dotGeo = new THREE.SphereGeometry(SENSOR_RADIUS, 14, 10)
      const scaffoldNodeGeo = new THREE.SphereGeometry(HAND_SCAFFOLD_NODE_RADIUS, 8, 6)
      const heatPatchGeo = new THREE.SphereGeometry(HEAT_PATCH_RADIUS, 18, 12)
      const handScaffoldGeo = new THREE.WireframeGeometry(sourceGeo)
      const scaffoldNodes = buildTopologyNodeDots(sourceGeo)
      const tactileGridGeo = buildTactileGuideGeometry(anchoredDots)
      const dotMat = new THREE.MeshBasicMaterial({
        toneMapped: false,
        transparent: true,
        opacity: 0.88,
        depthTest: true,
        depthWrite: false,
      })
      const scaffoldNodeMat = new THREE.MeshBasicMaterial({
        toneMapped: false,
        transparent: true,
        opacity: 0.88,
        depthTest: true,
        depthWrite: false,
      })
      const handScaffoldMat = new THREE.LineBasicMaterial({
        color: HAND_SCAFFOLD_COLOR,
        transparent: true,
        opacity: 0,
        depthTest: true,
        depthWrite: false,
      })
      const tactileGridMat = new THREE.LineBasicMaterial({
        color: TACTILE_GRID_COLOR,
        transparent: true,
        opacity: 0,
        depthTest: true,
        depthWrite: false,
      })
      const heatPatchMat = new THREE.MeshBasicMaterial({
        toneMapped: false,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
      // no visible hand shell: the lattice floats on the dark background
      // like the vendor tool; this depth-only mesh still occludes dots on
      // the far side of the hand
      const depthMat = new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthTest: true,
        depthWrite: true,
        side: THREE.DoubleSide,
      })
      disposables.push(
        sourceGeo,
        samplingMaterial,
        dotGeo,
        scaffoldNodeGeo,
        heatPatchGeo,
        handScaffoldGeo,
        tactileGridGeo,
        dotMat,
        scaffoldNodeMat,
        handScaffoldMat,
        tactileGridMat,
        heatPatchMat,
        depthMat,
      )
      const baseColor = new THREE.Color().setRGB(...TACTILE_IDLE_COLOR, THREE.SRGBColorSpace)
      const scaffoldNodeColor = new THREE.Color().setRGB(...HAND_SCAFFOLD_NODE_COLOR, THREE.SRGBColorSpace)
      const m = new THREE.Matrix4()

      const buildHand = (hand: Hand) => {
        const mirrorDisplay = mirrorsDisplayGeometry(hand)
        const handScaffold = new THREE.LineSegments(handScaffoldGeo, handScaffoldMat)
        const scaffoldNodeMesh = new THREE.InstancedMesh(scaffoldNodeGeo, scaffoldNodeMat, scaffoldNodes.length)
        const tactileGrid = new THREE.LineSegments(tactileGridGeo, tactileGridMat)
        const sensors = new THREE.InstancedMesh(dotGeo, dotMat, dots.length)
        const heatPatches = new THREE.InstancedMesh(heatPatchGeo, heatPatchMat, dots.length)
        const depthMesh = new THREE.Mesh(sourceGeo, depthMat)
        depthMesh.scale.x = mirrorDisplay ? -1 : 1
        handScaffold.scale.x = mirrorDisplay ? -1 : 1
        tactileGrid.scale.x = mirrorDisplay ? -1 : 1
        depthMesh.renderOrder = -1
        handScaffold.renderOrder = 0
        scaffoldNodeMesh.renderOrder = 1
        tactileGrid.renderOrder = 2
        heatPatches.renderOrder = 3
        sensors.renderOrder = 4
        for (let i = 0; i < scaffoldNodes.length; i++) {
          const d = scaffoldNodes[i]
          m.makeTranslation(mirrorDisplay ? -d.x : d.x, d.y, d.z)
          scaffoldNodeMesh.setMatrixAt(i, m)
          scaffoldNodeMesh.setColorAt(i, scaffoldNodeColor)
        }
        scaffoldNodeMesh.instanceMatrix.needsUpdate = true
        if (scaffoldNodeMesh.instanceColor) scaffoldNodeMesh.instanceColor.needsUpdate = true
        for (let i = 0; i < anchoredDots.length; i++) {
          const d = anchoredDots[i]
          m.makeTranslation(mirrorDisplay ? -d.x : d.x, d.y, d.z)
          sensors.setMatrixAt(i, m)
          sensors.setColorAt(i, baseColor)
          m.makeScale(0.001, 0.001, 0.001)
          heatPatches.setMatrixAt(i, m)
          heatPatches.setColorAt(i, baseColor)
        }
        sensors.instanceMatrix.needsUpdate = true
        if (sensors.instanceColor) sensors.instanceColor.needsUpdate = true
        heatPatches.instanceMatrix.needsUpdate = true
        if (heatPatches.instanceColor) heatPatches.instanceColor.needsUpdate = true

        const inner = new THREE.Group()
        inner.add(depthMesh)
        inner.add(handScaffold)
        inner.add(scaffoldNodeMesh)
        inner.add(tactileGrid)
        inner.add(heatPatches)
        inner.add(sensors)
        // Center each hand; when both are visible, spread them apart.
        inner.position.set(
          (mirrorDisplay ? center.x : -center.x) +
            (showSingleHand ? 0 : mirrorDisplay ? HAND_OFFSET : -HAND_OFFSET),
          -center.y,
          -center.z + frame.zOffset,
        )
        group.add(inner)
        sensorsByHand[hand] = sensors
        heatPatchesByHand[hand] = heatPatches
        sensorHeatByHand[hand] = new Float32Array(dots.length)
        innerOffsetByHand[hand] = inner.position.clone()
        const world = new Float32Array(anchoredDots.length * 3)
        for (let i = 0; i < anchoredDots.length; i++) {
          const d = anchoredDots[i]
          world[i * 3] = (mirrorDisplay ? -d.x : d.x) + inner.position.x
          world[i * 3 + 1] = d.y + inner.position.y
          world[i * 3 + 2] = d.z + inner.position.z
        }
        worldPositionsByHand[hand] = world
      }
      for (const hand of renderedHands) buildHand(hand)

      rebuildBindings = () => {
        const calib = activeCalibration()
        for (const hand of renderedHands) {
          const mirrorCols = mirrorsColumns(hand, calib.leftColMirror)
          bindingsByHand[hand] = dots.map((d) =>
            computeDotBinding(d.part, d.rowF, d.colF, mirrorCols, orientationForHandPart(calib, hand, d.part)),
          )
        }
      }
      lastCalibrationKey = calibrationKey(activeCalibration())
      rebuildBindings()

      // debug handle for tuning the sensor layout from the console
      debugHandle = {
        scene, camera, controls, group, sensorsByHand, bbox, THREE,
        dotsPerHand: dots.length,
        poseStorageKey: poseStorageKey(visibleHandsKey),
      }
      debugWindow.__haptics = debugHandle
      console.info(`[haptics] ${dots.length} tactile dots per hand`)
    })

    const resize = () => {
      const w = container.clientWidth
      const h = container.clientHeight
      if (w === 0 || h === 0) return
      renderer.setSize(w, h)
      const aspect = w / h
      const verticalSpan = frame.verticalSpan
      const horizontalSpan = verticalSpan * aspect
      camera.left = -horizontalSpan / 2
      camera.right = horizontalSpan / 2
      camera.top = verticalSpan / 2
      camera.bottom = -verticalSpan / 2
      camera.updateProjectionMatrix()
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(container)

    // scratch buffers holding max(live, injection overlay) per part
    const combinedParts = Object.fromEntries(
      GLOVE_PARTS.map((p) => [p.key, new Uint8Array(p.rows * p.cols)]),
    ) as Record<GlovePartKey, Uint8Array>

    // hover/injection emphasis state lives above updateColors because a
    // pressure update rewrites every dot matrix and must preserve it
    let hovered: { hand: Hand; index: number } | null = null
    // dots currently enlarged because their dominant taxel is injected
    const injectionMarks: Record<Hand, Set<number>> = { right: new Set(), left: new Set() }

    const dotColor = new THREE.Color()
    const sensorBaseColor = new THREE.Color().setRGB(...TACTILE_IDLE_COLOR, THREE.SRGBColorSpace)
    const dotPosition = new THREE.Vector3()
    const dotScale = new THREE.Vector3()
    const patchScale = new THREE.Vector3()
    const dotQuat = new THREE.Quaternion()
    const dotMatrix = new THREE.Matrix4()
    const updateColors = (hand: Hand, force: boolean) => {
      const sensors = sensorsByHand[hand]
      const heatPatches = heatPatchesByHand[hand]
      const bindings = bindingsByHand[hand]
      const world = worldPositionsByHand[hand]
      const offset = innerOffsetByHand[hand]
      const sensorHeat = sensorHeatByHand[hand]
      const live = livesRef.current[hand]
      if (!sensors || !heatPatches || !bindings || !world || !offset || !sensorHeat) return
      const overlay = overlaysRef.current?.[hand]
      const overlayRevision = overlay?.revision ?? 0
      const overlayChanged = overlayRevision !== lastOverlayRevision[hand]
      if (!force && live.revision === lastRevision[hand] && !overlayChanged) {
        return
      }
      lastRevision[hand] = live.revision
      lastOverlayRevision[hand] = overlayRevision
      if (force || overlayChanged) updateInjectionMarks(hand)
      let values: Record<GlovePartKey, Uint8Array> = live.parts
      if (overlay) {
        for (const p of GLOVE_PARTS) {
          combineWithOverlay(live.parts[p.key], overlay.parts[p.key], combinedParts[p.key])
        }
        values = combinedParts
      }
      const g = gainRef.current
      // Each dot samples its taxel neighborhood bilinearly and walks the
      // single continuous ramp (resting violet up to hot yellow), while
      // pressure also grows the dot slightly.
      for (let i = 0; i < bindings.length; i++) {
        const b = bindings[i]
        const v = pressureToHeatValue(sampleBinding(values[b.part], b), g)
        const j = (Math.min(255, v) | 0) * 3
        sensorHeat[i] = v
        sensors.setColorAt(i, sensorBaseColor)
        dotColor.setRGB(HEAT_LUT[j], HEAT_LUT[j + 1], HEAT_LUT[j + 2], THREE.SRGBColorSpace)
        heatPatches.setColorAt(i, dotColor)
        const emphasis =
          hovered?.hand === hand && hovered.index === i
            ? HOVER_SCALE
            : injectionMarks[hand].has(i)
              ? INJECT_SCALE
              : 1
        dotPosition.set(
          world[i * 3] - offset.x,
          world[i * 3 + 1] - offset.y,
          world[i * 3 + 2] - offset.z,
        )
        const patchSize = heatPatchScale(v)
        dotMatrix.compose(dotPosition, dotQuat, patchScale.setScalar(patchSize))
        heatPatches.setMatrixAt(i, dotMatrix)
        dotMatrix.compose(dotPosition, dotQuat, dotScale.setScalar(emphasis))
        sensors.setMatrixAt(i, dotMatrix)
      }
      if (sensors.instanceColor) sensors.instanceColor.needsUpdate = true
      sensors.instanceMatrix.needsUpdate = true
      if (heatPatches.instanceColor) heatPatches.instanceColor.needsUpdate = true
      heatPatches.instanceMatrix.needsUpdate = true
    }

    // --- cursor picking: nearest dot within PICK_RADIUS_PX of the ray ---
    const dom = renderer.domElement
    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const point = new THREE.Vector3()
    const hoverPos = new THREE.Vector3()
    const hoverScale = new THREE.Vector3()
    const identityQuat = new THREE.Quaternion()
    const hoverMatrix = new THREE.Matrix4()
    let pointerPx: { x: number; y: number } | null = null
    let inspected: TaxelInspect | null = null
    let savePoseRaf = 0

    const onControlsEnd = () => {
      if (savePoseRaf) cancelAnimationFrame(savePoseRaf)
      savePoseRaf = requestAnimationFrame(() => {
        saveCameraPose(visibleHandsKey, camera, controls)
      })
    }

    const onPointerMove = (ev: PointerEvent) => {
      const rect = dom.getBoundingClientRect()
      pointerPx = { x: ev.clientX - rect.left, y: ev.clientY - rect.top }
    }
    const onPointerLeave = () => {
      pointerPx = null
    }
    const onDoubleClick = () => {
      clearCameraPose(visibleHandsKey)
      controls.reset()
      camera.updateProjectionMatrix()
      controls.update()
    }
    controls.addEventListener('end', onControlsEnd)
    dom.addEventListener('pointermove', onPointerMove)
    dom.addEventListener('pointerleave', onPointerLeave)
    dom.addEventListener('dblclick', onDoubleClick)

    const pickDot = (): { hand: Hand; index: number } | null => {
      if (!pointerPx) return null
      const w = dom.clientWidth
      const h = dom.clientHeight
      if (!w || !h) return null
      ndc.set((pointerPx.x / w) * 2 - 1, -(pointerPx.y / h) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
      const worldPerPixel = (camera.top - camera.bottom) / (camera.zoom * h)
      let bestDistSq = (PICK_RADIUS_PX * worldPerPixel) ** 2
      let best: { hand: Hand; index: number } | null = null
      for (const hand of renderedHands) {
        const world = worldPositionsByHand[hand]
        if (!world) continue
        for (let i = 0; i < world.length; i += 3) {
          point.set(world[i], world[i + 1], world[i + 2])
          const distSq = raycaster.ray.distanceSqToPoint(point)
          if (distSq < bestDistSq) {
            bestDistSq = distSq
            best = { hand, index: i / 3 }
          }
        }
      }
      return best
    }

    // Keep every rendered dot at one visual size; emphasis is currently fixed
    // to 1 so hover/calibration does not create a second point scale.
    const setDotScale = (hand: Hand, index: number, emphasis: number) => {
      const sensors = sensorsByHand[hand]
      const world = worldPositionsByHand[hand]
      const offset = innerOffsetByHand[hand]
      if (!sensors || !world || !offset) return
      hoverPos.set(
        world[index * 3] - offset.x,
        world[index * 3 + 1] - offset.y,
        world[index * 3 + 2] - offset.z,
      )
      hoverMatrix.compose(
        hoverPos,
        identityQuat,
      hoverScale.setScalar(emphasis),
      )
      sensors.setMatrixAt(index, hoverMatrix)
      sensors.instanceMatrix.needsUpdate = true
    }

    const baseDotScale = (hand: Hand, index: number) =>
      injectionMarks[hand].has(index) ? INJECT_SCALE : 1

    const updateInjectionMarks = (hand: Hand) => {
      const bindings = bindingsByHand[hand]
      const overlay = overlaysRef.current?.[hand]
      if (!bindings) return
      const prev = injectionMarks[hand]
      const next = new Set<number>()
      if (overlay) {
        for (let i = 0; i < bindings.length; i++) {
          const b = bindings[i]
          const cell = dominantTaxel(b)
          const spec = SPEC_BY_KEY.get(b.part)!
          if (overlay.parts[b.part][cell.row * spec.cols + cell.col] > 0) next.add(i)
        }
      }
      const isHovered = (index: number) => hovered?.hand === hand && hovered.index === index
      for (const i of prev) {
        if (!next.has(i) && !isHovered(i)) setDotScale(hand, i, 1)
      }
      for (const i of next) {
        if (!prev.has(i) && !isHovered(i)) setDotScale(hand, i, INJECT_SCALE)
      }
      injectionMarks[hand] = next
    }

    const updateHover = () => {
      const next = pickDot()
      if (next?.hand !== hovered?.hand || next?.index !== hovered?.index) {
        if (hovered) setDotScale(hovered.hand, hovered.index, baseDotScale(hovered.hand, hovered.index))
        if (next) setDotScale(next.hand, next.index, HOVER_SCALE)
        hovered = next
      }
      const tooltip = tooltipRef.current
      const binding = hovered ? bindingsByHand[hovered.hand]?.[hovered.index] : undefined
      if (hovered && binding) {
        const cell = dominantTaxel(binding)
        const nextInspect: TaxelInspect = {
          hand: hovered.hand,
          part: binding.part,
          row: cell.row,
          col: cell.col,
        }
        if (!sameTaxel(nextInspect, inspected)) {
          inspected = nextInspect
          onInspectRef.current?.(nextInspect)
        }
        if (tooltip && pointerPx) {
          const spec = SPEC_BY_KEY.get(binding.part)!
          const idx = cell.row * spec.cols + cell.col
          const liveValue = livesRef.current[hovered.hand].parts[binding.part][idx]
          const injected = overlaysRef.current?.[hovered.hand]?.parts[binding.part][idx] ?? 0
          tooltip.hidden = false
          tooltip.textContent = `${formatTaxelLabel(nextInspect)} — ${Math.max(liveValue, injected)}`
          tooltip.style.left = `${pointerPx.x + 14}px`
          tooltip.style.top = `${pointerPx.y + 12}px`
        }
        dom.style.cursor = 'crosshair'
      } else {
        if (inspected) {
          inspected = null
          onInspectRef.current?.(null)
        }
        if (tooltip) tooltip.hidden = true
        dom.style.cursor = ''
      }
    }

    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      controls.update()
      let force = lastGain !== gainRef.current
      lastGain = gainRef.current
      const calibKey = calibrationKey(activeCalibration())
      if (calibKey !== lastCalibrationKey) {
        lastCalibrationKey = calibKey
        rebuildBindings?.()
        force = true
      }
      for (const hand of HANDS) updateColors(hand, force)
      updateHover()
      renderer.render(scene, camera)
    }
    tick()

    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      if (savePoseRaf) cancelAnimationFrame(savePoseRaf)
      ro.disconnect()
      controls.removeEventListener('end', onControlsEnd)
      dom.removeEventListener('pointermove', onPointerMove)
      dom.removeEventListener('pointerleave', onPointerLeave)
      dom.removeEventListener('dblclick', onDoubleClick)
      controls.dispose()
      for (const resource of disposables) resource.dispose()
      renderer.dispose()
      container.removeChild(renderer.domElement)
      if (debugHandle && debugWindow.__haptics === debugHandle) delete debugWindow.__haptics
      onInspectRef.current?.(null)
    }
  }, [visibleHandsKey])

  return (
    <div ref={containerRef} className="haptics-canvas">
      {rendererError ? (
        <div className="live-preview-fallback">
          <strong>3D unavailable</strong>
          <span>{rendererError}</span>
        </div>
      ) : null}
      <div ref={tooltipRef} className="haptics-tooltip" hidden />
    </div>
  )
}

export function disposeObject3DResources(
  root: THREE.Object3D,
  preservedGeometries: ReadonlySet<THREE.BufferGeometry> = new Set(),
): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    if (!preservedGeometries.has(object.geometry)) geometries.add(object.geometry)
    const objectMaterials = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of objectMaterials) {
      materials.add(material)
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) textures.add(value)
      }
    }
  })
  for (const texture of textures) texture.dispose()
  for (const material of materials) material.dispose()
  for (const geometry of geometries) geometry.dispose()
}

function heatPatchScale(heat: number): number {
  if (heat < HEAT_PATCH_MIN) return 0.001
  const t = Math.min(1, Math.max(0, (heat - HEAT_PATCH_MIN) / (255 - HEAT_PATCH_MIN)))
  const smooth = t * t * (3 - 2 * t)
  return 0.48 + smooth * (HEAT_PATCH_MAX_SCALE - 0.48)
}

function snapSensorDotsToTopologyEdges(
  dots: readonly SensorDot[],
  geometry: THREE.BufferGeometry,
): SensorDot[] {
  const edges = topologyEdges(geometry)
  if (edges.length === 0) return [...dots]

  const point = new THREE.Vector3()
  const closest = new THREE.Vector3()
  const best = new THREE.Vector3()
  const lift = new THREE.Vector3()

  return dots.map((dot) => {
    point.set(dot.x, dot.y, dot.z)
    let bestDistanceSq = Number.POSITIVE_INFINITY
    for (const edge of edges) {
      closestPointOnSegment(point, edge.a, edge.b, closest)
      const distanceSq = point.distanceToSquared(closest)
      if (distanceSq < bestDistanceSq) {
        bestDistanceSq = distanceSq
        best.copy(closest)
      }
    }
    lift.subVectors(point, best)
    if (lift.lengthSq() > 0.000001) {
      lift.normalize().multiplyScalar(SENSOR_RADIUS * 0.22)
      best.add(lift)
    }
    return {
      ...dot,
      x: best.x,
      y: best.y,
      z: best.z,
    }
  })
}

function topologyEdges(geometry: THREE.BufferGeometry): Array<{ a: THREE.Vector3; b: THREE.Vector3 }> {
  const position = geometry.getAttribute('position')
  if (!position) return []
  const index = geometry.index
  const edgeKeys = new Set<string>()
  const edges: Array<{ a: THREE.Vector3; b: THREE.Vector3 }> = []
  const addEdge = (ia: number, ib: number) => {
    const aIndex = Math.min(ia, ib)
    const bIndex = Math.max(ia, ib)
    const key = `${aIndex}:${bIndex}`
    if (edgeKeys.has(key)) return
    edgeKeys.add(key)
    edges.push({
      a: new THREE.Vector3().fromBufferAttribute(position, aIndex),
      b: new THREE.Vector3().fromBufferAttribute(position, bIndex),
    })
  }

  const triangleCount = index ? index.count / 3 : position.count / 3
  for (let i = 0; i < triangleCount; i++) {
    const ia = index ? index.getX(i * 3) : i * 3
    const ib = index ? index.getX(i * 3 + 1) : i * 3 + 1
    const ic = index ? index.getX(i * 3 + 2) : i * 3 + 2
    addEdge(ia, ib)
    addEdge(ib, ic)
    addEdge(ic, ia)
  }
  return edges
}

function buildTopologyNodeDots(geometry: THREE.BufferGeometry): Array<{ x: number; y: number; z: number }> {
  const edges = topologyEdges(geometry)
  const nodes = new Map<string, THREE.Vector3>()
  const midpoint = new THREE.Vector3()
  for (const edge of edges) {
    addTopologyNode(nodes, edge.a)
    addTopologyNode(nodes, edge.b)
    if (edge.a.distanceTo(edge.b) > SENSOR_RADIUS * 5.2) {
      midpoint.addVectors(edge.a, edge.b).multiplyScalar(0.5)
      addTopologyNode(nodes, midpoint)
    }
  }

  const values = [...nodes.values()]
  const maxNodes = 4200
  const sampled = values.length > maxNodes
    ? Array.from({ length: maxNodes }, (_, index) => values[Math.floor((index / maxNodes) * values.length)])
    : values
  return sampled.map((node) => ({ x: node.x, y: node.y, z: node.z }))
}

function addTopologyNode(nodes: Map<string, THREE.Vector3>, point: THREE.Vector3) {
  const key = `${Math.round(point.x * 42)}:${Math.round(point.y * 42)}:${Math.round(point.z * 42)}`
  if (!nodes.has(key)) nodes.set(key, point.clone())
}

function closestPointOnSegment(
  point: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
  target: THREE.Vector3,
): THREE.Vector3 {
  const abx = b.x - a.x
  const aby = b.y - a.y
  const abz = b.z - a.z
  const lengthSq = abx * abx + aby * aby + abz * abz
  const t = lengthSq === 0
    ? 0
    : Math.min(1, Math.max(0, (
      (point.x - a.x) * abx
      + (point.y - a.y) * aby
      + (point.z - a.z) * abz
    ) / lengthSq))
  return target.set(a.x + abx * t, a.y + aby * t, a.z + abz * t)
}

function buildTactileGuideGeometry(dots: readonly SensorDot[]): THREE.BufferGeometry {
  const positions: number[] = []
  const byPart = new Map<GlovePartKey, SensorDot[]>()
  for (const dot of dots) {
    byPart.set(dot.part, [...(byPart.get(dot.part) ?? []), dot])
  }

  for (const [part, partDots] of byPart) {
    const profile = gridProfile(part)
    connectNearestGridNeighbors(partDots, 'rowF', 'colF', profile.rowTolerance, profile.maxSegment, positions)
    connectNearestGridNeighbors(partDots, 'colF', 'rowF', profile.colTolerance, profile.maxSegment, positions)
  }
  connectHandRegions(byPart, positions)

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  return geometry
}

function connectHandRegions(
  byPart: ReadonlyMap<GlovePartKey, SensorDot[]>,
  positions: number[],
) {
  const palm = byPart.get('palm') ?? []
  if (palm.length === 0) return

  for (const part of ['index', 'middle', 'ring', 'little'] as const) {
    const finger = byPart.get(part) ?? []
    connectNearestRows(
      sparseEdgeDots(edgeDots(finger, 'rowF', 'max', 1.35), 8),
      sparseEdgeDots(edgeDots(palm, 'rowF', 'min', 1.8), 22),
      1.35,
      positions,
    )
  }

  connectNearestRows(
    sparseEdgeDots(edgeDots(byPart.get('thumb') ?? [], 'rowF', 'max', 1.6), 10),
    sidePalmDots(palm, -1),
    1.65,
    positions,
  )
}

function connectNearestRows(
  fromDots: readonly SensorDot[],
  toDots: readonly SensorDot[],
  maxDistance: number,
  positions: number[],
) {
  const used = new Set<number>()
  for (const from of fromDots) {
    let bestIndex = -1
    let bestDistance = maxDistance
    for (let i = 0; i < toDots.length; i++) {
      if (used.has(i)) continue
      const to = toDots[i]
      const distance = distance3(from, to)
      if (distance < bestDistance) {
        bestDistance = distance
        bestIndex = i
      }
    }
    if (bestIndex >= 0) {
      used.add(bestIndex)
      const to = toDots[bestIndex]
      positions.push(from.x, from.y, from.z, to.x, to.y, to.z)
    }
  }
}

function edgeDots(
  dots: readonly SensorDot[],
  axis: 'rowF' | 'colF',
  side: 'min' | 'max',
  tolerance: number,
): SensorDot[] {
  if (dots.length === 0) return []
  const edge = side === 'min'
    ? Math.min(...dots.map((dot) => dot[axis]))
    : Math.max(...dots.map((dot) => dot[axis]))
  return dots
    .filter((dot) => Math.abs(dot[axis] - edge) <= tolerance)
    .sort((a, b) => a.colF - b.colF || a.rowF - b.rowF)
}

function sidePalmDots(palm: readonly SensorDot[], side: -1 | 1): SensorDot[] {
  if (palm.length === 0) return []
  const xEdge = side < 0
    ? Math.min(...palm.map((dot) => dot.x))
    : Math.max(...palm.map((dot) => dot.x))
  return palm
    .filter((dot) => Math.abs(dot.x - xEdge) < 0.42)
    .sort((a, b) => a.z - b.z)
    .slice(0, 22)
}

function sparseEdgeDots(dots: readonly SensorDot[], maxCount: number): SensorDot[] {
  if (dots.length <= maxCount) return [...dots]
  return Array.from({ length: maxCount }, (_, index) => {
    const t = maxCount === 1 ? 0 : index / (maxCount - 1)
    return dots[Math.min(dots.length - 1, Math.round(t * (dots.length - 1)))]
  })
}

function connectNearestGridNeighbors(
  dots: readonly SensorDot[],
  fixedAxis: 'rowF' | 'colF',
  advanceAxis: 'rowF' | 'colF',
  fixedTolerance: number,
  maxSegment: number,
  positions: number[],
) {
  const seen = new Set<string>()
  for (let i = 0; i < dots.length; i++) {
    const a = dots[i]
    let bestIndex = -1
    let bestScore = Number.POSITIVE_INFINITY
    for (let j = 0; j < dots.length; j++) {
      if (i === j) continue
      const b = dots[j]
      const fixedDelta = Math.abs(a[fixedAxis] - b[fixedAxis])
      if (fixedDelta > fixedTolerance) continue
      const advanceDelta = b[advanceAxis] - a[advanceAxis]
      if (advanceDelta <= 0 || advanceDelta > fixedTolerance * 2.8) continue
      const distance = distance3(a, b)
      if (distance > maxSegment) continue
      const score = advanceDelta * 10 + fixedDelta + distance * 0.25
      if (score < bestScore) {
        bestScore = score
        bestIndex = j
      }
    }
    if (bestIndex >= 0) {
      const key = i < bestIndex ? `${i}:${bestIndex}` : `${bestIndex}:${i}`
      if (seen.has(key)) continue
      seen.add(key)
      const b = dots[bestIndex]
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z)
    }
  }
}

function gridProfile(part: GlovePartKey): { rowTolerance: number; colTolerance: number; maxSegment: number } {
  if (part === 'palm') return { rowTolerance: 0.34, colTolerance: 0.34, maxSegment: 0.22 }
  if (part === 'thumb') return { rowTolerance: 0.38, colTolerance: 0.32, maxSegment: 0.28 }
  return { rowTolerance: 0.36, colTolerance: 0.34, maxSegment: 0.24 }
}

function distance3(a: SensorDot, b: SensorDot): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}
