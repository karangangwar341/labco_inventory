'use client';

export interface ClientCoordinateToken {
  text: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  page?: number;
}

export interface PreparedBillFile {
  mimeType: string;
  dataUrl: string;
  filename?: string;
}

export interface PreparedDocumentPayload {
  kind: 'image' | 'raw-pdf' | 'text-pdf' | 'scanned-pdf' | 'tabular';
  files?: PreparedBillFile[];
  images?: string[];
  extractedText?: string;
  tokens?: ClientCoordinateToken[];
  structuredItems?: Array<{
    rawName: string;
    categoryHint?: string | null;
    quantity: number;
    requestedQuantity?: number;
    suppliedQuantity?: number;
    unit?: string | null;
    department?: string | null;
    indentNumber?: string | null;
    notes?: string | null;
  }>;
}

const MAX_PAGES = 5;
const MAX_IMAGE_DIMENSION = 1024;
// Keep raw PDF uploads under serverless payload limits (~4.5 MB JSON body on Vercel)
const MAX_RAW_PDF_BYTES = 3.1 * 1024 * 1024;

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

async function compressImageDataUrl(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(img.width, img.height));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function renderPdfForFallback(
  file: File,
  onStatus?: (message: string) => void,
): Promise<{ images: string[]; extractedText?: string; tokens?: ClientCoordinateToken[] }> {
  onStatus?.('Rendering PDF pages for fallback scanner...');
  const pdfjsLib = await import('pdfjs-dist');
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const pageCount = Math.min(pdf.numPages, MAX_PAGES);

  const tokens: ClientCoordinateToken[] = [];
  const textLines: string[] = [];
  const images: string[] = [];

  for (let p = 1; p <= pageCount; p++) {
    onStatus?.(`Preparing PDF page ${p} of ${pageCount}...`);
    const page = await pdf.getPage(p);
    const baseViewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();

    for (const item of textContent.items as any[]) {
      const str = typeof item.str === 'string' ? item.str.trim() : '';
      if (!str) continue;
      const tx = item.transform;
      const x = Array.isArray(tx) ? Number(tx[4]) || 0 : 0;
      const yFromBottom = Array.isArray(tx) ? Number(tx[5]) || 0 : 0;
      const y = baseViewport.height - yFromBottom;
      tokens.push({
        text: str,
        x,
        y,
        width: Number(item.width) || undefined,
        height: Number(item.height) || undefined,
        page: p,
      });
      textLines.push(str);
    }

    const renderViewport = page.getViewport({ scale: 2.0 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(renderViewport.width);
    canvas.height = Math.round(renderViewport.height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      await page.render({ canvasContext: ctx, viewport: renderViewport, canvas } as any).promise;
      images.push(canvas.toDataURL('image/jpeg', 0.88));
    }
  }

  const combinedText = textLines.join(' ').trim();
  let formattedText: string | undefined;
  if (combinedText.length >= 25) {
    const byPageAndY = new Map<string, ClientCoordinateToken[]>();
    for (const t of tokens) {
      const rowKey = `${t.page}:${Math.round(t.y / 6) * 6}`;
      const list = byPageAndY.get(rowKey) || [];
      list.push(t);
      byPageAndY.set(rowKey, list);
    }
    formattedText = [...byPageAndY.values()]
      .map((row) =>
        row
          .slice()
          .sort((a, b) => a.x - b.x)
          .map((t) => t.text)
          .join(' '),
      )
      .join('\n');
  }

  return {
    images,
    ...(formattedText ? { extractedText: formattedText, tokens } : {}),
  };
}

export async function prepareDocumentForScan(
  file: File,
  onStatus?: (message: string) => void,
): Promise<PreparedDocumentPayload> {
  const mime = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();
  const isPdf = mime === 'application/pdf' || name.endsWith('.pdf');
  const isTabular =
    mime.includes('csv') ||
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    name.endsWith('.csv') ||
    name.endsWith('.xlsx') ||
    name.endsWith('.xls');
  const isImage =
    mime.startsWith('image/') ||
    name.endsWith('.png') ||
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.webp');

  if (!isPdf && !isImage && !isTabular) {
    throw new Error('Unsupported file format. Upload a PDF, CSV, Excel, or image (PNG, JPG, WEBP) bill.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('File is too large (max 15 MB).');
  }

  if (isTabular) {
    onStatus?.('Parsing CSV / Excel spreadsheet...');
    const XLSX = await import('xlsx');
    const arrayBuffer = await file.arrayBuffer();
    const workbook = XLSX.read(arrayBuffer, { type: 'array' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName || !workbook.Sheets[firstSheetName]) {
      throw new Error('The uploaded spreadsheet has no sheets.');
    }
    const sheet = workbook.Sheets[firstSheetName];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

    const pickField = (row: Record<string, unknown>, keys: string[]): string => {
      for (const [k, v] of Object.entries(row)) {
        const norm = k.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
        if (keys.some((target) => norm === target || norm.includes(target))) {
          const str = String(v ?? '').trim();
          if (str) return str;
        }
      }
      return '';
    };

    const structuredItems: NonNullable<PreparedDocumentPayload['structuredItems']> = [];
    for (const row of rows) {
      const rawName = pickField(row, ['productname', 'product', 'itemname', 'item', 'description', 'particulars', 'material', 'name']);
      const reqRaw = pickField(row, ['requestedqty', 'requestedquantity', 'reqqty', 'indentedqty', 'requested']);
      const supRaw = pickField(row, ['suppliedqty', 'suppliedquantity', 'issuedqty', 'issuedquantity', 'supplyqty', 'supplied', 'issued']);
      const qtyRaw = pickField(row, ['quantity', 'qty', 'count', 'nos', 'amountqty']) || supRaw || reqRaw;
      const requestedQuantity = Number(reqRaw.replace(/,/g, ''));
      const suppliedQuantity = Number(supRaw.replace(/,/g, ''));
      const baseQty = Number(qtyRaw.replace(/,/g, ''));
      const quantity =
        Number.isFinite(suppliedQuantity) && suppliedQuantity > 0
          ? suppliedQuantity
          : Number.isFinite(baseQty) && baseQty > 0
            ? baseQty
            : Number.isFinite(requestedQuantity) && requestedQuantity > 0
              ? requestedQuantity
              : 0;
      if (!rawName || quantity <= 0) continue;
      const categoryHint = pickField(row, ['category', 'subcategory', 'brand', 'group']) || null;
      const unit = pickField(row, ['unit', 'uom', 'unitname', 'pack']) || null;
      const department = pickField(row, ['department', 'dept', 'ward', 'section', 'receivingdept']) || null;
      const indentNumber = pickField(row, ['indentno', 'indentnumber', 'indent', 'slipno', 'reqno']) || null;
      const notes = pickField(row, ['notes', 'note', 'remarks', 'remark']) || null;
      structuredItems.push({
        rawName,
        categoryHint,
        quantity,
        ...(Number.isFinite(requestedQuantity) && requestedQuantity > 0 ? { requestedQuantity } : {}),
        ...(Number.isFinite(suppliedQuantity) && suppliedQuantity >= 0 ? { suppliedQuantity } : {}),
        unit,
        ...(department ? { department } : {}),
        ...(indentNumber ? { indentNumber } : {}),
        ...(notes ? { notes } : {}),
      });
    }

    if (structuredItems.length > 0) {
      return { kind: 'tabular', structuredItems };
    }

    const fallbackCsv = XLSX.utils.sheet_to_csv(sheet);
    return { kind: 'tabular', extractedText: fallbackCsv };
  }

  if (isImage) {
    onStatus?.('Preparing image for AI scanning...');
    const rawDataUrl = await readFileAsDataUrl(file);
    const compressed = await compressImageDataUrl(rawDataUrl);
    return {
      kind: 'image',
      images: [compressed],
    };
  }

  // PDF: send native PDF directly if within serverless payload limit (Gemini & ChatGPT read PDFs directly!)
  if (file.size <= MAX_RAW_PDF_BYTES) {
    onStatus?.('Preparing PDF for direct AI reading...');
    const pdfDataUrl = await readFileAsDataUrl(file);
    return {
      kind: 'raw-pdf',
      files: [{ mimeType: 'application/pdf', dataUrl: pdfDataUrl, filename: file.name }],
    };
  }

  // Oversized PDF fallback: render pages & extract coordinate text
  const fallback = await renderPdfForFallback(file, onStatus);
  return {
    kind: fallback.extractedText ? 'text-pdf' : 'scanned-pdf',
    images: fallback.images,
    extractedText: fallback.extractedText,
    tokens: fallback.tokens,
  };
}

export async function runBrowserOcrFallback(
  images: string[],
  onStatus?: (message: string) => void,
): Promise<{ rawText: string; tokens: ClientCoordinateToken[] }> {
  onStatus?.('Initializing local browser OCR engine...');
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');

  const tokens: ClientCoordinateToken[] = [];
  const textParts: string[] = [];

  try {
    for (let i = 0; i < images.length; i++) {
      onStatus?.(`Running local OCR on page ${i + 1} of ${images.length}...`);
      const res = await worker.recognize(images[i], {}, { text: true, blocks: true });
      if (res?.data?.text) {
        textParts.push(res.data.text);
      }
      const extractedWords: Array<{ text?: string; bbox?: { x0: number; y0: number; x1: number; y1: number } }> = [];
      const blocks = res?.data?.blocks;
      if (Array.isArray(blocks)) {
        for (const block of blocks) {
          for (const para of block.paragraphs || []) {
            for (const line of para.lines || []) {
              for (const w of line.words || []) {
                extractedWords.push(w);
              }
            }
          }
        }
      } else if (Array.isArray((res?.data as any)?.words)) {
        extractedWords.push(...((res?.data as any).words));
      }

      for (const word of extractedWords) {
        const text = String(word.text || '').trim();
        const bbox = word.bbox;
        if (!text || !bbox) continue;
        tokens.push({
          text,
          x: bbox.x0,
          y: bbox.y0,
          width: Math.max(1, bbox.x1 - bbox.x0),
          height: Math.max(1, bbox.y1 - bbox.y0),
          page: i + 1,
        });
      }
    }
  } finally {
    await worker.terminate();
  }

  return {
    rawText: textParts.join('\n'),
    tokens,
  };
}
