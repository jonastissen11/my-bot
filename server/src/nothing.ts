// „[nichts]“: So meldet ein Bot, dass es nichts zu sagen gibt (Routine ohne Neuigkeiten, Rundgang, Ergebnis ohne Rückfrage).
// Solche Antworten erscheinen nirgends: kein Chat-Eintrag, keine Benachrichtigung (runs.ts, orchestrator.ts, db.ts Schritt 2).

/** Die ganze Antwort ist nur „nichts“ (mit oder ohne Klammern, Satzzeichen, Groß/Klein). */
export const NOTHING = /^\s*\[?\s*nichts\s*\]?\s*[.!]?\s*$/i

/** Die Antwort beginnt oder endet mit der Marke „[nichts]“, z. B. „[nichts] – keine neuen Mails“ oder „Keine neuen Mails. [nichts]“. */
const MARK = /^\s*\[\s*nichts\s*\]|\[\s*nichts\s*\][\s.!]*$/i

/** true, wenn der Bot mit dieser Antwort nichts melden will. */
export const isNothing = (text: string | null | undefined): boolean => !!text && (NOTHING.test(text) || MARK.test(text))
