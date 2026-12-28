import { strToU8, zipSync } from 'fflate';
// Small, single-sheet XLSX. Only internal row numbers enter formula expressions.
// Catalogue values, including strings beginning with '=', always use inline text.
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
export function label(address: string, value: string, style = 0) {
  const text = value
    .replace(/_x[0-9a-f]{4}_/gi, (match) => '_x005F_' + match.slice(1))
    .replace(/[\p{Cc}\uFFFE\uFFFF]/gu, ' ')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return `<c r="${address}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${text}</t></is></c>`;
}

// Excel can silently round Decimal128 values. Stop instead of changing the reported amount.
export function numeric(address: string, raw: string) {
  const parts = /^(\d+)(?:\.(\d+))?(?:e[+-]?\d+)?$/i.exec(raw);
  const digits = parts && (parts[1] + (parts[2] ?? '')).replace(/^0+|0+$/g, '');
  const n = Number(raw);
  if (
    digits == null ||
    digits.length > 15 ||
    !Number.isFinite(n) ||
    n > 1e307 ||
    (digits && n < 1e-307)
  ) {
    throw new RangeError('Unsupported Excel precision');
  }
  return `<c r="${address}" s="3"><v>${raw}</v></c>`;
}

export function formula(address: string, expression: string, style: number) {
  return `<c r="${address}" s="${style}"><f>${expression}</f></c>`;
}

export function row(n: number, cells: string, height = 14) {
  return `<row r="${n}" ht="${height}" customHeight="1">${cells}</row>`;
}

const styles = `<styleSheet xmlns="${main}">
<fonts count="3"><font><sz val="10"/><name val="Helvetica Neue"/></font>
<font><b/><sz val="14"/><color rgb="FF11213E"/><name val="Helvetica Neue"/></font>
<font><b/><sz val="10"/><color rgb="FF11213E"/><name val="Helvetica Neue"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE5EFFB"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border/><border><bottom style="thin"><color rgb="FFB5CBE3"/></bottom></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf xfId="0" fontId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf xfId="0" fontId="1" borderId="1" applyBorder="1" applyFont="1"/>
<xf xfId="0" fontId="2" fillId="2" applyFill="1" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf xfId="0" numFmtId="0" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf xfId="0" numFmtId="4" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf xfId="0" fontId="2" fillId="2" numFmtId="4" applyNumberFormat="1" applyFill="1" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function relationships(links: string[][]) {
  return `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links.map(([kind, target], index) => `<Relationship Id="rId${index + 1}" Type="${rel}/${kind}" Target="${target}"/>`).join('')}</Relationships>`;
}

export function singleSheet(
  rows: string[],
  widths: number[],
  title:
    | 'Balances'
    | 'Trading report'
    | 'Purchase order'
    | 'Goods received'
    | 'Draft sale'
    | 'Sales order'
    | 'Posted delivery'
    | 'Delivery reversal'
    | 'Customer return'
    | 'Delivery draft',
  pane = 'D7',
) {
  const sheet = `<worksheet xmlns="${main}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
    <sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane xSplit="3" ySplit="6" topLeftCell="${pane}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>
    <cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
    <sheetData>${rows.join('')}</sheetData>
    <pageMargins left="0.25" right="0.25" top="0.25" bottom="0.25" header="0" footer="0"/>
    <pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  return zipSync({
    '[Content_Types].xml':
      strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="${mime}.sheet.main+xml"/>
    <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}.worksheet+xml"/>
    <Override PartName="/xl/styles.xml" ContentType="${mime}.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(relationships([['officeDocument', 'xl/workbook.xml']])),
    'xl/workbook.xml': strToU8(
      `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="${title}" sheetId="1" r:id="rId1"/></sheets><calcPr calcMode="autoNoTable" fullCalcOnLoad="1"/></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      relationships([
        ['worksheet', 'worksheets/sheet1.xml'],
        ['styles', 'styles.xml'],
      ]),
    ),
    'xl/styles.xml': strToU8(styles),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  });
}

export function downloadSheet(bytes: Uint8Array, fileName: string) {
  const file = new Blob([new Uint8Array(bytes)], {
    type: mime + '.sheet',
  });
  const url = URL.createObjectURL(file);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
