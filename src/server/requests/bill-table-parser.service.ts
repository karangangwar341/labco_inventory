import { Injectable } from '@nestjs/common';

export interface CoordinateToken {
  text: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  page?: number;
}

export interface ParsedBillItem {
  lineIndex: number;
  rawText: string;
  rawName: string;
  categoryHint: string | null;
  quantity: number;
  unit: string | null;
}

export interface ParsedBillResult {
  invoiceReference: string | null;
  items: ParsedBillItem[];
}

const NOISE_LINE_PATTERNS = [
  /\b(sub\s*-?\s*total|grand\s*total|net\s*amount|total\s*amount|amount\s*payable|balance\s*due|round\s*off)\b/i,
  /\b(cgst|sgst|igst|vat|gstin|gst\s*@|taxable\s*value|tax\s*amount|discount|hsn|sac)\b/i,
  /\b(authorized\s*signatory|thank\s*you|terms\s*&?\s*conditions|bank\s*details|ifsc|account\s*no)\b/i,
  /\b(phone|tel|mob|mobile|email|www\.|https?:\/\/|bill\s*to|ship\s*to)\b/i,
  /^(invoice|bill|challan|tax\s*invoice|proforma|receipt|date|page\s*\d+)\b/i,
];

const HEADER_KEYWORDS = {
  serial: /^(?:sr\.?|s\.?no\.?|sl\.?\s*no\.?|#)$/i,
  description: /\b(item|product|description|particulars|material|goods|name|commodity)\b/i,
  quantity: /\b(qty|qnty|quantity|nos|pcs|units|count|ordered|dispatched)\b/i,
  unit: /\b(unit|uom|pkg|pack)\b/i,
  price: /\b(rate|price|mrp|amount|total|value|tax|gst|disc|net)\b/i,
};

const KNOWN_UNITS =
  '(?:kgs?|g|gm|gms|grams?|mg|l|ltr|ltrs|litre|litres|ml|pcs|pc|pieces?|nos|no|units?|box|boxes|pack|packs|pkt|pkts|pouch|pouches|bottle|bottles|btl|btls|vial|vials|bag|bags|roll|rolls|sheet|sheets|pad|pads|sachet|sachets|can|cans|drum|drums|set|sets|pair|pairs|kit|kits|strips?|tabs?|tablets?|caps?|capsules?|ampoules?|tubes?|jars?|cartons?|ctn)';

@Injectable()
export class BillTableParserService {
  extractInvoiceReference(rawText: string): string | null {
    const match = rawText.match(
      /\b(?:invoice|inv|bill|challan|po|ref)(?:\s+no\.?|\s+number|\s*#|\s*:)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9\-\/]{2,24})\b/i,
    );
    return match ? `Bill/Ref: ${match[1].trim()}` : null;
  }

  parseFromTokensOrText(params: {
    tokens?: CoordinateToken[];
    rawText?: string;
  }): ParsedBillResult {
    const tokens = params.tokens || [];
    const rawText = params.rawText || '';

    if (tokens.length > 0) {
      const tokenLines = this.reconstructRows(tokens);
      const textFromTokens = tokenLines.map((row) => row.map((t) => t.text).join(' ')).join('\n');
      const invoiceReference = this.extractInvoiceReference(textFromTokens || rawText);

      const tableItems = this.parseCoordinateRows(tokenLines);
      if (tableItems.length > 0) {
        return { invoiceReference, items: tableItems };
      }

      const fallbackItems = this.parsePlainTextLines(textFromTokens);
      return { invoiceReference, items: fallbackItems };
    }

    const invoiceReference = this.extractInvoiceReference(rawText);
    return {
      invoiceReference,
      items: this.parsePlainTextLines(rawText),
    };
  }

  private reconstructRows(tokens: CoordinateToken[]): CoordinateToken[][] {
    const byPage = new Map<number, CoordinateToken[]>();
    for (const token of tokens) {
      if (!token.text || !token.text.trim()) continue;
      const page = token.page ?? 1;
      const list = byPage.get(page) || [];
      list.push(token);
      byPage.set(page, list);
    }

    const allRows: CoordinateToken[][] = [];
    const pages = [...byPage.keys()].sort((a, b) => a - b);

    for (const page of pages) {
      const pageTokens = (byPage.get(page) || []).slice().sort((a, b) => a.y - b.y || a.x - b.x);
      const rows: CoordinateToken[][] = [];

      for (const token of pageTokens) {
        const tolerance = Math.max(6, (token.height || 10) * 0.55);
        const lastRow = rows[rows.length - 1];
        if (lastRow && Math.abs(lastRow[0].y - token.y) <= tolerance) {
          lastRow.push(token);
        } else {
          rows.push([token]);
        }
      }

      for (const row of rows) {
        row.sort((a, b) => a.x - b.x);
        allRows.push(row);
      }
    }

    return allRows;
  }

  private parseCoordinateRows(rows: CoordinateToken[][]): ParsedBillItem[] {
    type ColKind = 'serial' | 'description' | 'quantity' | 'unit' | 'price';
    interface DetectedCol {
      kind: ColKind;
      centerX: number;
      rightX: number;
      minX: number;
      maxX: number;
    }

    let headerIdx = -1;
    let detectedCols: DetectedCol[] = [];

    for (let i = 0; i < Math.min(rows.length, 35); i++) {
      const rowText = rows[i].map((t) => t.text).join(' ');
      if (HEADER_KEYWORDS.description.test(rowText) && HEADER_KEYWORDS.quantity.test(rowText)) {
        headerIdx = i;
        const cols: DetectedCol[] = [];
        for (const token of rows[i]) {
          const text = token.text.trim();
          const width = token.width || Math.max(24, text.length * 7);
          const centerX = token.x + width / 2;

          let kind: ColKind | null = null;
          if (HEADER_KEYWORDS.serial.test(text) && !cols.some((c) => c.kind === 'serial')) {
            kind = 'serial';
          } else if (HEADER_KEYWORDS.description.test(text) && !cols.some((c) => c.kind === 'description')) {
            kind = 'description';
          } else if (HEADER_KEYWORDS.quantity.test(text) && !cols.some((c) => c.kind === 'quantity')) {
            kind = 'quantity';
          } else if (HEADER_KEYWORDS.unit.test(text) && !cols.some((c) => c.kind === 'unit')) {
            kind = 'unit';
          } else if (HEADER_KEYWORDS.price.test(text)) {
            kind = 'price';
          }

          if (kind) {
            cols.push({ kind, centerX, rightX: token.x + width, minX: 0, maxX: Infinity });
          }
        }

        if (cols.some((c) => c.kind === 'description') && cols.some((c) => c.kind === 'quantity')) {
          cols.sort((a, b) => a.centerX - b.centerX);
          for (let cIdx = 0; cIdx < cols.length; cIdx++) {
            const prev = cols[cIdx - 1];
            const next = cols[cIdx + 1];
            if (prev) {
              const mid = (prev.centerX + cols[cIdx].centerX) / 2;
              cols[cIdx].minX = prev.kind === 'serial' ? Math.min(mid, prev.rightX + 20) : mid;
            } else {
              cols[cIdx].minX = -Infinity;
            }
            if (next) {
              const mid = (cols[cIdx].centerX + next.centerX) / 2;
              cols[cIdx].maxX = cols[cIdx].kind === 'serial' ? Math.min(mid, cols[cIdx].rightX + 20) : mid;
            } else {
              cols[cIdx].maxX = Infinity;
            }
          }
          detectedCols = cols;
          break;
        }
      }
    }

    const descCol = detectedCols.find((c) => c.kind === 'description');
    const qtyCol = detectedCols.find((c) => c.kind === 'quantity');
    const unitCol = detectedCols.find((c) => c.kind === 'unit');

    if (headerIdx === -1 || !descCol || !qtyCol) {
      return [];
    }

    const items: ParsedBillItem[] = [];
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      const fullLine = row.map((t) => t.text).join(' ').trim();
      if (!fullLine || NOISE_LINE_PATTERNS.some((p) => p.test(fullLine))) continue;

      const tokenCenter = (t: CoordinateToken) => t.x + (t.width || 20) / 2;
      const inCol = (t: CoordinateToken, col: DetectedCol) => {
        const cx = tokenCenter(t);
        return cx >= col.minX && cx < col.maxX;
      };

      const qtyTokens = row.filter((t) => inCol(t, qtyCol));
      const unitTokens = unitCol ? row.filter((t) => inCol(t, unitCol)) : [];
      const descTokens = row.filter((t) => inCol(t, descCol));

      const qtyMatch = qtyTokens
        .map((t) => t.text)
        .join(' ')
        .match(/(\d+(?:[.,]\d+)?)/);
      if (!qtyMatch) continue;

      const quantity = Number(qtyMatch[1].replace(',', '.'));
      if (!Number.isFinite(quantity) || quantity <= 0) continue;

      const rawName = this.cleanProductName(descTokens.map((t) => t.text).join(' '));
      if (!rawName || rawName.length < 2) continue;

      const rawUnitText = unitTokens.map((t) => t.text).join(' ').trim();
      const unitFromQty = qtyTokens
        .map((t) => t.text)
        .join(' ')
        .match(new RegExp(`\\b(${KNOWN_UNITS})\\b`, 'i'));

      items.push({
        lineIndex: items.length,
        rawText: fullLine,
        rawName,
        categoryHint: null,
        quantity,
        unit: rawUnitText || (unitFromQty ? unitFromQty[1] : null),
      });
    }

    return items;
  }

  parsePlainTextLines(rawText: string): ParsedBillItem[] {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 3);

    const items: ParsedBillItem[] = [];
    const trailingExplicitUnitRegex = new RegExp(
      `^(?:\\d{1,3}[.)]?\\s+)?(.+?)\\s+(\\d+(?:\\.\\d+)?)\\s*(${KNOWN_UNITS})\\b\\.?(?:\\s+[\\d.,/%-]+)*$`,
      'i',
    );
    const trailingQtyUnitRegex = new RegExp(
      `^(?:\\d{1,3}[.)]?\\s+)?(.+)\\s+(\\d+(?:\\.\\d+)?)\\s*(${KNOWN_UNITS})?\\.?(?:\\s+[\\d.,]+)*$`,
      'i',
    );
    const leadingQtyUnitRegex = new RegExp(
      `^(\\d+(?:\\.\\d+)?)\\s*(${KNOWN_UNITS})\\.?\\s+(?:of\\s+)?(.+?)$`,
      'i',
    );

    for (const rawLine of lines) {
      const line = rawLine.replace(/[|\t]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (line.length < 3) continue;
      if (NOISE_LINE_PATTERNS.some((p) => p.test(line))) continue;
      if (HEADER_KEYWORDS.description.test(line) && HEADER_KEYWORDS.quantity.test(line)) continue;

      let rawName = '';
      let quantity = 0;
      let unit: string | null = null;

      // Strip currency/price columns at the end like "120.00 1,200.00" or "Rs. 500"
      const strippedPrices = line
        .replace(/(?:rs\.?|inr|usd|\$|₹)\s*\d[\d,]*(?:\.\d+)?/gi, '')
        .replace(/(?:\s+\d[\d,]*\.\d{2}){1,3}\s*$/, '')
        .trim();

      const mExplicit = strippedPrices.match(trailingExplicitUnitRegex);
      if (mExplicit) {
        rawName = this.cleanProductName(mExplicit[1]);
        quantity = Number(mExplicit[2]);
        unit = mExplicit[3] || null;
      } else {
        const m1 = strippedPrices.match(trailingQtyUnitRegex);
        if (m1) {
          rawName = this.cleanProductName(m1[1]);
          quantity = Number(m1[2]);
          unit = m1[3] || null;
        } else {
          const withoutSerial = strippedPrices.replace(/^\d{1,3}[.)]\s+/, '').trim();
          const m2 = withoutSerial.match(leadingQtyUnitRegex);
          if (m2) {
            quantity = Number(m2[1]);
            unit = m2[2] || null;
            rawName = this.cleanProductName(m2[3]);
          }
        }
      }

      if (!rawName || rawName.length < 2 || !Number.isFinite(quantity) || quantity <= 0) {
        continue;
      }
      // Skip likely dates or phone numbers parsed as quantities
      if (/^\d{4}$/.test(String(quantity)) && quantity >= 1900 && quantity <= 2100) continue;

      items.push({
        lineIndex: items.length,
        rawText: line,
        rawName,
        categoryHint: null,
        quantity,
        unit,
      });
    }

    return items;
  }

  private cleanProductName(text: string): string {
    return text
      .replace(/^\d{1,3}[.)]\s+/, '') // leading serial number "1." or "12)"
      .replace(/\s+/g, ' ')
      .trim();
  }
}
