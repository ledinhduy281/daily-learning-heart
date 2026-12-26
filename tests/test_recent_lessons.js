const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const window = {};
vm.runInNewContext(fs.readFileSync(path.join(root, "data/briefings.js"), "utf8"), { window });
const bundle = window.EBM_BRIEFINGS_DATA;
const Dom = { guidelineComparisonBanner: { style: {} }, guidelinePipelineSociety: {}, evolutionPipelineRow: {},
  trialsSection: {}, trialsSectionHeading: {}, trialsGridDeck: {}, pearlsStackDeck: {} };
const context = vm.createContext({ window, Dom, App: { currentLang: "vi" }, t: key => key, formatInlineRich: s => s });
const slice = (start, end) => vm.runInContext(html.slice(html.indexOf(`    function ${start}(`),
  html.indexOf(`    function ${end}(`)), context);
slice("escapeHtml", "formatDoiUrl");
slice("formatDoiUrl", "safeChatSourceUrl");
vm.runInContext(html.slice(html.indexOf("    function formatFullDdMmYyyy("), html.indexOf("\n    }\n", html.indexOf("    function formatFullDdMmYyyy(")) + 6), context);
slice("renderGuidelineRefBox", "renderPearls");
slice("renderPearls", "renderSources");

const templates = Object.values(bundle.focused_lessons);
assert.equal(templates.length, 10);
const arni = bundle.focused_lessons["5"];
assert.equal(arni.primary_source.pmid, "43012096");
for (const lang of ["vi", "en"]) assert.ok(arni.teaching[lang].mechanism.length);
const datedPci = bundle.briefings.find(lesson => lesson.id === "ebm-2026-11-28-p3-focused");
assert.ok(datedPci.teaching.vi.mechanism.length);
const afPci = bundle.briefings.find(lesson => lesson.id === "ebm-2026-11-29-p4-focused");
assert.equal(afPci.primary_source.pmid, "42669062");
for (const lang of ["vi", "en"]) assert.ok(afPci.teaching[lang].mechanism.length);
const datedBproad = bundle.briefings.find(lesson => lesson.id === "ebm-2026-11-25-p10-focused");
assert.ok(datedBproad.teaching.vi.mechanism.length);
const poet = bundle.briefings.find(lesson => lesson.id === "ebm-2026-12-02-p7-focused");
assert.equal(poet.primary_source.pmid, "42663314");
for (const [lang, heading] of [["vi", "Cơ sở sinh lý bệnh"], ["en", "Pathophysiology"]]) {
  const walkthrough = context.renderTeachingSections(poet, lang === "vi", "source_summary");
  assert.ok(walkthrough.includes(`<h3>${heading}</h3>`), poet.id);
  for (const key of ["summary", "mechanism", "evidence_shift", "application", "pitfalls"]) {
    assert.ok(poet.teaching[lang][key].length >= 2, `${poet.id} ${lang} ${key}`);
  }
}
const laac = bundle.focused_lessons["6"];
assert.equal(laac.primary_source.pmid, "43018508");
assert.equal(laac.primary_source.doi, "10.1016/j.jacc.2026.09.033");
const pillar9 = bundle.focused_lessons["9"];
assert.equal(pillar9.primary_source.pmid, "42910416");
assert.ok(pillar9.teaching.vi.mechanism.length);
const datedStaree = bundle.briefings.find(lesson => lesson.id === "ebm-2026-11-27-p2-focused");
assert.equal(datedStaree.primary_source.pmid, "42670961");
for (const lang of ["vi", "en"]) assert.ok(datedStaree.teaching[lang].mechanism.length);
// Verify all 5 refreshed v6 templates (P2, P3, P4, P7, P8)
const v6Expect = [
  ["2", "42998308", "Vì sao phối hợp sớm statin–ezetimibe hạ LDL-C nhanh hơn", "Why early statin–ezetimibe combination lowers LDL-C faster"],
  ["3", "42895015", "Vì sao troponin siêu nhạy tại chỗ rút ngắn thời gian loại trừ", "Why point-of-care high-sensitivity troponin speeds rule-out"],
  ["4", "42866879", "Vì sao ức chế yếu tố XIa nhắm tách huyết khối khỏi cầm máu", "Why Factor XIa inhibition aims to separate thrombosis from hemostasis"],
  ["7", "43074159", "Vì sao hở van ba lá nặng gây vòng xoắn suy tim phải", "Why severe tricuspid regurgitation drives right heart failure"],
  ["8", "42974684", "Vì sao làm im lặng gene TTR sớm giúp bảo tồn cơ tim lâu dài", "Why early TTR gene silencing preserves myocardium over time"],
];
for (const [pid, pmid, viHead, enHead] of v6Expect) {
  const tpl = bundle.focused_lessons[pid];
  assert.equal(tpl.lesson_version, 6);
  assert.equal(tpl.primary_source.pmid, pmid);
  assert.ok(tpl.quiz_items.length >= 3, `P${pid} quiz_items`);
  for (const [lang, head] of [["vi", viHead], ["en", enHead]]) {
    const htmlOut = context.renderTeachingSections(tpl, lang === "vi", "source_summary");
    assert.ok(htmlOut.includes(`<h3>${head}</h3>`), `P${pid} ${lang} heading`);
    for (const key of ["summary", "mechanism", "evidence_shift", "application", "pitfalls", "design", "findings", "limits"]) {
      assert.ok(tpl.teaching[lang][key].length >= 2, `P${pid} ${lang} ${key}`);
    }
  }
}
const lessons = [...templates, datedPci, datedStaree, afPci, poet, datedBproad];
assert.match(html, /id="trialsSection">\s*<div[^>]*id="trialsSectionHeading">\s*<span id="trialsSectionTitle">[^<]*<\/span>\s*<\/div>\s*<div[^>]*id="trialsGridDeck">/);
const refBox = /<div class="guideline-ref-box current">[\s\S]*?\n\s+<\/div>/;
for (const lesson of lessons) for (const isVi of [true, false]) {
  const source = lesson.primary_source;
  assert.equal(lesson.lesson_format, "single_source");
  context.renderEvolutionPipeline(lesson, isVi);
  context.renderTrialsMatrix(lesson, isVi);
  const blockA = Dom.guidelineComparisonBanner.innerHTML, blockB = Dom.trialsGridDeck.innerHTML;
  assert.equal(Dom.trialsSection.className, "trials-section summary-card-feature");
  assert.equal(Dom.trialsSectionHeading.className, "summary-title-line");
  assert.match(blockA, refBox, lesson.id);
  if (lesson.secondary_source) {
    assert.ok(blockA.includes(source.source_url));
    assert.doesNotMatch(blockA, /PubMed|PMID/);
    assert.ok(blockB.includes(lesson.secondary_source.url));
  } else {
    assert.equal(blockB.match(refBox)[0], blockA.match(refBox)[0], `${lesson.id}: Block B citation must match Block A`);
  }
  assert.doesNotMatch(blockB, /trial-box-header|trial-journal-tag/);
  for (const [html, citation] of lesson.secondary_source
    ? [[blockB, lesson.secondary_source]] : [[blockA, source], [blockB, source]]) {
    assert.ok(html.includes(`https://pubmed.ncbi.nlm.nih.gov/${citation.pmid}/`));
    assert.ok(html.includes(`https://doi.org/${citation.doi}`));
    assert.ok(html.includes(citation.online_date.split("-").reverse().join("/")));
  }
  const notes = lesson.teaching[isVi ? "vi" : "en"];
  const walkthrough = Dom.evolutionPipelineRow.innerHTML;
  if (lesson === arni) {
    assert.ok(walkthrough.includes(isVi ? "<h3>Cơ chế và bối cảnh lâm sàng</h3>" : "<h3>Mechanism and clinical rationale</h3>"));
  }
  const blockAKeys = ["summary", "mechanism", "evidence_shift", "application", "pitfalls"];
  if (lesson === laac) {
    assert.deepEqual(Object.keys(notes), [...blockAKeys, "design", "findings", "limits", "pearls"]);
    const mechanismHeading = isVi ? "Vì sao đóng tiểu nhĩ làm thay đổi nguy cơ" : "How appendage closure changes risk";
    assert.ok(walkthrough.includes(`<h3>${mechanismHeading}</h3>`));
    assert.doesNotMatch(walkthrough, /What angiography can miss|Vì sao chụp mạch có thể bỏ sót vấn đề/);
  }
  const hasDepth = Boolean(notes.mechanism);
  assert.equal((walkthrough.match(/<h3>/g) || []).length, hasDepth ? blockAKeys.length : 1, lesson.id);
  if (lesson.primary_source.id === "attr-cm-gene-silencer-ma") {
    assert.ok(walkthrough.includes(isVi ? "<h3>Vì sao TTR lắng đọng làm tổn thương tim</h3>" : "<h3>How transthyretin damages the heart</h3>"), lesson.id);
    assert.doesNotMatch(walkthrough, /angiography|chụp mạch/i, lesson.id);
  }
  if (lesson === afPci) {
    const heading = isVi ? "Vì sao cần cân bằng huyết khối và chảy máu" : "Why thrombosis and bleeding must be balanced";
    assert.ok(walkthrough.includes(`<h3>${heading}</h3>`));
    assert.doesNotMatch(walkthrough, /What angiography can miss|Vì sao chụp mạch có thể bỏ sót vấn đề/);
  }
  if (source.pmid === "43020520" || source.pmid === "42747372") {
    const headings = [
      isVi ? "Nguồn này nói gì" : "What this source says",
      source.pmid === "43020520"
        ? (isVi ? "Huyết áp và não: cơ chế" : "Blood pressure and the brain")
        : (isVi ? "Vì sao chụp mạch có thể bỏ sót vấn đề" : "What angiography can miss"),
      isVi ? "Bằng chứng đã thay đổi cách nghĩ ra sao" : "How evidence changed the question",
      isVi ? "Áp dụng qua một ca giả định" : "Applying the evidence to a teaching case",
      isVi ? "Những bẫy khi áp dụng" : "Pitfalls in application",
    ];
    assert.deepEqual([...walkthrough.matchAll(/<h3>(.*?)<\/h3>/g)].map(match => match[1]), headings);
  }
  if (lesson === pillar9) {
    assert.ok(walkthrough.includes(isVi ? "<h3>Cơ chế và bối cảnh lâm sàng</h3>" : "<h3>Mechanism and clinical rationale</h3>"), lesson.id);
    assert.ok(!walkthrough.includes("What angiography can miss") && !walkthrough.includes("Vì sao chụp mạch"), lesson.id);
  }
  if (source.pmid === "42670961") {
    assert.ok(walkthrough.includes(isVi ? "Vì sao hạ LDL-C có thể giảm biến cố tim mạch"
      : "Why lowering LDL-C can reduce cardiovascular events"), lesson.id);
    assert.doesNotMatch(walkthrough, /What angiography can miss|Vì sao chụp mạch có thể bỏ sót vấn đề/);
  }
  for (const key of hasDepth ? blockAKeys : ["summary"]) {
    assert.ok(notes[key].every(p => walkthrough.includes(context.escapeHtml(p))), `${lesson.id} ${key}`);
    assert.ok(notes[key].every(p => !blockB.includes(context.escapeHtml(p))), `${lesson.id} ${key} stays in Block A`);
  }
  for (const key of ["design", "findings", "limits"]) {
    assert.ok(notes[key].every(p => blockB.includes(context.escapeHtml(p))), `${lesson.id} ${key}`);
  }
  for (const excerpt of lesson.source_excerpts) {
    assert.ok((source.source_url ? walkthrough : blockB).includes(context.escapeHtml(excerpt.text)));
  }
  assert.equal(/No quiz yet|Chưa có quiz/.test(blockB), source.kind === "guideline" && !source.source_url, lesson.id);
  context.renderPearls(lesson, isVi);
  assert.ok(notes.pearls.every(p => Dom.pearlsStackDeck.innerHTML.includes(p)), lesson.id);
}
assert.equal(context.renderSourceExcerpt({ kind: "pubmed_abstract", pmid: "1", url: "https://evil.example/", text: "x" }, true), "");
const physician = context.renderSourceExcerpt({ kind: "physician_entered", pmid: "42661420", text: "Line",
  url: "https://pubmed.ncbi.nlm.nih.gov/42661420/", class: "I", level: "A", locator: "Table 3" }, false);
assert.match(physician, /Class I · Level A · Table 3/);

const url = "https://www.healthquality.va.gov/HEALTHQUALITY/guidelines/CD/htn/HTN-CPG_2026-Guideline_final_20261027.pdf";
const quote = "Synthetic test sentence with 120 units.";
const guideline = {
  ...templates[0],
  primary_source: {kind: "guideline", source_url: url, name: "VA/DoD test PDF", issuer: "VA/DoD", version: "v5.0, 2026"},
  secondary_source: templates[0].secondary_source,
  source_excerpts: [{kind: "guideline_verbatim", source_url: url, url, text: quote,
    strength: "Strong for", recommendation: 4, locator: "p. 12"}],
  quiz_mode: "source_excerpt",
  quiz_source_texts: {[url]: [quote]},
  quiz_items: [{source_url: url, quote, answer: "120", start: quote.indexOf("120"), distractors: ["108", "132", "144"]}],
};
for (const [isVi, label, note] of [
  [true, "Trích nguyên văn VA/DoD", "VA/DoD không bảo trợ"],
  [false, "Verbatim from VA/DoD", "VA/DoD does not endorse"],
]) {
  context.renderEvolutionPipeline(guideline, isVi);
  context.renderTrialsMatrix(guideline, isVi);
  const citation = Dom.guidelineComparisonBanner.innerHTML;
  const blockA = Dom.evolutionPipelineRow.innerHTML;
  const blockB = Dom.trialsGridDeck.innerHTML;
  assert.ok(citation.includes(url) && citation.includes("v5.0, 2026") && citation.includes(note));
  assert.ok(blockA.includes(label) && blockA.includes("GRADE: Strong for · p. 12") && blockA.includes(url));
  assert.doesNotMatch(blockA + citation, /PMID|entered by a physician/);
  assert.match(blockB, /pubmed\.ncbi\.nlm\.nih\.gov\/42842238/);
  assert.ok(!blockB.includes(quote));
}
assert.equal(bundle.shared_content, undefined, "data/briefings.js must self-hydrate and delete shared_content");
assert.equal(context.renderSourceExcerpt({...guideline.source_excerpts[0], source_url: "https://evil.example/"}, false), "");
const ClinicalQuiz = require("../clinical_mcq.js");
const {todayLesson} = require("../generate_quiz_sets.js");
const course = ClinicalQuiz.sourceCourse(guideline);
assert.equal(course.items.length, 1);
assert.equal(course.items[0].source_url, url);
assert.ok(!("pmid" in course.items[0]));
const question = ClinicalQuiz.reviewQuestion(guideline, 0, 0, "en", "normal");
assert.match(question.question, /VA\/DoD.*____/);
assert.equal(question.source_url, url);
assert.doesNotMatch(question.explanation, /PMID/);
assert.equal(ClinicalQuiz.sourceCourse({...guideline, quiz_items: []}), null);
assert.equal(ClinicalQuiz.sourceCourse({...guideline,
  quiz_items: [{...guideline.quiz_items[0], source_url: "https://evil.example/"}]}), null);
assert.equal(todayLesson({briefings: [guideline]}, guideline.date), guideline);
assert.equal(todayLesson({briefings: [{...guideline, quiz_source_texts: {}}]}, guideline.date), null);
console.log("recent lesson rendering ok");
