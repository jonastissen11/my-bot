// Eigene Mail-Adresse pro Bot, kostenlos (wie bei Grok Bot, aber ohne eigenes Postfach): Gmail stellt Mails an
// „name+zusatz@gmail.com“ in dasselbe Postfach zu. Eine Routine „Bei neuer Mail“ mit der Suche „to:name+peter@gmail.com“
// startet dann genau den richtigen Bot.

/** Kurzer Zusatz aus dem Bot-Namen: „Sören 2“ → „soeren2“. */
export function botTag(name: string): string {
  const tag = name
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 30)
  return tag || 'bot'
}

/** Zusatzadresse für einen Bot; null, wenn die Adresse nicht passt. Ein vorhandener Zusatz wird ersetzt. */
export function plusAddress(address: string, botName: string): string | null {
  const m = /^([^@+\s]+)(?:\+[^@\s]*)?@([^@\s]+)$/.exec(address.trim().toLowerCase())
  return m ? `${m[1]}+${botTag(botName)}@${m[2]}` : null
}

/** Gmail-Suche für die Routine des Bots. */
export const plusQuery = (plus: string) => `to:${plus}`
