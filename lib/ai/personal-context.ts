/**
 * Personal context engine for questions about Shankar Vangaveti.
 *
 * Server-side single source of truth for biographical facts and
 * deterministic question-aware progressive disclosure. Never calls
 * external APIs, never uses embeddings, never stores secrets or
 * private relationship details, and never exposes unrelated sections
 * or attaches Shankar's profile to unrelated conversations.
 */

export type PersonalSectionId =
  | "identity"
  | "birthday"
  | "personality"
  | "strengths"
  | "weaknesses"
  | "education"
  | "certificates"
  | "interests"
  | "dreams"
  | "motivation"
  | "project-shankargpt"
  | "project-revolve"
  | "project-nextbyte"
  | "other-projects"
  | "instagram"
  | "character";

export const PERSONAL_SECTION_ORDER: readonly PersonalSectionId[] = [
  "identity",
  "birthday",
  "personality",
  "strengths",
  "weaknesses",
  "education",
  "certificates",
  "interests",
  "dreams",
  "motivation",
  "project-shankargpt",
  "project-revolve",
  "project-nextbyte",
  "other-projects",
  "instagram",
  "character",
];

export const SHANKAR_DOB_ISO = "2008-12-15";

/**
 * Dynamically calculate Shankar Vangaveti's age from his ISO date of birth
 * (2008-12-15). Never store a static hardcoded age.
 */
export const SHANKAR_TIME_ZONE = "Asia/Kolkata";

function isValidDate(value: Date): boolean {
  return value instanceof Date && Number.isFinite(value.getTime());
}

export function calculateShankarAge(
  referenceDate: Date = new Date(),
  timeZone = SHANKAR_TIME_ZONE
): number {
  const [birthYear, birthMonth, birthDay] = SHANKAR_DOB_ISO.split("-").map(Number);

  // Invalid inputs must never throw (Intl.DateTimeFormat throws RangeError
  // for both an invalid date and an invalid IANA timezone): fall back to
  // "now" for a bad date and to Asia/Kolkata for a bad/blank timezone.
  const safeDate = isValidDate(referenceDate) ? referenceDate : new Date();
  const requestedTimeZone =
    typeof timeZone === "string" && timeZone.trim() !== ""
      ? timeZone.trim()
      : SHANKAR_TIME_ZONE;

  let parts: Intl.DateTimeFormatPart[] | null = null;
  for (const candidateZone of [requestedTimeZone, SHANKAR_TIME_ZONE]) {
    try {
      parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: candidateZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(safeDate);
      break;
    } catch {
      parts = null;
    }
  }

  const getPart = (type: "year" | "month" | "day", fallback: number) => {
    const val = Number(parts?.find(p => p.type === type)?.value);
    return Number.isFinite(val) && parts ? val : fallback;
  };

  const year = getPart("year", safeDate.getUTCFullYear());
  const month = getPart("month", safeDate.getUTCMonth() + 1);
  const day = getPart("day", safeDate.getUTCDate());

  let age = year - birthYear;
  if (month < birthMonth || (month === birthMonth && day < birthDay)) {
    age -= 1;
  }
  return Math.max(0, age);
}

/** Structured, server-side single source of truth per profile category. */
export const PERSONAL_CONTEXT: Record<PersonalSectionId, string[]> = {
  identity: [
    "Full name: Shankar Vangaveti.",
    "Origin: Jaggayyapeta, NTR District, Andhra Pradesh, India.",
    "Education: Pursuing B.Tech in Computer Science and Engineering, specializing in Artificial Intelligence and Data Science.",
    "His interest in computers and technology began around 6th standard.",
    "He is still learning, experimenting, and developing his abilities — never describe him as an established industry professional.",
    "Founder and developer of ShankarGPT (tagline: \"Think beyond answers.\").",
    "Personal story status: His personal-story field has not been completed. Never invent childhood memories, family experiences, relationships, or unverified biographical stories.",
  ],
  birthday: [
    "Birthday ISO date: 2008-12-15.",
    "Display format: 15 December 2008.",
    "Date of birth (DD/MM/YYYY): 15/12/2008.",
  ],
  personality: [
    "Core traits: Curious, ambitious, creative, emotional, friendly, considerate, imaginative, humorous, interested in technology, and interested in understanding how things work.",
    "He sometimes jokes playfully about being weird or lazy, and can overthink, procrastinate, and struggle with consistency.",
    "Do not confuse his self-deprecating humour with inability.",
  ],
  strengths: [
    "Learning new technologies.",
    "Building things.",
    "Exploring unfamiliar ideas.",
    "Experimenting with software and technology.",
  ],
  weaknesses: [
    "Consistency.",
    "Procrastination.",
    "Laziness.",
    "Overthinking.",
    "Sometimes collecting ideas without executing them.",
    "Disclosure rule: Be honest about these challenges when directly asked about weaknesses or struggles, but do not unnecessarily reveal them in general public-facing introductions.",
  ],
  education: [
    "Pursuing B.Tech in Computer Science and Engineering, specializing in Artificial Intelligence and Data Science.",
    "His interest in computers and technology began around 6th standard.",
    "He is a student who is still learning and developing his skills. Never invent college names, grades, or employment history.",
  ],
  certificates: [
    "According to Shankar, he has completed nearly seven certificates, three of which reportedly required more than 30 hours each.",
    "Treat these as approximate, self-reported figures. Never invent certificate titles or issuing institutions.",
  ],
  interests: [
    "Computer science fundamentals, programming (including C), software engineering, web development, cloud computing, APIs and integrations, AI/ML, AI model capabilities and routing, application development, UI/UX design, automation, and emerging technologies.",
    "Interested in understanding how systems work, exploring real-world applications, building software products, and creating educational technology content.",
  ],
  dreams: [
    "Biggest dream: \"Make ShankarGPT successful and build something meaningful.\"",
    "Additional ambitions: Become highly capable in computer science and AI, build useful software products, grow ShankarGPT, develop REVOLVE CODE, launch NextByte, teach people about technology, and achieve financial success.",
    "Treat these strictly as ongoing ambitions, not completed achievements.",
  ],
  motivation: [
    "Financial success and money are important motivators to him alongside building meaningful software products.",
    "Represent financial success and money strictly as motivations, not as technical skills.",
  ],
  "project-shankargpt": [
    "ShankarGPT is Shankar Vangaveti's personal AI assistant project; he is its founder and developer.",
    "Website: https://shankargpt.vercel.app",
    "GitHub: https://github.com/shankarvangaveti2-cloud/ShankarGPT",
    "Tagline: \"Think beyond answers.\"",
    "The current repository includes provider adapters for Gemini, Groq, OpenRouter, and NVIDIA. Describe these as provider adapters present in the codebase — do not claim they are all enabled or production-verified, and do not disclose which internal model or provider generated an individual chat reply.",
    "Areas he has worked on: UI/UX, model categories and routing (Reasoning, Coding, General, Fast, and Auto modes), streaming responses, provider integrations, performance and reliability, error handling, privacy and data handling, and GitHub and Vercel deployment.",
    "Timeline: He began working on the project in June, paused for a period, and later resumed development. Do not invent the year or private reasons for the pause.",
  ],
  "project-revolve": [
    "REVOLVE CODE is an ongoing coding education application concept, initially focused on C programming.",
    "Vision: offline-first, beginner-friendly lessons, interactive coding, exercises, real-world examples, progress tracking, local storage, no compulsory login, and minimal dependencies.",
    "Status: Ongoing concept — never claim proposed features are already implemented.",
  ],
  "project-nextbyte": [
    "NEXTBYTE is Shankar's planned YouTube channel (not yet launched) to teach broader computer and technology topics through demonstrations and practical examples.",
    "Content interests: computer science, programming, AI applications, tricks and shortcuts, productivity, software and websites, applications and tools, technology discoveries, and practical tutorials (never restrict it solely to AI).",
    "He has approximately 4,578 saved Instagram reels as potential inspiration; do not claim he has studied or recreated every reel.",
    "Execution challenge: consistent execution and publishing.",
  ],
  "other-projects": [
    "Other explored project concepts and academic ideas (none should be claimed as completed products unless verified):",
    "WRESTLE ARENA: browser-based wrestling game concept.",
    "Intelligent Battery Monitoring and Management System: affordable academic project concept.",
    "Temperature-controlled fan: engineering project idea.",
  ],
  instagram: [
    "Instagram username: @shankarpawan8263",
    "Exact profile URL: https://www.instagram.com/shankarpawan8263?knvt=MTByb2k5eXRmY3RuaA%3D%3D",
    "Profile picture: Iron Man.",
    "Share the profile link only when relevant or requested.",
  ],
  character: [
    "Iron Man / Tony Stark represents Shankar's curiosity about technology, inventing and building, experimentation, engineering interests, and ambition. His Instagram profile picture also features Iron Man.",
    "Ballaladeva (from Baahubali) represents larger-than-life ambition, determination, dramatic confidence, and the desire to achieve something significant.",
    "Both are playful comparisons only — never claim literal equivalence and never associate Shankar with Ballaladeva's cruelty or negative traits. Use both comparisons naturally and sparingly.",
  ],
};

export type PersonalContextMessage = { role: string; content: string };

const normalize = (text: string) =>
  text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();

// --- Intent matchers ----------------------------------------------------

const COMPLETE_RE =
  /\b(everything|complete (profile|bio|biography|details)|full (profile|bio|biography)|all (about|the details)|tell me everything)\b/;

const BIRTHDAY_RE =
  /\b(birthday|birth\s?date|date of birth|dob\b|when was (he|shankar|the creator) born|born on)\b/;

const AGE_RE = /\b(how old|current age|his age|shankar'?s age|years old)\b/;

const ORIGIN_IDENTITY_RE =
  /\b(who is (he|shankar)|origin|hometown|where (is|was|does) (he|shankar|the creator) (from|live|come from)|from where (is|was|does) (he|shankar|the creator)|(he|shankar|the creator) is from where|is (he|shankar|the creator) from|full name|about (him|shankar)|tell me about (him|shankar)|introduce (him|shankar)|personal story)\b/;

const PERSONALITY_RE =
  /\b(personality|kind of person|what kind|mindset|character|emotional|friendly|considerate|humorous|humor|humour|imaginative|curious|weird|jokes?|unique|different|describe (him|shankar)|describe his personality)\b/;

const STRENGTHS_RE =
  /\b(strengths?|what (is|are) (he|shankar|the creator) good at|strong points?|strongest|best at)\b/;

const WEAKNESSES_RE =
  /\b(weaknesses?|struggles?|struggle with|challenges?|challenging|lazy|laziness|procrastinat|overthink|inconsisten|consistency|flaws?)\b/;

const EDUCATION_RE =
  /\b(education|educational|studying|studies|study|degree|b\.?\s?tech|branch|major|college|university|student|academic|6th standard|sixth standard|interest in computers)\b/;

const CERTIFICATES_RE = /\b(certificates?|certifications?|completed courses?)\b/;

const INTERESTS_RE =
  /\b(interests?|technolog(y|ies) (does he |that )?interest|passionate about|passion|hobbies|hobby|enjoys exploring|interested in|what fields? (is|are) (he|shankar) into)\b/;

const DREAMS_RE =
  /\b(dreams?|ambitions?|ambitious|future goals?|goals?|future plans?|in \d+ years|what does he want|wants to (achieve|build|become|create|launch|develop)|what is he building)\b/;

const MOTIVATION_RE =
  /\b(motivat(e|es|ing|ion)|what drives (him|his|shankar)|money|financial( success)?|wealth|earn)\b/;

const SHANKARGPT_RE = /\bshankar\s*gpt\b/;

const PROVIDERS_PROJECT_RE =
  /\b(providers?|adapters?|supported providers?|gemini|groq|openrouter|nvidia)\b/;

const REVOLVE_RE =
  /\b(revolve\s*code|c programming (app|education|project)|coding education app)\b/;

const NEXTBYTE_RE =
  /\b(nextbyte|next byte|youtube|his channel|4[.,]?578)\b|\b(saved\b[\s\S]{0,25}\breels?|reels?\b[\s\S]{0,25}\bsaved)\b/;

const OTHER_PROJECTS_RE =
  /\b(other projects?|explored projects?|previous projects?|wrestle arena|battery monitoring|temperature[- ]controlled fan|fan project)\b/;

const NAMED_OTHER_PROJECT_RE = /\b(wrestle arena|intelligent battery monitoring)\b/;

const ALL_PROJECTS_RE =
  /\b(his projects|what projects|projects and their|what is he building|other than shankargpt)\b/;

const INSTAGRAM_RE =
  /\b(instagram|insta\b|social media|profile picture|profile link|shankarpawan8263|follow him|connect with)\b/;

const CHARACTER_RE =
  /\b(iron man|tony stark|ballaladeva|baahubali|bahubali)\b/;

const CHARACTER_PERSONAL_FRAMING_RE =
  /\b(shankar|he|his|him|creator|compar\w*|like|inspired|profile picture)\b/;

const NAME_RE = /\b(?:shankar(?!\s*gpt)|vangaveti)\b/;
const CREATOR_WORD_RE =
  /\b(who (made|created|built|developed|founded|owns|is behind)|creator|developer|founder)\b/;
const PRONOUN_RE = /\b(he|his|him|himself)\b/;
const FEMININE_OR_OTHER_SUBJECT_RE = /\b(she|her|hers|herself)\b/;

const PERSONAL_TOPIC_SOURCE = [
  COMPLETE_RE.source,
  BIRTHDAY_RE.source,
  AGE_RE.source,
  ORIGIN_IDENTITY_RE.source,
  PERSONALITY_RE.source,
  STRENGTHS_RE.source,
  WEAKNESSES_RE.source,
  EDUCATION_RE.source,
  CERTIFICATES_RE.source,
  INTERESTS_RE.source,
  DREAMS_RE.source,
  MOTIVATION_RE.source,
  INSTAGRAM_RE.source,
  ALL_PROJECTS_RE.source,
  OTHER_PROJECTS_RE.source,
].join("|");

const PERSONAL_INTENT_RE = new RegExp(PERSONAL_TOPIC_SOURCE);

function addIntentSections(text: string, found: Set<PersonalSectionId>) {
  if (BIRTHDAY_RE.test(text) || AGE_RE.test(text)) {
    found.add("birthday");
  }
  if (ORIGIN_IDENTITY_RE.test(text)) {
    found.add("identity");
  }
  if (PERSONALITY_RE.test(text)) {
    found.add("personality");
    if (/\bdescribe\b.*\bpersonality\b|\bpersonality\b.*\bdescribe\b/.test(text)) {
      found.add("character");
    }
  }
  if (STRENGTHS_RE.test(text)) {
    found.add("strengths");
  }
  if (WEAKNESSES_RE.test(text)) {
    found.add("weaknesses");
    if (/\blazy\b/.test(text)) {
      found.add("personality");
    }
  }
  if (EDUCATION_RE.test(text)) {
    found.add("education");
  }
  if (CERTIFICATES_RE.test(text)) {
    found.add("certificates");
  }
  if (INTERESTS_RE.test(text)) {
    found.add("interests");
  }
  if (DREAMS_RE.test(text)) {
    found.add("dreams");
    if (/\bambitious\b/.test(text)) {
      found.add("personality");
    }
    if (/\bwhat is he building\b/.test(text)) {
      found.add("project-shankargpt");
      found.add("project-revolve");
      found.add("project-nextbyte");
    }
  }
  if (MOTIVATION_RE.test(text)) {
    found.add("motivation");
    if (/\bmotivat/.test(text) && !/\bmoney\b|\bfinancial\b/.test(text)) {
      found.add("dreams");
    }
  }
  if (INSTAGRAM_RE.test(text)) {
    found.add("instagram");
  }
  if (CHARACTER_RE.test(text)) {
    found.add("character");
  }
  if (REVOLVE_RE.test(text)) {
    found.add("project-revolve");
  }
  if (NEXTBYTE_RE.test(text)) {
    found.add("project-nextbyte");
  }
  if (OTHER_PROJECTS_RE.test(text)) {
    found.add("other-projects");
  }
  if (ALL_PROJECTS_RE.test(text)) {
    found.add("project-shankargpt");
    found.add("project-revolve");
    found.add("project-nextbyte");
    found.add("other-projects");
  }

  const mentionsProduct = SHANKARGPT_RE.test(text);
  const asksCreator = CREATOR_WORD_RE.test(text);

  if (mentionsProduct && !PROVIDERS_PROJECT_RE.test(text)) {
    found.add("project-shankargpt");
  }
  if (mentionsProduct && PROVIDERS_PROJECT_RE.test(text) && /\b(support|adapter|provider|built with|use)\b/.test(text)) {
    found.add("project-shankargpt");
  }

  if (asksCreator) {
    // Asking "Where is the creator from?" focuses on creator identity rather than project specs;
    // asking "Who created ShankarGPT?" / "Who created you?" includes both identity & project overview.
    if (
      mentionsProduct ||
      /\b(who (made|created|built|developed|founded)|made you|created you|developed you|built you)\b/.test(
        text
      )
    ) {
      found.add("identity");
      found.add("project-shankargpt");
    } else {
      found.add("identity");
    }
  }
}

function isTurnExplicitlyAboutShankar(text: string): boolean {
  if (NAME_RE.test(text)) return true;
  if (
    REVOLVE_RE.test(text) ||
    NEXTBYTE_RE.test(text) ||
    NAMED_OTHER_PROJECT_RE.test(text)
  ) {
    return true;
  }
  if (CHARACTER_RE.test(text) && CHARACTER_PERSONAL_FRAMING_RE.test(text)) {
    return true;
  }
  if (SHANKARGPT_RE.test(text)) return true;
  if (
    CREATOR_WORD_RE.test(text) &&
    (SHANKARGPT_RE.test(text) ||
      /\b(you|assistant|app|website|from|born|birthday|origin)\b/.test(text))
  ) {
    return true;
  }
  return false;
}

function looksLikeShortFollowUp(text: string): boolean {
  const words = text.split(" ").filter(Boolean).length;
  return (
    words <= 8 ||
    /^(and|also|what about|how about|why|how so|tell me more)\b/.test(text)
  );
}

const UNRELATED_FIGURE_RE =
  /\b(elon musk|jeff bezos|bill gates|steve jobs|mark zuckerberg|satya nadella|sundar pichai|albert einstein|isaac newton|nikola tesla|ada lovelace|alan turing|spider-?man|batman|superman)\b/;

// --- Third-party subject detection ---------------------------------------
// Case-insensitive by construction: intro patterns are matched against a
// lowercased copy, so lowercase ("tell me about virat kohli"), sentence-case
// ("Tell me about Virat Kohli") and ALL-CAPS ("WHO IS VIRAT KOHLI?") forms
// are all detected. Declarative/comma-topic subjects are matched against
// the raw text, where a capitalised name at a sentence start is the signal
// ("Virat Kohli is a cricketer.", "Virat Kohli, what are his strengths?").
// Subjects are compared as normalized tokens, so mixed-case project names
// such as NextByte/ShankarGPT are recognised whole (never truncated).

const THIRD_PARTY_INTRO_RE =
  /\b(?:about|who\s+(?:is|was)|introduce|biography\s+of|profile\s+of)\s+([a-z0-9][a-z0-9'’-]*(?:\s+[a-z0-9][a-z0-9'’-]*){0,2})/;

const DECLARATIVE_SUBJECT_RE =
  /(?:^|[.!?]\s+)([A-Z][A-Za-z'’-]*(?:\s+[A-Z][A-Za-z'’-]*){0,2})\s+(?:is|was|are|were|IS|WAS|ARE|WERE)\b/;

const COMMA_TOPIC_SUBJECT_RE =
  /(?:^|[.!?]\s+)([A-Z][A-Za-z'’-]*(?:\s+[A-Z][A-Za-z'’-]*){0,2})\s*,/;

// Tokens that make a subject Shankar, his projects, or creator-role
// references ("the creator/founder/developer") — never unrelated.
const ALLOWED_SUBJECT_TOKENS = new Set([
  "shankar",
  "vangaveti",
  "shankargpt",
  "nextbyte",
  "revolve",
  "wrestle",
  "ballaladeva",
  "baahubali",
  "bahubali",
]);

const ALLOWED_CREATOR_ROLE_TOKENS = new Set([
  "creator",
  "founder",
  "developer",
]);

// Fictional-character subjects stay on the existing character path.
const ALLOWED_CHARACTER_SUBJECTS = new Set([
  "iron man",
  "tony stark",
  "ballaladeva",
]);

// Pronoun/demonstrative subjects are conversation anchors, not named
// third parties; they are resolved by the multi-turn anchor logic.
const PRONOUN_SUBJECT_TOKENS = new Set([
  "he",
  "him",
  "his",
  "she",
  "her",
  "hers",
  "they",
  "them",
  "their",
  "it",
  "this",
  "that",
  "these",
  "those",
]);

// Sentence openers / common words that can never be a person's name, so
// capitalised sentence starts like "How old is he?" or month names in
// "December is his birthday month" are not mistaken for a named subject.
const NON_NAME_SUBJECT_TOKENS = new Set([
  ...PRONOUN_SUBJECT_TOKENS,
  "how",
  "what",
  "who",
  "why",
  "when",
  "where",
  "which",
  "tell",
  "explain",
  "describe",
  "introduce",
  "give",
  "list",
  "compare",
  "is",
  "are",
  "was",
  "were",
  "does",
  "do",
  "did",
  "can",
  "could",
  "the",
  "a",
  "an",
  "i",
  "you",
  "we",
  "my",
  "your",
  "our",
  "and",
  "but",
  "also",
  "please",
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
]);

function normalizeSubjectTokens(subject: string): string[] {
  return subject
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .split(/\s+/)
    .map(token =>
      token
        .replace(/^[^a-z0-9]+/, "")
        .replace(/[^a-z0-9]+$/, "")
        .replace(/'s$/, "")
        .replace(/'$/, "")
    )
    .filter(Boolean);
}

function isAllowedSubjectTokens(tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  // Any allowed token (shankar / vangaveti / shankargpt / nextbyte /
  // revolve / ...) makes the whole subject a Shankar-side subject.
  if (tokens.some(token => ALLOWED_SUBJECT_TOKENS.has(token))) return true;
  if (ALLOWED_CREATOR_ROLE_TOKENS.has(tokens[0])) return true;
  if (ALLOWED_CHARACTER_SUBJECTS.has(tokens.join(" "))) return true;
  return false;
}

/** True when captured subject tokens name someone other than Shankar/projects. */
function subjectTokensAreUnrelated(tokens: string[]): boolean {
  const trimmed =
    tokens[0] === "the" && tokens.length > 1 ? tokens.slice(1) : tokens;
  if (trimmed.length === 0) return false;
  if (PRONOUN_SUBJECT_TOKENS.has(trimmed[0])) return false;
  if (isAllowedSubjectTokens(trimmed)) return false;
  return true;
}

/**
 * Declarative or comma-topic third-party subject at a sentence start,
 * e.g. "Virat Kohli is a cricketer." / "Virat Kohli, what are ...?".
 * Only capitalised (or ALL-CAPS) name tokens count, which keeps ordinary
 * lowercase sentence starts from being treated as proper names.
 */
function hasDeclarativeOrCommaTopicSubject(rawText: string): boolean {
  for (const pattern of [DECLARATIVE_SUBJECT_RE, COMMA_TOPIC_SUBJECT_RE]) {
    // One match per sentence is enough; stop after the first two matches
    // to bound work on adversarially long inputs.
    let checked = 0;
    for (const match of rawText.matchAll(new RegExp(pattern.source, "g"))) {
      checked += 1;
      if (checked > 2) break;
      const tokens = normalizeSubjectTokens(match[1] ?? "");
      if (tokens.length === 0) continue;
      if (NON_NAME_SUBJECT_TOKENS.has(tokens[0])) continue;
      if (subjectTokensAreUnrelated(tokens)) return true;
    }
  }
  return false;
}

function hasUnrelatedNamedPerson(rawText: string): boolean {
  if (!rawText) return false;

  const lowerRaw = rawText.toLowerCase().replace(/[’‘]/g, "'");
  const introMatch = lowerRaw.match(THIRD_PARTY_INTRO_RE);
  if (introMatch) {
    const tokens = normalizeSubjectTokens(introMatch[1] ?? "");
    if (subjectTokensAreUnrelated(tokens)) return true;
  }

  return hasDeclarativeOrCommaTopicSubject(rawText);
}

/**
 * Decide which personal-context sections a conversation needs.
 * Returns null for unrelated conversations (never attaches Shankar's
 * profile to discussions about other people or fictional characters).
 */
export function selectPersonalSections(
  messages: readonly PersonalContextMessage[]
): PersonalSectionId[] | null {
  const rawUserMessages = messages.filter(message => message.role === "user");
  const userTexts = rawUserMessages.map(message => normalize(message.content));
  if (userTexts.length === 0) return null;

  const rawLatest = rawUserMessages[rawUserMessages.length - 1]?.content ?? "";
  const latest = userTexts[userTexts.length - 1];
  if (!latest) return null;

  // Reject queries clearly about another gendered subject ("she/her"), known figure,
  // or a newly introduced third-party proper name.
  if (
    (FEMININE_OR_OTHER_SUBJECT_RE.test(latest) ||
      UNRELATED_FIGURE_RE.test(latest) ||
      hasUnrelatedNamedPerson(rawLatest)) &&
    !NAME_RE.test(latest)
  ) {
    return null;
  }

  const mentionsName = NAME_RE.test(latest);
  const mentionsProduct = SHANKARGPT_RE.test(latest);
  const mentionsProject =
    REVOLVE_RE.test(latest) ||
    NEXTBYTE_RE.test(latest) ||
    NAMED_OTHER_PROJECT_RE.test(latest);
  const creatorAsk = CREATOR_WORD_RE.test(latest);
  const explicitCharComparison =
    CHARACTER_RE.test(latest) && CHARACTER_PERSONAL_FRAMING_RE.test(latest);
  const pronounPersonalIntent =
    PRONOUN_RE.test(latest) &&
    PERSONAL_INTENT_RE.test(latest) &&
    !CHARACTER_RE.test(latest);

  if (COMPLETE_RE.test(latest) && (mentionsName || PRONOUN_RE.test(latest))) {
    return [...PERSONAL_SECTION_ORDER];
  }

  // Product-only questions about ShankarGPT ("What is ShankarGPT?", "What providers does ShankarGPT support?")
  // stay scoped to project-shankargpt unless creator/personal traits are asked.
  if (
    mentionsProduct &&
    !mentionsName &&
    !creatorAsk &&
    !BIRTHDAY_RE.test(latest) &&
    !AGE_RE.test(latest) &&
    !PERSONALITY_RE.test(latest) &&
    !STRENGTHS_RE.test(latest) &&
    !WEAKNESSES_RE.test(latest) &&
    !EDUCATION_RE.test(latest) &&
    !CERTIFICATES_RE.test(latest) &&
    !INTERESTS_RE.test(latest) &&
    !DREAMS_RE.test(latest) &&
    !MOTIVATION_RE.test(latest) &&
    !INSTAGRAM_RE.test(latest) &&
    !explicitCharComparison
  ) {
    return ["project-shankargpt"];
  }

  // Check prior turns when latest lacks an explicit Shankar/project anchor.
  const hasExplicitAnchor =
    mentionsName ||
    mentionsProject ||
    explicitCharComparison ||
    (creatorAsk &&
      (mentionsProduct ||
        ORIGIN_IDENTITY_RE.test(latest) ||
        /\b(you|creator of)\b/.test(latest)));

  if (!hasExplicitAnchor) {
    // Allow standalone single-turn creator pronoun questions ("What are his strengths?",
    // "Describe his personality, strengths and weaknesses.", "What is his Instagram?"),
    // EXCEPT when a prior turn in this conversation established a different topic/person.
    if (userTexts.length === 1) {
      if (!pronounPersonalIntent) return null;
    } else {
      const canFollowUp =
        pronounPersonalIntent ||
        (PRONOUN_RE.test(latest) && PERSONAL_INTENT_RE.test(latest)) ||
        looksLikeShortFollowUp(latest);
      if (!canFollowUp) return null;

      let anchoredToShankar = false;
      for (let i = userTexts.length - 2; i >= 0; i--) {
        const prior = userTexts[i];
        // Resolve the NEAREST relevant subject: scanning backwards stops
        // at the first prior turn that established a different topic or
        // person (including a generically named third party), instead of
        // continuing past it to an older Shankar anchor. A prior turn that
        // also mentions Shankar by name remains eligible as an anchor.
        const priorRaw = rawUserMessages[i]?.content ?? "";
        if (
          FEMININE_OR_OTHER_SUBJECT_RE.test(prior) ||
          UNRELATED_FIGURE_RE.test(prior) ||
          (CHARACTER_RE.test(prior) && !CHARACTER_PERSONAL_FRAMING_RE.test(prior)) ||
          (hasUnrelatedNamedPerson(priorRaw) && !NAME_RE.test(prior))
        ) {
          break;
        }
        if (isTurnExplicitlyAboutShankar(prior)) {
          anchoredToShankar = true;
          break;
        }
        const priorIsFollowUp =
          (PRONOUN_RE.test(prior) && PERSONAL_INTENT_RE.test(prior)) ||
          looksLikeShortFollowUp(prior);
        if (!priorIsFollowUp) {
          break;
        }
      }
      if (!anchoredToShankar) return null;
    }
  }

  if (COMPLETE_RE.test(latest)) {
    return [...PERSONAL_SECTION_ORDER];
  }

  const sections = new Set<PersonalSectionId>();
  addIntentSections(latest, sections);

  if (sections.size === 0) {
    if (hasExplicitAnchor) {
      sections.add("identity");
      if (/\btell me about\b|\bintroduce\b/.test(latest)) {
        sections.add("personality");
      }
    } else {
      // Ultra-short follow-up ("Why?", "Tell me more") inherits prior turn's sections.
      for (let i = userTexts.length - 2; i >= 0; i--) {
        const prior = userTexts[i];
        const priorSections = new Set<PersonalSectionId>();
        addIntentSections(prior, priorSections);
        if (priorSections.size > 0) {
          return PERSONAL_SECTION_ORDER.filter(id => priorSections.has(id));
        }
        if (isTurnExplicitlyAboutShankar(prior)) {
          return ["identity"];
        }
      }
      return null;
    }
  } else if (
    /\b(who is|tell me about|introduce)\b/.test(latest) &&
    mentionsName &&
    !sections.has("identity") &&
    !PERSONALITY_RE.test(latest)
  ) {
    sections.add("identity");
  }

  return PERSONAL_SECTION_ORDER.filter(id => sections.has(id));
}

/** Render selected sections as a single system-message text block. */
export function renderPersonalContext(
  sections: readonly PersonalSectionId[],
  options?: { includeDynamicAge?: boolean; referenceDate?: Date }
): string {
  const blocks = sections.map(id => {
    const title = id.replace(/-/g, " ").toUpperCase();
    const lines = [...PERSONAL_CONTEXT[id]];
    if (id === "birthday" && options?.includeDynamicAge) {
      const requestedRef = options.referenceDate ?? new Date();
      const ref = isValidDate(requestedRef) ? requestedRef : new Date();
      // The "as of" date uses the same Asia/Kolkata semantics as the age
      // calculation, so the two can never disagree around IST midnight.
      const isoToday = new Intl.DateTimeFormat("en-CA", {
        timeZone: SHANKAR_TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(ref);
      lines.push(
        `Current age (computed dynamically from ${SHANKAR_DOB_ISO} as of ${isoToday}): ${calculateShankarAge(ref)} years old.`
      );
    }
    return `${title}:\n${lines.map(line => `- ${line}`).join("\n")}`;
  });
  return [
    "PERSONAL CONTEXT ABOUT SHANKAR VANGAVETI (relevant sections only):",
    ...blocks,
  ].join("\n\n");
}

/**
 * Full pipeline used by the chat route: messages in, personal-context
 * system text out — or null when the turn is not about Shankar.
 */
export function selectPersonalContext(
  messages: readonly PersonalContextMessage[],
  options?: { referenceDate?: Date }
): string | null {
  const sections = selectPersonalSections(messages);
  if (!sections || sections.length === 0) return null;

  let latestUser = "";
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "user") {
      latestUser = normalize(messages[i].content);
      break;
    }
  }

  return renderPersonalContext(sections, {
    includeDynamicAge: sections.includes("birthday") && AGE_RE.test(latestUser),
    referenceDate: options?.referenceDate,
  });
}
