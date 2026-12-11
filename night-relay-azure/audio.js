const ROOT_FREQUENCY = 146.83
const INTERVALS = [1, 9 / 8, 4 / 3, 3 / 2, 5 / 3, 2]
const MAX_VOICES = 5
const OUTPUT_LEVEL = 0.36

export function createSound() {
  const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext
  const voices = new Set()
  let context
  let output
  let waveform
  let enabled = false
  let revision = 0
  let lastPulse = -Infinity

  function initialize() {
    context = new AudioContext()
    output = context.createGain()
    output.gain.value = 0

    const filter = context.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 1250
    filter.Q.value = 0.35

    waveform = context.createPeriodicWave(
      new Float32Array([0, 0, 0.05, 0, 0.015]),
      new Float32Array([0, 1, 0.22, 0.08, 0.025]),
    )
    output.connect(filter)
    filter.connect(context.destination)
  }

  async function setEnabled(requested) {
    const current = ++revision

    if (!requested) {
      enabled = false
      lastPulse = -Infinity
      if (output) {
        const now = context.currentTime
        output.gain.cancelScheduledValues(now)
        output.gain.setTargetAtTime(0, now, 0.012)
        for (const voice of voices) voice.release(now)
      }
      return false
    }

    if (!AudioContext) return false

    try {
      if (!context) initialize()
      if (context.state !== 'running') await context.resume()
      if (current !== revision) return enabled

      enabled = context.state === 'running'
      if (enabled) {
        const now = context.currentTime
        output.gain.cancelScheduledValues(now)
        output.gain.setTargetAtTime(OUTPUT_LEVEL, now, 0.022)
      }
      return enabled
    } catch {
      if (current === revision) enabled = false
      return enabled
    }
  }

  function pulse(index = 0, strength = 0.65) {
    if (!enabled || context.state !== 'running') return

    const now = context.currentTime
    if (now - lastPulse < 0.065) return
    lastPulse = now

    const step = Number.isFinite(index) ? Math.trunc(index) : 0
    const note = ((step % INTERVALS.length) + INTERVALS.length) % INTERVALS.length
    const intensity = Number.isFinite(strength) ? Math.max(0, Math.min(strength, 1)) : 0.65
    const frequency = ROOT_FREQUENCY * INTERVALS[note]
    const duration = 1.05 + intensity * 0.55

    if (voices.size >= MAX_VOICES) voices.values().next().value.release(now)

    const tone = context.createOscillator()
    const bell = context.createOscillator()
    const envelope = context.createGain()
    const overtone = context.createGain()
    tone.setPeriodicWave(waveform)
    tone.frequency.value = frequency
    tone.detune.setValueAtTime(-9 * intensity, now)
    tone.detune.linearRampToValueAtTime(0, now + 0.32)
    bell.frequency.value = frequency * 2
    overtone.gain.value = 0.045 + intensity * 0.055

    envelope.gain.setValueAtTime(0.0001, now)
    envelope.gain.exponentialRampToValueAtTime(0.044 + intensity * 0.055, now + 0.075)
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    tone.connect(envelope)
    bell.connect(overtone)
    overtone.connect(envelope)
    envelope.connect(output)

    const voice = {
      release(at) {
        voices.delete(voice)
        if (envelope.gain.cancelAndHoldAtTime) envelope.gain.cancelAndHoldAtTime(at)
        else envelope.gain.cancelScheduledValues(at)
        envelope.gain.setTargetAtTime(0.0001, at, 0.009)
        tone.stop(at + 0.04)
        bell.stop(at + 0.04)
      },
    }
    voices.add(voice)

    tone.onended = () => {
      voices.delete(voice)
      tone.disconnect()
      bell.disconnect()
      overtone.disconnect()
      envelope.disconnect()
    }
    tone.start(now)
    bell.start(now)
    tone.stop(now + duration)
    bell.stop(now + duration)
  }

  function dispose() {
    void setEnabled(false)
    if (context) {
      void context.close().catch(() => {})
      context = undefined
      output = undefined
      waveform = undefined
    }
  }

  return { supported: Boolean(AudioContext), setEnabled, pulse, dispose }
}
