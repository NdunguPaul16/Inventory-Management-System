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
export function numeric(address: string, raw: string, style = 3) {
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
  return `<c r="${address}" s="${style}"><v>${raw}</v></c>`;
}

export function formula(address: string, expression: string, style: number) {
  const safe = expression.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<c r="${address}" s="${style}"><f>${safe}</f></c>`;
}

export function row(n: number, cells: string, height = 14) {
  return `<row r="${n}" ht="${height}" customHeight="1">${cells}</row>`;
}

const styles = `<styleSheet xmlns="${main}">
<fonts count="4"><font><sz val="10"/><name val="Helvetica Neue"/></font>
<font><b/><sz val="14"/><color rgb="FF11213E"/><name val="Helvetica Neue"/></font>
<font><b/><sz val="10"/><color rgb="FF11213E"/><name val="Helvetica Neue"/></font>
<font><sz val="10"/><color rgb="FF18449A"/><name val="Helvetica Neue"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE5EFFB"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF1C2"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border/><border><bottom style="thin"><color rgb="FFB5CBE3"/></bottom></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="10">
<xf xfId="0" fontId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf xfId="0" fontId="1" borderId="1" applyBorder="1" applyFont="1"/>
<xf xfId="0" fontId="2" fillId="2" applyFill="1" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf xfId="0" numFmtId="0" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf xfId="0" numFmtId="4" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf xfId="0" fontId="2" fillId="2" numFmtId="4" applyNumberFormat="1" applyFill="1" applyFont="1"/>
<xf xfId="0" fontId="3" fillId="3" applyFont="1" applyFill="1" applyProtection="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/><protection locked="0"/></xf>
<xf xfId="0" numFmtId="4" fontId="3" fillId="3" applyFont="1" applyFill="1" applyNumberFormat="1" applyProtection="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/><protection locked="0"/></xf>
<xf xfId="0" numFmtId="4" applyNumberFormat="1" applyProtection="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/><protection locked="0"/></xf>
<xf xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
<dxfs count="1"><dxf><font><b/><color rgb="FF991B1B"/></font><fill><patternFill><bgColor rgb="FFFEE2E2"/></patternFill></fill></dxf></dxfs>
</styleSheet>`;

// Retain the document fonts and palette in readers that use theme styles.
function comparisonTheme() {
  const colors = {
    dk1: '11213E',
    lt1: 'FFFFFF',
    dk2: '334155',
    lt2: 'E5EFFB',
    accent1: '18449A',
    accent2: '0F766E',
    accent3: 'B45309',
    accent4: '64748B',
    accent5: '0369A1',
    accent6: '991B1B',
    hlink: '18449A',
    folHlink: '475569',
  };
  const font = '<a:latin typeface="Helvetica Neue"/><a:ea typeface=""/><a:cs typeface=""/>';
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = '<a:ln w="12700">' + fill + '<a:prstDash val="solid"/></a:ln>';
  return strToU8(`<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Inventory inc">
    <a:themeElements>
    <a:clrScheme name="Inventory inc">${Object.entries(colors)
      .map(([key, rgb]) => `<a:${key}><a:srgbClr val="${rgb}"/></a:${key}>`)
      .join('')}</a:clrScheme>
    <a:fontScheme name="Inventory inc"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme>
    <a:fmtScheme name="Inventory inc"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst>
    <a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst>
    <a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst>
    <a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme>
    </a:themeElements></a:theme>`);
}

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
    | 'Invoice comparison'
    | 'Credit comparison'
    | 'Trading close'
    | 'Customer statement'
    | 'Shift close'
    | 'Customer receipt'
    | 'Reconciliation'
    | 'Billing readiness'
    | 'Posted delivery'
    | 'Delivery reversal'
    | 'Customer return'
    | 'Delivery draft',
  pane = 'D7',
  comparison?: { lastLine: number; lastRow: number },
) {
  const extra = comparison
    ? `<sheetProtection sheet="1" objects="1" scenarios="1"/>
    <conditionalFormatting sqref="I9:I${comparison.lastLine + 1}"><cfRule type="expression" dxfId="0" priority="1"><formula>I9&lt;&gt;"Matches"</formula></cfRule></conditionalFormatting>`
    : '';
  const print = comparison
    ? `<definedNames>
  <definedName name="_xlnm.Print_Area" localSheetId="0">'${title}'!$B$2:$K$${comparison.lastRow}</definedName>
  <definedName name="_xlnm.Print_Titles" localSheetId="0">'${title}'!$1:$8</definedName>
  </definedNames>`
    : '';
  const sheet = `<worksheet xmlns="${main}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
    <sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane xSplit="3" ySplit="${comparison ? 8 : 6}" topLeftCell="${pane}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>
    <cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
    <sheetData>${rows.join('')}</sheetData>${extra}
    <pageMargins left="0.25" right="0.25" top="0.25" bottom="0.25" header="0" footer="0"/>
    <pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0" ${comparison ? 'paperSize="9"' : ''}/></worksheet>`;
  return zipSync({
    ...(comparison ? { 'xl/theme/theme1.xml': comparisonTheme() } : {}),
    '[Content_Types].xml':
      strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="${mime}.sheet.main+xml"/>
    <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}.worksheet+xml"/>
    <Override PartName="/xl/styles.xml" ContentType="${mime}.styles+xml"/>${comparison ? '<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' : ''}</Types>`),
    '_rels/.rels': strToU8(relationships([['officeDocument', 'xl/workbook.xml']])),
    'xl/workbook.xml': strToU8(
      `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="${title}" sheetId="1" r:id="rId1"/></sheets>${print}<calcPr calcMode="autoNoTable" fullCalcOnLoad="1" ${comparison ? 'iterate="1" iterateCount="100" iterateDelta="0.001"' : ''}/></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      relationships([
        ['worksheet', 'worksheets/sheet1.xml'],
        ['styles', 'styles.xml'],
        ...(comparison ? [['theme', 'theme/theme1.xml']] : []),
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
