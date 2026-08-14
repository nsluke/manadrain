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

/**
 * Arena only accepts a purely numeric collector number. Anything else (e.g.
 * "260★" promo variants, "12a" split-card halves) must be dropped rather than
 * silently mangled into a different printing.
 */
function arenaCollectorNumber(cn: string): string | null {
  // Test the raw value, not the stripped one: cleaning "260★" first would
  // yield "260", which is a different — real — printing.
  const trimmed = cn.trim();
  return /^\d+$/.test(trimmed) ? trimmed : null;
}

/**
 * Quote every CSV field. Leaving the set code and collector number bare meant a
 * comma in either one shifted every following column.
 *
 * Fields starting with =, +, -, @ or a control character are prefixed with a
 * single quote so spreadsheets treat them as text instead of executing them as
 * a formula.
 */
function csvField(value: string): string {
  const needsGuard = /^[=+\-@\t\r]/.test(value);
  const guarded = needsGuard ? `'${value}` : value;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export function formatCardNames(cards: CardEntry[]): string {
  const lines: string[] = [];
  for (const c of cards) {
    for (let i = 0; i < c.quantity; i++) lines.push(c.name);
  }
  return lines.join("\n");
}

export function formatCsv(cards: CardEntry[]): string {
  const rows = ["Count,Name,Set,Collector Number,Foil"];
  for (const c of cards) {
    rows.push(
      [
        csvField(String(c.quantity)),
        csvField(c.name),
        csvField(c.set ? c.set.toUpperCase() : ""),
        csvField(c.collectorNumber ? cleanCollectorNumber(c.collectorNumber) : ""),
        csvField(c.foil ? "TRUE" : "FALSE"),
      ].join(","),
    );
  }
  // Excel assumes the system codepage without a BOM, which turns card names
  // like "Æther Vial" or "Márton Stromgald" into mojibake.
  return "﻿" + rows.join("\n");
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
      // XMage's .dck parser expects the [SET:NUM] token on every line, so emit
      // an empty one rather than a bare "N Name" line it would reject.
      return `${c.quantity} [:] ${c.name}`;
    })
    .join("\n");
}

export function formatArena(cards: CardEntry[]): string {
  const lines = ["Deck"];
  for (const c of cards) {
    const cn = c.collectorNumber ? arenaCollectorNumber(c.collectorNumber) : null;
    if (c.set && cn) {
      lines.push(`${c.quantity} ${c.name} (${c.set.toUpperCase()}) ${cn}`);
    } else {
      lines.push(`${c.quantity} ${c.name}`);
    }
  }
  return lines.join("\n");
}

export const EXPORT_FORMATS: ExportFormat[] = [
  { id: "names", label: "Card Names (.txt)", filename: "manadrain-list.txt", mimeType: "text/plain;charset=utf-8", format: formatCardNames },
  { id: "csv", label: "Comma-Separated (.csv)", filename: "manadrain-list.csv", mimeType: "text/csv;charset=utf-8", format: formatCsv },
  { id: "forge", label: "Forge (.dck)", filename: "manadrain-list.dck", mimeType: "text/plain;charset=utf-8", format: formatForge },
  { id: "mtgo", label: "MTGO (.txt)", filename: "manadrain-list-mtgo.txt", mimeType: "text/plain;charset=utf-8", format: formatMtgo },
  { id: "xmage", label: "XMage (.dck)", filename: "manadrain-list-xmage.dck", mimeType: "text/plain;charset=utf-8", format: formatXmage },
  { id: "arena", label: "Arena (.txt)", filename: "manadrain-list-arena.txt", mimeType: "text/plain;charset=utf-8", format: formatArena },
];
