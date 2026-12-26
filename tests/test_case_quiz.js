const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const CaseQuiz = require("../case_quiz.js");
const quiz = require("../clinical_mcq.js");


const scope = {window: {}};
vm.runInNewContext(fs.readFileSync(require.resolve("../data/briefings.js"), "utf8"), scope);
const lesson = scope.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-11-27-p2-focused");
const pmid = lesson.primary_source.pmid;
const quote = lesson.quiz_source_texts[pmid].find(t => t.includes("hazard ratio"));
const options = labels => labels.map(t => ({vi: t, en: t}));

const dec08 = scope.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-12-08-p3-focused");
const dec08Set = require("./fixtures/dec08_withdrawn_quiz_set.json");
const dec08Ground = CaseQuiz.grounding(dec08);
const dec08Theory = quiz.sourceTheoryRows(dec08, dec08Ground);
const [lesionFailure, cardiacDeath, stentThrombosis] = dec08Set.items;
const fixRR = item => ({...item, options: item.options.map(o =>
  ({...o, vi: o.vi.replace("tỷ lệ rủi ro", "nguy cơ tương đối")}))});
const alignedLesionFailure = {...fixRR(lesionFailure),
  stem_vi: lesionFailure.stem_vi.replace("quyết định sử dụng", "cân nhắc sử dụng")};
const alignedStentThrombosis = {...fixRR(stentThrombosis),
  stem_vi: stentThrombosis.stem_vi.replace(" cho bệnh động mạch vành", "")};
const dec08Reason = (item, theoryRows = dec08Theory) =>
  CaseQuiz.rejectReason(item, {...dec08Ground, excerpts: [item.quote], theoryRows});
assert.equal(dec08Reason(alignedLesionFailure), "duplicate", "the exact theory estimate embedded in the key");
assert.equal(dec08Reason(alignedLesionFailure, []), "", "the same clinical estimate is valid without the matching theory row");
assert.equal(dec08Reason(alignedLesionFailure, dec08Theory.map(row => ({...row, quote: dec08Theory[0].quote}))), "",
  "a matching number in a different theory excerpt does not reject");
assert.equal(dec08Reason(fixRR(lesionFailure), []), "stem-parity", "considering and decided are not equivalent");
assert.equal(dec08Reason(fixRR(stentThrombosis)), "stem-parity", "Vietnamese adds a CAD indication");
assert.equal(dec08Reason({...alignedStentThrombosis,
  stem_en: stentThrombosis.stem_en.replace("indicated for PCI", "indicated for PCI for coronary artery disease")}),
  "stem-parity", "English adds a CAD indication");
assert.equal(dec08Reason(cardiacDeath), "rr-translation");
assert.equal(dec08Reason(fixRR(cardiacDeath)), "", "a different endpoint and estimate from the same excerpt are valid");
assert.equal(dec08Reason(alignedStentThrombosis), "");
assert.equal(quiz.validatePlayableCaseSet(dec08, dec08Set), null);
assert.equal(quiz.sourceCourse({...dec08, generated_quiz: dec08Set}).items.length, 3);

const consensus = scope.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-12-04-p9-focused");
const consensusGround = CaseQuiz.grounding(consensus);
const withdrawnDec04 = require("./fixtures/dec04_published_quiz_sets.json");
for (const set of withdrawnDec04) assert.equal(CaseQuiz.validateCaseSet(consensus, set), null);
const [untranslated, dissection] = withdrawnDec04[0].items;
assert.equal(CaseQuiz.rejectReason(untranslated, consensusGround), "lesson-terms");
assert.equal(CaseQuiz.rejectReason(dissection, consensusGround), "lesson-terms");

const scenario = {
  en: "In a meeting about a patient undergoing aortic surgery, the clinical team reads the excerpt.",
  vi: "Trong buổi thảo luận về người bệnh mổ động mạch chủ, ê-kíp đọc trích đoạn."
};
const consensusCase = (en, vi, keyEn, keyVi, explanationEn, explanationVi) => ({
  type: "case", pmid: consensusGround.pmid, quote: consensusGround.excerpts[0], answer: "A",
  stem_en: scenario.en + " " + en, stem_vi: scenario.vi + " " + vi,
  options: [{en: keyEn, vi: keyVi}, {en: "Only preoperative imaging", vi: "Chỉ chẩn đoán hình ảnh trước mổ"},
    {en: "Only rehabilitation", vi: "Chỉ phục hồi chức năng"}, {en: "Only follow-up appointments", vi: "Chỉ các lần tái khám"}],
  explanation_en: explanationEn, explanation_vi: explanationVi,
});
const viewpoints = consensusCase("Which perspectives are covered in the passage?", "Trích đoạn đề cập những góc nhìn nào?",
  "The surgeon, the anesthesiologist, and the perfusionist",
  "Phẫu thuật viên, bác sĩ gây mê và kỹ thuật viên tuần hoàn ngoài cơ thể",
  "The excerpt describes the viewpoints of the surgeon, the anesthesiologist, and the perfusionist.",
  "Trích đoạn nêu góc nhìn của phẫu thuật viên, bác sĩ gây mê và kỹ thuật viên tuần hoàn ngoài cơ thể.");
const population = consensusCase("Which patients are in scope when discussing the excerpt?", "Trích đoạn đề cập đến đối tượng người bệnh nào?",
  "Patients undergoing aortic surgery", "Người bệnh mổ động mạch chủ",
  "The statement approaches the patient undergoing aortic surgery.", "Tuyên bố tiếp cận người bệnh mổ động mạch chủ.");
const document = consensusCase("What kind of evidence document is this?", "Đây là loại tài liệu bằng chứng nào?",
  "A scientific statement", "Một tuyên bố khoa học",
  "This is a scientific statement.", "Đây là một tuyên bố khoa học.");
const consensusBank = {version: CaseQuiz.CASE_SET_VERSION, set_id: "consensus-test", items: [viewpoints, population, document]};
for (const item of consensusBank.items) assert.equal(CaseQuiz.rejectReason(item, consensusGround), "");
assert.ok(CaseQuiz.validateCaseSet(consensus, consensusBank));
assert.equal(quiz.sourceCourse({...consensus, generated_quiz: consensusBank}).items.length, 6);
const sparseConsensus = {...consensus, quiz_items: consensus.quiz_items.filter(item => item.answer !== "single-lung ventilation")};
assert.equal(quiz.sourceCourse({...sparseConsensus, generated_quiz: consensusBank}).items.length, 2,
  "a five-question set is not accepted in place of the theory-only fallback");

for (const [en, vi] of [
  ["The source requires simultaneous coordination.", "Nguồn đòi hỏi phối hợp đồng thời."],
  ["The statement describes continuous communication.", "Tuyên bố mô tả giao tiếp liên tục."],
  ["The surgeon controls ventilation.", "Phẫu thuật viên kiểm soát thông khí."],
  ["The surgeon approaches the patient undergoing aortic surgery.", "Phẫu thuật viên tiếp cận người bệnh mổ động mạch chủ."],
]) assert.equal(CaseQuiz.rejectReason({...viewpoints, explanation_en: en, explanation_vi: vi}, consensusGround), "attribution");
assert.equal(CaseQuiz.rejectReason({...viewpoints,
  stem_en: scenario.en + " Which approach is recommended?",
  stem_vi: scenario.vi + " Cách tiếp cận nào được khuyến cáo?"}, consensusGround), "attribution");
assert.equal(CaseQuiz.rejectReason({...viewpoints, explanation_vi: viewpoints.explanation_vi + " Các bên phải giao tiếp liên tục."},
  consensusGround), "attribution", "a material claim in only one language is not supported");
assert.equal(CaseQuiz.rejectReason({...viewpoints, explanation_vi: viewpoints.explanation_vi + " Bác sĩ gây mê kiểm soát huyết áp."},
  consensusGround), "attribution", "Vietnamese-only role duties are not supported");
const numericAttribution = consensusGround.excerpts[0] + " The trial recommends resting for 5 minutes.";
assert.equal(CaseQuiz.rejectReason({...viewpoints, quote: numericAttribution,
  explanation_en: "The excerpt recommends surgery.", explanation_vi: "Trích đoạn khuyến cáo phẫu thuật."},
{...consensusGround, kind: "landmark_rct", excerpts: [numericAttribution]}), "attribution",
"a recommendation about an unrelated action cannot support a new recommendation in a quantitative source");
for (const vi of ["chuyên gia bơm máu", "perfusionist", "kỹ thuật viên tuần hoàn ngoài cơ thể (perfusionist)"]) {
  const item = {...viewpoints, explanation_vi: viewpoints.explanation_vi.replace("kỹ thuật viên tuần hoàn ngoài cơ thể", vi)};
  assert.equal(CaseQuiz.rejectReason(item, consensusGround), "lesson-terms");
}
for (const [i, set] of withdrawnDec04.entries()) {
  const item = set.items[0];
  assert.equal(CaseQuiz.rejectReason({...viewpoints,
    explanation_en: item.explanation_en, explanation_vi: viewpoints.explanation_vi + " Bài bàn về người bệnh mổ động mạch chủ."}, consensusGround), "attribution",
  "a clean bilingual case fails with the withdrawn explanation, set " + i);
}
const repeatViewpoints = {...viewpoints,
  stem_en: "The operating team is discussing the same patient. What points of view does the excerpt cover?",
  stem_vi: "Ê-kíp đang trao đổi về người bệnh này. Những quan điểm nào được nêu trong trích đoạn?"};
const thirdVignette = {...viewpoints,
  stem_en: "A colleague reads the statement before a surgical meeting. Which viewpoints are in the excerpt?",
  stem_vi: "Một đồng nghiệp đọc tuyên bố trước cuộc họp. Trích đoạn nêu các góc nhìn nào?"};
assert.equal(CaseQuiz.rejectReason(repeatViewpoints, consensusGround), "");
assert.equal(CaseQuiz.rejectReason(thirdVignette, consensusGround), "");
assert.ok(CaseQuiz.nearDuplicateCase(viewpoints, repeatViewpoints, consensusGround));
assert.equal(CaseQuiz.validateCaseSet(consensus, {...consensusBank, items: [viewpoints, repeatViewpoints, thirdVignette]}), null);
console.log("December 4 regressions: qualitative source grounding, Vietnamese terms and repeated concepts: OK");

const withdrawnNov29 = require("./fixtures/nov29_withdrawn_quiz_sets.json");
const [[possessive], [badTranslation, significant]] =
  withdrawnNov29.map(set => set.items);
const afGround = {pmid: significant.pmid, excerpts: [...new Set(withdrawnNov29.flatMap(set =>
  set.items.flatMap(CaseQuiz.citedExcerpts)))]};
const afLesson = {quiz_mode: "source_excerpt", primary_source: {pmid: afGround.pmid},
  quiz_source_texts: {[afGround.pmid]: afGround.excerpts}};
const afVerdict = item => CaseQuiz.rejectReason(item, afGround);
for (const set of withdrawnNov29) assert.equal(CaseQuiz.validateCaseSet(afLesson, set), null, set.set_id);
assert.deepEqual(withdrawnNov29.map(set => set.items.map(afVerdict)),
  [["projection", "projection", "application"], ["claims", "claims", "application"]]);
const withoutSignificance = {...significant, options: significant.options.map(option => ({
  en: option.en.replace(/^Significantly reduced/, "Reduced"),
  vi: option.vi.replace(/^Giảm đáng kể/, "Giảm"),
}))};
assert.equal(afVerdict(withoutSignificance), "");
assert.equal(afVerdict({...withoutSignificance, explanation_vi: withoutSignificance.explanation_vi
  .replace("làm giảm", "làm giảm có ý nghĩa thống kê")}), "claims", "CI excluding 1 does not state significance");
const explicitSignificance = significant.quote.replace("reduced", "significantly reduced");
assert.equal(CaseQuiz.rejectReason({...significant, quote: explicitSignificance},
  {...afGround, excerpts: [explicitSignificance]}), "");
const explicitNonSignificance = significant.quote + " The reduction was not statistically significant.";
assert.equal(CaseQuiz.rejectReason({...significant, quote: explicitNonSignificance},
  {...afGround, excerpts: [explicitNonSignificance]}), "claims", "explicit non-significance does not support a positive claim");
const arniPmid = "43012096";
const arniQuote = "There was no significant difference in the incidence of hyperkalaemia >5.5 mmol/L between groups, while ARNi were associated with a higher incidence of symptomatic hypotension (RR: 1.54, CI 95%: 1.35-1.76; I2 = 69%; P < .001).";
const arniCase = {type: "case", pmid: arniPmid, quote: arniQuote, answer: "A",
  stem_en: "A clinician reviewing ARNI therapy for a patient with heart failure asks what the analysis reported about symptomatic hypotension.",
  stem_vi: "Bác sĩ xem xét liệu pháp ARNI ở người suy tim và hỏi phân tích ghi nhận gì về hạ huyết áp có triệu chứng.",
  options: [{en: "No significant difference", vi: "Không có khác biệt có ý nghĩa thống kê"},
    {en: "Lower rate", vi: "Tỷ lệ thấp hơn"}, {en: "Higher rate", vi: "Tỷ lệ cao hơn"},
    {en: "Not reported", vi: "Không được báo cáo"}],
  explanation_en: "There was no significant difference in symptomatic hypotension.",
  explanation_vi: "Không có khác biệt có ý nghĩa thống kê về hạ huyết áp có triệu chứng."};
const arniVerdict = item => CaseQuiz.rejectReason(item, {pmid: arniPmid, excerpts: [item.quote]});
assert.equal(arniVerdict(arniCase), "claims", "hypotension cannot borrow non-significance from hyperkalaemia");
assert.equal(arniVerdict({...arniCase,
  stem_en: arniCase.stem_en.replace("symptomatic hypotension", "hyperkalaemia"),
  stem_vi: arniCase.stem_vi.replace("hạ huyết áp có triệu chứng", "tăng kali máu"),
  explanation_en: arniCase.explanation_en.replace("symptomatic hypotension", "hyperkalaemia"),
  explanation_vi: arniCase.explanation_vi.replace("hạ huyết áp có triệu chứng", "tăng kali máu"),
}), "", "non-significance is explicit for hyperkalaemia");
assert.equal(arniVerdict({...arniCase,
  explanation_en: "The analysis reported increased symptomatic hypotension in the ARNI group.",
  explanation_vi: "Phân tích ghi nhận tăng hạ huyết áp có triệu chứng ở nhóm ARNI.",
}), "claims", "an endpoint-free keyed claim inherits the study outcome from the stem");

const translated = {...badTranslation,
  stem_vi: badTranslation.stem_vi.replace("liệu pháp kháng đông kết hợp", "thuốc chống đông đường uống trực tiếp kết hợp"),
  explanation_vi: badTranslation.explanation_vi.replace("stent thrombosis", "huyết khối trong stent chắc chắn/có thể"),
};
assert.equal(afVerdict(translated), "");
for (const qualifier of ["xác định hoặc có khả năng", "xác định/có thể", "có khả năng hoặc chắc chắn"]) {
  assert.equal(afVerdict({...translated,
    explanation_vi: translated.explanation_vi.replace("trong stent chắc chắn/có thể", "stent " + qualifier),
  }), "", qualifier);
}
assert.equal(afVerdict({...translated,
  explanation_vi: translated.explanation_vi.replace("chắc chắn/có thể", "xác định"),
}), "endpoint", "definite alone omits probable");
for (const verb of ["tăng", "giảm"]) {
  assert.equal(afVerdict({...translated, explanation_vi: translated.explanation_vi
    .replace("huyết khối trong stent chắc chắn/có thể", "huyết khối stent xác định có khả năng " + verb),
  }), "endpoint", "có khả năng " + verb + " expresses a possible change, not a probable event");
}
const priorStentThrombosis = {...translated,
  stem_en: translated.stem_en.replace("with atrial fibrillation", "with atrial fibrillation and prior stent thrombosis"),
  stem_vi: translated.stem_vi.replace("có bệnh rung nhĩ", "có bệnh rung nhĩ và tiền sử huyết khối stent"),
};
assert.equal(afVerdict(priorStentThrombosis), "", "vignette history is not the reported endpoint");
assert.equal(afVerdict({...priorStentThrombosis,
  stem_en: priorStentThrombosis.stem_en.replace("which outcome", "stent thrombosis"),
  stem_vi: priorStentThrombosis.stem_vi.replace("nguy cơ tăng lên nào", "nguy cơ huyết khối stent tăng lên"),
}), "endpoint", "an unqualified study endpoint is not excused by separate prior history");
assert.equal(afVerdict({...priorStentThrombosis,
  stem_en: priorStentThrombosis.stem_en.replace("which outcome", "definite/probable stent thrombosis"),
  stem_vi: priorStentThrombosis.stem_vi.replace("nguy cơ tăng lên nào", "nguy cơ huyết khối stent xác định hoặc có khả năng tăng lên"),
}), "", "the stem can contain both prior history and the qualified study endpoint");
assert.equal(afVerdict({...translated, explanation_vi: badTranslation.explanation_vi}), "endpoint");
assert.equal(afVerdict({...translated, explanation_vi: translated.explanation_vi.replace(" chắc chắn/có thể", "")}), "endpoint");
assert.equal(afVerdict({...translated, stem_vi: badTranslation.stem_vi}), "claims");
assert.equal(afVerdict({...translated, stem_en: possessive.stem_en}), "projection");
assert.equal(afVerdict({...translated, explanation_vi: translated.explanation_vi +
  " Điều này không phải là ước tính cá nhân. Kết quả cho thấy nguy cơ của ông ấy tăng."}), "projection");
assert.equal(afVerdict({...translated, explanation_en: translated.explanation_en +
  " The group result does not establish his risk."}), "");
assert.equal(afVerdict({...translated, stem_en: "His risk factors include atrial fibrillation; he undergoes PCI with a DOAC plus a P2Y12 inhibitor. Which increased risk did the study report in the treatment group?"}), "");
assert.equal(afVerdict({...translated, stem_en: "How many patients were enrolled in the trial's DOAC group after undergoing PCI?"}), "application");
console.log("November 29 regressions: six withdrawn cases rejected; corrected group results accepted: OK");

const dec01Sets = require("./fixtures/dec01_published_quiz_sets.json");
const dec01Lesson = scope.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-12-01-p6-focused");
const dec01Ground = CaseQuiz.grounding(dec01Lesson);
const [[wrongEar, wrongLobe, wrongAccessory], [wrongDefect, wrongArm, nullClaim]] = dec01Sets.map(set => set.items);
const dec01Verdict = item => CaseQuiz.rejectReason(item, dec01Ground);
for (const set of dec01Sets) assert.equal(CaseQuiz.validateCaseSet(dec01Lesson, set), null, set.set_id);
const anatomical = (item, incorrect, correct) => ({...item, stem_vi: item.stem_vi.replace(incorrect, correct)});
const corrected = [
  anatomical(wrongEar, "mỏm tai trái", "tiểu nhĩ trái"),
  anatomical(wrongLobe, "thùy trái", "tiểu nhĩ trái"),
  anatomical(wrongAccessory, "khối phụ trái", "tiểu nhĩ trái"),
  anatomical(wrongDefect, "khuyết trái nhĩ", "tiểu nhĩ trái"),
];
for (const item of [wrongEar, wrongLobe, wrongAccessory, wrongDefect]) assert.equal(dec01Verdict(item), "endpoint");
for (const item of corrected) assert.equal(dec01Verdict(item), "", "source-valid key and invented wrong distractors still pass");
assert.equal(dec01Verdict({...corrected[0], stem_vi: corrected[0].stem_vi.replace("tiểu nhĩ trái", "một phần khác")}), "endpoint");
assert.equal(dec01Verdict(wrongArm), "effects");
const pooled = {...wrongArm,
  stem_en: wrongArm.stem_en.replace("a novel oral anticoagulant", "contemporary medical therapy").replace("the anticoagulant", "control"),
  stem_vi: wrongArm.stem_vi.replace("thuốc kháng đông mới", "điều trị nội khoa hiện đại").replace("thuốc kháng đông", "nhóm chứng"),
  explanation_en: "The pooled comparison showed an adjusted HR of 0.98 for the primary efficacy outcome.",
  explanation_vi: "So sánh gộp ghi nhận HR hiệu chỉnh 0,98 cho tiêu chí hiệu quả chính.",
};
assert.equal(dec01Verdict(pooled), "");
const direct = "For LAAC versus a novel oral anticoagulant, the primary efficacy outcome was reported (adjusted HR: 0.98).";
const directArm = {...wrongArm, quotes: [direct, wrongArm.quotes[1]],
  explanation_en: "The primary efficacy outcome was reported with an adjusted HR of 0.98.",
  explanation_vi: "Tiêu chí hiệu quả chính được báo cáo với HR hiệu chỉnh 0,98.",
};
assert.equal(CaseQuiz.rejectReason(directArm, {...dec01Ground, excerpts: directArm.quotes}), "");
const shorthandArm = {...wrongArm, explanation_en: directArm.explanation_en, explanation_vi: directArm.explanation_vi};
assert.equal(dec01Verdict(shorthandArm), "effects", "the anticoagulant refers back to the named drug class");
assert.equal(CaseQuiz.rejectReason({...directArm, stem_en: shorthandArm.stem_en, stem_vi: shorthandArm.stem_vi},
  {...dec01Ground, excerpts: directArm.quotes}), "", "a directly cited comparison also supports the shorthand");
const namedComparison = "The trial compared LAAC with a novel oral anticoagulant.";
const followingEstimate = "The primary efficacy outcome had an adjusted HR of 0.98.";
const checkArmQuotes = (first, second = wrongArm.quotes[1]) => {
  const quotes = [first, second];
  return CaseQuiz.rejectReason({...shorthandArm, quotes}, {...dec01Ground, excerpts: quotes});
};
assert.equal(checkArmQuotes(namedComparison + " " + followingEstimate), "", "the next sentence can report the named comparison's estimate");
assert.equal(checkArmQuotes(namedComparison, wrongArm.quotes[0]), "effects", "comparison context cannot cross excerpts");
assert.equal(checkArmQuotes(namedComparison + " In the pooled analysis, the primary efficacy outcome had an adjusted HR of 0.98."),
  "effects", "a pooled result does not inherit the DOAC comparator");
assert.equal(checkArmQuotes(namedComparison + " For LAAC versus contemporary medical therapy, the primary efficacy outcome had an adjusted HR of 0.98."),
  "effects", "a new comparison overrides the preceding one");
const interpretArm = {...wrongArm,
  stem_en: "A patient with atrial fibrillation is considering LAAC. For LAAC versus a novel oral anticoagulant, the study reported an adjusted HR of 0.98 for the primary efficacy outcome. Which outcome did the study measure?",
  stem_vi: "Bệnh nhân rung nhĩ đang cân nhắc LAAC. Khi so sánh LAAC với thuốc kháng đông mới, nghiên cứu ghi nhận HR hiệu chỉnh 0,98 cho tiêu chí hiệu quả chính. Nghiên cứu đã đo tiêu chí nào?",
  options: [
    {en: "The primary efficacy outcome", vi: "Tiêu chí hiệu quả chính"},
    {en: "Quality of life", vi: "Chất lượng cuộc sống"},
    {en: "Treatment satisfaction", vi: "Mức độ hài lòng khi điều trị"},
    {en: "Baseline functional status", vi: "Tình trạng chức năng ban đầu"},
  ],
  explanation_en: "This was the study's primary efficacy outcome.",
  explanation_vi: "Đây là tiêu chí hiệu quả chính của nghiên cứu.",
};
assert.equal(dec01Verdict(interpretArm), "effects", "the stem's estimate needs the named comparison even with a qualitative key");
assert.equal(CaseQuiz.rejectReason({...interpretArm, quotes: directArm.quotes}, {...dec01Ground, excerpts: directArm.quotes}), "");
assert.equal(dec01Verdict({...interpretArm,
  stem_en: interpretArm.stem_en.replace("a novel oral anticoagulant", "contemporary medical therapy"),
  stem_vi: interpretArm.stem_vi.replace("thuốc kháng đông mới", "điều trị nội khoa hiện đại"),
}), "", "the pooled estimate can still be stated for the pooled comparison");
assert.equal(dec01Verdict(nullClaim), "claims");
assert.equal(dec01Verdict({...nullClaim, explanation_en: directArm.explanation_en, explanation_vi: directArm.explanation_vi}), "");
const equivalenceCaveat = {...nullClaim,
  explanation_en: "The adjusted HR was 0.98. This does not establish equivalent outcomes.",
  explanation_vi: "HR hiệu chỉnh là 0,98. Kết quả này không chứng minh rằng kết cục tương đương.",
};
assert.equal(dec01Verdict(equivalenceCaveat), "", "a caveat does not assert equivalence");
assert.equal(dec01Verdict({...equivalenceCaveat, explanation_en: equivalenceCaveat.explanation_en + " The outcomes were equivalent."}),
  "claims", "an assertion in the same explanation still needs evidence");
assert.equal(dec01Verdict({...equivalenceCaveat, explanation_vi: "Kết cục tương đương."}), "claims");
for (const [explanation_en, explanation_vi] of [
  ["There was no difference in the primary efficacy outcome.", "Không có khác biệt về tiêu chí hiệu quả chính."],
  ["LAAC had no clear benefit for the primary efficacy outcome.", "LAAC không giảm nguy cơ xảy ra tiêu chí hiệu quả chính."],
]) {
  assert.equal(dec01Verdict({...corrected[0], explanation_en, explanation_vi}), "claims");
}
const explicitNull = corrected[0].quotes[0] + " The primary efficacy outcome showed no difference between the groups.";
const reportedNull = {...corrected[0], quotes: [explicitNull, corrected[0].quotes[1]],
  explanation_en: "There was no difference in the primary efficacy outcome.",
  explanation_vi: "Không có khác biệt về tiêu chí hiệu quả chính.",
};
assert.equal(CaseQuiz.rejectReason(reportedNull, {...dec01Ground, excerpts: reportedNull.quotes}), "");
const caveatedSource = corrected[0].quotes[0] + " This does not establish that there was no difference in the primary efficacy outcome.";
const caveatedQuotes = [caveatedSource, corrected[0].quotes[1]];
assert.equal(CaseQuiz.rejectReason({...reportedNull, quotes: caveatedQuotes}, {...dec01Ground, excerpts: caveatedQuotes}), "claims",
  "a source caveat does not ground an affirmative null conclusion");
assert.equal(CaseQuiz.validateCaseSet(dec01Lesson, {...dec01Sets[0], items: corrected.slice(0, 3)}), null,
  "changing only the vignette does not create another question about the same cited estimate");
const eventCount = {...pooled,
  stem_en: "A woman with atrial fibrillation is considering LAAC. How many LAAC participants and control subjects experienced the primary efficacy outcome?",
  stem_vi: "Một phụ nữ rung nhĩ đang cân nhắc bít tiểu nhĩ trái. Có bao nhiêu người ở nhóm can thiệp và nhóm chứng gặp tiêu chí hiệu quả chính?",
  options: options(["142 and 133", "129 and 121", "105 and 150", "125 and 116"]),
  explanation_en: "The primary efficacy outcome occurred in 142 LAAC participants and 133 control subjects.",
  explanation_vi: "Tiêu chí hiệu quả chính xảy ra ở 142 người trong nhóm bít tiểu nhĩ trái và 133 người trong nhóm chứng.",
};
assert.ok(CaseQuiz.validateCaseSet(dec01Lesson, {...dec01Sets[0], items: [corrected[0], corrected[1], eventCount]}),
  "another question on the same excerpt can test a different reported quantity");
console.log("December 1 regressions: LAAC anatomy, pooled comparator, null claims and repeated estimate questions: OK");

const [dec02Set] = require("./fixtures/dec02_published_quiz_sets.json");
const dec02Lesson = scope.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-12-02-p7-focused");
const poetGround = CaseQuiz.grounding(dec02Lesson);
const [poet, repeatedPoet, shorterPoet] = dec02Set.items;
const poetVerdict = item => CaseQuiz.rejectReason(item, poetGround);
assert.equal(CaseQuiz.validateCaseSet(dec02Lesson, dec02Set), null);
assert.equal(poetVerdict(poet), "lesson-terms");
assert.equal(poetVerdict(repeatedPoet), "lesson-terms");
assert.ok(CaseQuiz.nearDuplicateCase(poet, repeatedPoet), "same composite definition, despite different wording and distractors");
const useLessonTerms = s => s.replaceAll("viêm nội tâm mạc", "viêm nội tâm mạc nhiễm khuẩn")
  .replaceAll("tử vong vì bất kỳ nguyên nhân nào", "tử vong mọi nguyên nhân")
  .replace(/tử vong do mọi nguyên nhân/gi, "tử vong mọi nguyên nhân")
  .replaceAll("phẫu thuật tim không dự kiến", "phẫu thuật tim ngoài kế hoạch")
  .replaceAll("tắc nghẽn có triệu chứng", "thuyên tắc có triệu chứng");
const groundedPoet = {...poet, stem_vi: useLessonTerms(poet.stem_vi), explanation_vi: useLessonTerms(poet.explanation_vi),
  options: poet.options.map(o => ({...o, vi: useLessonTerms(o.vi)}))};
assert.equal(poetVerdict(groundedPoet), "");
const alternateTerm = s => s.replaceAll("viêm nội tâm mạc nhiễm khuẩn", "viêm nội tâm mạc nhiễm trùng");
const wrongTerm = {...groundedPoet, stem_vi: alternateTerm(groundedPoet.stem_vi),
  options: groundedPoet.options.map(o => ({...o, vi: alternateTerm(o.vi)}))};
assert.equal(poetVerdict(wrongTerm), "lesson-terms", "a known rendering not used in this lesson does not pass");
const otherLesson = {...dec02Lesson, part1_vi_markdown: "", part2_en_markdown: "", teaching: {
  en: {summary: "Infective endocarditis"}, vi: {summary: "Viêm nội tâm mạc nhiễm trùng"},
}};
assert.equal(CaseQuiz.rejectReason(wrongTerm, CaseQuiz.grounding(otherLesson)), "", "the same term follows another lesson's rendering");
assert.equal(CaseQuiz.rejectReason(groundedPoet, CaseQuiz.grounding(otherLesson)), "lesson-terms");
assert.equal(CaseQuiz.rejectReason(wrongTerm, {...poetGround, terms: []}), "", "no attested rendering means no new terminology rejection");
const comparativePoet = {...groundedPoet,
  stem_en: groundedPoet.stem_en.replace("response‑tailored versus", "a shorter response‑tailored antibiotic course versus"),
  stem_vi: groundedPoet.stem_vi.replace("tùy phản ứng", "ngắn hơn tùy phản ứng"),
};
assert.equal(poetVerdict(comparativePoet), "comparative");
const comparativeSource = "The response-tailored antibiotic course was shorter than the standard course.";
const {quote: poetQuote, ...comparativeFields} = comparativePoet;
const withComparativeQuote = quote => CaseQuiz.rejectReason({...comparativeFields, quotes: [poetQuote, quote]},
  {...poetGround, excerpts: [poetQuote, quote]});
assert.equal(withComparativeQuote(comparativeSource), "", "an explicitly reported comparison on the same course passes");
assert.equal(withComparativeQuote("Hospital stays were shorter after discharge planning."), "comparative");
assert.equal(withComparativeQuote("Hospital stays were shorter with antibiotic treatment."), "comparative",
  "the shared word antibiotic cannot change hospital stays into antibiotic courses");
assert.equal(withComparativeQuote("The response-tailored antibiotic course was studied. Hospital stays were shorter."),
  "comparative", "the comparison and its subject must occur in the same source sentence");
assert.equal(withComparativeQuote("The response-tailored antibiotic course was not, on average, shorter than the standard course."),
  "comparative", "negation survives parenthetical punctuation in a source sentence");
assert.equal(withComparativeQuote("The response-tailored antibiotic course was, at no point, shorter than the standard course."),
  "comparative", "a negative source sentence cannot establish an affirmative comparative");
assert.equal(poetVerdict({...groundedPoet, explanation_vi: groundedPoet.explanation_vi + " Phác đồ an toàn hơn."}), "comparative");
const saferCaveats = {
  en: "The excerpt does not establish a safer treatment.",
  vi: "Đoạn trích không chứng minh rằng phác đồ an toàn hơn.",
};
for (const [lang, caveat] of Object.entries(saferCaveats)) {
  const field = "explanation_" + lang;
  assert.equal(poetVerdict({...groundedPoet, [field]: groundedPoet[field] + " " + caveat}), "",
    lang + " can disclaim a comparative without asserting it");
}
assert.equal(poetVerdict({...groundedPoet,
  explanation_vi: groundedPoet.explanation_vi + " Đoạn trích không chứng minh an toàn hơn.",
}), "");
assert.equal(poetVerdict({...groundedPoet,
  explanation_en: groundedPoet.explanation_en + " The excerpt does not establish a safer treatment, but the new treatment is safer.",
  explanation_vi: groundedPoet.explanation_vi + " " + saferCaveats.vi,
}), "comparative", "a disclaimer does not exempt a second affirmative claim");
assert.equal(poetVerdict({...groundedPoet,
  explanation_en: groundedPoet.explanation_en + " " + saferCaveats.en,
  explanation_vi: groundedPoet.explanation_vi + " Phác đồ an toàn hơn.",
}), "comparative", "an English disclaimer cannot exempt an affirmative Vietnamese claim");
assert.equal(withComparativeQuote("The response-tailored antibiotic course was not shorter than the standard course."),
  "comparative", "a negated comparison in the source cannot support an affirmative claim");
const explicitCaveat = {...groundedPoet,
  explanation_en: groundedPoet.explanation_en + " The excerpt does not show that the new regimen was safer.",
  explanation_vi: groundedPoet.explanation_vi + " Đoạn trích không cho thấy phác đồ mới an toàn hơn.",
};
assert.equal(poetVerdict(explicitCaveat), "");
for (const [lang, caveat] of [
  ["en", "The excerpt does not establish that the regimen was any safer."],
  ["en", "The excerpt does not demonstrate that the regimen was significantly safer."],
  ["vi", "Đoạn trích không cho thấy rằng phác đồ an toàn hơn đáng kể."],
]) {
  const field = "explanation_" + lang;
  assert.equal(poetVerdict({...groundedPoet, [field]: groundedPoet[field] + " " + caveat}), "", caveat);
}
assert.equal(poetVerdict({...explicitCaveat,
  explanation_en: explicitCaveat.explanation_en + " The regimen was significantly safer.",
}), "claims", "a separate affirmative statistical claim still needs explicit support");
for (const [lang, explanation, expected] of [
  ["en", "The excerpt does not show that patients improved, the regimen was safer.", "comparative"],
  ["en", "The excerpt does not show that patients improved, the regimen was significantly safer.", "claims"],
  ["en", "The excerpt does not show that patients improved; the regimen was significantly safer.", "claims"],
  ["en", "The excerpt does not show that patients improved, but the regimen was significantly safer.", "claims"],
  ["en", "The excerpt does not show that patients improved and the regimen was significantly safer.", "claims"],
  ["vi", "Đoạn trích không cho thấy, phác đồ an toàn hơn.", "comparative"],
  ["vi", "Đoạn trích không cho thấy, phác đồ an toàn hơn đáng kể.", "claims"],
  ["vi", "Đoạn trích không cho thấy người bệnh cải thiện, nhưng phác đồ an toàn hơn đáng kể.", "claims"],
  ["vi", "Đoạn trích không cho thấy người bệnh cải thiện và phác đồ an toàn hơn đáng kể.", "claims"],
]) {
  const field = "explanation_" + lang;
  assert.equal(poetVerdict({...groundedPoet, [field]: groundedPoet[field] + " " + explanation}), expected, explanation);
}
for (const [lang, finding] of [
  ["en", "The regimen was not safer."],
  ["vi", "Phác đồ không an toàn hơn."],
  ["en", "The excerpt does not show that the shorter regimen was easier."],
  ["vi", "Đoạn trích không cho thấy phác đồ ngắn hơn dễ dùng hơn."],
]) {
  const field = "explanation_" + lang;
  assert.equal(poetVerdict({...groundedPoet, [field]: groundedPoet[field] + " " + finding}), "comparative", finding);
}
const negatedComparison = {...comparativeFields,
  stem_en: groundedPoet.stem_en,
  stem_vi: groundedPoet.stem_vi,
  explanation_en: groundedPoet.explanation_en + " The response-tailored antibiotic course was not shorter.",
  explanation_vi: groundedPoet.explanation_vi + " Liệu pháp kháng sinh theo đáp ứng không ngắn hơn.",
};
for (const [source, expected] of [[comparativeSource, "comparative"],
  ["The response-tailored antibiotic course was not shorter than the standard course.", ""]]) {
  assert.equal(CaseQuiz.rejectReason({...negatedComparison, quotes: [poetQuote, source]},
    {...poetGround, excerpts: [poetQuote, source]}), expected, source);
}
const parentheticalComparison = {...negatedComparison,
  explanation_en: groundedPoet.explanation_en + " The response-tailored antibiotic course was, on average, shorter.",
  explanation_vi: groundedPoet.explanation_vi + " Liệu pháp kháng sinh theo đáp ứng, xét trung bình, ngắn hơn.",
};
assert.equal(CaseQuiz.rejectReason({...parentheticalComparison, quotes: [poetQuote, comparativeSource]},
  {...poetGround, excerpts: [poetQuote, comparativeSource]}), "",
  "parenthetical commas do not separate a comparison from its subject");
assert.equal(CaseQuiz.rejectReason({...parentheticalComparison,
  quotes: [poetQuote, "Hospital stays were shorter after discharge planning."]},
  {...poetGround, excerpts: [poetQuote, "Hospital stays were shorter after discharge planning."]}), "comparative");
const checkComparative = (lang, claim, source) => {
  const field = "explanation_" + lang;
  const quotes = [poetQuote, source];
  return CaseQuiz.rejectReason({...comparativeFields, stem_en: groundedPoet.stem_en, stem_vi: groundedPoet.stem_vi,
    [field]: groundedPoet[field] + " " + claim, quotes}, {...poetGround, excerpts: quotes});
};
for (const [lang, direct, relative, unrelated] of [
  ["en", "The response-tailored regimen was safer than standard therapy.",
    "The response-tailored regimen, which was safer than standard therapy.",
    "The placebo control, which was safer than standard therapy."],
  ["vi", "Phác đồ theo đáp ứng an toàn hơn liệu pháp chuẩn.",
    "Phác đồ theo đáp ứng, vốn an toàn hơn liệu pháp chuẩn.",
    "Nhóm giả dược, vốn an toàn hơn liệu pháp chuẩn."],
]) {
  assert.equal(checkComparative(lang, relative, unrelated), "comparative", lang + " relative pronoun cannot ground a different treatment");
  assert.equal(checkComparative(lang, direct, relative), "", lang + " source relative clause retains its subject");
  assert.equal(checkComparative(lang, relative, direct), "", lang + " case relative clause retains its subject");
}
for (const [lang, single, combination, relative] of [
  ["en", "Clopidogrel was safer.", "Aspirin and clopidogrel were safer.", "Aspirin and clopidogrel, which were safer."],
  ["vi", "Clopidogrel an toàn hơn.", "Aspirin và clopidogrel an toàn hơn.", "Aspirin và clopidogrel, vốn an toàn hơn."],
  ["en", "Treatment Z was safer.", "Treatment A and Z were safer.", "Treatment A and Z, which were safer."],
  ["en", "Drug BZ was safer.", "Drug AZ with drug BZ was safer.", "Drug AZ with drug BZ, which was safer."],
]) {
  assert.equal(checkComparative(lang, single, relative), "comparative", lang + " combination evidence cannot ground one drug");
  assert.equal(checkComparative(lang, single, combination), "comparative", lang + " a coordinated subject must not be split");
  assert.equal(checkComparative(lang, combination, relative), "", lang + " the full combination remains grounded");
}
for (const [lang, owner, possessed, source] of [
  ["en", "Sentinel was safer.", "Sentinel's drug was safer.", "Sentinel, whose drug was safer."],
  ["vi", "Sentinel an toàn hơn.", "Thuốc của Sentinel an toàn hơn.", "Thuốc của Sentinel, vốn an toàn hơn."],
]) {
  assert.equal(checkComparative(lang, owner, source), "comparative", lang + " the owner is not the compared treatment");
  assert.equal(checkComparative(lang, possessed, source), "comparative", lang + " possessive evidence is not used");
  assert.equal(checkComparative(lang, owner, source + " " + owner), "", lang + " a separate direct comparison remains usable");
}
assert.equal(checkComparative("en", "Sentinel's drug was safer.", "Sentinel's drug was safer."), "comparative",
  "apostrophe possessives cannot supply comparative evidence");
assert.ok(CaseQuiz.nearDuplicateCase(poet, shorterPoet),
  "a second source quote for context does not make the same definition a new question");
const timingPoet = {...groundedPoet,
  stem_en: "A patient asks about the trial. How long after randomization did it assess the primary safety endpoint?",
  stem_vi: "Bệnh nhân hỏi về thử nghiệm. Tiêu chí an toàn chính được đo bao nhiêu tháng sau phân nhóm?",
  options: options(["6", "1", "2", "4"]),
};
assert.equal(poetVerdict(timingPoet), "");
assert.equal(CaseQuiz.nearDuplicateCase(groundedPoet, timingPoet), false, "definition and time horizon are different questions");
console.log("December 2 regressions: lesson terminology, comparatives and repeated endpoint definitions: OK");

const theory = {type: "theory", pmid, quote, answer: "B",
  stem_vi: "Trong STAREE, hazard ratio của biến cố tim mạch chính với atorvastatin là bao nhiêu?",
  stem_en: "In STAREE, what was the hazard ratio for a primary cardiovascular event with atorvastatin?",
  options: options(["1.10", "0.70", "0.50", "0.94"]),
  explanation_vi: "Abstract báo cáo hazard ratio 0.70 cho biến cố tim mạch chính.",
  explanation_en: "The abstract reports a hazard ratio of 0.70 for the primary cardiovascular event."};
const kase = {...theory, type: "case", answer: "A",
  stem_vi: "Bà 74 tuổi sống tại cộng đồng, chưa có bệnh tim mạch, hỏi atorvastatin có giảm biến cố tim mạch không. Câu trả lời nào đúng với STAREE?",
  stem_en: "A 74-year-old community-dwelling woman without cardiovascular disease asks whether atorvastatin lowers cardiovascular events. Which answer fits STAREE?",
  options: options(["It reduced primary cardiovascular events", "It had no effect on events", "It increased events", "It was not tested"]),
  explanation_vi: "STAREE ghi nhận ít biến cố tim mạch chính hơn với atorvastatin (hazard ratio 0.70).",
  explanation_en: "STAREE recorded fewer primary cardiovascular events with atorvastatin (hazard ratio 0.70)."};

const stareeRegimen = lesson.quiz_source_texts[pmid].find(t => t.includes("40 mg once daily"));
const stareeGround = {pmid, excerpts: [quote, stareeRegimen]};
const {quote: _single, ...caseFields} = kase;
const reportedEvents = {...caseFields, quotes: [quote, stareeRegimen], options: options(["297 and 412", "412 and 297", "297 and 4987", "4984 and 412"]),
  stem_en: "A 72‑year‑old community‑dwelling patient with no history of cardiovascular disease, diabetes, or dementia was prescribed atorvastatin 40 mg daily. After a median of 5.9 years of follow‑up, how many patients experienced a primary cardiovascular event in the atorvastatin group compared with the placebo group?",
  stem_vi: "Một bệnh nhân 72 tuổi, sống trong cộng đồng, không có tiền sử bệnh tim mạch, tiểu đường hay mất trí nhớ, được kê đơn atorvastatin 40 mg mỗi ngày. Sau trung vị 5,9 năm theo dõi, có bao nhiêu bệnh nhân đã xảy ra biến cố tim mạch chính trong nhóm điều trị atorvastatin so với nhóm giả dược?",
  explanation_en: "The trial recorded 297 in the atorvastatin group and 412 in the placebo group.",
  explanation_vi: "Thử nghiệm ghi nhận 297 trong nhóm atorvastatin và 412 trong nhóm giả dược."};
assert.equal(CaseQuiz.rejectReason(reportedEvents, stareeGround), "", "the valid live STAREE observed-event question still passes");
assert.equal(CaseQuiz.rejectReason({...reportedEvents, quotes: [stareeRegimen, quote]}, stareeGround), "citation-order");
const individual = {...reportedEvents, options: options(["10.9 events per 1000 person-years", "15.5 events per 1000 person-years", "12.0 events per 1000 person-years", "20.0 events per 1000 person-years"]),
  stem_en: "A 75‑year‑old community‑dwelling patient with no history of cardiovascular disease, diabetes, or dementia has been offered atorvastatin 40 mg daily. Based on the STAREE trial data, what is the predicted incidence of primary cardiovascular events in this patient over the next 6 years?",
  stem_vi: "Một bệnh nhân 75 tuổi, sống độc lập trong cộng đồng, không có tiền sử bệnh tim mạch, tiểu đường hoặc bệnh mất trí nhớ, được đề nghị bắt đầu thuốc atorvastatin 40 mg/ngày. Bạn dựa vào dữ liệu nghiên cứu STAREE, bạn sẽ dự đoán tỷ lệ sự kiện tim mạch chính trong nhóm điều trị trong 6 năm tới?",
  explanation_en: "The incidence in the atorvastatin group was 10.9 events per 1000 person-years.",
  explanation_vi: "Tỷ lệ trong nhóm atorvastatin là 10.9 trên 1000 người-năm."};
assert.equal(CaseQuiz.rejectReason(individual, stareeGround), "projection");
const reportedRate = {...individual,
  stem_en: "What incidence rate of primary cardiovascular events did STAREE report in the atorvastatin group?",
  stem_vi: "STAREE báo cáo tỷ lệ biến cố tim mạch chính nào trong nhóm dùng atorvastatin?",
  options: options(["10.9", "12.0", "13.0", "20.0"]),
};
assert.equal(CaseQuiz.rejectReason(reportedRate, stareeGround), "", "unreported rate distractors pass");
const dec07 = scope.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-12-07-p2-focused");
const dec07Sets = require("./fixtures/dec07_withdrawn_quiz_sets.json");
const dec07Ground = CaseQuiz.grounding(dec07);
for (const set of dec07Sets) {
  assert.equal(CaseQuiz.validateCaseSet(dec07, set), null);
  for (const item of set.items) assert.notEqual(CaseQuiz.rejectReason(item, dec07Ground), "");
  for (let i = 0; i < set.items.length; i++) {
    for (const other of set.items.slice(i + 1)) {
      assert.ok(CaseQuiz.nearDuplicateCase(set.items[i], other, dec07Ground), "same keyed estimate, including plain numeric answers");
    }
  }
}
const eligibleEstimate = {...dec07Sets[1].items[0],
  stem_en: "A 72-year-old community-dwelling woman without cardiovascular disease, diabetes, or dementia asks about atorvastatin 40 mg daily. What was the reported hazard ratio for a primary cardiovascular event with atorvastatin versus placebo after a median of 5.9 years?",
  stem_vi: "Một phụ nữ 72 tuổi sống trong cộng đồng, không có bệnh tim mạch, đái tháo đường hay sa sút trí tuệ, hỏi về atorvastatin 40 mg mỗi ngày. Tỉ số nguy cơ của biến cố tim mạch chính với atorvastatin so với giả dược sau trung vị 5,9 năm là bao nhiêu?",
  explanation_vi: "Nghiên cứu báo cáo tỉ số nguy cơ 0,70 cho biến cố tim mạch chính với atorvastatin so với giả dược."};
const estimateReason = item => CaseQuiz.rejectReason(item, {...dec07Ground, excerpts: CaseQuiz.citedExcerpts(item)});
assert.equal(estimateReason(eligibleEstimate), "");
assert.equal(estimateReason({...eligibleEstimate, stem_vi: eligibleEstimate.stem_vi.replace("trung vị", "trung bình")}), "trial-translation");
assert.equal(estimateReason({...eligibleEstimate, stem_vi: eligibleEstimate.stem_vi.replace("trung vị ", "")}), "trial-translation");
assert.equal(estimateReason({...eligibleEstimate, stem_vi: eligibleEstimate.stem_vi.replace("sống trong cộng đồng", "sống độc lập")}), "trial-translation");
for (const [lang, original, excluded] of [
  ["en", "without cardiovascular disease, diabetes, or dementia", "without cardiovascular disease but with diabetes"],
  ["en", "without cardiovascular disease, diabetes, or dementia", "with well-controlled diabetes"],
  ["en", "without cardiovascular disease, diabetes, or dementia", "with known mild dementia"],
  ["en", "without cardiovascular disease, diabetes, or dementia", "with a history of dementia"],
  ["vi", "không có bệnh tim mạch, đái tháo đường hay sa sút trí tuệ", "không có bệnh tim mạch nhưng mắc đái tháo đường"],
  ["vi", "không có bệnh tim mạch, đái tháo đường hay sa sút trí tuệ", "có sa sút trí tuệ"],
  ["vi", "không có bệnh tim mạch, đái tháo đường hay sa sút trí tuệ", "mắc bệnh đái tháo đường đã kiểm soát tốt"],
]) {
  const field = "stem_" + lang;
  assert.equal(estimateReason({...eligibleEstimate, [field]: eligibleEstimate[field].replace(original, excluded)}), "trial-exclusion");
}
const {quotes: [estimateQuote], ...estimateFields} = eligibleEstimate;
assert.equal(estimateReason({...estimateFields, quote: estimateQuote,
  stem_en: eligibleEstimate.stem_en.replace("without cardiovascular disease, diabetes, or dementia asks about atorvastatin 40 mg daily", "with diabetes asks about the study"),
  stem_vi: eligibleEstimate.stem_vi.replace("hỏi về atorvastatin 40 mg mỗi ngày", "hỏi về nghiên cứu")}),
  "trial-exclusion", "the lesson's eligibility applies even if the case leaves out the eligibility citation");
const criteriaEstimate = {...eligibleEstimate,
  stem_en: "A 72-year-old community-dwelling woman asks about atorvastatin 40 mg daily, noting that the trial excluded any patient with diabetes or dementia. " +
    eligibleEstimate.stem_en.split(". ").at(-1),
  stem_vi: "Một phụ nữ 72 tuổi sống trong cộng đồng hỏi về atorvastatin 40 mg mỗi ngày. Những bệnh nhân mắc đái tháo đường hay sa sút trí tuệ bị loại trừ khỏi nghiên cứu. " +
    eligibleEstimate.stem_vi.split(". ").at(-1)};
assert.equal(estimateReason(criteriaEstimate), "", "a trial exclusion is not a patient diagnosis");
assert.equal(estimateReason({...criteriaEstimate,
  stem_en: criteriaEstimate.stem_en.replace("with diabetes or dementia.", "with diabetes or dementia, but she has diabetes.")}),
  "trial-exclusion", "trial criteria do not mask a diagnosis in the same sentence");
for (const [lang, sentence] of [
  ["en", "The trial excluded people with diabetes, and she has diabetes."],
  ["en", "The eligibility report says she is among the excluded patients with dementia."],
  ["vi", "Nghiên cứu loại trừ những người mắc đái tháo đường, và bà ấy mắc đái tháo đường."],
]) {
  const field = "stem_" + lang;
  const [vignette, question] = eligibleEstimate[field].split(". ");
  assert.equal(estimateReason({...eligibleEstimate, [field]: vignette + ". " + sentence + " " + question}),
    "trial-exclusion", sentence);
}
for (const negated of ["without diabetes", "with no diabetes or history of dementia", "with no diabetes or a history of dementia"]) {
  assert.equal(estimateReason({...eligibleEstimate,
    stem_en: eligibleEstimate.stem_en.replace("without cardiovascular disease, diabetes, or dementia", negated)}), "", negated);
}
assert.equal(estimateReason({...eligibleEstimate,
  stem_en: eligibleEstimate.stem_en.replace("community-dwelling woman", "community-dwelling non-diabetic woman")}), "",
  "a hyphenated negative adjective is not a diagnosis");
for (const mixed of ["with no dementia but she has diabetes", "not known to have diabetes", "with possible diabetes", "with no known diabetes"]) {
  assert.equal(estimateReason({...eligibleEstimate,
    stem_en: eligibleEstimate.stem_en.replace("without cardiovascular disease, diabetes, or dementia", mixed)}), "trial-exclusion", mixed);
}
assert.equal(CaseQuiz.nearDuplicateCase(eligibleEstimate, reportedRate, dec07Ground), false, "HR and incidence are distinct");
for (const [lang, key, distractor] of [
  ["en", "10.9/1000 PY", "15.5/1000 PY"],
  ["en", "10.9 events per 1000 person-years", "15.5 events per 100 person-years"],
  ["en", "10.9/1000", "15.5/1000"],
  ["vi", "10,9 trên 1000 người-năm", "15,5 trên 1000 người-năm"],
]) {
  const [correct, alternative, ...rest] = reportedRate.options;
  assert.equal(CaseQuiz.rejectReason({...reportedRate,
    options: [{...correct, [lang]: key}, {...alternative, [lang]: distractor}, ...rest],
  }, stareeGround), "ambiguous", "a rate denominator must not hide the other arm's reported estimate in " + lang);
}
assert.equal(CaseQuiz.rejectReason({...individual, stem_en: individual.stem_en.replace("6 years", "5.9 years"),
  stem_vi: reportedEvents.stem_vi}, stareeGround), "projection", "a grounded duration does not support an individual prediction");
assert.equal(CaseQuiz.rejectReason({...individual, stem_vi: reportedEvents.stem_vi,
  stem_en: "A 75-year-old community-dwelling patient will experience a primary cardiovascular event at what rate if given atorvastatin?"
}, stareeGround), "projection", "future events in an individual are not trial results");
assert.equal(CaseQuiz.rejectReason({...individual, stem_en: reportedEvents.stem_en, stem_vi: reportedEvents.stem_vi,
  options: [{...individual.options[0], en: "This patient's incidence is 10.9 events per 1000 person-years."}, ...individual.options.slice(1)]
}, stareeGround), "projection", "a keyed option cannot personalize the group rate");
const critique = {...individual,
  stem_en: "A 75-year-old woman asks about atorvastatin. Why can't this trial predict her personal risk of a primary cardiovascular event?",
  stem_vi: "Một phụ nữ 75 tuổi hỏi về atorvastatin. Vì sao không thể dự đoán nguy cơ biến cố tim mạch chính của bệnh nhân này từ thử nghiệm?",
  options: [{en: "The trial reports a group incidence rate, not an individual prediction.",
    vi: "Thử nghiệm báo cáo tỷ lệ của nhóm, không phải là dự đoán cá nhân."}, ...individual.options.slice(1)],
};
assert.equal(CaseQuiz.rejectReason(critique, stareeGround), "", "a critique can teach the limit of group estimates");
assert.equal(CaseQuiz.rejectReason({...critique,
  stem_en: "A 75-year-old woman asks about atorvastatin. Why is it that this trial cannot, on its own, predict her personal risk?",
  options: [{...critique.options[0], en: "The trial cannot, on its own, predict her personal risk."}, ...critique.options.slice(1)],
}, stareeGround), "", "commas around an aside do not break a limitation");
assert.equal(CaseQuiz.rejectReason({...critique, options: individual.options}, stareeGround), "projection",
  "a critique stem does not excuse a keyed option that fails to state the limitation");
assert.equal(CaseQuiz.rejectReason({...critique, options: [{...critique.options[0],
  en: "The trial cannot predict her personal risk; but this patient's incidence is 10.9 events per 1000 person-years."
}, ...critique.options.slice(1)]}, stareeGround), "projection", "a limitation does not excuse a later personalized estimate");
for (const [lang, key] of [
  ["en", "The trial cannot predict her personal risk. This patient's incidence is 10.9 events per 1000 person-years."],
  ["vi", "Thử nghiệm không thể dự đoán nguy cơ cá nhân. Tỷ lệ ở bệnh nhân này là 10,9 trên 1000 người-năm."],
]) {
  assert.equal(CaseQuiz.rejectReason({...critique,
    options: [{...critique.options[0], [lang]: key}, ...critique.options.slice(1)]
  }, stareeGround), "projection", "a separate limitation sentence does not exempt a prediction in " + lang);
}
const cohort = {...reportedEvents, options: options(["412 participants", "297 participants", "500 participants", "600 participants"]),
  stem_en: "A cohort of 5000 adults aged 70 or older, with no prior cardiovascular disease, were randomized to receive atorvastatin 40 mg daily or placebo. How many participants would you expect to experience a primary cardiovascular event in the placebo group after 5.9 years?",
  stem_vi: "Một nhóm 5000 người 70 tuổi trở lên, không có bệnh tim mạch trước đây, được chia ngẫu nhiên để nhận atorvastatin 40 mg/ngày hoặc giả dược. Bạn sẽ dự đoán số lượng bệnh nhân có sự kiện tim mạch chính trong nhóm giả dược sau 5.9 năm?",
  explanation_en: "The trial reported 412 participants experienced primary cardiovascular events in the placebo group.",
  explanation_vi: "Trong nhóm giả dược có 412 người tham gia xảy ra sự kiện tim mạch chính."};
assert.equal(CaseQuiz.rejectReason(cohort, stareeGround), "projection");
assert.deepEqual([...new Set(CaseQuiz.unsupportedStemNumbers(cohort))], ["5000"]);
assert.deepEqual([...new Set(CaseQuiz.unsupportedStemNumbers(individual))], ["6"]);
assert.equal(CaseQuiz.rejectReason({...reportedEvents, stem_en: reportedEvents.stem_en.replace("5.9 years", "6 years")}, stareeGround), "stem-numbers");
const bound = {...kase, options: options(["0.70", "0.61", "0.82", "1.00"]),
  stem_en: "Compare the hazard ratio between the atorvastatin and placebo groups for primary cardiovascular events. Which value below 1 indicates a benefit of atorvastatin?",
  stem_vi: "So sánh tỷ lệ rủi ro (hazard ratio) giữa nhóm atorvastatin và giả dược cho sự kiện tim mạch chính. Giá trị nào dưới 1 cho thấy lợi thế của atorvastatin?"};
assert.equal(CaseQuiz.rejectReason(bound, stareeGround), "ambiguous");
const reportedHR = {...bound, stem_en: theory.stem_en, stem_vi: theory.stem_vi};
assert.equal(CaseQuiz.rejectReason(reportedHR, stareeGround), "ambiguous", "a reported HR question cannot offer its CI bounds");
const distinctOptions = options(["0.70", "0.50", "0.94", "1.00"]);
assert.equal(CaseQuiz.rejectReason({...reportedHR, options: distinctOptions}, stareeGround), "", "unreported alternatives pass");
assert.equal(CaseQuiz.rejectReason({...reportedHR, options: options(["0.70", "412", "0.94", "1.00"])}, stareeGround), "ambiguous",
  "other figures from the answer-bearing excerpt are not distractors");
assert.equal(CaseQuiz.rejectReason({...reportedHR,
  options: options(["HR 0.70", "Lower 95% CI bound: 0.61", "HR 0.94", "HR 1.00"])}, stareeGround), "ambiguous",
  "labeling a cited confidence bound does not make it a valid distractor");
const namedEstimate = {...bound, options: distinctOptions,
  stem_en: "For primary cardiovascular events, which reported hazard ratio below 1 is the point estimate for atorvastatin versus placebo?",
  stem_vi: "Đối với biến cố tim mạch chính, hazard ratio nào dưới 1 được báo cáo cho atorvastatin so với giả dược?"};
assert.equal(CaseQuiz.rejectReason(namedEstimate, stareeGround), "", "a unitless null comparator is not a study figure");
assert.equal(CaseQuiz.rejectReason({...namedEstimate,
  stem_en: namedEstimate.stem_en.replace("below 1", "(<1)")}, stareeGround), "", "a symbolic null comparator is not a study figure");
for (const [lang, stem] of [
  ["en", "Which reported hazard ratio under 1 year of follow-up applies to primary cardiovascular events with atorvastatin?"],
  ["en", "Which reported hazard ratio below 1% applies to primary cardiovascular events with atorvastatin?"],
  ["vi", "Đối với biến cố tim mạch chính, hazard ratio nào dưới 1 được báo cáo cho atorvastatin trong dưới 1 năm?"],
]) {
  const duration = {...namedEstimate, ["stem_" + lang]: stem};
  assert.deepEqual(CaseQuiz.unsupportedStemNumbers(duration), ["1"], "a unit-bearing threshold needs grounding");
  assert.notEqual(CaseQuiz.rejectReason(duration, stareeGround), "");
}
assert.equal(CaseQuiz.rejectReason({...namedEstimate, options: bound.options, stem_vi: bound.stem_vi}, stareeGround), "ambiguous",
  "explicit estimate wording does not permit confidence bound distractors in either language");
for (const [lang, stem] of [
  ["en", "When reviewing the reported hazard ratio for primary cardiovascular events, which value is below 1?"],
  ["vi", "Khi xem hazard ratio được báo cáo cho biến cố tim mạch chính, giá trị nào dưới 1?"],
]) {
  assert.equal(CaseQuiz.rejectReason({...namedEstimate, options: bound.options, ["stem_" + lang]: stem}, stareeGround), "ambiguous",
    "mentioning the reported estimate does not disambiguate a different question in " + lang);
}
console.log("Live STAREE regressions: individual and cohort projections, unsupported stem figures, and ambiguous CI bounds rejected: OK");

assert.equal(CaseQuiz.validateSet(lesson, [theory, kase]).length, 2);
assert.deepEqual(CaseQuiz.validateSet(lesson, [theory, theory]), [], "a set needs both theory and case questions");
for (const broken of [
  {quote: quote.replace("0.70", "0.65")}, {pmid: "12345"}, {type: "other"}, {answer: "E"},
  {options: options(["1.10", "0.70", "0.50"])}, {options: options(["1.10", "0.70", "0.70", "0.94"])},
  {explanation_en: "The hazard ratio was 0.55, a large effect."},
  {stem_en: "Give atorvastatin 80 mg to a 74-year-old woman; what is the hazard ratio reported in STAREE?"},
  {stem_vi: "Ngắn"},
]) assert.equal(CaseQuiz.validItem({...theory, ...broken}, CaseQuiz.grounding(lesson)), false, JSON.stringify(broken));
assert.equal(CaseQuiz.validItem({...kase, stem_en: "Short case?"}, CaseQuiz.grounding(lesson)), false);
const rateQuote = "Amiodarone was infused at 1 mg/min for six hours in every participant of the trial.";
const rateGround = {...CaseQuiz.grounding(lesson), excerpts: [rateQuote]};
const rateCase = {...kase, quote: rateQuote, explanation_vi: "Abstract cho biết tốc độ truyền amiodarone trong thử nghiệm.",
  explanation_en: "The abstract gives the amiodarone infusion rate used in the trial."};
const rateWithAnswer = {...rateCase, options: options(["1 mg/min", "0.8", "0.5", "0.3"])};
assert.equal(CaseQuiz.rejectReason({...rateWithAnswer, stem_en: kase.stem_en + " She received amiodarone 1 mg/min."}, rateGround), "");
assert.equal(CaseQuiz.rejectReason({...rateWithAnswer, stem_en: kase.stem_en + " She received amiodarone 1 mg/min.",
  stem_vi: kase.stem_vi + " Bà được truyền amiodarone 1 mg/phút."}, rateGround), "", "a translated rate unit is the same rate");
assert.equal(CaseQuiz.rejectReason({...rateWithAnswer, stem_en: kase.stem_en + " She received a 1 mg bolus of amiodarone."}, rateGround),
  "dose", "a bolus is not the quoted infusion rate");
const regimen = lesson.quiz_source_texts[pmid].find(t => t.includes("40 mg once daily"));
const dailyDose = {...kase, quote: regimen, explanation_en: "The trial used the reported regimen.",
  explanation_vi: "Nghiên cứu sử dụng liều được báo cáo.", options: options(["The reported trial regimen", "An alternative regimen", "No regimen", "Unknown regimen"]),
  stem_vi: kase.stem_vi + " Bà hỏi về atorvastatin 40\u202fmg/ngày."};
for (const dose of ["40 mg once daily", "40 mg daily", "40 mg per day", "40 mg"]) {
  assert.equal(CaseQuiz.rejectReason({...dailyDose, stem_en: kase.stem_en + " She asks about atorvastatin " + dose + "."},
    CaseQuiz.grounding(lesson)), "", dose);
}
for (const dose of ["80 mg daily", "40 mg/kg/day", "40 mg twice daily", "40 mg/min"]) {
  assert.equal(CaseQuiz.rejectReason({...dailyDose, stem_en: kase.stem_en + " She asks about atorvastatin " + dose + "."},
    CaseQuiz.grounding(lesson)), "dose", dose);
}
const {quote: _regimen, ...dailyFields} = dailyDose;
const combinedCase = {...dailyFields, quotes: [regimen, quote], explanation_en: "Atorvastatin 40 mg once daily lowered primary cardiovascular events (HR 0.70).",
  explanation_vi: "Atorvastatin 40 mg/ngày làm giảm biến cố tim mạch chính (HR 0.70)."};
const combinedGround = CaseQuiz.grounding(lesson);
assert.equal(CaseQuiz.rejectReason(combinedCase, combinedGround), "", "the STAREE regimen and outcome are grounded together");
assert.equal(CaseQuiz.rejectReason({...combinedCase, explanation_en: combinedCase.explanation_en + " The study enrolled 9971 participants."},
  combinedGround), "numbers", "the uncited enrollment excerpt cannot ground a number");
assert.equal(CaseQuiz.rejectReason({...combinedCase, explanation_en: combinedCase.explanation_en + " It lowered cardiovascular mortality."},
  combinedGround), "claims", "neither cited excerpt supports mortality");
for (const quotes of [[regimen, regimen], [regimen, quote, combinedGround.excerpts[1]], [regimen, quote.replace("0.70", "0.72")]]) {
  assert.equal(CaseQuiz.rejectReason({...combinedCase, quotes}, combinedGround), "quote");
}
const otherPmid = "99999999";
const crossSourceLesson = {...lesson, quiz_source_texts: {[pmid]: [regimen], [otherPmid]: [quote]}};
assert.equal(CaseQuiz.rejectReason(combinedCase, CaseQuiz.grounding(crossSourceLesson)), "quote");
const stagesQuote = quote + " Heart failure stages B and C were included.";
assert.equal(CaseQuiz.rejectReason({...kase, quote: stagesQuote, explanation_en: "Heart failure stages B and C both fit; the hazard ratio was 0.70."},
  {...CaseQuiz.grounding(lesson), excerpts: [stagesQuote]}), "", "grounded clinical stage letters are not option references");
for (const e of ["A and C give unsupported estimates.", "Options B, C and D are not supported.", "B and C are wrong here.", "B is correct because the abstract says so.", "Đáp án A sai vì abstract không nói vậy."])
  assert.equal(CaseQuiz.rejectReason({...kase, explanation_en: e}, CaseQuiz.grounding(lesson)), "letters", e);
assert.equal(CaseQuiz.rejectReason({...kase, explanation_en: "A 74-year-old woman fits the population; the hazard ratio was 0.70."},
  CaseQuiz.grounding(lesson)), "claims", "the vignette alone cannot ground a population claim");
const labCase = {...kase, stem_en: kase.stem_en + " LDL 3.2 mmol/L, creatinine 1.1 mg/dL, eGFR 58 mL/min/1.73 m2."};
assert.equal(CaseQuiz.rejectReason(labCase, CaseQuiz.grounding(lesson)), "", "lab values are not doses");
assert.equal(CaseQuiz.rejectReason({...kase, stem_en: kase.stem_en + " She receives amiodarone 1 mg/min."},
  CaseQuiz.grounding(lesson)), "dose", "an infusion rate missing from the quote is a dose");
assert.equal(CaseQuiz.validItem({...theory, quote: quote.replace(/ /g, "\u00a0")}, CaseQuiz.grounding(lesson)), true);
const durationQuote = "The source reports a blood pressure of 120 mm Hg at the end of five years of follow-up.";
const durationGround = {...CaseQuiz.grounding(lesson), excerpts: [durationQuote]};
const durationItem = {...theory, quote: durationQuote, options: options(["110", "120", "125", "130"]),
  explanation_en: "The 5-year measurement was 120mmHg.", explanation_vi: "Kết quả được báo cáo là 120 mm Hg sau 5 năm."};
assert.equal(CaseQuiz.rejectReason(durationItem, durationGround), "", "duration words and spacing do not change the numeric value");
assert.equal(CaseQuiz.rejectReason({...durationItem, explanation_en: "The value was documented after seven years."}, durationGround), "numbers");
assert.deepEqual(CaseQuiz.unsupportedNumbers({...durationItem, explanation_en: "The value reflected a 7-year assessment."}, durationGround), ["7"]);

const eventQuote = "Intensive BP lowering reduced the risk of cardiovascular events by 15% per 10-mm Hg lower SBP (relative risk [RR], 0.85; 95% CI, 0.81-0.89), without heterogeneity by CKD status.";
const liveCase = {
  type: "case", pmid: "42842238", quote: eventQuote, answer: "A",
  stem_vi: "Bệnh nhân 62 tuổi có tiền sử tăng huyết áp và bệnh thận mãn tính giai đoạn 3. Bác sĩ quyết định hạ huyết áp tâm thu (SBP) xuống mức <130 mmHg (điều trị hạ huyết áp tích cực). Dựa trên kết quả của nghiên cứu, bệnh nhân này sẽ có lợi ích gì so với việc duy trì SBP ở mức tiêu chuẩn 140 mmHg?",
  stem_en: "A 62‑year‑old patient with hypertension and stage 3 chronic kidney disease is being considered for intensive systolic blood pressure lowering to <130 mmHg versus standard control at 140 mmHg. According to the study, what benefit does the intensive strategy provide for this patient?",
  explanation_vi: "Trích đoạn 2 cho biết hạ huyết áp tích cực giảm nguy cơ sự kiện tim mạch 15% cho mỗi 10 mmHg giảm SBP, không phụ thuộc vào tình trạng CKD. Vì vậy, bệnh nhân này sẽ được hưởng lợi tương tự.",
  explanation_en: "Excerpt 2 states that intensive BP lowering reduces cardiovascular event risk by 15% per 10‑mmHg SBP reduction, regardless of CKD status. Hence the patient gains that benefit.",
  options: [
    {vi: "Giảm nguy cơ tử vong do tim mạch khoảng 15% cho mỗi 10 mmHg giảm SBP", en: "Reduces cardiovascular mortality risk by about 15% per 10 mmHg SBP reduction"},
    {vi: "Giảm nguy cơ suy thận tiến triển 30%", en: "Reduces risk of CKD progression by 30%"},
    {vi: "Giảm nguy cơ suy tim cấp tính 20%", en: "Reduces risk of acute heart failure by 20%"},
    {vi: "Giảm nguy cơ tai biến mạch máu não 10%", en: "Reduces risk of stroke by 10%"},
  ],
};
const eventGround = {pmid: liveCase.pmid, title: "Cardiovascular mortality", excerpts: [eventQuote, "Other excerpt: mortality and stroke."]};
assert.equal(CaseQuiz.rejectReason(liveCase, eventGround), "claims", "the exact live case must not conflate events and mortality");
const eventOption = {vi: "Giảm biến cố tim mạch 15% cho mỗi 10 mmHg giảm SBP", en: "Reduces cardiovascular events by 15% per 10 mmHg SBP reduction"};
const grounded = {...liveCase, options: [eventOption, ...liveCase.options.slice(1)],
  stem_en: liveCase.stem_en.replace("to <130 mmHg", "").replace(" at 140 mmHg", "").replace("provide for this patient", "show in the study"),
  stem_vi: liveCase.stem_vi.replace(" xuống mức <130 mmHg", "").replace(" 140 mmHg", "").replace("bệnh nhân này sẽ có lợi ích gì", "nghiên cứu ghi nhận lợi ích gì")};
assert.equal(CaseQuiz.rejectReason(grounded, eventGround), "", "translated equivalents and ungrounded distractors are allowed");
const conditionalBP = {
  en: "A 62‑year‑old patient with chronic kidney disease has a systolic blood pressure of 160 mmHg and is being considered for intensive blood pressure lowering. The physician wants to know the expected reduction in cardiovascular event risk if systolic BP is lowered an additional 10 mmHg using intensive therapy. According to the study, the patient would experience:",
  vi: "Một bệnh nhân 62 tuổi có bệnh thận mạn và huyết áp tâm thu 160 mmHg đang được cân nhắc điều trị hạ huyết áp. Bác sĩ muốn biết mức giảm rủi ro tai biến tim mạch dự kiến nếu hạ huyết áp tâm thu thêm 10 mmHg theo phương pháp hạ huyết áp cường độ cao. Theo kết quả nghiên cứu, bệnh nhân này sẽ có:",
};
for (const lang of ["en", "vi"]) {
  assert.equal(CaseQuiz.rejectReason({...grounded, ["stem_" + lang]: conditionalBP[lang]}, eventGround), "projection",
    "the November 26 case projects a group result onto an individual in " + lang);
}
const ckdComparison = {...grounded,
  options: [{vi: "Không, lợi ích tương tự bất kể CKD", en: "No, benefit is similar regardless of CKD status"}, ...grounded.options.slice(1)],
  explanation_en: "Excerpt 2 notes a 15% reduction in cardiovascular events with intensive BP lowering and reports no heterogeneity by CKD status, indicating the benefit is similar for patients with and without CKD. Hence the correct answer is that there is no difference.",
  explanation_vi: "Trích đoạn 2 chỉ ra rằng giảm huyết áp mạnh hơn giảm nguy cơ sự kiện tim mạch 15% và không có sự khác biệt về độ đồng nhất (heterogeneity) theo tình trạng CKD, nghĩa là lợi ích tương tự ở cả hai nhóm. Vì vậy đáp án đúng là không có sự khác biệt.",
};
assert.equal(CaseQuiz.rejectReason(ckdComparison, eventGround), "", "CKD status supports both groups in the published comparison");
const expandedCkd = {...ckdComparison,
  explanation_vi: "Lợi ích tương tự ở bệnh nhân có bệnh thận mạn và bệnh nhân không có bệnh thận mạn.",
};
assert.equal(CaseQuiz.rejectReason(expandedCkd, eventGround), "", "bệnh thận mạn is CKD, not a male population");
assert.deepEqual(CaseQuiz.unsupportedClaims({...expandedCkd,
  explanation_vi: "Bệnh nhân hỏi ăn mì có làm thay đổi lợi ích không."}), [], "mì is not the clinical abbreviation MI");
assert.ok(CaseQuiz.unsupportedClaims({...expandedCkd, explanation_vi: "Trích đoạn báo cáo giảm MI."}).includes("myocardial_infarction"),
  "a genuine standalone clinical acronym still counts in Vietnamese");
assert.ok(CaseQuiz.unsupportedClaims({...expandedCkd, explanation_en: "The trial enrolled one man."}).includes("men"),
  "man still denotes the population in English");
assert.ok(CaseQuiz.unsupportedClaims({...expandedCkd,
  quote: "Lợi ích tương tự ở bệnh nhân có bệnh thận mạn và bệnh nhân không có bệnh thận mạn.",
  explanation_en: "The benefit was seen in a man with CKD."}).includes("men"), "Vietnamese source text does not supply the English population");
assert.deepEqual(CaseQuiz.unsupportedClaims({...expandedCkd,
  explanation_en: "The wording is not a criticism of the study's management."}), [], "MI and man do not match inside other words");
for (const [field, explanation] of [
  ["explanation_en", "The treatment reduced cardiovascular events but not cardiovascular mortality."],
  ["explanation_en", "The excerpt reports cardiovascular events, not cardiovascular mortality."],
  ["explanation_vi", "Trích đoạn nói về biến cố tim mạch, không phải tử vong do tim mạch."],
  ["explanation_en", "There was no cardiovascular mortality benefit."],
]) {
  assert.equal(CaseQuiz.rejectReason({...grounded, [field]: explanation}, eventGround), "claims",
    "negation does not ground an outcome absent from the excerpt");
}
for (const [lang, value, claim] of [
  ["vi", liveCase.options[0].vi, "mortality"], ["en", liveCase.options[0].en, "cardiovascular_mortality"],
  ["en", "Risk of myocardial infarction was reduced.", "myocardial_infarction"],
  ["vi", "Giảm nguy cơ đột quỵ và nhập viện.", "hospitalization"],
  ["vi", "Chỉ áp dụng cho phụ nữ mắc bệnh thận mạn.", "women"],
  ["en", "Applies only in patients with stage 3 CKD.", "stage 3"],
  ["en", "The absolute risk reduction was 15%.", "absolute_risk_reduction"],
]) {
  const tested = {...grounded, [`explanation_${lang}`]: value};
  assert.equal(CaseQuiz.rejectReason(tested, eventGround), "claims", value);
  assert.ok(CaseQuiz.unsupportedClaims(tested).includes(claim), value);
}
const viOnly = {...grounded, options: [{...eventOption, vi: liveCase.options[0].vi}, ...grounded.options.slice(1)]};
assert.equal(CaseQuiz.rejectReason(viOnly, eventGround), "claims", "a wrong endpoint in either language invalidates the option");
const eventLesson = {quiz_mode: "source_excerpt", primary_source: {pmid: liveCase.pmid}, quiz_source_texts: {[liveCase.pmid]: eventGround.excerpts}};
const otherItems = ["ii", "iii"].map(i => ({...grounded, stem_vi: grounded.stem_vi + ` (Tình huống ${i})`,
  stem_en: grounded.stem_en + ` (Vignette ${i})`}));
const eventSet = {version: CaseQuiz.CASE_SET_VERSION, set_id: "2026-11-26-grounding-regression"};
assert.ok([grounded, ...otherItems].every(item => CaseQuiz.validItem(item, eventGround)));
assert.equal(CaseQuiz.validateCaseSet(eventLesson, {...eventSet, items: [grounded, ...otherItems]}), null,
  "numbered versions of the same otherwise grounded case are duplicates");
assert.equal(CaseQuiz.validateCaseSet(eventLesson, {...eventSet, items: [liveCase, ...otherItems]}), null,
  "the browser cannot attach the already published pack with the bad case");
console.log("Bilingual clinical claims: exact live mortality mismatch, unsupported populations and qualifiers rejected: OK");

const withdrawnRenalCase = {
  "type": "case",
  "pmid": "42842238",
  "quote": "Intensive BP lowering increased risk of 30% or greater and 40% or greater declines by 42% (RR, 1.42; 95% CI, 1.28-1.58) and 47% (RR, 1.47; 95% CI, 1.30-1.66).",
  "answer": "A",
  "stem_vi": "Một bệnh nhân 55 tuổi không có bệnh thận mạn đang được điều trị hạ huyết áp mạnh (giảm SBP 12 mmHg). Bác sĩ lo ngại về nguy cơ suy giảm chức năng thận. Theo phân tích, nguy cơ suy giảm eGFR ≥30 % so với tiêu chuẩn tăng bao nhiêu phần trăm?",
  "stem_en": "A 55‑year‑old patient without chronic kidney disease is undergoing intensive blood pressure lowering (12 mmHg SBP reduction). The physician worries about kidney function decline. According to the meta‑analysis, the risk of a ≥30% eGFR decline compared with standard treatment increases by how many percent?",
  "explanation_vi": "Trích đoạn 3 cho biết hạ huyết áp mạnh làm tăng nguy cơ suy giảm eGFR ≥30 % lên 42 % (RR 1.42).",
  "explanation_en": "Excerpt 3 reports that intensive BP lowering raises the risk of a ≥30% eGFR decline by 42% (RR 1.42).",
  "options": [
    {
      "vi": "42 %",
      "en": "42%"
    },
    {
      "vi": "15 %",
      "en": "15%"
    },
    {
      "vi": "0 % (không thay đổi)",
      "en": "0% (no change)"
    },
    {
      "vi": "-15 % (giảm)",
      "en": "-15% (decrease)"
    }
  ]
};
const renalGround = {pmid: withdrawnRenalCase.pmid, title: "", excerpts: [withdrawnRenalCase.quote]};
assert.equal(CaseQuiz.rejectReason(withdrawnRenalCase, renalGround), "claims", "the withdrawn case adds an unnamed eGFR endpoint");
assert.ok(CaseQuiz.unsupportedClaims(withdrawnRenalCase).includes("egfr"));
const unresolved = CaseQuiz.unsupportedCaseEffects(withdrawnRenalCase);
assert.ok(unresolved.includes("without_ckd not covered by the citation"));
assert.ok(unresolved.includes("eGFR endpoint not cited"));
assert.ok(unresolved.includes("absolute risk level 42%"));
const scopedQuote = "Among patients with CKD, intensive BP lowering increased risk of an eGFR decline of at least 30% by 42% (RR, 1.42).";
const scopedGround = {...renalGround, excerpts: [scopedQuote]};
const scopedCase = {...withdrawnRenalCase, quote: scopedQuote,
  explanation_vi: "Hạ huyết áp tích cực làm tăng 42% nguy cơ suy giảm eGFR ≥30% (RR 1.42).",
};
assert.equal(CaseQuiz.rejectReason(scopedCase, scopedGround), "effects", "a CKD-only result cannot answer a non-CKD vignette");
const {quote: _scoped, ...scopedFields} = scopedCase;
const otherSubgroup = "Among patients without CKD, the analysis investigated a different outcome, cardiovascular events.";
assert.equal(CaseQuiz.rejectReason({...scopedFields, quotes: [scopedQuote, otherSubgroup]},
  {...scopedGround, excerpts: [scopedQuote, otherSubgroup]}), "effects", "another cited excerpt cannot transfer a CKD-only figure to non-CKD patients");
assert.equal(CaseQuiz.rejectReason({...scopedCase,
  stem_en: scopedCase.stem_en.replace(" without chronic kidney disease", ""),
  stem_vi: scopedCase.stem_vi.replace(" không có bệnh thận mạn", ""),
}, scopedGround), "effects", "a CKD-only result requires the vignette to establish CKD");
const applicable = {...scopedCase,
  stem_en: scopedCase.stem_en.replace("without chronic kidney disease", "with chronic kidney disease").replace(" (12 mmHg SBP reduction)", ""),
  stem_vi: scopedCase.stem_vi.replace("không có bệnh thận mạn", "có bệnh thận mạn").replace(" (giảm SBP 12 mmHg)", ""),
};
assert.equal(CaseQuiz.rejectReason(applicable, scopedGround), "", "the endpoint, subgroup, and relative effect are all cited");
for (const [field, explanation] of [
  ["explanation_vi", withdrawnRenalCase.explanation_vi],
  ["explanation_en", "The excerpt says that the risk increased to 42%."],
  ["explanation_en", "The excerpt reports HR 1.42 for the decline."],
]) {
  assert.equal(CaseQuiz.rejectReason({...applicable, [field]: explanation}, scopedGround), "effects",
    "an absolute risk or different ratio is not a relative risk increase");
}
assert.equal(CaseQuiz.rejectReason({...applicable, stem_en: applicable.stem_en + " The trial reported a 17% increase."},
  scopedGround), "effects", "an effect in the vignette does not support itself");
assert.equal(CaseQuiz.rejectReason({...applicable, stem_en: applicable.stem_en + " The trial reported 17 deaths."},
  scopedGround), "effects", "an absolute trial count in the stem must come from the excerpt");
const mismatchedThreshold = {...withdrawnRenalCase,
  options: [{en: "47%", vi: "47%"}, {en: "42%", vi: "42%"}, ...withdrawnRenalCase.options.slice(2)],
};
assert.ok(CaseQuiz.unsupportedCaseEffects(mismatchedThreshold).includes("47% belongs to a different decline threshold"),
  "the 47% estimate cannot answer the 30% threshold even though both values appear in the same excerpt");
const matchedRenalCase = {...withdrawnRenalCase,
  stem_en: "A clinician reviews the intensive blood pressure lowering meta-analysis. What is the reported effect on the risk of a decline of at least 30%?",
  stem_vi: "Một bác sĩ xem phân tích về hạ huyết áp tích cực. Can thiệp có tác động thế nào đến nguy cơ suy giảm ít nhất 30%?",
  explanation_en: "Intensive BP lowering increased the risk of a decline of at least 30% by 42% (RR 1.42).",
  explanation_vi: "Hạ huyết áp tích cực làm tăng 42% nguy cơ suy giảm ít nhất 30% (RR 1,42).",
};
assert.equal(CaseQuiz.rejectReason(matchedRenalCase, renalGround), "", "the paired 42% and RR 1.42 both apply to the 30% threshold");
for (const [field, matching, wrong] of [["explanation_en", "RR 1.42", "RR 1.47"], ["explanation_vi", "RR 1,42", "RR 1,47"]]) {
  const swapped = {...matchedRenalCase, [field]: matchedRenalCase[field].replace(matching, wrong)};
  assert.equal(CaseQuiz.rejectReason(swapped, renalGround), "effects", "RR 1.47 belongs to the 40% threshold, not 30%");
}
const baselines = {...matchedRenalCase,
  stem_en: "For a 63-year-old patient with EF 55%, BP 138/84 mmHg and eGFR 58, what effect on the risk of a decline of at least 30% was reported?",
  stem_vi: "Với bệnh nhân 63 tuổi có phân suất tống máu 55%, huyết áp 138/84 mmHg và eGFR 58, nghiên cứu báo cáo tác động nào đến nguy cơ suy giảm ít nhất 30%?",
};
assert.equal(CaseQuiz.rejectReason(baselines, renalGround), "", "uncited patient measurements are not study results, even in a risk question");
assert.equal(CaseQuiz.rejectReason({...baselines, stem_vi: baselines.stem_vi.normalize("NFD")}, renalGround), "",
  "Vietnamese baseline measurements match in both composed and decomposed Unicode");
for (const reading of ["DBP 92 mmHg", "diastolic blood pressure of 92 mmHg"]) {
  const diastolic = {...baselines,
    stem_en: `A 63-year-old patient has ${reading}. What effect on the risk of a decline of at least 30% was reported?`,
    stem_vi: "Bệnh nhân 63 tuổi có huyết áp tâm trương 92 mmHg. Nghiên cứu báo cáo tác động nào đến nguy cơ suy giảm ít nhất 30%?"};
  assert.equal(CaseQuiz.rejectReason(diastolic, renalGround), "", "fictional DBP readings need no citation in either language");
}
for (const [lang, result] of [
  ["en", "The study reported that a patient had DBP 92 mmHg."],
  ["vi", "Nghiên cứu ghi nhận bệnh nhân có huyết áp tâm trương 92 mmHg."],
]) {
  const study = {...baselines, ["stem_" + lang]: result + " " + baselines["stem_" + lang]};
  assert.equal(CaseQuiz.rejectReason(study, renalGround), "stem-numbers", "reported DBP still requires grounding");
}
for (const [lang, claim] of [
  ["en", "DBP 92 mmHg is the treatment threshold."],
  ["vi", "Ngưỡng điều trị là huyết áp tâm trương 92 mmHg."],
  ["en", "DBP 92 mmHg is the treatment goal."],
  ["vi", "Mục tiêu điều trị là huyết áp tâm trương 92 mmHg."],
]) {
  const target = {...baselines, ["stem_" + lang]: claim + " " + baselines["stem_" + lang]};
  assert.equal(CaseQuiz.rejectReason(target, renalGround), "stem-numbers", "a DBP threshold or target must be grounded");
}
const baselineOption = {
  en: "For this 63-year-old patient with EF 55%, BP 138/84 mmHg and eGFR 58, the reported risk increase was 42%.",
  vi: "Với bệnh nhân 63 tuổi có phân suất tống máu 55%, huyết áp 138/84 mmHg và eGFR 58, nguy cơ được báo cáo tăng 42%.",
};
const repeatedBaselines = {...baselines, options: [baselineOption, ...baselines.options.slice(1)]};
assert.ok(CaseQuiz.rejectReason(repeatedBaselines, renalGround), "a keyed option cannot use uncited measurements as evidence");
const followUp = "The trial found an EF of 55% at follow-up.";
assert.equal(CaseQuiz.rejectReason({...baselines, explanation_en: followUp}, renalGround), "effects",
  "the explanation must cite follow-up EF even when it equals the patient's baseline EF");
assert.equal(CaseQuiz.rejectReason({...baselines, options: [{...baselines.options[0], en: followUp}, ...baselines.options.slice(1)]}, renalGround), "effects",
  "the option must cite follow-up EF even when it equals the patient's baseline EF");
for (const [lang, claim] of [["en", "The study reported a risk of 55%."], ["vi", "Nghiên cứu báo cáo nguy cơ là 55%."]]) {
  const options = [{...baselines.options[0], [lang]: claim}, ...baselines.options.slice(1)];
  assert.equal(CaseQuiz.rejectReason({...baselines, options}, renalGround), "effects", "a baseline figure does not support a study effect");
}
for (const [lang, result] of [["en", " The study's event rate was 17%."], ["vi", " Tỷ lệ biến cố là 17%."], ["en", " The trial reported RR 1.25."]]) {
  const field = "stem_" + lang;
  assert.equal(CaseQuiz.rejectReason({...baselines, [field]: baselines[field] + result}, renalGround), "effects",
    "study rates and ratios in the stem still require support");
}
console.log("Clinical effects: withdrawn eGFR case, unsupported populations, absolute risk wording, and wrong measures rejected: OK");

const generated = {...lesson, generated_quiz: {set_id: "s1", items: [theory, kase]}};
assert.equal(quiz.sourceQuestionCount(generated), 2, "a generated set replaces the default questions");
for (const lang of ["vi", "en"]) {
  const q0 = quiz.reviewQuestion(generated, 0, 0, lang, "normal"), q1 = quiz.reviewQuestion(generated, 0, 1, lang, "normal");
  assert.match(q0.question, lang === "vi" ? /^Lý thuyết/ : /^Theory/);
  assert.match(q1.question, lang === "vi" ? /^Tình huống lâm sàng/ : /^Clinical case/);
  assert.equal(q0.options.find(o => o.key === q0.correct_key).text, "0.70");
  assert.ok(q1.explanation.includes(CaseQuiz.AI_NOTE[lang]) && q1.explanation.includes(quote));
  assert.equal(q1.subskill_idx, 3);
  assert.equal(quiz.translate(generated, q1, lang === "vi" ? "en" : "vi").correct_key, q1.correct_key);
}
let state = quiz.turn(generated, {subskills: [0, 1, 2, 3].map(() => ({level: 0}))}, "vi", "start_diagnostic").state;
for (let i = 0; i < 2; i++) state = quiz.turn(generated, state, "vi", "answer", state.correct_key).state;
assert.equal(state.phase, "complete");
assert.equal(state.correct_count, 2);

const invalidSet = {...lesson, generated_quiz: {set_id: "s2", items: [theory]}};
assert.equal(quiz.sourceQuestionCount(invalidSet), quiz.sourceQuestionCount(lesson), "an invalid set falls back to the verbatim quiz");
const daily = {...lesson, case_quiz_items: [kase, {...kase, quote: "invented"}]};
assert.equal(quiz.sourceQuestionCount(daily), quiz.sourceQuestionCount(lesson) + 1, "valid daily case items follow the verbatim quiz");
const guideline = {...scope.window.EBM_BRIEFINGS_DATA.focused_lessons["1"], quiz_items: [], quiz_status: "awaiting_physician_excerpts"};
assert.equal(quiz.hasSourceItems({...guideline, generated_quiz: {set_id: "s3", items: [theory, kase]}}), false);

const html = fs.readFileSync(require.resolve("../index.html"), "utf8");
const tutorCode = html.match(/const SocraticTutor = \{[\s\S]*?\n    \};/)[0];
const escapeHtmlCode = html.match(/    function escapeHtml\(str\) \{[\s\S]*?\n    \}/)[0];
const escapeHtml = vm.runInNewContext(escapeHtmlCode + ";escapeHtml");
const nodes = {btnNewQuizSet: {style: {}}, labelNewQuizSet: {}};
const App = {selected: generated};
const tutor = vm.runInNewContext(escapeHtmlCode + "\n" + tutorCode + ";SocraticTutor", {
  App, CaseQuiz, ClinicalQuiz: quiz, document: {getElementById: id => nodes[id]},
});
const publishedLesson = {...lesson, id: "daily-fixture"};
const published = Array.from({length: 3}, (_, i) => ({version: CaseQuiz.CASE_SET_VERSION, set_id: `set-${i}`,
  items: ["i", "ii", "iii"].map(j => ({...kase, stem_en: kase.stem_en + ` (Case ${["i", "ii", "iii"][i]}-${j})`,
    stem_vi: kase.stem_vi + ` (Ca ${["i", "ii", "iii"][i]}-${j})`}))}));
const storage = new Map();
const publishedTutor = vm.runInNewContext(tutorCode + ";SocraticTutor", {
  CaseQuiz, ClinicalQuiz: quiz,
  window: {EBM_QUIZ_SETS: {sets: {[publishedLesson.id]: published}},
    localStorage: {getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v)}},
});
const {quizSets} = publishedTutor;
const fresh = {...publishedLesson};
const offlineTheory = quiz.sourceCourse(fresh).items;
assert.ok(offlineTheory.length >= 3 && offlineTheory.every(q => q.type === "theory"));
const firstBank = quiz.sourceCourse(quizSets.attach(fresh));
assert.equal(firstBank.items.length, offlineTheory.length + 3, "fresh devices start with theory plus three cases");
assert.equal(quizSets.remaining(fresh), 2, "loading the default set is free");
assert.equal(storage.has(quizSets.pressKey), false);
const firstSet = fresh.generated_quiz;
const secondSet = quizSets.openNext(fresh);
assert.notEqual(secondSet.set_id, firstSet.set_id);
assert.deepEqual(quiz.sourceCourse(fresh).items.filter(q => q.type === "theory"), offlineTheory, "the new-set button swaps only the cases");
assert.equal(quizSets.attach({...publishedLesson}).generated_quiz.set_id, secondSet.set_id, "reload resumes the chosen set");
assert.equal(quizSets.remaining(fresh), 1);
assert.ok(quizSets.openNext(fresh));
assert.equal(quizSets.openNext(fresh), null);
assert.equal(quizSets.pressesLeft(), 0);
assert.equal(quizSets.attach({id: "no-published-set"}).generated_quiz, undefined);
storage.clear();
const first = quizSets.attach({...publishedLesson});
assert.equal(quizSets.openNext(first).set_id, "set-1");
published.splice(0, 3, published[1], {...published[0], set_id: "replacement-a"}, {...published[2], set_id: "replacement-b"});
const resumed = quizSets.attach({...publishedLesson});
assert.equal(resumed.generated_quiz.set_id, "set-1", "refill preserves the selected retained set");
assert.equal(quizSets.pressesLeft(), 1, "resuming does not spend a press");
assert.equal(quizSets.openNext(resumed).set_id, "replacement-a");
assert.equal(quizSets.openNext(resumed), null, "deduplication does not restore used quota");

storage.set(quizSets.key, JSON.stringify({[publishedLesson.id]: {index: 1}}));
storage.set(quizSets.pressKey, JSON.stringify({date: quizSets.today(), used: 1}));
publishedTutor.store[publishedLesson.id + "#set-1"] = {course: {compact: true}};
assert.equal(quizSets.attach({...publishedLesson}).generated_quiz.set_id, "set-1", "legacy index migrates from the retained course's ID");
assert.equal(quizSets.pressesLeft(), 1);
assert.equal(JSON.parse(storage.get(quizSets.key))[publishedLesson.id].selected, "set-1");
console.log("Quiz pack selection: refill and legacy migration preserve retained set and daily quota: OK");

tutor.quizSets.attach = b => b;
tutor.quizSets.available = () => [generated.generated_quiz];
tutor.quizSourceLabel = () => "";
tutor.renderProgressDashboard = () => {};
for (const lang of ["vi", "en"]) {
  const vi = lang === "vi";
  const first = quiz.turn(generated, {}, lang, "start_diagnostic").state;
  const wrongKey = first.current_options.find(o => o.key !== first.correct_key).key;
  const retry = quiz.turn(generated, first, lang, "answer", wrongKey);
  const hint = tutor.renderTranscriptMessage({role: "assistant", text: retry.reply, source_pmid: retry.state.revealed_source_pmid}, retry.state, 2, vi);
  assert.match(hint, vi ? /Chưa đúng\. Thử lại:/ : /Not quite\. Try again:/);
  assert.doesNotMatch(hint, /Correct answer|Đáp án đúng|<blockquote>|pubmed\.ncbi/);
  assert.equal(retry.state.question_revealed, false);
  assert.equal(retry.state.question_index, first.question_index);
  assert.equal(retry.state.attempts_on_current, 1);
  assert.deepEqual(retry.state.current_options, first.current_options);
  const secondMiss = quiz.turn(generated, retry.state, lang, "answer", wrongKey);
  assert.ok(secondMiss.reply.includes(quote));
  assert.equal(secondMiss.state.revealed_source_pmid, pmid);
  assert.equal(secondMiss.state.question_revealed, true);
  assert.equal(secondMiss.state.answered_count, 1);
  const assisted = quiz.turn(generated, retry.state, lang, "answer", first.correct_key);
  assert.equal(assisted.state.question_index, 1);
  assert.equal(assisted.state.correct_count, 0);
  assert.equal(assisted.eval, "partial");

  const turn = quiz.turn(generated, first, lang, "answer", first.correct_key);
  const saved = {role: "assistant", text: turn.reply, source_pmid: turn.state.revealed_source_pmid};
  const markup = tutor.renderTranscriptMessage(saved, turn.state, 2, vi);
  const [feedback, questionCard] = markup.split('<div class="socratic-transcript-card socratic-question-card">');
  assert.match(feedback, vi ? /<h2>Đáp án đúng: [A-D]\.<\/h2>/ : /<h2>Correct answer: [A-D]\.<\/h2>/);
  assert.ok(feedback.includes(escapeHtml(theory["explanation_" + lang])));
  assert.ok(feedback.includes(`<blockquote>“${escapeHtml(quote)}”</blockquote>`));
  assert.ok(feedback.includes(`href="https://pubmed.ncbi.nlm.nih.gov/${pmid}/"`));
  assert.ok(feedback.includes(CaseQuiz.AI_NOTE[lang]));
  assert.ok(!feedback.includes(escapeHtml(kase["stem_" + lang])));
  assert.match(questionCard, vi ? /<h2>Câu 2\/2 · Tình huống lâm sàng<\/h2>/ : /<h2>Question 2\/2 · Clinical case<\/h2>/);
  assert.ok(questionCard.includes(escapeHtml(kase["stem_" + lang])));
  assert.doesNotMatch(questionCard, /<blockquote>|<a href=/);
  const complete = quiz.turn(generated, turn.state, lang, "answer", turn.state.correct_key);
  const completion = tutor.renderTranscriptMessage({role: "assistant", text: complete.reply}, complete.state, 2, vi);
  assert.match(completion, vi ? /Hoàn tất ôn tập\./ : /Review complete\./);
  assert.doesNotMatch(completion, /socratic-question-card/);
  App.currentLang = lang;
  tutor.getSession = () => turn.state;
  for (const remaining of [2, 0]) {
    tutor.quizSets.remaining = () => remaining;
    tutor.renderUI();
    assert.equal(nodes.btnNewQuizSet.disabled, remaining === 0);
    assert.equal(nodes.labelNewQuizSet.textContent,
      vi ? `Tạo câu hỏi mới bằng AI (còn ${remaining} lượt)` : `New AI questions (${remaining} left)`);
  }
}
console.log("Case quiz checks passed (grounding, fallback, mixed set, bilingual, AI label).");
