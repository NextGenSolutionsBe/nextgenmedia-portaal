import { waitUntil } from '@vercel/functions'

/**
 * Werk dat na het antwoord verder mag lopen (logboek, beveiligingsmail, een teller). De server blijft er wakker voor:
 * een losse belofte kan stilvallen zodra het antwoord vertrokken is. Een fout stopt nooit iets, ze komt in de logboeken.
 */
export function naAntwoord(werk: PromiseLike<unknown>, wat = 'werk'): void {
  waitUntil(Promise.resolve(werk).then(() => undefined, (e: unknown) => { console.error(`[na antwoord] ${wat}:`, e instanceof Error ? e.message : e) }))
}
