/**
 * Deterministic text helpers for the chatbot. No AI, no network, no randomness.
 * Handles English and common romanised Hindi (Hinglish) spellings.
 */

/** Lowercase, Unicode-normalise, turn punctuation into spaces, collapse spaces. */
export function normalizeText(input: string): string {
  return input
    .normalize("NFKC")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Common spelling variants mapped to one canonical token. */
const CANONICAL: Record<string, string> = {
  pls: "please",
  plz: "please",
  thx: "thanks",
  thanx: "thanks",
  ty: "thanks",
  shukriya: "thanks",
  dhanyavad: "thanks",
  dhanyawad: "thanks",
  mtg: "meeting",
  meet: "meeting",
  meetin: "meeting",
  resched: "reschedule",
  rescheduled: "reschedule",
  rescheduling: "reschedule",
  cancelled: "cancel",
  canceled: "cancel",
  cancellation: "cancel",
  timing: "time",
  timings: "time",
  kab: "when",
  kitne: "when",
  baje: "time",
  samay: "time",
  waqt: "time",
  vakt: "time",
  hai: "",
  h: "",
  ka: "",
  ki: "",
  ke: "",
  ko: "",
  mera: "my",
  meri: "my",
  mere: "my",
  kya: "what",
  kaise: "how",
  kahan: "where",
  bhejo: "send",
  bhej: "send",
  dena: "give",
  do: "give",
  badalna: "change",
  badal: "change",
  badlo: "change",
};

/** Words too common to carry meaning in retrieval. */
const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "am", "was", "be", "to", "of", "in", "on", "at", "for",
  "and", "or", "it", "this", "that", "i", "me", "you", "your", "we", "our", "my", "can",
  "could", "would", "will", "do", "does", "did", "please", "hi", "hello", "hey", "there",
  "with", "about", "what", "how", "so", "just", "any", "have", "has",
]);

export function tokenize(input: string): string[] {
  const tokens: string[] = [];
  for (const raw of normalizeText(input).split(" ")) {
    if (!raw) continue;
    const mapped = raw in CANONICAL ? CANONICAL[raw] : raw;
    if (mapped) tokens.push(mapped);
  }
  return tokens;
}

/** Tokens used for retrieval scoring (stop words removed). */
export function contentTokens(input: string): string[] {
  return tokenize(input).filter((t) => !STOP_WORDS.has(t) && t.length > 1);
}

/**
 * True when `phrase` appears in `text` as whole words (after normalisation and
 * canonical mapping), e.g. "office hours" matches "what are your office hours?"
 * but "price" does not match "priceless".
 */
export function containsPhrase(text: string, phrase: string): boolean {
  const hay = tokenize(text);
  const needle = tokenize(phrase);
  if (needle.length === 0 || needle.length > hay.length) return false;
  outer: for (let i = 0; i <= hay.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (hay[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}
