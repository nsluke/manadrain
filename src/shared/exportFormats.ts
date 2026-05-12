import type { CardEntry } from "./types";

export interface ExportFormat {
  id: string;
  label: string;
  filename: string;
  mimeType: string;
  format: (cards: CardEntry[]) => string;
}

function cleanCollectorNumber(cn: string): string {
  return cn.replace(/[^\da-zA-Z]/g, "");
}

export function formatCardNames(cards: CardEntry[]): string {
  const lines: string[] = [];
  for (const c of cards) {
    for (let i = 0; i < c.quantity; i++) lines.push(c.name);
  }
  return lines.join("\n");
}

export function formatCsv(cards: CardEntry[]): string {
  const escape = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const rows = ["Count,Name,Set,Collector Number,Foil"];
  for (const c of cards) {
    rows.push(
      [
        String(c.quantity),
        escape(c.name),
        c.set ? c.set.toUpperCase() : "",
        c.collectorNumber ? cleanCollectorNumber(c.collectorNumber) : "",
        c.foil ? "TRUE" : "FALSE",
      ].join(","),
    );
  }
  return rows.join("\n");
}

export function formatForge(cards: CardEntry[]): string {
  const lines = ["[metadata]", "Name=ManaDrain Shopping List", "[Main]"];
  for (const c of cards) {
    let line = `${c.quantity} ${c.name}`;
    if (c.set) line += `|${c.set.toUpperCase()}`;
    lines.push(line);
  }
  return lines.join("\n");
}

export function formatMtgo(cards: CardEntry[]): string {
  return cards.map((c) => `${c.quantity} ${c.name}`).join("\n");
}

export function formatXmage(cards: CardEntry[]): string {
  return cards
    .map((c) => {
      const set = c.set ? c.set.toUpperCase() : "";
      const cn = c.collectorNumber ? cleanCollectorNumber(c.collectorNumber) : "";
      if (set && cn) return `${c.quantity} [${set}:${cn}] ${c.name}`;
      return `${c.quantity} ${c.name}`;
    })
    .join("\n");
}

export function formatArena(cards: CardEntry[]): string {
  const lines = ["Deck"];
  for (const c of cards) {
    if (c.set && c.collectorNumber) {
      const cn = cleanCollectorNumber(c.collectorNumber);
      lines.push(`${c.quantity} ${c.name} (${c.set.toUpperCase()}) ${cn}`);
    } else {
      lines.push(`${c.quantity} ${c.name}`);
    }
  }
  return lines.join("\n");
}

export const EXPORT_FORMATS: ExportFormat[] = [
  { id: "names", label: "Card Names (.txt)", filename: "manadrain-list.txt", mimeType: "text/plain", format: formatCardNames },
  { id: "csv", label: "Comma-Separated (.csv)", filename: "manadrain-list.csv", mimeType: "text/csv", format: formatCsv },
  { id: "forge", label: "Forge (.dck)", filename: "manadrain-list.dck", mimeType: "text/plain", format: formatForge },
  { id: "mtgo", label: "MTGO (.txt)", filename: "manadrain-list-mtgo.txt", mimeType: "text/plain", format: formatMtgo },
  { id: "xmage", label: "XMage (.dck)", filename: "manadrain-list-xmage.dck", mimeType: "text/plain", format: formatXmage },
  { id: "arena", label: "Arena (.txt)", filename: "manadrain-list-arena.txt", mimeType: "text/plain", format: formatArena },
];
