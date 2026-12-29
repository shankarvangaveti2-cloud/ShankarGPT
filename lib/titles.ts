export const MAX_CONVERSATION_TITLE_LENGTH = 80;
export const MAX_AUTO_TITLE_LENGTH = 56;

const GENERIC_TITLES = new Set([
  "new chat",
  "new conversation",
  "hello",
  "hi",
  "hey",
  "conversation",
  "chat",
  "untitled",
  "untitled chat",
  "untitled conversation",
]);

const TECH_NAMES = new Map<string, string>(Object.entries({
  ai: "AI",
  api: "API",
  cpu: "CPU",
  gpu: "GPU",
  ml: "ML",
  nlp: "NLP",
  c: "C",
  "c++": "C++",
  "c#": "C#",
  react: "React",
  reactjs: "React",
  javascript: "JavaScript",
  js: "JavaScript",
  typescript: "TypeScript",
  ts: "TypeScript",
  python: "Python",
  java: "Java",
  rust: "Rust",
  go: "Go",
  ruby: "Ruby",
  php: "PHP",
  sql: "SQL",
  html: "HTML",
  css: "CSS",
  json: "JSON",
  node: "Node.js",
  nodejs: "Node.js",
  vue: "Vue",
  angular: "Angular",
  nextjs: "Next.js",
  iphone: "iPhone",
}));

const SMALL_TITLE_WORDS = new Set([
  "a", "an", "the", "and", "or", "but", "for", "with", "about", "of", "in", "on", "to",
]);

const FALLBACK_TITLE = "Getting Started";

function fallbackTitle(input: string): string {
  if (/\b(?:help|assist|support)\b/iu.test(input)) return "Assistance Request";
  if (/\b(?:what|why|how|question)\b/iu.test(input)) return "Question";
  return FALLBACK_TITLE;
}

const LANGUAGE_NAMES = new Map<string, string>(Object.entries({
  js: "JavaScript",
  javascript: "JavaScript",
  node: "JavaScript",
  nodejs: "JavaScript",
  ts: "TypeScript",
  typescript: "TypeScript",
  py: "Python",
  python: "Python",
  rb: "Ruby",
  ruby: "Ruby",
  rs: "Rust",
  rust: "Rust",
  c: "C",
  "c++": "C++",
  cpp: "C++",
  "c#": "C#",
  cs: "C#",
  java: "Java",
  go: "Go",
  php: "PHP",
  sql: "SQL",
  html: "HTML",
  css: "CSS",
  json: "JSON",
  sh: "Shell",
  bash: "Shell",
  shell: "Shell",
}));

const collapseWhitespace = (value: string) =>
  value.replace(/\s+/gu, " ").trim();

const stripEdgePunctuation = (value: string) =>
  collapseWhitespace(value)
    .replace(/^#+\s*/, "")
    .replace(/^[\s"'`([{<]+/, "")
    .replace(/[\s"'`)\]}>.?!;,]+$/g, "")
    .trim();

/** Normalize a user-entered title without changing its wording or casing. */
export function normalizeConversationTitle(value: string): string {
  return collapseWhitespace(value);
}

/** Never truncate in the middle of a word; Unicode word segmentation is used when available. */
export function truncateAtWordBoundary(value: string, maxLength: number): string {
  const clean = stripEdgePunctuation(value);
  if (clean.length <= maxLength) return clean;

  if (typeof Intl.Segmenter === "function") {
    // Fix the segmentation locale so titles do not depend on the browser's
    // regional settings. Unicode word boundaries still handle other scripts.
    const segmenter = new Intl.Segmenter("en", { granularity: "word" });
    let result = "";
    for (const part of segmenter.segment(clean)) {
      const candidate = `${result}${part.segment}`;
      if (candidate.trim().length > maxLength) break;
      result = candidate;
    }
    if (result) return stripEdgePunctuation(result);
  }

  // Fallback for browsers without Intl.Segmenter. Prefer whole whitespace-delimited words.
  const words = clean.split(/\s+/u);
  let result = "";
  for (const word of words) {
    const candidate = result ? `${result} ${word}` : word;
    if (candidate.length > maxLength) break;
    result = candidate;
  }

  // A single oversized token is left intact rather than cut in the middle.
  return stripEdgePunctuation(result || clean);
}

export function limitConversationTitle(value: string): string {
  return truncateAtWordBoundary(
    normalizeConversationTitle(value),
    MAX_CONVERSATION_TITLE_LENGTH
  );
}

export function isGenericConversationTitle(value: string): boolean {
  return GENERIC_TITLES.has(stripEdgePunctuation(value).toLowerCase());
}

function titleCaseWords(value: string): string {
  const totalWords = Array.from(
    value.matchAll(/[\p{L}\p{N}][\p{L}\p{N}.+#/'’\-]*/gu)
  ).length;
  let wordIndex = 0;

  return value.replace(
    /[\p{L}\p{N}][\p{L}\p{N}.+#/'’\-]*/gu,
    rawWord => {
      const currentIndex = wordIndex++;
      const word = rawWord.replace(/[.,!?;:]+$/g, "");
      const suffix = rawWord.slice(word.length);
      const lower = word.toLowerCase();

      if (
        currentIndex > 0 && currentIndex < totalWords - 1 &&
        SMALL_TITLE_WORDS.has(lower)
      ) {
        return `${lower}${suffix}`;
      }

      const known = TECH_NAMES.get(lower);
      if (known) return `${known}${suffix}`;

      // Preserve acronyms and scripts which do not have upper/lower cases.
      if (/^\p{Lu}{2,}$/u.test(word) && word.length <= 6) {
        return `${word}${suffix}`;
      }
      const first = word.charAt(0);
      if (first.toUpperCase() === first.toLowerCase()) {
        return `${word}${suffix}`;
      }

      return `${first.toUpperCase()}${word.slice(1).toLowerCase()}${suffix}`;
    }
  );
}

function cleanTopic(value: string): string {
  return stripEdgePunctuation(
    collapseWhitespace(value)
      .replace(/\s+(?:please|thanks|thank you)\b.*$/iu, "")
      .replace(/\s+(?:with|using)\b.*$/iu, "")
      .replace(/\s+for\s+(?:beginners?|simple|easy|me)\b.*$/iu, "")
  );
}

function topicWithLanguageFirst(value: string): string {
  const match = value.match(/^(.+?)\s+in\s+([\p{L}][\p{L}\p{N}.+#-]*)$/u);
  if (!match) return value;
  const language = match[2].toLowerCase();
  if (!LANGUAGE_NAMES.has(language) && !/^(?:react|vue|angular)$/iu.test(language)) {
    return value;
  }
  return `${match[2]} ${match[1]}`;
}

function codeTitle(input: string): string | null {
  const fence = input.match(/```([^\n`]*)\n?([\s\S]*?)```/u);
  const languageHint = fence?.[1]?.trim().split(/\s+/u)[0]?.toLowerCase();
  const language =
    (languageHint && LANGUAGE_NAMES.get(languageHint)) ||
    (/\b(?:const|let|var|function|console\.log|=>)\b/u.test(input) && "JavaScript") ||
    (/\b(?:def|print|import)\b/u.test(input) && "Python") ||
    (/\b(?:#include|printf|int\s+main)\b/u.test(input) && "C") ||
    (/\b(?:public|private|class|System\.out)\b/u.test(input) && "Java") ||
    null;

  const looksLikeCode = Boolean(
    fence ||
    language ||
    /(?:^|\n)\s*(?:const|let|var|function|class|import|export|def|public|private|#include|SELECT|CREATE)\b/u.test(input) ||
    (/[{};]/.test(input) && /\n|=>|;|\b(?:const|let|var|function)\b/u.test(input))
  );
  if (!looksLikeCode) return null;

  const lower = input.toLowerCase();
  const action = /\b(?:debug|debugging|fix|fixing|error|bug)\b/u.test(lower)
    ? "Debugging"
    : /\b(?:explain|explaining|teach|understand)\b/u.test(lower)
      ? "Understanding"
      : "Code";
  const subject = language ? `${language} Code` : "Code Example";
  return `${action === "Code" ? "" : `${action} `}${subject}`.trim();
}

/**
 * Deterministically derive a short title from the first user message.
 * This is intentionally local: it never calls an AI or network API.
 */
export function generateConversationTitle(message: string): string {
  const input = message.replace(/\r\n?/gu, "\n").trim();
  if (!input) return FALLBACK_TITLE;

  const codeTitleValue = codeTitle(input);
  if (codeTitleValue) {
    return truncateAtWordBoundary(codeTitleValue, MAX_AUTO_TITLE_LENGTH) ||
      "Code Discussion";
  }

  let singleLine = collapseWhitespace(input);
  if (/^(?:hi|hello|hey|good morning|good evening|namaste|नमस्ते)[\s!.?]*$/iu.test(singleLine)) {
    return "Greeting";
  }
  if (/^(?:hi|hello|hey)\b[,!\s]*(?:how are you|what's up|whats up)[\s!.?]*$/iu.test(singleLine)) {
    return "Greeting";
  }
  const greetingPrefix = singleLine.match(
    /^(?:hi|hello|hey|good morning|good evening)\b[,!\s]*/iu
  );
  if (greetingPrefix) {
    singleLine = singleLine.slice(greetingPrefix[0].length).trim();
    if (!singleLine || /^(?:there|friend|everyone|everybody)[\s!.?]*$/iu.test(singleLine)) {
      return "Greeting";
    }
  }

  const difference = singleLine.match(
    /(?:difference between|compare)\s+(.+?)\s+and\s+(.+?)(?:\s+(?:with|using|for)\b|[?.!]+$|$)/iu
  );
  if (difference) {
    const left = cleanTopic(difference[1]);
    const right = cleanTopic(difference[2]);
    if (left && right) {
      return truncateAtWordBoundary(
        `${titleCaseWords(left)} vs ${titleCaseWords(right)}`,
        MAX_AUTO_TITLE_LENGTH
      );
    }
  }

  const debug = singleLine.match(
    /\b(?:debug|debugging|fix|fixing|troubleshoot|troubleshooting)\s+(?:this|my|the)?\s*(.+)$/iu
  );
  if (debug) {
    const topic = cleanTopic(debug[1]) || "Technical Problem";
    const action = /\b(?:fix|fixing)\b/iu.test(debug[0]) ? "Fixing" : "Debugging";
    return truncateAtWordBoundary(
      `${action} ${titleCaseWords(topicWithLanguageFirst(topic))}`,
      MAX_AUTO_TITLE_LENGTH
    );
  }

  const explain = singleLine.match(
    /\b(?:explain|explaining|teach me|understand)\s+(?:me\s+)?(?:how\s+)?(?:to\s+)?(.+)$/iu
  );
  if (explain) {
    const topic = cleanTopic(explain[1]);
    if (topic) {
      return truncateAtWordBoundary(
        `Understanding ${titleCaseWords(topicWithLanguageFirst(topic))}`,
        MAX_AUTO_TITLE_LENGTH
      );
    }
  }

  const whatIs = singleLine.match(/\b(?:what is|what are|tell me about)\s+(.+)$/iu);
  if (whatIs) {
    const topic = cleanTopic(whatIs[1]);
    if (topic) {
      return truncateAtWordBoundary(
        `Understanding ${titleCaseWords(topic)}`,
        MAX_AUTO_TITLE_LENGTH
      );
    }
  }

  const howTo = singleLine.match(/\b(?:how to|how do i|how can i)\s+(.+)$/iu);
  if (howTo) {
    const topic = cleanTopic(howTo[1]);
    if (topic) {
      return truncateAtWordBoundary(
        `How to ${titleCaseWords(topic)}`,
        MAX_AUTO_TITLE_LENGTH
      );
    }
  }

  const build = singleLine.match(/\b(?:build|create|make|develop)\s+(?:me\s+)?(?:a|an|the)?\s*(.+)$/iu);
  if (build) {
    const topic = cleanTopic(build[1]);
    if (topic) {
      const action = /\b(?:build|develop)\b/iu.test(build[0]) ? "Building" : "Creating";
      return truncateAtWordBoundary(
        `${action} ${titleCaseWords(topic)}`,
        MAX_AUTO_TITLE_LENGTH
      );
    }
  }

  const summarize = singleLine.match(/\b(?:summarize|summarise|summary of)\s+(.+)$/iu);
  if (summarize) {
    const topic = cleanTopic(summarize[1]);
    if (topic) {
      return truncateAtWordBoundary(
        `Summarizing ${titleCaseWords(topic)}`,
        MAX_AUTO_TITLE_LENGTH
      );
    }
  }

  let topic = singleLine
    .replace(/^(?:please|can you|could you|help me|i need help with|i want to|i'd like to)\s+/iu, "")
    .replace(/^(?:tell me about|what is|what are)\s+/iu, "");
  topic = cleanTopic(topic);
  if (
    !topic ||
    /^(?:help|help me|something|anything|this|that|it|what|why|how)$/iu.test(topic)
  ) {
    topic = fallbackTitle(input);
  }

  const title = titleCaseWords(topicWithLanguageFirst(topic));
  if (!title || isGenericConversationTitle(title)) return fallbackTitle(input);
  return truncateAtWordBoundary(title, MAX_AUTO_TITLE_LENGTH) || "General Discussion";
}

