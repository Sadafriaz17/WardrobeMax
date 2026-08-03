/**
 * HeroBackground3D.jsx — ambient 3D motion background for the landing hero
 *
 * What it draws (all in the site's gray / white / black + green palette):
 *   - Two large, softly-lit "cloth" planes that ripple like draped fabric
 *   - A handful of small floating spheres ("buttons") that drift and spin
 *   - The whole group tilts gently toward the mouse for a parallax feel
 *
 * Design notes for future-you:
 *   - Plain three.js (no @react-three/fiber) — one dependency, one effect,
 *     easy to reason about for a beginner-friendly codebase.
 *   - Transparent renderer so the page's --bg background shows through.
 *   - Respects prefers-reduced-motion: renders one still frame, no loop.
 *   - Everything is disposed on unmount (geometries, materials, renderer,
 *     listeners, animation frame) so it's safe to mount/unmount with the
 *     route (landing page only).
 */

import { useEffect, useRef } from 'react'
import * as THREE from 'three'

// Palette pulled from index.css tokens (kept as plain hex here since
// three.js reads colors before CSS custom properties are relevant)
const COLORS = {
  bg: 0xe8e8e8,
  surface: 0xffffff,
  gray: 0x9e9e9e,
  ink: 0x141414,
  green: 0x00d066,
  greenDark: 0x00a955,
}

export default function HeroBackground3D() {
  const mountRef = useRef(null)

  useEffect(() => {
    const mountEl = mountRef.current
    if (!mountEl) return

    const prefersReducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches

    // ── Scene / camera / renderer ──────────────────────────────────────
    const scene = new THREE.Scene()
    scene.fog = new THREE.Fog(COLORS.bg, 6, 16)

    const camera = new THREE.PerspectiveCamera(
      45,
      mountEl.clientWidth / mountEl.clientHeight,
      0.1,
      100
    )
    camera.position.set(0, 0, 9)

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(mountEl.clientWidth, mountEl.clientHeight)
    mountEl.appendChild(renderer.domElement)

    // ── Lights — soft, neutral, matches the gray/white theme ───────────
    scene.add(new THREE.AmbientLight(COLORS.surface, 1.0))
    const keyLight = new THREE.DirectionalLight(COLORS.surface, 1.2)
    keyLight.position.set(4, 5, 6)
    scene.add(keyLight)
    const fillLight = new THREE.DirectionalLight(COLORS.green, 0.5)
    fillLight.position.set(-5, -2, 3)
    scene.add(fillLight)
    const rimLight = new THREE.DirectionalLight(COLORS.ink, 0.35)
    rimLight.position.set(0, -4, 2)
    scene.add(rimLight)

    // ── Group everything so we can tilt it as one unit for parallax ────
    const group = new THREE.Group()
    scene.add(group)

    // ── "Cloth" ribbons — planes with rippling vertex displacement ─────
    const cloths = []
    function makeCloth({ width, height, segX, segY, color, opacity, z, tilt }) {
      const geo = new THREE.PlaneGeometry(width, height, segX, segY)
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.7,
        metalness: 0.05,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
      })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.z = z
      mesh.rotation.x = tilt
      group.add(mesh)

      // Cache original positions so displacement is computed fresh each
      // frame instead of compounding drift
      const basePositions = geo.attributes.position.array.slice()
      cloths.push({ mesh, geo, basePositions, seed: Math.random() * 100 })
    }

    makeCloth({
      width: 11,
      height: 7,
      segX: 40,
      segY: 28,
      color: COLORS.green,
      opacity: 0.15,
      z: -3.5,
      tilt: -0.15,
    })
    makeCloth({
      width: 9,
      height: 6,
      segX: 32,
      segY: 22,
      color: COLORS.gray,
      opacity: 0.12,
      z: -1.8,
      tilt: 0.1,
    })

    // ── Floating "buttons" — small spheres drifting through the scene ──
    const buttons = []
    const buttonColors = [COLORS.ink, COLORS.green, COLORS.gray, COLORS.greenDark]
    for (let i = 0; i < 8; i++) {
      const radius = 0.12 + Math.random() * 0.16
      const geo = new THREE.SphereGeometry(radius, 20, 20)
      const mat = new THREE.MeshStandardMaterial({
        color: buttonColors[i % buttonColors.length],
        roughness: 0.35,
        metalness: 0.25,
      })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.set(
        (Math.random() - 0.5) * 8,
        (Math.random() - 0.5) * 5,
        -1 + Math.random() * 3
      )
      group.add(mesh)
      buttons.push({
        mesh,
        geo,
        speed: 0.3 + Math.random() * 0.4,
        seed: Math.random() * 100,
        driftX: (Math.random() - 0.5) * 0.6,
      })
    }

    // ── Mouse parallax (lerped so it feels smooth, not jumpy) ───────────
    let targetRotX = 0
    let targetRotY = 0
    function handlePointerMove(e) {
      const rect = mountEl.getBoundingClientRect()
      const nx = (e.clientX - rect.left) / rect.width - 0.5
      const ny = (e.clientY - rect.top) / rect.height - 0.5
      targetRotY = nx * 0.25
      targetRotX = ny * 0.15
    }
    if (!prefersReducedMotion) {
      window.addEventListener('pointermove', handlePointerMove)
    }

    // ── Resize handling ─────────────────────────────────────────────────
    function handleResize() {
      const w = mountEl.clientWidth
      const h = mountEl.clientHeight
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    }
    window.addEventListener('resize', handleResize)

    // ── Animation loop ──────────────────────────────────────────────────
    let rafId = null
    const clock = new THREE.Clock()

    function renderFrame() {
      const t = clock.getElapsedTime()

      // Ripple the cloth planes
      cloths.forEach(({ geo, basePositions, seed }) => {
        const pos = geo.attributes.position.array
        for (let i = 0; i < pos.length; i += 3) {
          const x = basePositions[i]
          const y = basePositions[i + 1]
          pos[i + 2] =
            basePositions[i + 2] +
            Math.sin(x * 0.6 + t * 0.6 + seed) * 0.25 +
            Math.cos(y * 0.5 + t * 0.45 + seed) * 0.2
        }
        geo.attributes.position.needsUpdate = true
      })

      // Drift + spin the buttons
      buttons.forEach(({ mesh, speed, seed, driftX }) => {
        mesh.position.y += Math.sin(t * speed + seed) * 0.002
        mesh.position.x += Math.sin(t * 0.2 + seed) * driftX * 0.002
        mesh.rotation.x += 0.003
        mesh.rotation.y += 0.004
      })

      // Smooth parallax tilt toward the mouse
      group.rotation.x += (targetRotX - group.rotation.x) * 0.04
      group.rotation.y += (targetRotY - group.rotation.y) * 0.04

      renderer.render(scene, camera)
      rafId = requestAnimationFrame(renderFrame)
    }

    if (prefersReducedMotion) {
      // Render exactly one static frame — no motion, no loop
      renderer.render(scene, camera)
    } else {
      renderFrame()
    }

    // ── Cleanup ──────────────────────────────────────────────────────────
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
      window.removeEventListener('resize', handleResize)
      window.removeEventListener('pointermove', handlePointerMove)

      cloths.forEach(({ geo, mesh }) => {
        geo.dispose()
        mesh.material.dispose()
      })
      buttons.forEach(({ geo, mesh }) => {
        geo.dispose()
        mesh.material.dispose()
      })
      renderer.dispose()
      if (renderer.domElement.parentNode === mountEl) {
        mountEl.removeChild(renderer.domElement)
      }
    }
  }, [])

  return (
    <div
      ref={mountRef}
      className="lp-hero-canvas"
      aria-hidden="true"
    />
  )
}
