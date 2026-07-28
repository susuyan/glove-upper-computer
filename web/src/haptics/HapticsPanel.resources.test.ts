import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

import { disposeObject3DResources } from './HapticsPanel'

describe('HapticsPanel resource cleanup', () => {
  it('disposes geometry, material, and textures from a late GLTF result', () => {
    const geometry = new THREE.BufferGeometry()
    const texture = new THREE.Texture()
    const material = new THREE.MeshBasicMaterial({ map: texture })
    const root = new THREE.Group()
    root.add(new THREE.Mesh(geometry, material))
    const geometryDispose = vi.spyOn(geometry, 'dispose')
    const materialDispose = vi.spyOn(material, 'dispose')
    const textureDispose = vi.spyOn(texture, 'dispose')

    disposeObject3DResources(root)

    expect(geometryDispose).toHaveBeenCalledOnce()
    expect(materialDispose).toHaveBeenCalledOnce()
    expect(textureDispose).toHaveBeenCalledOnce()
  })
})
