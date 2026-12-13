/**
 * Schermopname en beeldinstellingen voor WebRTC.
 */
import type { Kwaliteit } from '../../../lib/remote/protocol'
import type { AgentApi } from '../shared/ipc'

/**
 * Neemt het gekozen scherm op. Het hoofdproces kiest het scherm in de
 * setDisplayMediaRequestHandler (nooit een kiezer). Lukt getDisplayMedia niet
 * (bv. zonder gebruikersgebaar), dan de oudere weg met de bron-id van het hoofdproces.
 */
export async function neemSchermOp(api: AgentApi): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 30 } },
      audio: false,
    })
  } catch (eerste) {
    const bron = await api.bron()
    if (!bron) throw eerste
    const oud = {
      audio: false,
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: bron, maxFrameRate: 30 } },
    }
    return await navigator.mediaDevices.getUserMedia(oud as unknown as MediaStreamConstraints)
  }
}

/** Voorkeur H.264, dan VP9, dan VP8; hulpcodecs (rtx, red, fec) blijven erbij. */
export function zetCodecVoorkeur(transceiver: RTCRtpTransceiver): void {
  const caps = typeof RTCRtpSender.getCapabilities === 'function' ? RTCRtpSender.getCapabilities('video') : null
  if (!caps || typeof transceiver.setCodecPreferences !== 'function') return
  const rang = (c: RTCRtpCodec): number => {
    const t = c.mimeType.toLowerCase()
    if (t === 'video/h264') return /packetization-mode=1/.test(c.sdpFmtpLine ?? '') ? 0 : 1
    if (t === 'video/vp9') return 2
    if (t === 'video/vp8') return 3
    if (t === 'video/av1') return 4
    return 5
  }
  const lijst = [...caps.codecs].sort((a, b) => rang(a) - rang(b))
  try {
    transceiver.setCodecPreferences(lijst)
  } catch {
    // de standaardvolgorde van de browser blijft
  }
}

const BITRATE: Record<Kwaliteit, number> = { auto: 6_000_000, scherp: 8_000_000, vloeiend: 5_000_000 }
const MAX_BREEDTE: Record<Kwaliteit, number> = { auto: 1920, scherp: 2560, vloeiend: 1920 }
const DEGRADATIE: Record<Kwaliteit, RTCDegradationPreference> = {
  auto: 'balanced',
  scherp: 'maintain-resolution',
  vloeiend: 'maintain-framerate',
}

/** Past contentHint en de verzendparameters aan voor de gekozen modus. */
export async function pasKwaliteitToe(sender: RTCRtpSender, track: MediaStreamTrack, modus: Kwaliteit): Promise<void> {
  try {
    track.contentHint = modus === 'vloeiend' ? 'motion' : 'detail'
  } catch {
    // niet elke track kent contentHint
  }
  const breedte = track.getSettings().width ?? 0
  const params = sender.getParameters() as RTCRtpSendParameters & { degradationPreference?: RTCDegradationPreference }
  if (!params.encodings || params.encodings.length === 0) params.encodings = [{}]
  const enc = params.encodings[0]
  enc.maxFramerate = 30
  enc.maxBitrate = BITRATE[modus]
  enc.scaleResolutionDownBy = breedte > MAX_BREEDTE[modus] ? breedte / MAX_BREEDTE[modus] : 1
  params.degradationPreference = DEGRADATIE[modus]
  try {
    await sender.setParameters(params)
  } catch {
    // Sommige versies weigeren degradationPreference: zonder opnieuw.
    try {
      delete params.degradationPreference
      await sender.setParameters(params)
    } catch {
      // dan blijven de standaardinstellingen
    }
  }
}

export function isKwaliteit(v: unknown): v is Kwaliteit {
  return v === 'auto' || v === 'scherp' || v === 'vloeiend'
}
