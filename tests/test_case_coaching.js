const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const CaseQuiz = require("../case_quiz");
const ClinicalQuiz = require("../clinical_mcq");
const {landmarkCoaching} = require("./fixtures/socratic_case_coaching");

const context = {window: {}};
for (const data of ["briefings", "quiz_sets"]) vm.runInNewContext(fs.readFileSync(require.resolve(`../data/${data}.js`), "utf8"), context);
const sourceId = "ebm-2026-11-29-p4-focused";
const lesson = context.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === sourceId);
const oldSet = context.window.EBM_QUIZ_SETS.sets[sourceId].find(pack => pack.set_id.endsWith("256c2df0b3b6"));
const index = oldSet.items.findIndex(q => q.quotes?.[0].includes("landmark analysis"));
const coachedSet = structuredClone(oldSet);
coachedSet.items[index].coaching = landmarkCoaching();
const ground = CaseQuiz.grounding(lesson);
const caseItem = coachedSet.items[index];
const {answer} = caseItem;
assert.equal(answer, "C");
assert.equal(CaseQuiz.rejectReason(caseItem, ground), "");
assert.ok(ClinicalQuiz.validatePlayableCaseSet(lesson, oldSet));
assert.ok(ClinicalQuiz.validatePlayableCaseSet(lesson, coachedSet));
const punctuated = {
  stem_en: "A patient underwent PCI. Which finding (e.g. mortality vs. infarction, i.e. between the reported outcomes) was reported?",
  stem_vi: "Người bệnh đã được PCI. Kết quả nào (v.d. tử vong hay nhồi máu, v.v. theo nguồn) đã được báo cáo?",
};
const replacement = {en: "Which outcome was measured?", vi: "Kết cục nào được đo lường?"};
assert.equal(CaseQuiz.caseRetestStem(punctuated, replacement, "en"), "A patient underwent PCI. Which outcome was measured?");
assert.equal(CaseQuiz.caseRetestStem(punctuated, replacement, "vi"), "Người bệnh đã được PCI. Kết cục nào được đo lường?");
assert.equal(CaseQuiz.caseRetestStem({stem_en: "Which finding, e.g. stroke, was reported?"}, replacement, "en"), replacement.en);

for (const [reason, corrupt] of [
  ["coaching-shape", c => delete c.challenge],
  ["coaching-refs", c => c.evidence_refs = [0]],
  ["coaching-refs", c => c.evidence_refs = [1, 1]],
  ["coaching-refs", c => c.evidence_refs = [3]],
  ["coaching-probe", c => delete c.probe_by_distractor.D],
  ["coaching-probe", c => c.probe_by_distractor.C = c.probe_by_distractor.B],
  ["coaching-probe", c => c.probe_by_distractor.B.en = "Which option names myocardial infarction and definite/probable stent thrombosis?"],
  ["coaching-probe", c => c.probe_by_distractor.B = {en: "Does this happen after 99 days?", vi: "Điều này có xảy ra sau 99 ngày không?"}],
  ["coaching-retest", c => c.retest.prompt = {en: "Which finding was reported at 14 days?", vi: "Kết quả nào được báo cáo sau 30 ngày?"}],
  ["coaching-retest", c => c.retest.prompt = {en: "Which findings apply to patients with diabetes?", vi: "Phát hiện nào áp dụng cho người bệnh đái tháo đường?"}],
  ["coaching-retest", c => c.retest.prompt = {en: "What result was reported versus placebo?", vi: "Kết quả nào được báo cáo so với giả dược?"}],
  ["coaching-retest", c => c.retest.prompt = {en: "Which finding was reported in the early period?", vi: "Tử vong do mọi nguyên nhân được báo cáo ra sao?"}],
  ["coaching-retest", c => c.retest.prompt = {en: "Which finding concerns death from any cause?", vi: "Phát hiện nào liên quan đến tử vong do mọi nguyên nhân?"}],
  ["coaching-retest", c => c.retest.options = caseItem.options],
  ["coaching-retest", c => c.retest.explanation = {en: "The result applies at 30 days rather than early after PCI.", vi: "Kết quả áp dụng sau 30 ngày thay vì sớm sau PCI."}],
  ["coaching-retest-grounding", c => c.retest.options[2] = c.retest.options[0]],
  ["coaching-challenge", c => c.challenge.distractor = answer],
  ["coaching-challenge", c => c.challenge.prompt.vi = ""],
]) {
  const pack = structuredClone(coachedSet);
  corrupt(pack.items[index].coaching);
  assert.equal(CaseQuiz.rejectReason(pack.items[index], ground), reason);
  assert.equal(ClinicalQuiz.validatePlayableCaseSet(lesson, pack), null);
}

for (const lang of ["vi", "en"]) {
  const course = ClinicalQuiz.sourceCourse({...lesson, generated_quiz: coachedSet});
  const i = course.items.findIndex(item => item.coaching?.retest);
  const start = {...CaseQuiz.startCourse(course), index: i};
  const act = (state, action, value) => CaseQuiz.courseTurn(course, state, action, value, lang);
  const follow = state => CaseQuiz.courseFollowUp(course, state, lang);
  const q = CaseQuiz.courseQuestion(course, start, lang);
  const wrong = q.options.find(o => q.option_ids[o.key] === "1").key;
  let state = act(act(start, "answer", wrong), "evidence", "0");
  assert.equal(state.followUp, "probe");
  assert.equal(follow(state).question, caseItem["stem_" + lang]);
  assert.deepEqual(follow(state).options.map(o => ({key: o.value, text: o.text})), q.options);
  assert.ok(follow(state).prompt.includes(caseItem.coaching.probe_by_distractor.B[lang]));
  assert.equal(state.used.length, 0);
  state = act(act(state, "answer", wrong), "evidence", "0");
  assert.equal(state.result, "wrong");
  state = act(state, "next");
  assert.equal(state.followUp, "transfer");
  assert.ok(follow(state).prompt.includes(caseItem.coaching.retest.prompt[lang]));
  assert.equal(act(state, "transfer", "0").transferResult, "wrong");
  assert.equal(act(state, "transfer", "1").transferResult, "correct");
  assert.equal(act(state, "transfer", "1").used.length, 1);
  const challenge = act(act(start, "answer", q.correct_key), "evidence", "0");
  assert.equal(challenge.followUp, "challenge");
  assert.ok(follow(challenge).prompt.includes(caseItem.coaching.challenge.prompt[lang]));
  assert.equal(act(act(challenge, "defend", "keep"), "evidence", "0").result, "correct");
}
console.log("Coached clinical case: strict field validation, old-set fallback, bilingual probe, retest, challenge, and progress: OK");
