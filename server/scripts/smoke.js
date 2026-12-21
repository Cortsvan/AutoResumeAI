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
import { config } from '../src/config/index.js';
import { complete as openRouterComplete } from '../src/services/ai/providers/openrouter.js';
import { estimateCost } from '../src/services/ai/budgetGuard.js';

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
  assert.ok(texts.includes('EDUCATION'), 'broken spaced caps EDUCATION repaired');
  assert.ok(texts.includes('EXPERIENCE'), 'EXPERIENCE heading preserved');
  assert.ok(texts.some((t) => t.includes('Bachelor of Science in IT')), 'education degree formatted');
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

// Multi-column PDF with out-of-order stream blocks -> structured & formatted working DOCX
{
  // Emit bottom sections (CERTIFICATES, SKILLS) earlier in the byte stream than top sections (PROJECTS, EDUCATION)
  const streamBody = [
    'q 1 0 0 -1 0 792 cm',
    'BT /F1 11 Tf',
    '1 0 0 -1 36 580 Tm (CERTIFICATES) Tj',
    '1 0 0 -1 36 600 Tm (Alliance Jumpstart Training Program - Certificate of Completion) Tj',
    '1 0 0 -1 510 600 Tm (12/2025) Tj',
    '1 0 0 -1 36 616 Tm (- Successfully completed the Alliance Jumpstart Training Program.) Tj',
    '1 0 0 -1 36 640 Tm (SAP Operations Honda Cebu Gateway Group - Certificate of Completion) Tj',
    '1 0 0 -1 510 640 Tm (05/2026) Tj',
    '1 0 0 -1 36 656 Tm (- Successfully completed the SAP Operations Internship Program.) Tj',
    '1 0 0 -1 36 420 Tm (SKILLS) Tj',
    '1 0 0 -1 36 440 Tm (Programming) Tj 1 0 0 -1 140 440 Tm (Python, Java) Tj',
    '1 0 0 -1 36 456 Tm (Project Exposure) Tj 1 0 0 -1 140 456 Tm (React, JavaScript, Node.js, Express.js, ASP.NET - AI-assisted projects) Tj',
    '1 0 0 -1 36 472 Tm (Databases) Tj 1 0 0 -1 140 472 Tm (PostgreSQL, Supabase, MSSQL, Firebase) Tj',
    '1 0 0 -1 36 488 Tm (Tools & Platforms) Tj 1 0 0 -1 140 488 Tm (Git, Figma, Google Cloud, Vercel, Railway) Tj',
    '1 0 0 -1 36 504 Tm (AI Tools) Tj 1 0 0 -1 140 504 Tm (OpenRouter, Codex, Google Antigravity, Claude Code, Cursor, GitHub Copilot) Tj',
    '1 0 0 -1 36 520 Tm (Practices) Tj 1 0 0 -1 140 520 Tm (Project Planning & Coordination, Agile/Scrum, Functional Testing) Tj',
    '1 0 0 -1 36 330 Tm (EDUCATION) Tj',
    '1 0 0 -1 36 350 Tm (Bachelor of Science in Information Technology) Tj 1 0 0 -1 490 350 Tm (2022 - 2026) Tj',
    '1 0 0 -1 36 366 Tm (University of Cebu - Banilad Campus) Tj',
    '1 0 0 -1 36 50 Tm (PROJECTS) Tj',
    '1 0 0 -1 36 74 Tm (Haztrack) Tj 1 0 0 -1 315 74 Tm (AutoResumeAI) Tj',
    '1 0 0 -1 36 88 Tm (Developer - Capstone Project) Tj 1 0 0 -1 315 88 Tm (Full Stack Developer) Tj',
    '1 0 0 -1 36 104 Tm (Developed HazTrack\'s hazard reporting,) Tj 1 0 0 -1 315 104 Tm (Developed AutoResumeAI, an AI-powered) Tj',
    '1 0 0 -1 36 118 Tm (interactive mapping, tracking, and filtering features.) Tj 1 0 0 -1 315 118 Tm (resume builder for tailoring resumes.) Tj',
    '1 0 0 -1 36 170 Tm (ResolvedYan) Tj 1 0 0 -1 315 170 Tm (Techvent) Tj',
    '1 0 0 -1 36 184 Tm (Full Stack Developer) Tj 1 0 0 -1 315 184 Tm (Developer) Tj',
    '1 0 0 -1 36 200 Tm (Developed ResolvedYan, an AI-powered customer) Tj 1 0 0 -1 315 200 Tm (Developed an inventory management web app) Tj',
    '1 0 0 -1 36 214 Tm (ticketing system with OpenRouter.) Tj 1 0 0 -1 315 214 Tm (for tech retailers and gadget distributors.) Tj',
    'ET Q',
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
  const texts = pdfInfo.paragraphs.map((p) => p.text);
  assert.ok(!texts.includes('Your Name'), 'no placeholder header invented when page starts at PROJECTS');
  const idxProj = texts.indexOf('PROJECTS');
  const idxEdu = texts.indexOf('EDUCATION');
  const idxSkills = texts.indexOf('SKILLS');
  const idxCerts = texts.indexOf('CERTIFICATES');
  assert.ok(idxProj !== -1 && idxEdu !== -1 && idxSkills !== -1 && idxCerts !== -1, 'all 4 sections present');
  assert.ok(idxProj < idxEdu && idxEdu < idxSkills && idxSkills < idxCerts, 'sections ordered PROJECTS -> EDUCATION -> SKILLS -> CERTIFICATES');

  const idxHaz = texts.indexOf('Haztrack');
  assert.ok(idxHaz !== -1 && texts[idxHaz + 1] === 'Developer - Capstone Project', 'Haztrack role subtitle right below Haztrack');
  assert.ok(texts[idxHaz + 2]?.startsWith("Developed HazTrack's"), 'Haztrack description paired with Haztrack');

  assert.ok(texts.includes('Bachelor of Science in Information Technology\t2022 \u2013 2026'), 'education primary row keeps right-aligned dates');
  assert.ok(texts.includes('University of Cebu - Banilad Campus'), 'education school preserved');

  assert.ok(texts.includes('Programming\tPython, Java'), 'skill row formatted with tab alignment');
  assert.ok(texts.includes('AI Tools\tOpenRouter, Codex, Google Antigravity, Claude Code, Cursor, GitHub Copilot'), 'AI Tools skill row paired cleanly');

  const certLine = texts.find((t) => t.startsWith('Alliance Jumpstart Training Program'));
  assert.ok(certLine?.endsWith('\t12/2025'), 'certificate retains right-aligned date');
  const certBullet = pdfInfo.paragraphs.find((p) => p.text.startsWith('Successfully completed the Alliance Jumpstart'));
  assert.ok(certBullet?.isListItem, 'certificate completion note rendered as bullet item');

  // Also test fallback heuristic pairing when columns arrived separated in raw paragraphs
  const scrambledRaw = [
    { part: 'body', index: 0, section: 'projects', isHeading: true, isListItem: false, text: 'PROJECTS' },
    { part: 'body', index: 1, section: 'projects', isHeading: false, isListItem: false, text: 'Haztrack' },
    { part: 'body', index: 2, section: 'projects', isHeading: false, isListItem: false, text: 'ResolvedYan' },
    { part: 'body', index: 3, section: 'projects', isHeading: false, isListItem: false, text: 'Full Stack Developer' },
    { part: 'body', index: 4, section: 'projects', isHeading: false, isListItem: false, text: 'Techvent' },
    { part: 'body', index: 5, section: 'projects', isHeading: false, isListItem: false, text: 'Developer' },
    { part: 'body', index: 6, section: 'projects', isHeading: false, isListItem: false, text: 'Developed an inventory management web application for tech retailers and gadget distributors.' },
    { part: 'body', index: 7, section: 'projects', isHeading: false, isListItem: false, text: 'AutoResumeAI' },
    { part: 'body', index: 8, section: 'projects', isHeading: false, isListItem: false, text: 'Full Stack Developer' },
    { part: 'body', index: 9, section: 'projects', isHeading: false, isListItem: false, text: 'Developed AutoResumeAI, an AI-powered resume builder.' },
    { part: 'body', index: 10, section: 'projects', isHeading: false, isListItem: false, text: "Developed HazTrack's hazard reporting and mapping features." },
    { part: 'body', index: 11, section: 'projects', isHeading: false, isListItem: false, text: 'Developed ResolvedYan, an AI-powered customer ticketing system.' },
    { part: 'body', index: 12, section: 'skills', isHeading: true, isListItem: false, text: 'SKILLS' },
    { part: 'body', index: 13, section: 'skills', isHeading: false, isListItem: false, text: 'Programming' },
    { part: 'body', index: 14, section: 'skills', isHeading: false, isListItem: false, text: 'Databases' },
    { part: 'body', index: 15, section: 'skills', isHeading: false, isListItem: false, text: 'Python, Java' },
    { part: 'body', index: 16, section: 'skills', isHeading: false, isListItem: false, text: 'PostgreSQL, Supabase' },
  ];
  const recovered = structureHeuristically(scrambledRaw);
  assert.equal(recovered.projects.find((p) => p.name === 'Haztrack')?.description, "Developed HazTrack's hazard reporting and mapping features.");
  assert.equal(recovered.projects.find((p) => p.name === 'Techvent')?.description, 'Developed an inventory management web application for tech retailers and gadget distributors.');
  assert.deepEqual(
    recovered.skills.map((s) => `${s.label}:${s.items}`),
    ['Programming:Python, Java', 'Databases:PostgreSQL, Supabase'],
  );
}

// OpenRouter automatic fallback (GLM free -> DeepSeek) and pricing check
{
  const origFetch = globalThis.fetch;
  const origAi = { ...config.ai };
  try {
    config.ai.apiKey = 'sk-or-test-key';
    config.ai.model = '~z-ai/glm-latest:free';
    config.ai.fallbackModel = 'deepseek/deepseek-v4.1-flash';
    config.ai.baseUrl = 'https://openrouter.ai/api/v1';

    // 1. Primary returns 503 -> falls back to DeepSeek (and both enforce ZDR + data_collection: 'deny')
    const calledModels = [];
    const providerSettings = [];
    globalThis.fetch = async (_url, opts) => {
      const reqBody = JSON.parse(opts.body);
      calledModels.push(reqBody.model);
      providerSettings.push(reqBody.provider);
      if (reqBody.model === '~z-ai/glm-latest:free') {
        return new Response(JSON.stringify({ error: { message: 'Service unavailable' } }), { status: 503 });
      }
      return new Response(
        JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash',
          choices: [{ message: { content: '{"reply":"ok"}' } }],
          usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };
    const fallbackRes = await openRouterComplete({
      system: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
    });
    assert.deepEqual(calledModels, ['~z-ai/glm-latest:free', 'deepseek/deepseek-v4.1-flash'], 'falls back to DeepSeek on 503');
    assert.deepEqual(
      providerSettings,
      [
        { zdr: true, data_collection: 'deny' },
        { zdr: true, data_collection: 'deny' },
      ],
      'enforces ZDR and data_collection deny on primary and fallback requests',
    );
    assert.equal(fallbackRes.usage.model, 'deepseek/deepseek-v4.1-flash', 'reports fallback model in usage');

    // 2. Primary returns 401 -> does NOT invoke fallback
    const authModels = [];
    globalThis.fetch = async (_url, opts) => {
      const reqBody = JSON.parse(opts.body);
      authModels.push(reqBody.model);
      return new Response(JSON.stringify({ error: { message: 'Invalid key' } }), { status: 401 });
    };
    await assert.rejects(
      () => openRouterComplete({ system: 'sys', messages: [{ role: 'user', content: 'hi' }] }),
      (err) => err?.code === 'AI_AUTH',
    );
    assert.deepEqual(authModels, ['~z-ai/glm-latest:free'], 'does not fall back on AI_AUTH');

    // 3. Pricing check
    assert.equal(estimateCost({ model: '~z-ai/glm-latest:free', promptTokens: 10000, completionTokens: 5000 }), 0);
    assert.ok(estimateCost({ model: 'deepseek/deepseek-v4.1-flash', promptTokens: 10000, completionTokens: 5000 }) > 0);
  } finally {
    globalThis.fetch = origFetch;
    Object.assign(config.ai, origAi);
  }
}

console.log('Smoke test passed.');
