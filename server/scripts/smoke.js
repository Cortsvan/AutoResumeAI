/**
 * Basic end-to-end smoke test for the DOCX pipeline (no network, no AI).
 *   npm run smoke --workspace server
 */
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { openDocx } from '../src/services/documents/package.js';
import { listParagraphs, detectFeatures } from '../src/services/documents/inspect.js';
import { applyEdits } from '../src/services/documents/apply.js';
import { inspectPdfBuffer } from '../src/services/documents/pdf.js';
import { generateResumeDocx } from '../src/services/resumes/generate.js';
import { structureHeuristically } from '../src/services/resumes/structureResume.js';
import { resumeDataSchema } from '../src/services/resumes/schema.js';
import { chatRequestSchema } from '../src/validators/schemas.js';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const run = (text, rpr = '') => `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const para = (inner, ppr = '') => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${inner}</w:p>`;
const bullet = (inner) => para(inner, '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>');

async function buildSample() {
  const body = [
    para(run('Jane Doe', '<w:b/><w:sz w:val="40"/>')),
    para(run('jane@example.com | ') + '<w:hyperlink r:id="rId9">' + run('linkedin.com/in/jane', '<w:color w:val="0563C1"/>') + '</w:hyperlink>'),
    para(run('EXPERIENCE', '<w:b/>')),
    para(run('QA Intern', '<w:b/>') + '<w:r><w:tab/></w:r>' + run('2023 \u2013 2024')),
    bullet(run('Tested ') + run('web appli', '<w:i/>') + run('cations and ', '<w:i/>') + run('reported bugs in Jira.')),
    bullet(run('Responsible for writing test cases.')),
    para(run('PROJECTS', '<w:b/>')),
    '<w:tbl><w:tr><w:tc>' + para(run('Test Automation Project')) + '</w:tc></w:tr></w:tbl>',
    '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>',
  ].join('');
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}</w:body></w:document>`);
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://linkedin.com/in/jane" TargetMode="External"/></Relationships>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

const original = await buildSample();
const docx = await openDocx(original);
const paragraphs = await listParagraphs(docx);
console.log('paragraphs:', paragraphs.map((p) => `${p.id} [${p.section}] ${JSON.stringify(p.text)}`).join('\n  '));

const bulletPara = paragraphs.find((p) => p.text.startsWith('Tested'));
const respPara = paragraphs.find((p) => p.text.startsWith('Responsible'));
const titlePara = paragraphs.find((p) => p.text.startsWith('QA Intern'));
const tablePara = paragraphs.find((p) => p.text.startsWith('Test Automation'));
assert.ok(bulletPara.isListItem, 'bullet detected');
assert.ok(tablePara.inTable, 'table paragraph detected');
assert.equal(titlePara.text, 'QA Intern\t2023 \u2013 2024');

const result = await applyEdits(original, [
  { id: 'a', kind: 'replace', paragraphId: bulletPara.id, expectedText: bulletPara.text, newText: 'Tested web applications and reported 12 bugs in Jira.' },
  { id: 'b', kind: 'replace', paragraphId: respPara.id, expectedText: respPara.text, newText: 'Wrote and maintained test cases.' },
  { id: 'c', kind: 'replace', paragraphId: titlePara.id, expectedText: titlePara.text, newText: 'QA Tester Intern\t2023 \u2013 2024' },
  { id: 'd', kind: 'insert_after', paragraphId: respPara.id, expectedText: 'Wrote and maintained test cases.', newText: 'Practised exploratory testing.' },
  { id: 'e', kind: 'replace', paragraphId: titlePara.id, expectedText: 'does not exist', newText: 'x' },
  { id: 'f', kind: 'replace', paragraphId: titlePara.id, expectedText: 'QA Tester Intern\t2023 \u2013 2024', newText: 'QA Tester Intern 2023' },
]);
console.log('results:', result.results.map((r) => `${r.id}:${r.status}`).join(' '));
assert.equal(result.results.find((r) => r.id === 'a').status, 'applied');
assert.equal(result.results.find((r) => r.id === 'b').status, 'applied');
assert.equal(result.results.find((r) => r.id === 'c').status, 'applied');
assert.equal(result.results.find((r) => r.id === 'd').status, 'applied');
assert.equal(result.results.find((r) => r.id === 'e').status, 'conflict');
assert.equal(result.results.find((r) => r.id === 'f').status, 'unsafe');

const after = result.paragraphs.map((p) => p.text);
console.log('after:', after);
assert.ok(after.includes('Tested web applications and reported 12 bugs in Jira.'));
assert.ok(after.includes('QA Tester Intern\t2023 \u2013 2024'));
assert.ok(after.includes('Practised exploratory testing.'));

const outZip = await JSZip.loadAsync(result.buffer);
const xml = await outZip.file('word/document.xml').async('string');
assert.ok(xml.includes('<w:hyperlink r:id="rId9">'), 'hyperlink preserved');
assert.ok(xml.includes('<w:i/>'), 'italic run formatting preserved');
assert.ok(xml.includes('<w:tbl>'), 'table preserved');
assert.ok(outZip.file('word/_rels/document.xml.rels'), 'relationships preserved');
// The untouched input must not have changed.
const originalAgain = await JSZip.loadAsync(original);
assert.ok((await originalAgain.file('word/document.xml').async('string')).includes('Responsible for writing test cases.'));

// Templates
for (const template of ['classic', 'modern', 'compact']) {
  const data = resumeDataSchema.parse({
    contact: { name: 'Jane Doe', headline: 'QA Tester', email: 'jane@example.com', phone: '+1 555 0100', location: 'Austin, TX', links: [{ label: 'GitHub', url: 'https://github.com/jane' }] },
    summary: 'Detail-oriented tester.',
    experience: [{ title: 'QA Intern', company: 'Acme', location: 'Remote', start: '2023', end: '2024', bullets: ['Tested things.', 'Reported bugs.'] }],
    education: [{ school: 'State University', degree: 'B.S. Computer Science', start: '2020', end: '2024', details: [] }],
    projects: [{ name: 'Test Suite', tech: 'Playwright', description: 'Automated checks.', bullets: ['Added 10 tests.'] }],
    skills: [{ label: 'Testing', items: 'Manual testing, Postman' }],
    certifications: [{ name: 'ISTQB Foundation', issuer: 'ISTQB', date: '2024' }],
  });
  const buf = await generateResumeDocx(data, { template, paper: 'a4' });
  const gen = await openDocx(buf);
  const gp = await listParagraphs(gen);
  assert.ok(gp.length > 8, `${template} generated paragraphs`);
  const features = await detectFeatures(gen);
  console.log(`template ${template}: ${buf.length} bytes, ${gp.length} paragraphs, page ${features.pageSize}`);
  const structured = structureHeuristically(gp);
  assert.equal(structured.contact.name, 'Jane Doe');
  assert.ok(structured.experience.length >= 1, `${template} structure experience`);
}

// Canvas style edits + delete edit on DOCX
{
  const styleBuf = await buildSample();
  const docxBefore = await openDocx(styleBuf);
  const beforeParas = await listParagraphs(docxBefore);
  const targetPara = beforeParas.find((p) => p.text.includes('EXPERIENCE'));
  const deletePara = beforeParas.find((p) => p.text.includes('Tested'));
  assert.ok(targetPara && deletePara, 'sample paragraphs for style/delete exist');

  const styledResult = await applyEdits(styleBuf, [
    {
      id: 'style_1',
      kind: 'replace',
      paragraphId: targetPara.id,
      expectedText: targetPara.text,
      newText: 'WORK EXPERIENCE',
      style: {
        bold: true,
        italic: true,
        underline: true,
        color: '#2563EB',
        fontSize: 13,
        font: 'Georgia',
        align: 'center',
      },
    },
    {
      id: 'delete_1',
      kind: 'delete',
      paragraphId: deletePara.id,
      expectedText: deletePara.text,
      newText: '',
    },
  ]);

  assert.equal(styledResult.results.find((r) => r.id === 'style_1').status, 'applied');
  assert.equal(styledResult.results.find((r) => r.id === 'delete_1').status, 'applied');
  assert.ok(styledResult.paragraphs.some((p) => p.text === 'WORK EXPERIENCE'), 'styled text updated');
  assert.ok(!styledResult.paragraphs.some((p) => p.text.includes('reported bugs in Jira')), 'deleted paragraph removed');
  const styledZip = await JSZip.loadAsync(styledResult.buffer);
  const xml = await styledZip.file('word/document.xml').async('string');
  assert.ok(xml.includes('w:color w:val="2563EB"'), 'styled color persisted in XML');
  assert.ok(xml.includes('w:jc w:val="center"'), 'styled alignment persisted in XML');
  assert.ok(xml.includes('Georgia'), 'styled font persisted in XML');
}

// PDF inspection -> direct reading-order copy + kerning repair + CTM transform + editable DOCX
{
  const streamBody = [
    'q 1 0 0 -1 0 792 cm',
    'BT',
    '/F1 16 Tf',
    '1 0 0 -1 72 60 Tm (Jane Doe) Tj',
    '/F1 10 Tf',
    '1 0 0 -1 72 80 Tm (jane@example.com | github.com/janedoe) Tj',
    '1 0 0 -1 72 110 Tm (ED U CATIO N) Tj',
    '1 0 0 -1 72 130 Tm (Bachelor of Science in IT 2026) Tj',
    '1 0 0 -1 72 160 Tm (EXPERIENCE) Tj',
    '1 0 0 -1 72 180 Tm (QA Intern | 2023 - 2024) Tj',
    '1 0 0 -1 72 200 Tm (- Successfully com pleted SA P testing workflows to support) Tj',
    '1 0 0 -1 72 214 Tm (project coordination.) Tj',
    'ET',
    'Q',
  ].join('\n');
  const pdfText = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(streamBody, 'latin1')} >>\nstream\n${streamBody}\nendstream\nendobj`,
    '%%EOF',
  ].join('\n');
  const pdfInfo = await inspectPdfBuffer(Buffer.from(pdfText, 'latin1'));
  assert.equal(pdfInfo.sourceFormat, 'pdf');
  assert.equal(pdfInfo.resumeData, null, 'imported pdf omits resumeData');
  const texts = pdfInfo.paragraphs.map((p) => p.text);
  assert.equal(texts[0], 'Jane Doe', 'reading order preserved top-to-bottom');
  assert.ok(texts.includes('EDUCATION'), 'broken spaced caps section repaired');
  assert.ok(texts.indexOf('EDUCATION') < texts.indexOf('EXPERIENCE'), 'section order preserved verbatim');
  assert.ok(
    texts.some((t) => t.includes('Successfully completed SAP testing workflows to support project coordination.')),
    'kerning spaces fixed and wrapped continuation merged',
  );
  const pdfWorkingDocx = await openDocx(Buffer.from(pdfInfo.docx, 'base64'));
  assert.ok((await listParagraphs(pdfWorkingDocx)).length >= 5, 'pdf working docx readable');
}

// Long >2500-char PDF text stream splits cleanly & legacy long fields pass chatRequestSchema
{
  const longBioSentence = 'Designed automated QA suites and reliable microservices across cloud environments with detailed telemetry coverage. ';
  const longLine = longBioSentence.repeat(26).trim(); // > 2800 chars
  const streamBody = [
    'BT /F1 16 Tf (John Smith) Tj ET',
    'BT /F1 10 Tf (john@example.com) Tj ET',
    `BT /F1 10 Tf (${longLine}) Tj ET`,
  ].join('\n');
  const pdfText = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(streamBody, 'latin1')} >>\nstream\n${streamBody}\nendstream\nendobj`,
    '%%EOF',
  ].join('\n');
  const pdfInfo = await inspectPdfBuffer(Buffer.from(pdfText, 'latin1'));
  assert.ok(pdfInfo.paragraphs.every((p) => p.text.length <= 650), 'long PDF stream split into bounded paragraphs');
  const parsedChat = chatRequestSchema.parse({
    message: 'Review resume',
    context: {
      resume: {
        name: 'John Smith Resume',
        kind: 'imported',
        fields: [
          ...pdfInfo.paragraphs.map((p) => ({ id: p.id, section: p.section, text: p.text })),
          { id: 'body#99', section: 'summary', text: 'A'.repeat(3500) },
        ],
      },
      resumeData: pdfInfo.resumeData,
    },
  });
  assert.ok(parsedChat.context.resume.fields.length >= 2);
}

console.log('Smoke test passed.');
