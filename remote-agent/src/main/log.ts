/**
 * Logboek naar een bestand dat roteert (hoogstens ~5 MB, daarna .old.log).
 * Nooit schermbeeld, getypte tekst, invoerberichten, tokens, wachtwoorden of SDP loggen.
 */
import log from 'electron-log/main'

log.initialize({ preload: false })
log.transports.file.maxSize = 5 * 1024 * 1024
log.transports.file.level = 'info'
log.transports.console.level = process.env.NODE_ENV === 'development' ? 'debug' : 'warn'
log.errorHandler.startCatching({ showDialog: false })

/** Haalt alles weg dat op een token of wachtwoord lijkt, en kort af. */
export function veilig(tekst: unknown, max = 500): string {
  const s = typeof tekst === 'string' ? tekst : tekst instanceof Error ? `${tekst.name}: ${tekst.message}` : String(tekst)
  return s
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]')
    .replace(/(bearer\s+)[\w.-]+/gi, '$1[token]')
    .replace(/("?(wachtwoord|password|token|sdp|credential)"?\s*[:=]\s*)"[^"]*"/gi, '$1"[weg]"')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .slice(0, max)
}

export { log }
