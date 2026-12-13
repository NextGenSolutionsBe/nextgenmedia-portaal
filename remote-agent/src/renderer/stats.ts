/**
 * Statistieken van de verzender (elke 2 s) en een samenvatting voor het einde.
 * Enkel cijfers, nooit beeld of inhoud.
 */
export type Type = 'direct' | 'relay' | null

export type Meting = { fps: number; kbps: number; rtt: number | null; type: Type; verlies: number | null }

type Vorige = { bytes: number; frames: number; t: number }

export class Statistieken {
  private vorige: Vorige | null = null
  private fps: number[] = []
  private kbps: number[] = []
  private rtt: number[] = []
  private laatsteType: Type = null
  private verloren = 0
  private verzonden = 0

  /** Eén meting; houdt ook de cijfers voor de samenvatting bij. */
  async meet(pc: RTCPeerConnection): Promise<Meting | null> {
    let rapport: RTCStatsReport
    try {
      rapport = await pc.getStats()
    } catch {
      return null
    }
    let bytes = 0
    let frames = 0
    let fpsDirect: number | null = null
    let paarId: string | null = null
    let rtt: number | null = null
    let verloren: number | null = null
    let verzonden = 0
    const kandidaten = new Map<string, string>()
    const paren = new Map<string, { local: string; remote: string; rtt: number | null; actief: boolean }>()

    rapport.forEach((s: Record<string, unknown> & { type: string; id: string }) => {
      if (s.type === 'outbound-rtp' && s.kind === 'video') {
        bytes += Number(s.bytesSent ?? 0)
        frames += Number(s.framesEncoded ?? 0)
        verzonden += Number(s.packetsSent ?? 0)
        if (typeof s.framesPerSecond === 'number') fpsDirect = s.framesPerSecond
      } else if (s.type === 'remote-inbound-rtp' && s.kind === 'video') {
        if (typeof s.packetsLost === 'number') verloren = (verloren ?? 0) + s.packetsLost
      } else if (s.type === 'transport' && typeof s.selectedCandidatePairId === 'string') {
        paarId = s.selectedCandidatePairId
      } else if (s.type === 'candidate-pair') {
        paren.set(s.id, {
          local: String(s.localCandidateId ?? ''),
          remote: String(s.remoteCandidateId ?? ''),
          rtt: typeof s.currentRoundTripTime === 'number' ? s.currentRoundTripTime : null,
          actief: s.state === 'succeeded' && s.nominated === true,
        })
      } else if (s.type === 'local-candidate' || s.type === 'remote-candidate') {
        kandidaten.set(s.id, String(s.candidateType ?? ''))
      }
    })

    let paar = paarId ? paren.get(paarId) : undefined
    if (!paar) paar = [...paren.values()].find((p) => p.actief)
    let type: Type = null
    if (paar) {
      rtt = paar.rtt === null ? null : Math.round(paar.rtt * 1000)
      const l = kandidaten.get(paar.local)
      const r = kandidaten.get(paar.remote)
      if (l || r) type = l === 'relay' || r === 'relay' ? 'relay' : 'direct'
    }

    const nu = performance.now()
    let fps = 0
    let kbps = 0
    if (this.vorige && nu > this.vorige.t) {
      const dt = (nu - this.vorige.t) / 1000
      kbps = Math.max(0, Math.round(((bytes - this.vorige.bytes) * 8) / 1000 / dt))
      fps = fpsDirect ?? Math.max(0, Math.round((frames - this.vorige.frames) / dt))
    } else if (fpsDirect !== null) {
      fps = fpsDirect
    }
    this.vorige = { bytes, frames, t: nu }
    fps = Math.round(fps)

    this.fps.push(fps)
    this.kbps.push(kbps)
    if (rtt !== null) this.rtt.push(rtt)
    if (type) this.laatsteType = type
    if (verloren !== null) this.verloren = verloren
    this.verzonden = verzonden
    if (this.fps.length > 7200) {
      // hoogstens 4 uur aan metingen
      this.fps.shift()
      this.kbps.shift()
    }
    if (this.rtt.length > 7200) this.rtt.shift()

    const verlies = verzonden > 0 && verloren !== null ? Math.round((verloren / verzonden) * 1000) / 10 : null
    return { fps, kbps, rtt, type, verlies }
  }

  /** Na een nieuwe verbinding beginnen de tellers van de verzender opnieuw. */
  nieuweVerbinding(): void {
    this.vorige = null
  }

  get type(): Type {
    return this.laatsteType
  }

  samenvatting(duurMs: number): Record<string, number | string | null> {
    const gem = (v: number[]) => (v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null)
    return {
      duur_s: Math.round(duurMs / 1000),
      fps_gem: gem(this.fps),
      kbps_gem: gem(this.kbps),
      rtt_gem_ms: gem(this.rtt),
      pakketverlies_pct: this.verzonden > 0 ? Math.round((this.verloren / this.verzonden) * 1000) / 10 : null,
      type: this.laatsteType,
    }
  }
}
