const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘",
  ldquo: "“", rdquo: "”", bull: "•", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", zwnj: "", zwj: "\u200d",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

/** Emails are always shown and analysed as plain text, so no sender's HTML ever reaches the page. */
export function htmlToText(html: string): string {
  return tidy(
    decodeEntities(
      html
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, " ")
        .replace(/\s+/g, " ")
        .replace(/<li\b[^>]*>/gi, "\n• ")
        .replace(/<br\s*\/?>|<\/(p|div|tr|h[1-6]|li|table|ul|ol|blockquote)\s*>/gi, "\n")
        .replace(/<\/t[dh]\s*>/gi, " ")
        .replace(/<[^>]*>/g, ""),
    ),
  );
}

export function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u200b\u200c\u2060\ufeff\u00ad\u034f]/g, "")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parseAddress(header: string): { name: string | null; email: string } {
  const m = header.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
  const email = (m ? m[2] : header).trim().toLowerCase();
  const name = m ? m[1].replace(/^"(.*)"$/, "$1").replace(/\\(.)/g, "$1").trim() : "";
  return { name: name || null, email };
}
