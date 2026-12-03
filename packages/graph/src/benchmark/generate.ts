/**
 * The five PDF and two DOCX benchmark fixtures, built in memory as deterministic bytes. Everything is synthetic. The
 * PDFs are hand-positioned text items so the extraction layer (unpdf -> pdf.js) sees real geometry: columns to detect,
 * headers and footers to ignore, a glued text layer, and a scanned page with no text at all.
 */
import type { ResumeFile } from "../extract.js";

type Item = { x: number; y: number; text: string; size?: number };

const esc = (s: string) => s.replace(/[\\()]/g, "\\$&");

function makePdfPages(pages: Item[][]): Uint8Array {
  // Object order: catalog, pages tree, then per page [page, content stream, font].
  const objs: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] /Count ${pages.length} >>`];
  pages.forEach((items) => {
    const content = items.map((it) => `BT /F1 ${it.size ?? 11} Tf ${it.x.toFixed(1)} ${it.y.toFixed(1)} Td (${esc(it.text)}) Tj ET`).join("\n");
    const i = objs.length;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${i + 2} 0 R /Resources << /Font << /F1 ${i + 3} 0 R >> >> >>`);
    objs.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  });
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

// ---- zip (for DOCX) --------------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : (c >>> 1); t[n] = c >>> 0; }
  return t;
})();
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

function zip(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];
  const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  for (const [name, body] of Object.entries(files)) {
    const nameB = enc.encode(name), data = enc.encode(body), crc = crc32(data);
    const local = Uint8Array.from([...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nameB.length), ...u16(0), ...nameB]);
    parts.push(local, data);
    central.push(Uint8Array.from([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nameB.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...nameB]));
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = Uint8Array.from([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(central.length), ...u16(central.length), ...u32(centralSize), ...u32(offset), ...u16(0)]);
  return Uint8Array.from([...parts, ...central, end].flatMap((p) => [...p]));
}

// ---- DOCX ------------------------------------------------------------------------------------------------------------

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
const RELS = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
const W = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
const para = (l: string) => `<w:p><w:r><w:t xml:space="preserve">${xmlEsc(l)}</w:t></w:r></w:p>`;
const bulletPara = (l: string) => `<w:p><w:pPr><w:ind w:left="360"/></w:pPr><w:r><w:t xml:space="preserve">• ${xmlEsc(l)}</w:t></w:r></w:p>`;

/** A DOCX of paragraphs; lines that start with "• " become bullet paragraphs (mammoth reads them as list text). */
function makeDocxParagraphs(lines: string[]): Uint8Array {
  const body = lines.map((l) => (l.startsWith("• ") ? bulletPara(l.slice(2)) : para(l))).join("");
  return zip({
    "[Content_Types].xml": CONTENT_TYPES,
    "_rels/.rels": RELS,
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}</w:body></w:document>`,
  });
}

/** A DOCX whose body is one layout table: rows of cells, each cell a list of paragraph lines. */
function makeDocxTable(rows: string[][][]): Uint8Array {
  const cell = (lines: string[]) => `<w:tc><w:tcPr><w:tcW w:w="4895" w:type="dxa"/></w:tcPr>${lines.map((l) => (l.startsWith("• ") ? bulletPara(l.slice(2)) : para(l))).join("")}</w:tc>`;
  const row = (cells: string[][]) => `<w:tr>${cells.map(cell).join("")}</w:tr>`;
  const body = `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>${rows.map(row).join("")}</w:tbl>`;
  return zip({
    "[Content_Types].xml": CONTENT_TYPES,
    "_rels/.rels": RELS,
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}</w:body></w:document>`,
  });
}

// ---- the fixtures ----------------------------------------------------------------------------------------------------

const TWOCOLUMN: Item[] = [
  { x: 246, y: 752, text: "Lena Voss", size: 16 },
  { x: 170, y: 730, text: "lenavoss@example.com | (415) 555-0127 | San Francisco, CA" },
  { x: 54, y: 700, text: "SUMMARY" },
  { x: 54, y: 686, text: "Product manager for analytics products." },
  { x: 54, y: 674, text: "8 years across SaaS and healthcare." },
  { x: 54, y: 644, text: "EXPERIENCE" },
  { x: 54, y: 624, text: "Senior Product Manager" },
  { x: 54, y: 610, text: "Redwood Analytics" },
  { x: 54, y: 596, text: "Jun 2021 - Present" },
  { x: 62, y: 582, text: "- Own the reporting suite (900 accounts)." },
  { x: 62, y: 568, text: "- Led 5 PMs and 9 engineers on 3 products." },
  { x: 54, y: 540, text: "Product Manager" },
  { x: 54, y: 526, text: "Clearwater Health" },
  { x: 54, y: 512, text: "Jul 2018 - Jun 2021" },
  { x: 62, y: 498, text: "- Shipped scheduling for 40 clinics." },
  { x: 62, y: 484, text: "- Weekly active users up 2.1x." },
  { x: 54, y: 456, text: "Associate Product Manager" },
  { x: 54, y: 442, text: "Brightline Tools" },
  { x: 54, y: 428, text: "2016 - 2018" },
  { x: 62, y: 414, text: "- Built the onboarding funnel dashboard." },
  { x: 360, y: 700, text: "CONTACT" },
  { x: 360, y: 686, text: "lenavoss@example.com" },
  { x: 360, y: 672, text: "(415) 555-0127" },
  { x: 360, y: 658, text: "San Francisco, CA" },
  { x: 360, y: 644, text: "linkedin.com/in/lenavoss" },
  { x: 360, y: 610, text: "SKILLS" },
  { x: 360, y: 596, text: "SQL, Tableau, Amplitude, Figma" },
  { x: 360, y: 582, text: "Roadmapping, A/B Testing, SQL" },
  { x: 360, y: 548, text: "EDUCATION" },
  { x: 360, y: 534, text: "B.A. in Economics" },
  { x: 360, y: 520, text: "UC Davis, 2015 - 2019" },
  { x: 54, y: 60, text: "References available on request" },
];

const HEADERS_FOOTERS_P1: Item[] = [
  { x: 54, y: 760, text: "Harper Lane - Resume", size: 9 },
  { x: 54, y: 720, text: "Harper Lane", size: 14 },
  { x: 54, y: 700, text: "harper.lane@example.com | (202) 555-0174 | Washington, DC" },
  { x: 54, y: 672, text: "EXPERIENCE" },
  { x: 54, y: 652, text: "Senior Systems Engineer" },
  { x: 54, y: 638, text: "Pinnacle Aerospace" },
  { x: 54, y: 624, text: "Jan 2021 - Present" },
  { x: 62, y: 610, text: "- Own flight-software integration for 3 satellite programs." },
  { x: 62, y: 596, text: "- Cut integration test time 55% with a hardware simulator." },
  { x: 54, y: 572, text: "Systems Engineer" },
  { x: 54, y: 558, text: "Pinnacle Aerospace" },
  { x: 54, y: 544, text: "Jul 2018 - Jan 2021" },
  { x: 62, y: 530, text: "- Wrote telemetry decoders in Python and C++." },
  { x: 54, y: 506, text: "Embedded Engineer" },
  { x: 54, y: 492, text: "Corvid Instruments" },
  { x: 54, y: 478, text: "2016 - 2018" },
  { x: 62, y: 464, text: "- Firmware for lab instruments (C)." },
  { x: 54, y: 436, text: "EDUCATION" },
  { x: 54, y: 422, text: "B.S. in Aerospace Engineering, Virginia Tech, 2012 - 2016" },
  { x: 54, y: 394, text: "SKILLS" },
  { x: 54, y: 380, text: "C++, Python, Linux, MQTT, Git" },
  { x: 250, y: 30, text: "Page 1 of 2", size: 9 },
];

const HEADERS_FOOTERS_P2: Item[] = [
  { x: 54, y: 760, text: "Harper Lane - Resume", size: 9 },
  { x: 54, y: 700, text: "CERTIFICATIONS" },
  { x: 54, y: 686, text: "Security+, 2020" },
  { x: 54, y: 672, text: "AWS Cloud Practitioner, 2021" },
  { x: 250, y: 30, text: "Page 2 of 2", size: 9 },
];

const POOR_TEXT_LAYER: Item[] = [
  { x: 54, y: 750, text: "Owen Marsh", size: 14 },
  { x: 54, y: 730, text: "owen.marsh@example.com|(404)555-0195|Atlanta,GA" },
  { x: 54, y: 702, text: "EXPERIENCE" },
  { x: 54, y: 682, text: "DataEngineer|PeachtreeLogistics|Mar2022-Present" },
  { x: 62, y: 668, text: "- Builtthedbtmodelsforthefreighttelemetrywarehouse(300GB/day)." },
  { x: 62, y: 654, text: "- MigratedRedshifttoSnowflake;saved$180K/year." },
  { x: 54, y: 630, text: "AnalyticsEngineer|HolleranMedia|Jun2020-Feb2022" },
  { x: 62, y: 616, text: "- OwnedLookermodelingfor200dashboards." },
  { x: 54, y: 592, text: "DataAnalyst|HolleranMedia|2019-2020" },
  { x: 62, y: 578, text: "- SQLandPythonfortheemailmarketingteam." },
  { x: 54, y: 550, text: "EDUCATION" },
  { x: 54, y: 536, text: "B.S.inStatistics,GeorgiaInstituteofTechnology,2015-2019" },
  { x: 54, y: 508, text: "SKILLS" },
  { x: 54, y: 494, text: "SQL,Python,dbt,Snowflake,Redshift,Looker" },
];

const MULTIPAGE_P1: Item[] = [
  { x: 54, y: 752, text: "Priya Raghunathan", size: 15 },
  { x: 54, y: 732, text: "priya.raghunathan@example.com | (408) 555-0111 | San Jose, CA" },
  { x: 54, y: 714, text: "linkedin.com/in/priyaraghunathan | github.com/priyar" },
  { x: 54, y: 686, text: "EXPERIENCE" },
  { x: 54, y: 664, text: "Senior Engineering Manager" },
  { x: 260, y: 664, text: "Northstar Cloud" },
  { x: 470, y: 664, text: "Mar 2022 - Present" },
  { x: 62, y: 650, text: "- Manage 4 teams (24 engineers) building the managed Postgres offering." },
  { x: 62, y: 636, text: "- Grew the service from $0 to $40M ARR in 3 years." },
  { x: 54, y: 612, text: "Engineering Manager" },
  { x: 260, y: 612, text: "Northstar Cloud" },
  { x: 470, y: 612, text: "Jan 2020 - Mar 2022" },
  { x: 62, y: 598, text: "- Led the migration of 200 enterprise customers to the new control plane." },
  { x: 62, y: 584, text: "- Hired 11 engineers; two promoted to senior." },
  { x: 54, y: 560, text: "Staff Software Engineer" },
  { x: 260, y: 560, text: "Northstar Cloud" },
  { x: 470, y: 560, text: "2018 - Jan 2020" },
  { x: 62, y: 546, text: "- Designed the multi-tenant storage engine (Go, RocksDB)." },
  { x: 54, y: 522, text: "Software Engineer" },
  { x: 260, y: 522, text: "Trellis Data" },
  { x: 470, y: 522, text: "Jul 2015 - 2018" },
  { x: 62, y: 508, text: "- Built ETL for marketing data (Python, Airflow)." },
];

const MULTIPAGE_P2: Item[] = [
  { x: 54, y: 740, text: "EDUCATION" },
  { x: 54, y: 726, text: "M.S. in Computer Science, San Jose State University, 2013 - 2015" },
  { x: 54, y: 712, text: "B.S. in Computer Science, UC Santa Cruz, 2009 - 2013" },
  { x: 54, y: 684, text: "CERTIFICATIONS" },
  { x: 54, y: 670, text: "CKA, 2021" },
  { x: 54, y: 642, text: "SKILLS" },
  { x: 54, y: 628, text: "Go, Python, PostgreSQL, RocksDB, Airflow, Kubernetes, Terraform" },
];

const CLASSIC_DOCX = [
  "Ava Robinson",
  "ava.robinson@example.com | (312) 555-0161 | Chicago, IL",
  "EXPERIENCE",
  "Marketing Manager | Fieldbrook Gear | May 2021 - Present",
  "• Own digital marketing for a $12M DTC brand; ROAS up 2.4x.",
  "• Manage a team of 3 and a $600K annual budget.",
  "Marketing Specialist | Fieldbrook Gear | Aug 2018 - May 2021",
  "• Ran paid social; CAC down 31%.",
  "Marketing Coordinator | Lakeview Apparel | Jun 2016 - Aug 2018",
  "• Email campaigns for 150K subscribers.",
  "EDUCATION",
  "B.A. in Marketing, DePaul University, 2012 - 2016",
  "SKILLS",
  "Paid Social, SEO, Google Ads, Mailchimp, Analytics",
];

const LAYOUT_TABLE_DOCX = [
  [
    ["Marcus Adeyemi", "marcus.adeyemi@example.com | (773) 555-0182 | Chicago, IL"],
    ["SKILLS", "Python, SQL, Airflow, Snowflake, dbt, Git"],
  ],
  [
    [
      "EXPERIENCE",
      "Analytics Engineer | Wicker Park Retail | Feb 2022 - Present",
      "• Own the retail analytics warehouse; 300 dbt models.",
      "• Cut Snowflake spend 38% by pruning partitions.",
      "Data Analyst | Wicker Park Retail | Sep 2020 - Feb 2022",
      "• Built the marketing attribution dashboard (SQL, Tableau).",
      "Data Analyst | Bridgeway Health | Jul 2018 - Sep 2020",
      "• Claims reporting in SQL for 5 clinics.",
    ],
    [
      "EDUCATION",
      "B.S. in Information Systems, University of Illinois Chicago, 2014 - 2018",
      "CERTIFICATIONS",
      "Google Cloud Certified Professional Data Engineer, 2023",
    ],
  ],
];

export type GeneratedFixture = { id: string; name: string; mime: string; bytes: Uint8Array };

/** A one-page PDF of positioned text items, for layout tests. */
export function makePositionedPdf(items: Item[]): Uint8Array {
  return makePdfPages([items]);
}

export const GENERATED_FIXTURES: GeneratedFixture[] = [
  { id: "23-twocolumn", name: "23-twocolumn.pdf", mime: "application/pdf", bytes: makePdfPages([TWOCOLUMN]) },
  { id: "24-headers-footers", name: "24-headers-footers.pdf", mime: "application/pdf", bytes: makePdfPages([HEADERS_FOOTERS_P1, HEADERS_FOOTERS_P2]) },
  { id: "25-poor-text-layer", name: "25-poor-text-layer.pdf", mime: "application/pdf", bytes: makePdfPages([POOR_TEXT_LAYER]) },
  { id: "26-scanned", name: "26-scanned.pdf", mime: "application/pdf", bytes: makePdfPages([[]]) },
  { id: "27-multipage-senior", name: "27-multipage-senior.pdf", mime: "application/pdf", bytes: makePdfPages([MULTIPAGE_P1, MULTIPAGE_P2]) },
  { id: "28-classic-docx", name: "28-classic-docx.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", bytes: makeDocxParagraphs(CLASSIC_DOCX) },
  { id: "29-layout-table-docx", name: "29-layout-table-docx.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", bytes: makeDocxTable(LAYOUT_TABLE_DOCX) },
];

export function generatedFixture(id: string): GeneratedFixture | undefined {
  return GENERATED_FIXTURES.find((f) => f.id === id);
}

export function asResumeFile(f: GeneratedFixture): ResumeFile {
  return { name: f.name, mime: f.mime, bytes: f.bytes };
}
