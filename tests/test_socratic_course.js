const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const CaseQuiz = require("../case_quiz.js");
const ClinicalQuiz = require("../clinical_mcq.js");
const {course, lesson} = require("./fixtures/socratic_course.js");

const payload = course();
const bank = CaseQuiz.validateCourse(lesson, payload);
assert.ok(bank);
for (const corrupt of [
  s => {s.items.pop();},
  s => {s.items[0].quote = s.items[0].quote.replace(" ", "  ");},
  s => {s.items[0].pmid = "1234";},
  s => {s.items[0].tier = "hard";},
  s => {s.items[1].stem_vi = s.items[0].stem_vi;},
  s => {s.items[4].hint_en = s.items[4].options[0].en + "?";},
  s => {s.items[4].hint_vi = "";},
  s => {s.items[4].skill = 1;},
  s => {s.items.at(-1).skill = 3;},
  s => {s.items.filter(q => q.phase === "practice").forEach(q => {q.type = "theory";});},
  s => {s.items.filter(q => q.phase === "practice" && q.skill === 1).forEach(q => {q.type = "theory";});},
  s => {s.items.filter(q => q.phase === "practice" && q.skill === 1).forEach(q => {q.type = "case";});},
  s => {s.items.filter(q => q.phase === "final").forEach(q => {q.type = "theory";});},
]) {
  const invalid = structuredClone(payload);
  corrupt(invalid);
  assert.equal(CaseQuiz.validateCourse(lesson, invalid), null);
}

const current = (state, lang = "vi") => CaseQuiz.courseQuestion(bank, state, lang);
const turn = (state, action, value) => CaseQuiz.courseTurn(bank, state, action, value, "vi");
const answer = (state, correct = true) => {
  const q = current(state);
  return turn(state, "answer", correct ? q.correct_key : q.options.find(o => o.key !== q.correct_key).key);
};
const advance = (state, correct = true) => turn(answer(state, correct), "next");

let state = turn(null, "restart");
assert.equal(current(state).correct_key, current(state, "en").correct_key);
for (let i = 0; i < 4; i++) {
  assert.equal(state.stage, "diagnostic");
  assert.deepEqual(turn(state, "tell"), state, "no teaching in diagnostic");
  state = advance(state);
}
assert.equal(state.stage, "practice");
assert.ok(state.skills.every(s => s.level === 0), "one diagnostic response cannot raise a level");
let placed = turn(null, "restart");
for (let i = 0; i < 4; i++) placed = advance(placed, i !== 2);
assert.equal(bank.items[placed.index].skill, 2, "diagnostic misses prioritize the first practice skill");
assert.equal(bank.items[turn(placed, "focus", 0).index].skill, 0, "the learner can override the proposed starting skill");
const first = state.index;
const wrong = answer(state, false);
assert.equal(wrong.index, first);
assert.equal(wrong.attempts, 1);
assert.equal(wrong.result, "");
assert.deepEqual(turn(wrong, "next"), wrong, "must retry before moving on");
const retryCorrect = answer(wrong);
assert.equal(retryCorrect.result, "correct");
assert.deepEqual(retryCorrect.skills.map(s => s.level), [0, 0, 0, 0], "assisted retry earns no skill credit");
const twoMisses = answer(wrong, false);
assert.equal(twoMisses.result, "wrong");
const retest = turn(twoMisses, "next");
assert.notEqual(retest.index, first, "retests with a distinct question");
assert.equal(bank.items[retest.index].skill, bank.items[first].skill);
assert.equal(retest.coached, true);

let review, unlocked = state;
while (unlocked.stage === "practice") {
  if (unlocked.review && !review) review = unlocked;
  unlocked = advance(unlocked);
}
assert.ok(review, "practice interleaves a spaced check without announcing it");
const reviewedSkill = bank.items[review.index].skill;
assert.equal(answer(review, false).skills[reviewedSkill].level, review.skills[reviewedSkill].level - 1);
const recoveredReview = turn(answer(answer(review, false)), "next");
assert.equal(bank.items[recoveredReview.index].skill, reviewedSkill, "a missed review is revisited even after a helped retry");
assert.equal(unlocked.stage, "final");
assert.ok(unlocked.skills.every(s => s.level === 4), "two hard correct checks establish independent performance");
let failed = advance(unlocked, false);
while (failed.stage === "final") failed = advance(failed);
assert.ok(failed.finalFailed && failed.stage !== "mastered");
assert.ok(failed.skills.some(s => s.level < 4));
assert.equal(failed.stage, "final_review");
assert.deepEqual(failed.final, [{index: unlocked.index, correct: false}]);
const reviewState = failed;
failed = turn(failed, "next");
assert.equal(failed.stage, "practice", "a failed assessment leads to remediation even when the hard bank was used");
assert.deepEqual(failed.final, []);
const originalChecks = failed.skills[bank.items[failed.index].skill].checks.length;
const staleReview = {...failed, revealed: {...failed.revealed, [failed.index]: failed.history.length}};
assert.equal(answer(staleReview).skills[bank.items[failed.index].skill].level, 3,
  "a correct answer immediately after disclosure cannot restore the level");
const remediated = answer(failed);
assert.equal(remediated.skills[bank.items[failed.index].skill].checks.length, originalChecks, "a replay is not a new independent check");
failed = turn(remediated, "next");
assert.equal(failed.stage, "final", "renewed proficiency unlocks a fresh attempt");
assert.deepEqual(failed.final, []);
const missedSkill = bank.items[unlocked.index].skill;
const lowerTier = bank.items.findIndex(q => q.phase === "practice" && q.skill === missedSkill && q.tier === "medium");
const hardAlternative = bank.items.findIndex((q, i) => q.phase === "practice" && q.skill === missedSkill &&
  q.tier === "hard" && i !== remediated.index);
const retakeState = {...remediated, revealed: {...remediated.revealed}};
delete retakeState.revealed[lowerTier];
const tierBank = structuredClone(bank);
tierBank.items[lowerTier].type = tierBank.items[unlocked.index].type;
assert.equal(CaseQuiz.courseTurn(tierBank, retakeState, "next", undefined, "vi").index, failed.index,
  "an unrevealed easier item of the same kind cannot replace a hard final");
delete retakeState.revealed[hardAlternative];
const retakeStart = turn(retakeState, "next");
assert.equal(retakeStart.index, hardAlternative, "an unrevealed hard practice item replaces the revealed hard final");
assert.equal(bank.items[failed.index].tier, "hard", "with no unrevealed equivalent, use a spaced hard item");
assert.ok(failed.index in failed.revealed);
while (failed.stage === "final") failed = advance(failed);
assert.equal(failed.stage, "mastered", "only the new attempt determines the retake result");

const hardDiagnostic = bank.items.findIndex(q => q.phase === "diagnostic" && q.tier === "hard");
const diagnosticSkill = bank.items[hardDiagnostic].skill;
let diagnosticRetake = unlocked;
const diagnosticSkillFinal = bank.items.findIndex(q => q.phase === "final" && q.skill === diagnosticSkill);
while (diagnosticRetake.stage === "final") {
  diagnosticRetake = advance(diagnosticRetake, diagnosticRetake.index !== diagnosticSkillFinal);
}
diagnosticRetake = turn(diagnosticRetake, "next");
while (diagnosticRetake.stage === "practice") diagnosticRetake = advance(diagnosticRetake);
for (let i = 0; i < diagnosticSkill; i++) diagnosticRetake = advance(diagnosticRetake);
assert.ok(!(hardDiagnostic in diagnosticRetake.revealed));
assert.equal(diagnosticRetake.index, diagnosticSkillFinal, "even a hard unrevealed diagnostic cannot replace a hard final");

const caseOnlyFinal = structuredClone(bank);
const onlyCaseIndex = unlocked.index;
for (const [i, item] of caseOnlyFinal.items.entries()) {
  if (i !== onlyCaseIndex && (item.phase === "final" || item.skill === missedSkill)) item.type = "theory";
}
assert.equal(caseOnlyFinal.items[onlyCaseIndex].type, "case");
const caseRetake = {...retakeState, revealed: {...retakeState.revealed}};
const caseTurn = (state, action, value) => CaseQuiz.courseTurn(caseOnlyFinal, state, action, value, "vi");
let mixed = caseTurn(caseRetake, "next");
assert.notEqual(mixed.index, hardAlternative, "an unrevealed theory item cannot replace the only clinical case");
assert.notEqual(mixed.index, onlyCaseIndex, "defer a case disclosed too recently");
while (mixed.stage === "final") {
  mixed = caseTurn(caseTurn(mixed, "answer", CaseQuiz.courseQuestion(caseOnlyFinal, mixed, "vi").correct_key), "next");
}
assert.equal(mixed.stage, "mastered");
assert.ok(mixed.final.some(a => caseOnlyFinal.items[a.index].type === "case" && a.correct));
assert.deepEqual(new Set(mixed.final.map(a => caseOnlyFinal.items[a.index].skill)), new Set([0, 1, 2, 3, null]));

let integrationMiss = unlocked;
while (bank.items[integrationMiss.index].skill !== null) integrationMiss = advance(integrationMiss);
const integrationIndex = integrationMiss.index;
const originalIntegrationKey = current(integrationMiss).correct_key;
let integrationRetake = turn(advance(integrationMiss, false), "next");
const missedIntegrationAt = integrationRetake.revealed[integrationIndex];
const firstRemediation = integrationRetake;
integrationRetake = advance(integrationRetake, false);
integrationRetake = advance(integrationRetake, false);
assert.equal(integrationRetake.skills[bank.items[firstRemediation.index].skill].level, 3);
assert.notEqual(integrationRetake.index, firstRemediation.index, "just-revealed practice cannot be used again immediately");
while (integrationRetake.stage === "practice") integrationRetake = advance(integrationRetake);
assert.equal(integrationRetake.stage, "final");
while (integrationRetake.index !== integrationIndex && integrationRetake.stage === "final") {
  integrationRetake = advance(integrationRetake);
}
assert.equal(integrationRetake.index, integrationIndex, "retake still checks the integration skill");
assert.ok(new Set(integrationRetake.history.slice(missedIntegrationAt)).size >= 2);
assert.notEqual(current(integrationRetake).correct_key, originalIntegrationKey, "a reused integration item has reshuffled choices");
const prematureIntegration = {...integrationRetake,
  revealed: {...integrationRetake.revealed, [integrationIndex]: integrationRetake.history.length}};
assert.equal(advance(prematureIntegration).stage, "final_review", "an unspaced answer cannot pass the final");
assert.equal(advance(integrationRetake).stage, "mastered");
while (unlocked.stage === "final") unlocked = advance(unlocked);
assert.equal(unlocked.stage, "mastered");
assert.equal(unlocked.final.length, bank.skills.length + 1);

const html = fs.readFileSync(require.resolve("../index.html"), "utf8");
assert.doesNotMatch(html, /<script[^>]+src="data\/quiz_sets\.js"/, "the quiz must not load case packs even from cache");
const tutorCode = html.match(/const SocraticTutor = \{[\s\S]*?\n    \};/)[0];
const escapeHtml = html.match(/    function escapeHtml\(str\) \{[\s\S]*?\n    \}/)[0];
const guidelineHelpers = ["isOfficialGuidelineUrl", "guidelinePdfLink"].map(name =>
  html.match(new RegExp(`    function ${name}\\([^]*?\\n    \\}`))[0]).join("\n");
const escape = vm.runInNewContext(escapeHtml + ";escapeHtml");
const nodes = {
  socraticCourse: {hidden: true}, socraticTutorSection: {toggleAttribute() {}},
  socraticPhaseBadge: {}, socraticSubText: {}, labelStartSocratic: {}, labelNewQuizSet: {}, btnNewQuizSet: {style: {}},
};
const App = {currentLang: "vi", selected: {...lesson, lesson_format: "legacy", id: "course-demo"}};
let saved;
const sandbox = {App, CaseQuiz, ClinicalQuiz, SOCRATIC_STATE_KEY: "socratic",
  window: {EBM_QUIZ_SETS: {sets: {[App.selected.id]: [payload, course(2), course(3)]}}},
  document: {getElementById: id => nodes[id], querySelector: () => null},
  safeStorageGet: () => saved, safeStorageSet: (_, value) => { saved = value; },
};
const buildTutor = () => {
  const tutor = vm.runInNewContext([escapeHtml, guidelineHelpers, tutorCode, "SocraticTutor"].join("\n"), {...sandbox});
  tutor.loadStore();
  tutor.quizSourceLabel = () => "";
  return tutor;
};
let tutor = buildTutor();
tutor.renderUI();
assert.equal(nodes.socraticCourse.hidden, false);
assert.equal(nodes.labelNewQuizSet.textContent, "Tạo câu hỏi mới bằng AI (còn 2 lượt)");
tutor.startIfIdle();
const key = tutor.sessionKey(1, App.selected);
const markup = () => nodes.socraticCourse.innerHTML;
assert.match(markup(), /Câu 1\/4/);
assert.doesNotMatch(markup(), /Bản đồ kỹ năng|<blockquote>/);
for (let i = 0; i < 4; i++) {
  tutor.courseAction("answer", current(tutor.store[key].course).correct_key);
  tutor.courseAction("next");
}
assert.match(markup(), /Bản đồ kỹ năng/);
assert.match(markup(), /0\/5/);
const question = current(tutor.store[key].course);
const wrongKey = question.options.find(o => o.key !== question.correct_key).key;
tutor.courseAction("answer", wrongKey);
assert.match(markup(), /Chưa đúng\. Thử lại:/);
assert.doesNotMatch(markup(), /<blockquote>|pubmed\.ncbi/);
tutor = buildTutor();
App.currentLang = "en";
tutor.onLanguageChanged();
assert.match(markup(), /Not quite\. Try again:/);
assert.match(markup(), /Skill map/);
tutor.courseAction("answer", wrongKey);
assert.match(markup(), /Incorrect after two attempts/);
assert.match(markup(), /<blockquote>|pubmed\.ncbi/);
assert.doesNotMatch(markup(), /data-course-action="answer"/);
for (const lang of ["vi", "en"]) {
  App.currentLang = lang;
  tutor.store[key] = {course: reviewState};
  tutor.renderUI();
  const missedIndex = reviewState.final[0].index;
  const missed = bank.items[missedIndex];
  const correct = missed.options["ABCD".indexOf(missed.answer)][lang];
  assert.match(markup(), lang === "vi" ? /Câu chưa đúng trong bài kiểm tra/ : /Missed assessment questions/);
  assert.ok(markup().includes(missed["stem_" + lang]));
  assert.ok(!markup().includes(bank.items[missedIndex + 1]["stem_" + lang]));
  assert.ok(markup().includes(correct));
  assert.ok(markup().includes(missed["explanation_" + lang]));
  assert.ok(markup().includes(`<blockquote>“${escape(missed.quote)}”</blockquote>`));
  tutor.courseAction("next");
  assert.equal(tutor.store[key].course.stage, "practice");
  assert.doesNotMatch(markup(), /<blockquote>/);
  tutor.store[key] = {course: retakeStart};
  tutor.renderUI();
  assert.match(markup(), lang === "vi" ? /Câu 1\/5/ : /Question 1\/5/);
  assert.ok(markup().includes(bank.items[retakeStart.index]["stem_" + lang]));
  assert.doesNotMatch(markup(), /<blockquote>/);
}
const data = {window: {}};
vm.runInNewContext(fs.readFileSync(require.resolve("../data/briefings.js"), "utf8"), data);
const bundle = data.window.EBM_BRIEFINGS_DATA;
vm.runInNewContext(fs.readFileSync(require.resolve("../data/quiz_sets.js"), "utf8"), data);
assert.deepEqual(Object.keys(data.window.EBM_QUIZ_SETS.sets), [], "the public bundle contains no generated cases");
const pciLesson = bundle.briefings.find(b => b.id === "ebm-2026-11-29-p4-focused");
const pciPack = require("./fixtures/nov29_landmark_quiz_set.json");
const postPci = ClinicalQuiz.sourceCourse({...pciLesson, generated_quiz: pciPack});
{
  const originalStore = saved;
  const packKey = `${pciLesson.id}#${pciPack.set_id}`;
  const oldLesson = {...pciLesson};
  App.selected = oldLesson;
  App.currentLang = "en";
  sandbox.window.EBM_QUIZ_SETS = {sets: {[pciLesson.id]: [pciPack]}};
  tutor = buildTutor();
  tutor.courseAction("restart");
  const oldQuestion = CaseQuiz.courseQuestion(postPci, tutor.store[packKey].course, "en");
  tutor.courseAction("answer", oldQuestion.options.find(o => o.key !== oldQuestion.correct_key).key);
  tutor.courseAction("evidence", "0");
  tutor.courseAction("probe", "1");
  assert.deepEqual(JSON.parse(saved)[packKey].course.used, [0]);
  tutor.courseAction("next");
  tutor.courseAction("transfer", "0");
  tutor.courseAction("next");
  const caseState = tutor.store[packKey].course;
  assert.equal(postPci.items[caseState.index].type, "case");
  tutor.courseAction("answer", CaseQuiz.courseQuestion(postPci, caseState, "en").correct_key);
  tutor.courseAction("evidence", postPci.items[caseState.index].coaching.evidenceKeys[0]);
  assert.deepEqual(JSON.parse(saved)[packKey].course.used, [0, 1]);
  tutor.store[packKey].course.final = [{index: 0, correct: true}, {index: 1, correct: true}];
  tutor.saveStore();
  const oldStored = JSON.parse(saved)[packKey];
  const beforeMigration = saved;

  sandbox.window.EBM_QUIZ_SETS = data.window.EBM_QUIZ_SETS;
  App.selected = {...pciLesson};
  tutor = buildTutor();
  const theoryKey = tutor.sessionKey(4, App.selected);
  tutor.renderUI();
  assert.match(markup(), /Answered <strong>1\/3<\/strong>/);
  const migrated = JSON.parse(saved)[theoryKey].course;
  assert.deepEqual(migrated.used, [0]);
  assert.deepEqual(migrated.history, [0]);
  assert.deepEqual(migrated.final, []);
  assert.equal(migrated.index, 1);
  assert.equal(migrated.stage, "practice");
  assert.deepEqual(JSON.parse(saved)[packKey], oldStored);
  tutor = buildTutor();
  assert.equal(tutor.getSession(4, App.selected).started, true);
  assert.deepEqual(JSON.parse(saved)[theoryKey].course, migrated, "reload does not import twice");
  tutor.courseAction("restart");
  tutor = buildTutor();
  assert.equal(tutor.getSession(4, App.selected).started, true);
  assert.deepEqual(JSON.parse(saved)[theoryKey].course.used, [], "existing theory progress is never overwritten");

  saved = beforeMigration;
  App.selected = {...pciLesson, quiz_items: [...pciLesson.quiz_items].reverse()};
  const reordered = ClinicalQuiz.sourceCourse(App.selected);
  const movedIndex = reordered.items.findIndex(q => q.quote === postPci.items[0].quote);
  assert.ok(movedIndex > 0);
  tutor = buildTutor();
  assert.equal(tutor.getSession(4, App.selected).started, true);
  assert.deepEqual(JSON.parse(saved)[theoryKey].course.used, [movedIndex], "match source content, not the old slot");

  const completedPack = JSON.parse(beforeMigration);
  completedPack[packKey].course.used = [0, 1, 2, 3, 4, 5];
  saved = JSON.stringify(completedPack);
  App.selected = {...pciLesson};
  tutor = buildTutor();
  assert.equal(tutor.getSession(4, App.selected).started, true);
  const theory = tutor.courseFor(App.selected);
  const answerWithEvidence = () => {
    const state = tutor.store[theoryKey].course;
    tutor.courseAction("answer", CaseQuiz.courseQuestion(theory, state, "en").correct_key);
    tutor.courseAction("evidence", "0");
  };
  assert.deepEqual(JSON.parse(saved)[theoryKey].course.used, [0, 1, 2]);
  answerWithEvidence();
  tutor.courseAction("next");
  assert.equal(tutor.store[theoryKey].course.stage, "final");
  answerWithEvidence();
  assert.deepEqual(JSON.parse(saved)[theoryKey].course.final, [{index: 1, correct: true}],
    "migrated progress does not count as a fresh reveal that blocks the first correct assessment answer");
  tutor.courseAction("next");
  answerWithEvidence();
  tutor.courseAction("next");
  answerWithEvidence();
  assert.deepEqual(JSON.parse(saved)[theoryKey].course.final.at(-1), {index: 0, correct: true},
    "the actual review reveal gets two intervening assessment questions");
  tutor.courseAction("next");
  assert.equal(tutor.store[theoryKey].course.stage, "mastered");
  saved = originalStore;
  tutor = buildTutor();
}
const landmarkIndex = postPci.items.findIndex(q => q.quotes?.[0].includes("landmark analysis"));
assert.ok(landmarkIndex >= 0);
for (const lang of ["vi", "en"]) {
  const start = {...CaseQuiz.startCourse(postPci), index: landmarkIndex};
  const key = CaseQuiz.courseQuestion(postPci, start, lang).correct_key;
  const pending = CaseQuiz.courseTurn(postPci, start, "answer", key, lang);
  const evidence = CaseQuiz.courseFollowUp(postPci, pending, lang).options;
  const visible = evidence.map(option => option.text).join(" ");
  assert.doesNotMatch(visible, /\b14-day\b|\b0\.21\b/, "the case evidence does not expose pending theory answers");
  const landmark = evidence.find(o => o.text.includes("landmark analysis") && !o.text.includes("intracranial hemorrhage"));
  assert.ok(landmark, "the clinically sufficient excerpt is available on its own");
  assert.equal(CaseQuiz.courseTurn(postPci, pending, "evidence", landmark.value, lang).result, "correct");
  const bleeding = evidence.find(o => o.text.includes("intracranial hemorrhage") && !o.text.includes("landmark analysis"));
  assert.ok(bleeding, "the contextual excerpt does not independently support the answer");
  assert.equal(CaseQuiz.courseTurn(postPci, pending, "evidence", bleeding.value, lang).attempts, 1);
}
const today = bundle.briefings.find(b => b.id === "ebm-2026-11-26-p1-focused");
const pci = ClinicalQuiz.sourceCourse(bundle.briefings.find(b => b.id === "ebm-2026-12-08-p3-focused"));
const pciEstimate = pci.items.find(q => q.options[0].en === "0.72");
assert.ok(pciEstimate, "the PCI estimate is independently tested");
assert.doesNotMatch(JSON.stringify(pci.items[0].coaching), /\b0\.72\b/,
  "pre-grade evidence and challenges must not disclose a later theory answer");
const fragilityIndex = pci.items.findIndex(q => q.quote.endsWith("9 to 50."));
assert.ok(fragilityIndex >= 0);
const retestStart = {...CaseQuiz.startCourse(pci), index: fragilityIndex};
const retestQuestion = CaseQuiz.courseQuestion(pci, retestStart, "en");
const distractor = retestQuestion.options.find(o => o.key !== retestQuestion.correct_key).key;
let fragilityRetest = CaseQuiz.courseTurn(pci, retestStart, "answer", distractor, "en");
fragilityRetest = CaseQuiz.courseTurn(pci, fragilityRetest, "evidence", "0", "en");
fragilityRetest = CaseQuiz.courseTurn(pci, fragilityRetest, "probe", "1", "en");
fragilityRetest = CaseQuiz.courseTurn(pci, fragilityRetest, "next", undefined, "en");
assert.equal(fragilityRetest.followUp, "transfer");
const fragilityPhrase = CaseQuiz.courseFollowUp(pci, fragilityRetest, "en").options.find(o => o.value === "0").text;
assert.match(fragilityPhrase, /ranging from 9 to/);
for (const source of [...bundle.briefings, ...Object.values(bundle.focused_lessons)]) {
  const questions = ClinicalQuiz.sourceCourse(source)?.items || [];
  for (const item of questions) {
    const key = item.options["ABCD".indexOf(item.answer)].en;
    if (!/^\d/.test(key)) continue;
    const number = key.replace(/%$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const exposed = new RegExp(`(?<![\\d.,])${number}(?!\\d|[.,]\\d)`);
    for (const other of questions.filter(q => q !== item)) {
      if (other.type === "theory" && other.quote === item.quote &&
          source.quiz_items.some(row => row.kind === "wording" && row.answer === other.options[0].en)) continue;
      for (const text of [other.stem_en, other.stem_vi, other.quote]) {
        assert.doesNotMatch(text, exposed, `${source.id}: a different question exposes ${key}`);
      }
    }
  }
}
const consensus = bundle.briefings.find(b => b.id === "ebm-2026-12-04-p9-focused");
const wording = ClinicalQuiz.sourceCourse(consensus).items;
assert.deepEqual(wording.map(q => q.options[0].en).sort(), ["3", "aortic surgery", "single-lung ventilation"]);
for (const [index, item] of wording.entries()) {
  assert.ok(item.type === "theory" && !item.ai_generated);
  assert.ok(consensus.quiz_source_texts[item.pmid].includes(item.quote));
  for (const lang of ["vi", "en"]) {
    const review = ClinicalQuiz.reviewQuestion(consensus, 0, index, lang, "normal");
    assert.equal(review.options.find(option => option.key === review.correct_key).text, item.options[0][lang]);
    assert.match(item["stem_" + lang], /____/);
  }
}
const forgedWording = {...consensus, quiz_items: [{...consensus.quiz_items[1], distractors: ["scientific", "undergoing", "perfusionist"]}]};
assert.equal(ClinicalQuiz.sourceCourse(forgedWording), null, "reject terms that do not match the category of the key");
const local = ClinicalQuiz.sourceCourse(today);
assert.equal(local.items.length, 3);
assert.ok(local.items.every(q => !q.ai_generated && today.quiz_source_texts[q.source_url].includes(q.quote)));
const legacyOfflineKey = `${today.id}#offline-theory`;
tutor.store[legacyOfflineKey] = {course: {compact: true, stage: "mastered"}};
assert.notEqual(tutor.sessionKey(1, today), legacyOfflineKey);
assert.equal(tutor.getSession(1, today).started, false, "VA/DoD must not inherit a passed CKD assessment");
const stable = bundle.briefings.find(b => b.id === "ebm-2026-12-03-p8-focused");
const stableKey = `${stable.id}#offline-theory`;
tutor.store[stableKey] = {course: {compact: true, stage: "mastered"}};
assert.equal(tutor.getSession(8, stable).started, true, "unchanged PMID lessons keep their offline progress");
const replacementPmid = "12345678";
const replacement = {...stable, primary_source: {...stable.primary_source, pmid: replacementPmid},
  quiz_items: stable.quiz_items.map(q => ({...q, pmid: replacementPmid})),
  quiz_source_texts: {[replacementPmid]: stable.quiz_source_texts[stable.primary_source.pmid]}};
assert.notEqual(tutor.sessionKey(8, replacement), stableKey);
assert.equal(tutor.getSession(8, replacement).started, false, "replacing a PMID must also isolate offline progress");
App.selected = today;
App.currentLang = "vi";
sandbox.window.EBM_QUIZ_SETS = data.window.EBM_QUIZ_SETS;
nodes.newQuizStatus = {hidden: false, textContent: "A previous set was opened"};
const legacyTheory = {started: true, answered_count: 2, correct_count: 1,
  subskills: [{id: "risk", level: 2, checks: 2}], messages: [{role: "user", text: "Selected B"}]};
tutor.store[today.id] = legacyTheory;
tutor.saveStore();
tutor.renderUI();
assert.equal(nodes.labelStartSocratic.textContent, "Bắt đầu ôn tập");
assert.equal(nodes.btnNewQuizSet.style.display, "none");
assert.equal(nodes.newQuizStatus.hidden, true);
assert.equal(nodes.newQuizStatus.textContent, "");
assert.match(nodes.socraticSubText.textContent, /câu lý thuyết dựa trên trích đoạn/);
tutor.startIfIdle();
const localKey = tutor.sessionKey(1, today);
assert.notEqual(localKey, today.id);
assert.deepEqual(JSON.parse(saved)[today.id], legacyTheory, "auto-starting the offline course preserves the previous session");
const localState = () => tutor.store[localKey].course;
const localQuestion = () => CaseQuiz.courseQuestion(local, localState(), App.currentLang);
assert.match(markup(), /Đã làm <strong>0\/3<\/strong> câu/);
assert.doesNotMatch(markup(), /Bản đồ kỹ năng|Mục tiêu 4\/5|Chưa biết/);
assert.doesNotMatch(nodes.socraticSubText.textContent, /bản đồ kỹ năng/);
const badChoice = localQuestion().options.find(o => o.key !== localQuestion().correct_key).key;
tutor.courseAction("answer", badChoice);
assert.match(markup(), /Giải thích lựa chọn/);
assert.equal(localState().attempts, 0, "choosing an answer does not grade it");
assert.doesNotMatch(markup(), /Chưa đúng|Đáp án:/);
assert.doesNotMatch(markup(), /\b130\b/, "the correct blank is masked in evidence options");
App.currentLang = "en";
tutor = buildTutor();
tutor.onLanguageChanged();
assert.match(markup(), /Support your choice/, "an unfinished evidence choice survives reload and language switch");
tutor.courseAction("evidence", "0");
assert.match(markup(), /Not quite\. Check one detail/);
assert.ok(markup().includes(escape(localQuestion().options.find(o => o.key === badChoice).text)));
App.currentLang = "vi";
tutor.onLanguageChanged();
assert.match(markup(), /Chưa đúng\. Xem lại một chi tiết/);
assert.match(markup(), /Đã làm <strong>0\/3<\/strong> câu/, "a pending retry does not complete the question");
assert.doesNotMatch(markup(), /<blockquote>|pubmed\.ncbi/);
App.currentLang = "en";
tutor.onLanguageChanged();
assert.match(markup(), /Not quite\. Check one detail/);
assert.match(markup(), /Answered <strong>0\/3<\/strong>/);
tutor.courseAction("probe", "1");
assert.match(markup(), /Incorrect after two attempts/);
assert.match(markup(), /Answered <strong>1\/3<\/strong>/);
assert.match(nodes.socraticSubText.textContent, /source-based theory question/);
assert.doesNotMatch(markup(), /Skill map|Target: 4\/5|Unaware/);
assert.doesNotMatch(nodes.socraticSubText.textContent, /track your skills/);
assert.ok(markup().includes(`<blockquote>“${escape(local.items[0].quote)}”</blockquote>`));
assert.ok(markup().includes(today.primary_source.source_url));
tutor.courseAction("next");
assert.match(markup(), /Try a different angle/);
assert.doesNotMatch(markup(), /<blockquote>/);
assert.equal(localState().index, 0);
tutor.courseAction("transfer", "0");
assert.match(markup(), /Correct\./);
assert.match(markup(), /Answered <strong>1\/3<\/strong>/, "a transfer attempt is not a second completed question");
tutor.courseAction("next");
const submitLocal = () => {
  tutor.courseAction("answer", localQuestion().correct_key);
  tutor.courseAction("evidence", "0");
};
for (let i = 1; i < local.items.length; i++) {
  submitLocal();
  tutor.courseAction("next");
}
assert.equal(localState().skills[0].level, 3);
assert.match(markup(), /Spaced review/);
submitLocal();
assert.match(markup(), /Answered <strong>3\/3<\/strong>/, "repeating a question does not increase the count");
tutor.courseAction("next");
assert.equal(localState().stage, "final");
assert.match(markup(), /Question 1\/3/);
for (const _ of local.items) {
  submitLocal();
  tutor.courseAction("next");
}
assert.equal(localState().stage, "mastered");
assert.equal(localState().skills[0].level, 3, "spaced repeats and final checks never confer independent mastery");
const compactTurn = (state, action, value) => CaseQuiz.courseTurn(local, state, action, value, "en");
const quickStart = CaseQuiz.startCourse(local);
const quickCorrect = CaseQuiz.courseQuestion(local, quickStart, "en").correct_key;
const pendingProof = compactTurn(quickStart, "answer", quickCorrect);
assert.deepEqual(compactTurn(pendingProof, "next"), pendingProof, "cannot bypass the justification");
const unsubstantiated = compactTurn(pendingProof, "evidence", "1");
assert.equal(unsubstantiated.followUp, "probe");
assert.equal(unsubstantiated.used.length, 0, "a correct answer with wrong evidence is not credited");
const challenge = compactTurn(pendingProof, "evidence", "0");
assert.equal(challenge.followUp, "challenge");
assert.equal(challenge.used.length, 0);
assert.ok(local.items[0].coaching.challenge);
const changed = compactTurn(challenge, "defend", "change");
assert.equal(changed.followUp, undefined);
assert.equal(compactTurn(compactTurn(changed, "answer", quickCorrect), "evidence", "0").result, "correct");
const defended = compactTurn(compactTurn(challenge, "defend", "keep"), "evidence", "0");
assert.equal(defended.result, "correct");
assert.equal(defended.used.length, 1);
assert.equal(compactTurn({...quickStart, attempts: 1}, "answer", quickCorrect).followUp, "evidence",
  "a legacy in-progress retry can still be resumed");
const dualSource = {...lesson, id: "dual-citation-demo"};
const cases = payload.items.filter(q => q.type === "case").slice(0, 3);
const {quote: outcome, ...dualFields} = cases[0];
const regimen = lesson.quiz_source_texts[dualFields.pmid].find(text => text.includes("40 mg once daily"));
dualSource.generated_quiz = {version: CaseQuiz.CASE_SET_VERSION, set_id: "dual-pack",
  items: [{...dualFields, quotes: [outcome, regimen]}, ...cases.slice(1)]};
const dualCourse = ClinicalQuiz.sourceCourse(dualSource);
const dualIndex = dualCourse.items.findIndex(q => q.quotes);
assert.ok(dualIndex >= 0, "a published dual-cited case reaches the Socratic course");
const dualKey = tutor.sessionKey(2, dualSource);
let dualState = {...CaseQuiz.startCourse(dualCourse), index: dualIndex};
const dualPanel = {};
const dualQuestion = CaseQuiz.courseQuestion(dualCourse, dualState, "en");
const dualWrong = dualQuestion.options.find(o => o.key !== dualQuestion.correct_key).key;
for (let attempt = 1; attempt <= 2; attempt++) {
  dualState = CaseQuiz.courseTurn(dualCourse, dualState, "answer", dualWrong, "en");
  const evidence = CaseQuiz.courseFollowUp(dualCourse, dualState, "en");
  assert.ok(evidence.options.find(o => o.value === "0").text.includes(outcome.replace("5.9", "____")));
  assert.ok(evidence.options.find(o => o.value === "0").text.includes(regimen.replace("70 years", "____ years")));
  dualState = CaseQuiz.courseTurn(dualCourse, dualState, "evidence", "0", "en");
  tutor.store[dualKey] = {course: dualState};
  tutor.renderCourse(dualSource, dualCourse, dualPanel, false);
  assert.match(dualPanel.innerHTML, new RegExp(`Answered <strong>${attempt - 1}/6</strong>`));
  if (attempt === 1) assert.doesNotMatch(dualPanel.innerHTML, /<blockquote>/);
  else assert.deepEqual([...dualPanel.innerHTML.matchAll(/<blockquote>(.*?)<\/blockquote>/g)].map(m => m[1]),
    [outcome, regimen].map(text => `“${escape(text)}”`));
}
console.log("Dual citations: both verbatim quotes reveal on the second miss: OK");
const dualItem = dualCourse.items[dualIndex];
const outcomeItem = {...dualItem, quote: outcome, quotes: undefined};
const regimenOptions = ["Atorvastatin once daily", "Atorvastatin twice daily", "No atorvastatin in either arm", "Regimen not reported"];
const regimenItem = {...outcomeItem, quote: regimen, options: regimenOptions.map(en => ({en, vi: en}))};
const enrollment = lesson.quiz_source_texts[dualFields.pmid].find(text => text.includes("9971"));
const creditCourse = {...dualCourse, items: [dualItem, outcomeItem, regimenItem,
  {...regimenItem, quote: undefined, quotes: [regimen, enrollment]}]};
let creditState = CaseQuiz.startCourse(creditCourse);
for (const _ of creditCourse.items) {
  const answer = CaseQuiz.courseQuestion(creditCourse, creditState, "en").correct_key;
  creditState = CaseQuiz.courseTurn(creditCourse, creditState, "answer", answer, "en");
  creditState = CaseQuiz.courseTurn(creditCourse, creditState, "evidence", "0", "en");
  creditState = CaseQuiz.courseTurn(creditCourse, creditState, "next", undefined, "en");
}
assert.deepEqual(creditState.skills[dualItem.skill].checks.map(c => [c.index, c.evidence]), [[0, outcome], [2, regimen]],
  "a background excerpt can earn credit as primary evidence elsewhere, but adding context to a seen answer cannot");
assert.equal(creditState.skills[dualItem.skill].level, 4);
console.log("Dual-citation skill credit: distinct primary evidence counts; added background does not: OK");
console.log("Socratic quiz: strict schema, independent checks, hints, spaced review, assessment, bilingual rendering, and resume: OK");
console.log("Offline Socratic theory: no cross-question answer disclosures in bundled lessons, delayed reveal, spaced review, and final without AI: OK");
