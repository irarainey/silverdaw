import { describe, expect, it } from 'vitest'

import { detectGpuFromInfo } from '@main/stems/gpuDetect'

describe('detectGpuFromInfo', () => {
  it('returns unavailable for non-object input', () => {
    expect(detectGpuFromInfo(undefined)).toEqual({ available: false, names: [] })
    expect(detectGpuFromInfo(null)).toEqual({ available: false, names: [] })
    expect(detectGpuFromInfo('gpu')).toEqual({ available: false, names: [] })
  })

  it('detects a real GPU from a named GL renderer', () => {
    const info = {
      auxAttributes: { glRenderer: 'ANGLE (NVIDIA GeForce RTX 4070)', glVendor: 'Google Inc.' }
    }
    expect(detectGpuFromInfo(info)).toEqual({
      available: true,
      names: ['ANGLE (NVIDIA GeForce RTX 4070)']
    })
  })

  it('rejects a software renderer string', () => {
    const info = { auxAttributes: { glRenderer: 'Google SwiftShader' } }
    expect(detectGpuFromInfo(info)).toEqual({ available: false, names: [] })
  })

  it('rejects the Microsoft Basic Render Driver', () => {
    const info = { auxAttributes: { glRenderer: 'Microsoft Basic Render Driver' } }
    expect(detectGpuFromInfo(info)).toEqual({ available: false, names: [] })
  })

  it('falls back to an active hardware device when no GL renderer string', () => {
    const info = { gpuDevice: [{ active: true, vendorId: 0x10de, deviceId: 0x2786 }] }
    expect(detectGpuFromInfo(info)).toEqual({ available: true, names: [] })
  })

  it('treats a software-vendor-only device list as unavailable', () => {
    const info = { gpuDevice: [{ active: true, vendorId: 0x1414 }] }
    expect(detectGpuFromInfo(info)).toEqual({ available: false, names: [] })
  })

  it('still enables an inactive hardware device (DirectML can use any DX12 adapter)', () => {
    const info = { gpuDevice: [{ active: false, vendorId: 0x10de }] }
    expect(detectGpuFromInfo(info)).toEqual({ available: true, names: [] })
  })

  it('enables when the device list is empty or vendorId is unknown (inconclusive)', () => {
    expect(detectGpuFromInfo({ gpuDevice: [] })).toEqual({ available: true, names: [] })
    expect(detectGpuFromInfo({ gpuDevice: [{ active: true }] })).toEqual({
      available: true,
      names: []
    })
    expect(detectGpuFromInfo({})).toEqual({ available: true, names: [] })
  })

  it('keeps a real adapter available even alongside a software adapter', () => {
    const info = {
      gpuDevice: [
        { active: false, vendorId: 0x1414 },
        { active: true, vendorId: 0x8086 }
      ]
    }
    expect(detectGpuFromInfo(info)).toEqual({ available: true, names: [] })
  })

  it('names both adapters from the captured hybrid-laptop basic probe', () => {
    expect(
      detectGpuFromInfo({
        gpuDevice: [
          { active: false, vendorId: 0x8086, deviceString: 'Intel(R) Graphics' },
          {
            active: false,
            vendorId: 0x10de,
            deviceString: 'NVIDIA GeForce RTX 5070 Ti Laptop GPU'
          },
          { active: false, vendorId: 0x1414, deviceString: 'Microsoft Basic Render Driver' },
          { active: false, vendorId: 0x8086 }
        ]
      })
    ).toEqual({
      available: true,
      names: ['Intel(R) Graphics', 'NVIDIA GeForce RTX 5070 Ti Laptop GPU']
    })
  })

  it('ignores malformed entries and duplicate or software names', () => {
    expect(
      detectGpuFromInfo({
        gpuDevice: [
          null,
          7,
          {},
          { deviceString: ' GPU ' },
          { deviceString: 'GPU' },
          { deviceString: 'Microsoft Basic Render Driver' }
        ]
      })
    ).toEqual({ available: true, names: ['GPU'] })
  })

  it('does not confuse Chromium software rendering with DirectML hardware availability', () => {
    expect(
      detectGpuFromInfo({
        auxAttributes: { glRenderer: 'Google SwiftShader' },
        gpuDevice: [{ vendorId: 0x10de, deviceString: 'NVIDIA GPU' }]
      })
    ).toEqual({ available: true, names: ['NVIDIA GPU'] })
  })

  it('treats vendor zero as unknown rather than software', () => {
    expect(detectGpuFromInfo({ gpuDevice: [{ vendorId: 0 }] })).toEqual({
      available: true,
      names: []
    })
    expect(
      detectGpuFromInfo({
        gpuDevice: [{ vendorId: 0 }, { vendorId: 0x1414 }]
      })
    ).toEqual({ available: true, names: [] })
  })

  it.each([0, undefined])('recognises a named adapter with unknown vendor %s', (vendorId) => {
    expect(
      detectGpuFromInfo({
        auxAttributes: { glRenderer: 'Google SwiftShader' },
        gpuDevice: [{ vendorId, deviceString: 'Intel(R) Graphics' }]
      })
    ).toEqual({ available: true, names: ['Intel(R) Graphics'] })
  })

  it('still rejects named software devices with an unknown vendor', () => {
    expect(
      detectGpuFromInfo({
        gpuDevice: [{ vendorId: 0, deviceString: 'Microsoft Basic Render Driver' }]
      })
    ).toEqual({ available: false, names: [] })
  })
})
