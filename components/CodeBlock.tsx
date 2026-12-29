"use client";

import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Check, Copy, WrapText } from "lucide-react";

// Flatten a React node tree to raw source text.
function extractNodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join("");
  if (typeof node === "object" && "props" in node) {
    const child = (node as { props?: { children?: ReactNode } }).props?.children;
    return extractNodeText(child);
  }
  return "";
}

// Detect the fenced language label from react-markdown's child <code> element.
function extractLanguage(node: ReactNode): string {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = extractLanguage(child);
      if (found) return found;
    }
    return "";
  }
  if (node && typeof node === "object" && "props" in node) {
    const props = (node as { props?: { className?: string; children?: ReactNode } }).props;
    if (typeof props?.className === "string") {
      const match = props.className.match(/language-([\w+#.-]+)/i);
      if (match) return match[1].toLowerCase();
    }
    if (props?.children) return extractLanguage(props.children);
  }
  return "";
}

const LANGUAGE_LABELS: Record<string, string> = {
  js: "JavaScript",
  javascript: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  jsx: "JSX",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  py: "Python",
  python: "Python",
  c: "C",
  cpp: "C++",
  "c++": "C++",
  cs: "C#",
  csharp: "C#",
  java: "Java",
  go: "Go",
  golang: "Go",
  rs: "Rust",
  rust: "Rust",
  rb: "Ruby",
  ruby: "Ruby",
  php: "PHP",
  sql: "SQL",
  html: "HTML",
  xml: "XML",
  svg: "SVG",
  css: "CSS",
  scss: "SCSS",
  json: "JSON",
  yaml: "YAML",
  yml: "YAML",
  sh: "Shell",
  bash: "Bash",
  zsh: "Shell",
  shell: "Shell",
  md: "Markdown",
  markdown: "Markdown",
  toml: "TOML",
  diff: "Diff",
  text: "Text",
  txt: "Text",
  plaintext: "Text",
};

type TokenKind =
  | "plain"
  | "comment"
  | "string"
  | "number"
  | "keyword"
  | "type"
  | "fn"
  | "attr";

type Token = { kind: TokenKind; value: string };

const KEYWORDS_BY_FAMILY: Record<string, Set<string>> = {
  c_like: new Set([
    "abstract", "as", "async", "await", "break", "case", "catch", "class",
    "const", "continue", "debugger", "default", "delete", "do", "else", "enum",
    "export", "extends", "false", "finally", "fn", "for", "from", "func",
    "function", "if", "impl", "import", "in", "include", "instanceof", "interface",
    "let", "match", "mod", "mut", "namespace", "new", "null", "nullptr", "of",
    "override", "package", "private", "protected", "pub", "public", "readonly",
    "return", "static", "struct", "super", "switch", "this", "throw", "throws",
    "trait", "true", "try", "type", "typeof", "undefined", "use", "using", "var",
    "virtual", "void", "while", "with", "yield", "sizeof", "typedef", "auto",
  ]),
  python: new Set([
    "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
    "del", "elif", "else", "except", "False", "finally", "for", "from", "global",
    "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass",
    "raise", "return", "self", "True", "try", "while", "with", "yield", "match", "case",
  ]),
  sql: new Set([
    "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE",
    "CREATE", "TABLE", "ALTER", "DROP", "INDEX", "VIEW", "JOIN", "INNER", "LEFT",
    "RIGHT", "FULL", "OUTER", "ON", "AS", "AND", "OR", "NOT", "NULL", "IS", "IN",
    "LIKE", "BETWEEN", "ORDER", "BY", "GROUP", "HAVING", "LIMIT", "OFFSET", "ASC",
    "DESC", "DISTINCT", "UNION", "ALL", "EXISTS", "CASE", "WHEN", "THEN", "ELSE", "END",
    "PRIMARY", "KEY", "FOREIGN", "REFERENCES", "DEFAULT", "CONSTRAINT", "TRUE", "FALSE",
  ]),
  shell: new Set([
    "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "until",
    "case", "esac", "function", "return", "exit", "export", "local", "readonly",
    "set", "unset", "source", "echo", "cd", "ls", "mkdir", "rm", "cp", "mv", "cat",
    "grep", "sed", "awk", "curl", "npm", "npx", "node", "git", "docker", "sudo", "true", "false",
  ]),
};

function resolveFamily(lang: string): "c_like" | "python" | "sql" | "shell" | "json" | "markup" | "css" | "plain" {
  if (["py", "python", "yaml", "yml", "toml"].includes(lang)) return "python";
  if (lang === "sql") return "sql";
  if (["sh", "bash", "zsh", "shell"].includes(lang)) return "shell";
  if (lang === "json") return "json";
  if (["html", "xml", "svg"].includes(lang)) return "markup";
  if (["css", "scss"].includes(lang)) return "css";
  if (
    [
      "js", "javascript", "mjs", "cjs", "jsx", "ts", "typescript", "tsx",
      "c", "cpp", "c++", "cs", "csharp", "java", "go", "golang", "rs", "rust",
      "rb", "ruby", "php",
    ].includes(lang)
  ) {
    return "c_like";
  }
  return "plain";
}

/**
 * Pure, streaming-safe tokenizer that returns plain React token descriptors.
 * Never produces raw HTML strings, so it is completely XSS-safe and handles
 * incomplete quotes/blocks gracefully while responses stream in.
 */
export function tokenizeCode(code: string, rawLang: string): Token[] {
  const family = resolveFamily(rawLang.toLowerCase());
  if (family === "plain" || code.length > 25_000) {
    return [{ kind: "plain", value: code }];
  }

  const tokens: Token[] = [];
  let i = 0;
  const n = code.length;
  const push = (kind: TokenKind, value: string) => {
    if (!value) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) prev.value += value;
    else tokens.push({ kind, value });
  };

  while (i < n) {
    const ch = code[i];
    const next = code[i + 1];

    // Comments
    if ((family === "c_like" || family === "css") && ch === "/" && next === "/") {
      const end = code.indexOf("\n", i);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end);
      push("comment", slice);
      i += slice.length;
      continue;
    }
    if ((family === "c_like" || family === "css" || family === "sql") && ch === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end + 2);
      push("comment", slice);
      i += slice.length;
      continue;
    }
    if (family === "sql" && ch === "-" && next === "-") {
      const end = code.indexOf("\n", i);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end);
      push("comment", slice);
      i += slice.length;
      continue;
    }
    if ((family === "python" || family === "shell") && ch === "#") {
      const end = code.indexOf("\n", i);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end);
      push("comment", slice);
      i += slice.length;
      continue;
    }
    if (family === "markup" && code.startsWith("<!--", i)) {
      const end = code.indexOf("-->", i + 4);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end + 3);
      push("comment", slice);
      i += slice.length;
      continue;
    }

    // Strings (including unclosed strings during streaming)
    if (ch === '"' || ch === "'" || (ch === "`" && (family === "c_like" || family === "shell"))) {
      let j = i + 1;
      while (j < n) {
        if (code[j] === "\\") {
          j += 2;
          continue;
        }
        if (code[j] === ch) {
          j += 1;
          break;
        }
        if (code[j] === "\n" && ch !== "`") break;
        j += 1;
      }
      const value = code.slice(i, j);
      // Highlight JSON object keys distinctly from string values.
      if (family === "json" && ch === '"') {
        let k = j;
        while (k < n && (code[k] === " " || code[k] === "\t")) k += 1;
        push(code[k] === ":" ? "attr" : "string", value);
      } else {
        push("string", value);
      }
      i = j;
      continue;
    }

    // Markup tags
    if (family === "markup" && ch === "<") {
      const match = code.slice(i).match(/^<\/?[\w:-]+/);
      if (match) {
        push("keyword", match[0]);
        i += match[0].length;
        continue;
      }
    }

    // Preprocessor / decorators / CSS properties
    if (family === "c_like" && ch === "#" && (i === 0 || code[i - 1] === "\n")) {
      const match = code.slice(i).match(/^#\s*[a-zA-Z_]+/);
      if (match) {
        push("attr", match[0]);
        i += match[0].length;
        continue;
      }
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(code[i - 1]))) {
      const match = code.slice(i).match(/^(?:0x[0-9a-fA-F]+|0b[01]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/);
      if (match) {
        push("number", match[0]);
        i += match[0].length;
        continue;
      }
    }

    // Identifiers / keywords / types / function calls
    if (/[A-Za-z_$]/.test(ch)) {
      const match = code.slice(i).match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
      if (match) {
        const word = match[0];
        const afterIdx = i + word.length;
        const kwSet = KEYWORDS_BY_FAMILY[family];
        if (family === "json" && (word === "true" || word === "false" || word === "null")) {
          push("keyword", word);
        } else if (family === "sql" && kwSet?.has(word.toUpperCase())) {
          push("keyword", word);
        } else if (kwSet?.has(word)) {
          push("keyword", word);
        } else if (family === "css" && code[afterIdx] === ":") {
          push("attr", word);
        } else if (code[afterIdx] === "(") {
          push("fn", word);
        } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1 && family === "c_like") {
          push("type", word);
        } else {
          push("plain", word);
        }
        i = afterIdx;
        continue;
      }
    }

    push("plain", ch);
    i += 1;
  }

  return tokens;
}

export default function CodeBlock({
  children,
  onCopyText,
}: {
  children?: ReactNode;
  onCopyText: (text: string) => Promise<boolean>;
}) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [wrapped, setWrapped] = useState(false);

  const rawText = useMemo(
    () => extractNodeText(children).replace(/\n$/, ""),
    [children]
  );
  const rawLang = useMemo(() => extractLanguage(children), [children]);
  const displayLang = LANGUAGE_LABELS[rawLang] ?? (rawLang ? rawLang.toUpperCase() : "Code");
  const lineCount = useMemo(
    () => (rawText ? rawText.split("\n").length : 0),
    [rawText]
  );
  const tokens = useMemo(
    () => tokenizeCode(rawText, rawLang),
    [rawText, rawLang]
  );

  const copyCode = async () => {
    if (await onCopyText(rawText)) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1600);
    }
  };

  return (
    <div className={`code-block ${wrapped ? "is-wrapped" : ""}`}>
      <div className="code-block-bar">
        <span className="code-block-lang">
          {displayLang}
          {lineCount > 1 && (
            <small className="code-block-lines">{lineCount} lines</small>
          )}
        </span>
        <div className="code-block-actions">
          <button
            type="button"
            className={`code-copy ${wrapped ? "active" : ""}`}
            aria-pressed={wrapped}
            aria-label={wrapped ? "Disable word wrap" : "Enable word wrap"}
            title={wrapped ? "Disable word wrap" : "Wrap long lines"}
            onClick={() => setWrapped(value => !value)}
          >
            <WrapText size={12} />
            <span className="code-btn-label">{wrapped ? "Wrapped" : "Wrap"}</span>
          </button>
          <button
            type="button"
            className="code-copy"
            aria-label={copiedCode ? "Code copied" : "Copy code"}
            onClick={() => void copyCode()}
          >
            {copiedCode ? <Check size={12} /> : <Copy size={12} />}
            <span>{copiedCode ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>
      <pre tabIndex={0}>
        <code className={rawLang ? `language-${rawLang}` : undefined}>
          {tokens.map((token, idx) =>
            token.kind === "plain" ? (
              token.value
            ) : (
              <span key={idx} className={`tok-${token.kind}`}>
                {token.value}
              </span>
            )
          )}
        </code>
      </pre>
    </div>
  );
}
