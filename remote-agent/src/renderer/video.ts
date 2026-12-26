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

/**
 * Voorkeur VP8, dan H.264, dan VP9; hulpcodecs (rtx, red, fec) blijven erbij.
 * VP8 (libvpx) houdt zich strak aan de bitrate die WebRTC toelaat. De
 * hardware-encoders voor H.264 (zeker op Windows) schieten bij schermbeeld vaak
 * ver over die grens: pakketverlies, seconden vertraging en 3 beelden per seconde.
 * Elke gsm (ook Safari op een iPhone) speelt VP8 af.
 */
export function zetCodecVoorkeur(transceiver: RTCRtpTransceiver): void {
  const caps = typeof RTCRtpSender.getCapabilities === 'function' ? RTCRtpSender.getCapabilities('video') : null
  if (!caps || typeof transceiver.setCodecPreferences !== 'function') return
  const rang = (c: RTCRtpCodec): number => {
    const t = c.mimeType.toLowerCase()
    if (t === 'video/vp8') return 0
    if (t === 'video/h264') return /packetization-mode=1/.test(c.sdpFmtpLine ?? '') ? 1 : 2
    if (t === 'video/vp9') return 3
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

/**
 * Voor een gsm volstaat 1280 px breed ruim; minder pixels = kleinere sleutelbeelden
 * en dus geen pieken die een trage verbinding verstoppen. Scherp is voor goed wifi.
 */
const BITRATE: Record<Kwaliteit, number> = { auto: 2_500_000, scherp: 8_000_000, vloeiend: 1_500_000 }
const MAX_BREEDTE: Record<Kwaliteit, number> = { auto: 1280, scherp: 2560, vloeiend: 1280 }
/**
 * 'detail' laat Chrome bij een trage verbinding de beelden per seconde laten zakken
 * (tot 1 à 3) om de resolutie te houden: onbruikbaar om te bedienen. Enkel Scherp
 * doet dat; Auto en Vloeiend houden het beeld vlot en laten de resolutie zakken.
 */
const HINT: Record<Kwaliteit, string> = { auto: 'motion', scherp: 'detail', vloeiend: 'motion' }
const DEGRADATIE: Record<Kwaliteit, RTCDegradationPreference> = {
  auto: 'balanced',
  scherp: 'maintain-resolution',
  vloeiend: 'maintain-framerate',
}

/** Past contentHint en de verzendparameters aan voor de gekozen modus. */
export async function pasKwaliteitToe(sender: RTCRtpSender, track: MediaStreamTrack, modus: Kwaliteit): Promise<void> {
  try {
    track.contentHint = HINT[modus]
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
