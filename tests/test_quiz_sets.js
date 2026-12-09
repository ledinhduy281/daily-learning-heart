const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const {main: runGenerator} = require("../generate_quiz_sets.js");
const CaseQuiz = require("../case_quiz.js");
const ClinicalQuiz = require("../clinical_mcq.js");
const {course, lesson: template} = require("./fixtures/socratic_course.js");
const {coaching, solvedCoaching} = require("./fixtures/socratic_case_coaching.js");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "quiz-sets-"));
fs.mkdirSync(path.join(root, "data"));
const date = "2026-12-01", id = "ebm-2026-12-01-p2-focused";
const pmid = template.primary_source.pmid;
const excerpts = template.quiz_source_texts[pmid];
const caseQuote = course().items.find(q => q.type === "case").quote;
const ckdQuote = caseQuote + " There was no heterogeneity by CKD status.";
const lesson = {...template, id, date, quiz_source_texts: {...template.quiz_source_texts, [pmid]: [excerpts[0], caseQuote, excerpts[1], ckdQuote]}};
const nextDate = "2026-12-02", nextId = "ebm-2026-12-02-p2-focused";
const dataPath = path.join(root, "data", "briefings.js");
const setPath = path.join(root, "data", "quiz_sets.js");
const publishLessons = briefings => fs.writeFileSync(dataPath, "window.EBM_BRIEFINGS_DATA = " + JSON.stringify({briefings}) + ";");
publishLessons([lesson]);
const philosophy = fs.readFileSync(require.resolve("../docs/quiz_philosophy.md"), "utf8");
function coachedMock(value) {
  if (Array.isArray(value)) return value.map(coachedMock);
  if (!value || typeof value !== "object") return value;
  if (value.type === "case" && !Object.hasOwn(value, "coaching") && Array.isArray(value.options)) {
    const fields = coaching(value);
    if (fields) return {...value, coaching: fields};
  }
  if (Array.isArray(value.answers)) return {coaching: value.answers.map(solvedCoaching), ...value};
  return Object.fromEntries(Object.entries(value).map(([key, content]) => [key, coachedMock(content)]));
}
const reply = (obj, finish_reason) => ({ok: true, status: 200, headers: {get: () => null},
  json: async () => ({choices: [{finish_reason, message: {content: JSON.stringify(coachedMock(obj))}}]})});
const requestBody = options => {
  const body = JSON.parse(options.body);
  assert.equal(body.response_format.type, "json_object");
  assert.ok(body.messages.some(m => /reply with a single JSON object\./i.test(m.content)));
  return body;
};
function main({fetchImpl, blindReply, blindRequests, ...options}) {
  if (!fetchImpl) return runGenerator(options);
  return runGenerator({...options, fetchImpl: (url, request) => {
    const body = requestBody(request);
    const [system, user] = body.messages.map(m => m.content);
    if (!system.startsWith("Blindly solve")) return fetchImpl(url, request);
    const followUp = system.startsWith("Blindly solve each clinical retest");
    const slots = [...user.matchAll(/^Q(\d+): /gm)].map(([, slot]) => Number(slot));
    assert.ok(slots.length);
    assert.doesNotMatch(user, /PROPOSED EXPLANATIONS|retest_explanation|evidence_refs|probe_by_distractor|"probes"|"answer"/);
    if (followUp) assert.match(user, /"retest_options".*"challenge"/);
    else assert.doesNotMatch(user, /FOLLOW-UPS|retest_options|"challenge"/);
    const estimated = Math.ceil(Buffer.byteLength(request.body) / 3) + body.max_tokens;
    blindRequests?.push({estimated, followUp, slots});
    const payload = blindReply?.({followUp, slots}) ?? (followUp ?
      {retests: slots.map(() => ["A"]), challenges: slots.map(() => "keep")} :
      {answers: slots.map(() => ["A"])});
    return new Response(JSON.stringify({choices: [{message: {content: JSON.stringify(payload)}}]}));
  }});
}
const withTheoryBlank = (row, answer, distractors) => ({
  ...row, answer, distractors, start: Array.from(row.quote.slice(0, row.quote.indexOf(answer))).length,
});

function fakeGroq(faults = [], roundOffset = 0, source = lesson, count = 3) {
  const calls = [];
  let round = -1, questions, submitted, repaired = 0;
  const prefixes = ["A. ", "(B) ", "C) ", "D: "];
  return {calls, fetchImpl: async (url, options) => {
    const body = requestBody(options);
    assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(options.headers.Authorization, "Bearer test-only-placeholder");
    const [system, user] = body.messages.map(m => m.content);
    const estimated = Math.ceil(Buffer.byteLength(options.body) / 3) + body.max_tokens;
    if (system.startsWith("Independently answer")) {
      assert.ok(!user.includes('"answer"'), "independent re-solve never sees the key");
      assert.match(system, /ONLY its cited excerpt/);
      assert.match(system, /the first must support the key finding in the correct option/);
      assert.match(system, /Cardiovascular events are not cardiovascular mortality/);
      assert.match(system, /exact clinical endpoint, population, effect direction, comparator, magnitude and time frame/);
      assert.match(system, /supported as written in BOTH languages/);
      assert.match(system, /Solve the questions before reading the proposed explanations/);
      assert.match(system, /every claim must be supported as written by that question’s cited excerpts/);
      assert.match(system, /Verify every claimed effect figure in both stems/);
      assert.match(system, /the same endpoint, threshold, comparator and population/);
      assert.match(system, /reject a subgroup figure applied to someone outside/);
      assert.match(system, /relative increase BY a percent as an absolute risk rising TO that percent/);
      assert.match(system, /List every defensible option/);
      assert.match(system, /Independently solve each retest in BOTH languages/);
      assert.match(system, /Independently answer whether to keep the original supported answer/);
      const numbered = [...user.matchAll(/^Q(\d+): (.*)$/gm)];
      const slots = numbered.map(m => Number(m[1]));
      const batch = slots.map(n => submitted[n - 1]);
      for (const [i, q] of batch.entries()) {
        assert.ok(user.includes(`Vietnamese stem: ${q.stem_vi}`));
        assert.ok(q.options.every(o => user.includes(`EN: ${o.en} | VI: ${o.vi}`)));
        assert.ok(user.includes(`Q${slots[i]} explanations:\nEN: ${q.explanation_en}\nVI: ${q.explanation_vi}`));
      }
      assert.deepEqual(numbered.map(m => m[2]), batch.map(q => q.stem_en));
      assert.deepEqual([...user.matchAll(/^Cited excerpt: (.+)$/gm)].map(m => m[1]),
        batch.map(q => [].concat(q.excerpt).map(n => `[${n}]`).join(", ")));
      const cited = [...new Set(batch.flatMap(q => q.excerpt))];
      assert.deepEqual(user.split("\n\nQUESTIONS:\n")[0],
        "EXCERPTS:\n" + cited.map(n => `[${n}] ${source.quiz_source_texts[pmid][n - 1]}`).join("\n"));
      assert.ok(!user.match(/^[A-D]\. (?:\([A-D]\)|[A-D][.)])/m), "the solver sees only one option letter");
      calls.push({mode: "solve", slots, estimated});
      return reply({
        answers: batch.map((q, i) => faults[round] === "repair" && repaired === 1 && slots[i] === 1 ? ["D"] :
          faults[round] === "multi-key" && !repaired ? [[q.answer, "D"], [], q.answer][slots[i] - 1] : [q.answer]),
        explanations: batch.map((q, i) => faults[round] === "explanations" && !repaired
          ? [{en: false, vi: true}, {en: true, vi: false}, {en: true}][slots[i] - 1] :
          {en: true, vi: true, primary: faults[round] !== "primary-verdict" || repaired > 0}),
        ...(["coaching-verdicts", "coaching-missing-verdicts"].includes(faults[round]) && !repaired ? {
          coaching: faults[round] === "coaching-missing-verdicts" ? null : slots.map((slot) => ({
            ...solvedCoaching(), ...(slot === 1 ? {retest: ["B"]} : slot === 2 ? {challenge: "change"} : {probes: false}),
          })),
        } : {}),
      });
    }
    assert.match(system, /Set "excerpt" to the 1-based integer index/);
    assert.match(system, /put the excerpt that supports the key finding in the correct option first/);
    assert.match(system, /state the key inclusion and exclusion criteria in the stem or explanation in both languages/);
    assert.match(system, /changing only the patient’s age or sex still tests the same result/);
    assert.match(system, /Do not include a quote field/);
    assert.match(system, /Every number in a stem, keyed option or explanation must appear exactly as written in a cited excerpt/);
    assert.match(system, /never reuse a reported number, including a comparator arm’s target or achieved mean, another endpoint’s estimate, or either CI bound/);
    assert.match(system, /Do not calculate differences, convert HR or RR to percentages \(e\.g\. 30% from HR 0\.70\), or round/);
    assert.match(system, /in option text or explanations \(never say "Answer A"\)/);
    assert.match(system, /exactly 4 options\. Do not prefix or mention option letters in option text/);
    assert.match(system, /All four options must be distinct in each language/);
    assert.match(system, /If any stem, option, or explanation includes "40 mg once daily", cite \[1\]/);
    assert.match(system, /\[2\] gives "hazard ratio 0\.70"\. Use the reported estimate, not a percentage derived from it/);
    assert.match(system, /Do not offer its CI bounds 0\.61 or 0\.82 as distractors/);
    assert.match(system, /"0\.70" and "reported hazard ratio 0\.70" are the same answer, not distinct options/);
    const repair = user.match(/^REPAIR SLOTS: (.*)$/m)?.[1];
    assert.equal(system.includes(philosophy), !repair, "only initial case generation includes the full philosophy");
    if (!repair) {
      repaired = 0;
      submitted = [];
      questions = course(++round + 1 + roundOffset).items.filter(i => i.type === "case").slice(0, count);
      assert.ok(system.includes("exactly " + count + " bilingual clinical application case questions (no theory questions)"));
    } else repaired++;
    const requested = repair && JSON.parse(repair);
    const slots = requested ? requested.map(p => p.slot) : Array.from({length: count}, (_, i) => i + 1);
    calls.push({mode: repair ? "repair" : "generate", slots, estimated});
    assert.equal(body.max_tokens, slots.length * 1550);
    const prior = JSON.parse(user.split("PRIOR STEMS (do not repeat): ").at(-1));
    assert.ok(prior.length <= 24 && prior.every(s => s.length <= 100));
    const result = slots.map(n => {
      const q = structuredClone(questions[n - 1]);
      q.excerpt = lesson.quiz_source_texts[pmid].indexOf(q.quote) + 1;
      q.options = q.options.map((o, j) => ({vi: prefixes[j] + o.vi, en: prefixes[j] + o.en}));
      delete q.quote;
      if (faults[round] === "theory") q.type = "theory";
      if (faults[round] === "repair" && !repaired) {
        if (n === 1) {
          q.explanation_en = "The abstract reports a hazard ratio of 9.98.";
          q.options[0] = {en: "Fewer primary cardiovascular events. ".repeat(7) + "End of the rejected option.", vi: q.options[0].vi};
        }
        if (n === 2) q.options[1] = q.options[0];
      }
      if (faults[round] === "explanations" && !repaired && n < 3) {
        q.excerpt = excerpts.length + 1;
        if (n === 1) q.explanation_en = "Only patients with CKD benefited.";
        else q.explanation_vi = "Lợi ích giới hạn ở bệnh nhân có bệnh thận mạn.";
        assert.equal(CaseQuiz.rejectReason({...q, quote: ckdQuote}, CaseQuiz.grounding(lesson)), "",
          "the lexical check alone cannot verify the subgroup effect");
      }
      submitted[n - 1] = {...q, options: questions[n - 1].options};
      if (faults[round] === "indices") {
        if (repaired) q.excerpt = n === 1 ? "2" : "[2]";
        else if (n === 1) q.excerpt = "2.5";
        else if (n === 2) Object.assign(q, {excerpt: "2", quote: excerpts[1]});
        else q.excerpt = "E2";
      }
      if (faults[round] === "count" && repaired) {
        q.excerpt = ["[2]", "E1"];
        submitted[n - 1].excerpt = [2, 1];
      }
      if (["answer-first", "primary-verdict"].includes(faults[round]) && n === 1) {
        q.excerpt = [1, 2];
        q.options[0] = {en: "0.70", vi: "0.70"};
        Object.assign(submitted[n - 1], {excerpt: [2, 1], options: [q.options[0], ...questions[n - 1].options.slice(1)]});
      }
      if (["completion", "partial", "ambiguous"].includes(faults[round]) && !repaired) {
        if (n === 1) {
          q.stem_en = "An older adult meets STAREE eligibility. What did the study report for atorvastatin 40 mg daily versus placebo?";
          q.stem_vi = "Một người cao tuổi đủ tiêu chí STAREE. Nghiên cứu báo cáo kết quả nào với atorvastatin 40 mg/ngày so với giả dược?";
          q.explanation_en = "The hazard ratio for primary cardiovascular events was 0.70 with atorvastatin 40 mg daily versus placebo.";
          q.explanation_vi = "Tỉ số nguy cơ của biến cố tim mạch chính là 0,70 với atorvastatin 40 mg/ngày so với giả dược.";
          if (faults[round] === "completion") {
            q.explanation_en += " The finding was in community-dwelling adults.";
            q.explanation_vi += " Kết quả này ghi nhận ở người sống tại cộng đồng.";
            assert.deepEqual(CaseQuiz.unsupportedClaims({...q, quote: caseQuote}), ["community_dwelling"]);
          }
          if (faults[round] === "partial") q.stem_en = q.stem_en.replace("What did", "She asks specifically about the 40 mg strength. What did");
          Object.assign(submitted[n - 1], {
            stem_en: q.stem_en, stem_vi: q.stem_vi, explanation_en: q.explanation_en, explanation_vi: q.explanation_vi,
            excerpt: faults[round] === "ambiguous" ? 2 : [2, 1],
          });
        }
        if (n === 2) q.explanation_en = "The study reported a 30% reduction in primary cardiovascular events.";
      }
      if (["count-completion", "effects-completion"].includes(faults[round]) && n === 1) {
        q.explanation_en = "The trial included 9971 participants and reported fewer primary cardiovascular events with atorvastatin.";
        if (faults[round] === "effects-completion") {
          q.stem_en = q.stem_en.replace("What did", "The trial included 9971 participants. What did");
          assert.equal(CaseQuiz.rejectReason({...q, quote: caseQuote}, {pmid, excerpts: [caseQuote]}), "effects");
        }
        Object.assign(submitted[n - 1], {stem_en: q.stem_en, explanation_en: q.explanation_en, excerpt: [2, 3]});
      }
      if (faults[round] === "claims-completion" && n === 1) {
        q.explanation_en += " The finding was in community-dwelling adults.";
        q.explanation_vi += " Kết quả này ghi nhận ở người sống tại cộng đồng.";
        assert.equal(CaseQuiz.rejectReason({...q, quote: caseQuote}, {pmid, excerpts: [caseQuote]}), "claims");
        Object.assign(submitted[n - 1], {explanation_en: q.explanation_en, explanation_vi: q.explanation_vi, excerpt: [2, 1]});
      }
      if (["option-dose-completion", "explanation-dose-completion"].includes(faults[round]) && n === 1) {
        if (faults[round] === "option-dose-completion") {
          q.options = q.options.map((option, i) => i !== 1 ? option : {
            en: "More events with atorvastatin 40 mg once daily",
            vi: "Nhiều biến cố hơn với atorvastatin 40 mg/ngày",
          });
        } else {
          q.explanation_en += " The atorvastatin regimen was 40 mg once daily.";
          q.explanation_vi += " Phác đồ atorvastatin là 40 mg/ngày.";
        }
        assert.equal(CaseQuiz.rejectReason({...q, quote: caseQuote}, {pmid, excerpts: [caseQuote]}),
          faults[round] === "option-dose-completion" ? "dose" : "numbers");
        const expected = submitted[n - 1];
        if (faults[round] === "option-dose-completion") expected.options = expected.options.map((option, i) => i === 1 ? q.options[i] : option);
        Object.assign(expected, {explanation_en: q.explanation_en, explanation_vi: q.explanation_vi, excerpt: [2, 1]});
      }
      if (faults[round] === "log-explanation" && n === 1 && !repaired) {
        q.explanation_en = "The source reports fewer primary cardiovascular events. ".repeat(7) + "A final unsupported figure is 30%.";
      }
      return q;
    });
    if (faults[round] === "count") {
      if (!repaired) return reply({questions: result.slice(0, 2)});
      assert.deepEqual(requested, [{slot: 3, reason: "count"}]);
    }
    if (faults[round] === "oversized" && !repaired) {
      return reply({questions: [{...result[0], type: "theory"}, result[0], result[0], result[1], result[2]]});
    }
    return reply({questions: result});
  }};
}
const env = {GROQ_API_KEY: "test-only-placeholder"};
const read = () => {
  const s = {window: {}};
  vm.runInNewContext(fs.readFileSync(setPath, "utf8"), s);
  return s.window.EBM_QUIZ_SETS.sets;
};
const quiet = () => {};

(async () => {
  assert.equal(await main({root, env: {}, date, log: quiet}), 0, "no key: nothing to do");
  assert.ok(!fs.existsSync(setPath));

  const pauseWorkflow = fs.readFileSync(path.join(__dirname, "../.github/workflows/daily_refresh.yml"), "utf8");
  const pauseConfig = pauseWorkflow.match(/^\s*QUIZ_GENERATION_PAUSED_DATE:\s*\$\{\{\s*vars\.QUIZ_GENERATION_PAUSED_DATE\s*\|\|\s*'([^']+)'\s*\}\}\s*$/m);
  assert.ok(pauseConfig, "the daily refresh defaults the pause date when the repo variable is unset");
  const defaultPauseDate = pauseConfig[1];
  assert.equal(defaultPauseDate, "2026-11-28");
  const effectivePauseDate = repoValue => repoValue || defaultPauseDate;
  const pausedEnv = {...env, QUIZ_GENERATION_PAUSED_DATE: effectivePauseDate("")};
  const beforePause = fs.existsSync(setPath) ? fs.readFileSync(setPath, "utf8") : null;
  for (const regenerate of [false, true]) {
    const pauseLogs = [];
    const paused = {...pausedEnv};
    if (regenerate) paused.REGENERATE_QUIZ_SETS = "true";
    let pauseCalls = 0;
    assert.equal(await main({root, env: paused, date: defaultPauseDate, log: m => pauseLogs.push(m),
      fetchImpl: async () => { pauseCalls++; throw new Error("paused generation must not call Groq"); }}), 0);
    assert.equal(pauseCalls, 0);
    assert.match(pauseLogs.join("\n"), new RegExp(`Quiz generation paused for Vietnam date ${defaultPauseDate}`));
    assert.equal(fs.existsSync(setPath) ? fs.readFileSync(setPath, "utf8") : null, beforePause);
  }

  const arniScope = {window: {}};
  vm.runInNewContext(fs.readFileSync(require.resolve("../data/briefings.js"), "utf8"), arniScope);
  const arni = {...arniScope.window.EBM_BRIEFINGS_DATA.focused_lessons["5"], date, id};
  assert.equal(arni.primary_source.pmid, "43012096");
  const arniExcerpts = arni.quiz_source_texts["43012096"];
  assert.match(arniExcerpts[2], /hyperkalaemia >5\.5\s+mmol\/L/);
  assert.deepEqual(Array.from(arniExcerpts.flatMap(CaseQuiz.doses)), [], "the ARNI source does not cite a drug dose");
  const arniCase = {...course().items.find(q => q.type === "case"), quote: arniExcerpts[1],
    stem_en: "A patient with heart failure has potassium of 4.7 mEq/L and creatinine of 1.4 mg/dL.",
    stem_vi: "Bệnh nhân này bị suy tim và có kali 4,7 mmol/L.",
  };
  assert.deepEqual(CaseQuiz.unsupportedDoses(arniCase), []);
  assert.deepEqual(CaseQuiz.unsupportedStemNumbers(arniCase), []);
  for (const [lang, stem] of [
    ["en", "A patient has heart failure. In the trial, median potassium was 4.5 mmol/L."],
    ["en", "A patient has heart failure. Potassium 4.5 mmol/L was the group baseline."],
    ["vi", "Bệnh nhân bị suy tim. Kali 4,5 mmol/L là trung vị của nhóm thử nghiệm."],
  ]) {
    assert.deepEqual(CaseQuiz.unsupportedStemNumbers({...arniCase, ["stem_" + lang]: stem}), ["4.5"],
      "a study lab result needs citation even after a patient vignette");
  }
  assert.deepEqual(CaseQuiz.unsupportedStemNumbers({...arniCase,
    stem_en: "A patient has heart failure. Her potassium is 4.7 mmol/L.",
  }), [], "the patient's own lab result remains exempt");
  for (const [lang, stem] of [
    ["en", "For this patient, the trial requires K+ < 5.0 mEq/L."],
    ["en", "A patient's potassium must be under 5.0 mmol/L."],
    ["en", "A patient's potassium eligibility cutoff is 5.0 mg/dL."],
    ["vi", "Bệnh nhân này chỉ đủ điều kiện nếu kali dưới 5,0 mmol/L."],
    ["en", "The trial used potassium of 5.0 mmol/L to define hyperkalaemia."],
  ]) {
    const cutoff = {...arniCase, ["stem_" + lang]: stem};
    assert.deepEqual(CaseQuiz.unsupportedDoses(cutoff), [], "a lab threshold is not a dose");
    assert.deepEqual(CaseQuiz.unsupportedStemNumbers(cutoff), ["5"], "an uncited lab cutoff cannot be a vignette measurement");
  }
  assert.deepEqual(CaseQuiz.unsupportedStemNumbers({...arniCase, quote: arniExcerpts[2],
    stem_en: "This patient asks about the reported hyperkalaemia threshold of >5.5 mmol/L.",
  }), [], "a cited lab threshold passes");
  publishLessons([arni]);
  let arniPrompt, virtualTime = 0;
  assert.equal(await main({root, env, date, log: quiet, budgetMs: 1, now: () => virtualTime,
    fetchImpl: async (_, request) => {
      arniPrompt = JSON.parse(request.body).messages;
      virtualTime++;
      return reply({});
    },
  }), 0);
  assert.match(arniPrompt[1].content, /hyperkalaemia >5\.5\s+mmol\/L/);
  assert.doesNotMatch(arniPrompt[0].content, /If any stem, option, or explanation includes|regimen excerpt second/);
  assert.match(arniPrompt[0].content, /Fictional patient lab values in a stem do not need a regimen citation, but study thresholds must be supported/);
  const pci = {...arniScope.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-11-28-p3-focused"), date, id};
  assert.equal(pci.primary_source.pmid, "42747372");
  const pciQuote = pci.quiz_source_texts["42747372"][1];
  const pciItem = {
    type: "case", pmid: "42747372", excerpt: 2, answer: "A",
    stem_en: "A patient undergoing PCI asks how imaging guidance compares with angiography alone for target lesion failure.",
    stem_vi: "Một bệnh nhân chuẩn bị PCI hỏi hướng dẫn bằng hình ảnh so với chụp mạch đơn thuần ảnh hưởng thế nào đến thất bại tổn thương đích.",
    explanation_en: "The meta-analysis found a lower relative risk of target lesion failure with imaging guidance.",
    explanation_vi: "Phân tích gộp ghi nhận nguy cơ tương đối của thất bại tổn thương đích thấp hơn khi có hướng dẫn bằng hình ảnh.",
    options: [
      {en: "RR 0.72", vi: "RR 0,72"}, {en: "RR 0.73", vi: "RR 0,73"},
      {en: "RR 0.85", vi: "RR 0,85"}, {en: "The risk was unchanged", vi: "Nguy cơ không đổi"},
    ],
  };
  const pciGround = CaseQuiz.grounding(pci);
  assert.equal(CaseQuiz.rejectReason({...pciItem, quote: pciQuote}, pciGround), "ambiguous");
  const qualitative = {...pciItem, options: [
    pciItem.options[0], pciItem.options[3],
    {en: "The risk was higher", vi: "Nguy cơ cao hơn"},
    {en: "The outcome was not measured", vi: "Kết cục không được đo lường"},
  ]};
  assert.equal(CaseQuiz.rejectReason({...qualitative, quote: pciQuote}, pciGround), "");
  const pciCase = {...qualitative, quote: pciQuote};
  const verdict = q => CaseQuiz.rejectReason(q, pciGround);
  const vessel = {
    ...pciCase,
    stem_en: "A 72-year-old woman with diabetes is scheduled for PCI. What effect did imaging guidance have on target vessel revascularization compared with angiography guidance?",
    stem_vi: "Bệnh nhân nữ 72 tuổi có đái tháo đường sẽ được PCI. Hướng dẫn bằng hình ảnh nội mạch ảnh hưởng thế nào đến tái thông mạch đích so với hướng dẫn bằng chụp mạch?",
    explanation_en: "Imaging-guided PCI reduced target vessel revascularization (RR: 0.69) compared with angiography-guided PCI.",
    explanation_vi: "PCI có hướng dẫn bằng hình ảnh nội mạch giảm tái thông mạch đích (RR 0,69) so với PCI hướng dẫn bằng chụp mạch.",
    options: [{en: "Reduces target vessel revascularization", vi: "Giảm tái thông mạch đích"}, ...qualitative.options.slice(1)],
  };
  assert.equal(verdict(vessel), "", "the exact endpoint, estimate, and comparator pass");
  assert.equal(verdict({...vessel,
    stem_en: vessel.stem_en.replace("target vessel", "target lesion"),
    explanation_en: vessel.explanation_en.replace("target vessel", "target lesion"),
    options: [{...vessel.options[0], en: "Reduces target lesion revascularization"}, ...vessel.options.slice(1)],
  }), "endpoint", "the live case used target lesion revascularization for the target vessel result");
  assert.equal(verdict({...vessel, stem_vi: vessel.stem_vi.replace("tái thông mạch đích", "tái thông tổn thương đích")}), "endpoint");
  assert.equal(verdict({...pciCase, options: [{en: "Target lesion failure", vi: "Tái can thiệp mạch mục tiêu"}, ...pciCase.options.slice(1)]}),
    "endpoint", "the live key translated target lesion failure as target vessel revascularization");
  assert.equal(verdict({...vessel, explanation_en: vessel.explanation_en.replace("0.69", "0.72"),
    explanation_vi: vessel.explanation_vi.replace("0,69", "0,72")}), "endpoint",
  "a figure appearing in the same quote must still belong to the named endpoint");
  assert.equal(verdict({...vessel, explanation_vi: vessel.explanation_vi.replace("chụp mạch", "nhiễu ảnh")}), "comparator");
  assert.equal(verdict({...vessel, stem_vi: vessel.stem_vi.replace("Hướng dẫn bằng hình ảnh nội mạch", "Chỉ định nội mạch")}), "comparator");
  assert.equal(verdict({...vessel, quote: pci.quiz_source_texts["42747372"][0]}), "endpoint", "a population-only citation does not support the named endpoint");

  const cardiacMortality = {
    ...pciCase,
    stem_en: "A patient with a history of myocardial infarction asks how imaging-guided PCI affects cardiac mortality compared with angiography-guided PCI.",
    stem_vi: "Một bệnh nhân có tiền sử nhồi máu cơ tim hỏi PCI hướng dẫn bằng hình ảnh nội mạch ảnh hưởng thế nào đến tử vong tim so với PCI hướng dẫn bằng chụp mạch.",
    explanation_en: "Imaging-guided PCI reduced cardiac mortality (RR 0.73) compared with angiography-guided PCI.",
    explanation_vi: "PCI hướng dẫn bằng hình ảnh nội mạch giảm tử vong tim (RR 0,73) so với PCI hướng dẫn bằng chụp mạch.",
    options: [{en: "Reduces cardiac mortality", vi: "Giảm tử vong tim"}, ...pciCase.options.slice(1)],
  };
  assert.equal(verdict(cardiacMortality), "", "a prior MI is vignette background, even in the same sentence as the question");
  assert.equal(verdict({...cardiacMortality,
    stem_en: cardiacMortality.stem_en.replace("affects cardiac mortality", "affects myocardial infarction"),
    stem_vi: cardiacMortality.stem_vi.replace("đến tử vong tim", "đến nhồi máu cơ tim"),
  }), "endpoint", "MI in the question still has to match the keyed result");
  assert.equal(verdict({...cardiacMortality,
    explanation_en: "The meta-analysis reported fewer cardiac deaths with imaging-guided PCI (RR 0.73) than with angiography-guided PCI.",
  }), "", "cardiac deaths and cardiac mortality identify the same cited endpoint");
  assert.equal(verdict({...vessel,
    options: [{...vessel.options[0], en: "Fewer target vessel revascularizations"}, ...vessel.options.slice(1)],
  }), "", "plural revascularizations match the singular endpoint in the excerpt");
  assert.equal(verdict({...vessel,
    options: [{...vessel.options[0], en: "Fewer target lesion revascularizations"}, ...vessel.options.slice(1)],
  }), "endpoint", "pluralizing an unsupported endpoint does not make it equivalent");
  const infarctions = {
    ...cardiacMortality,
    stem_en: cardiacMortality.stem_en.replace("affects cardiac mortality", "affects myocardial infarctions"),
    stem_vi: cardiacMortality.stem_vi.replace("đến tử vong tim", "đến nhồi máu cơ tim"),
    explanation_en: cardiacMortality.explanation_en.replace("cardiac mortality (RR 0.73)", "myocardial infarctions (RR 0.86)"),
    explanation_vi: cardiacMortality.explanation_vi.replace("tử vong tim (RR 0,73)", "nhồi máu cơ tim (RR 0,86)"),
    options: [{en: "Fewer myocardial infarctions", vi: "Giảm nhồi máu cơ tim"}, ...pciCase.options.slice(1)],
  };
  assert.equal(verdict(infarctions), "", "plural infarctions in the stem, key and explanation match cited myocardial infarction");
  assert.equal(verdict({...cardiacMortality,
    stem_en: "A patient asks how imaging-guided PCI affects recurrence of prior MI compared with angiography-guided PCI.",
    stem_vi: "Một bệnh nhân hỏi PCI hướng dẫn bằng hình ảnh nội mạch ảnh hưởng thế nào đến tái phát nhồi máu cơ tim từng mắc so với PCI hướng dẫn bằng chụp mạch.",
  }), "endpoint", "a recurrence question still names the endpoint");
  assert.equal(verdict({...infarctions,
    stem_en: infarctions.stem_en.replace("affects myocardial infarctions", "affects recurrence of a prior MI"),
    stem_vi: infarctions.stem_vi.replace("đến nhồi máu cơ tim", "đến tái phát nhồi máu cơ tim"),
  }), "effects", "the pooled MI result does not establish the effect on recurrence");
  assert.equal(verdict({...infarctions,
    stem_en: infarctions.stem_en.replace("compared with", "specifically in prior MI patients compared with"),
  }), "effects", "the pooled MI estimate does not support a prior-MI subgroup");
  assert.equal(verdict({...infarctions,
    stem_vi: infarctions.stem_vi.replace("so với", "ở những bệnh nhân có tiền sử nhồi máu cơ tim so với"),
  }), "effects", "the same unsupported subgroup must also fail in Vietnamese");
  assert.equal(verdict({...cardiacMortality,
    stem_en: "A patient with prior MI, and stroke as the outcome, asks how imaging-guided PCI compares with angiography-guided PCI.",
    stem_vi: "Một bệnh nhân có tiền sử nhồi máu cơ tim, với đột quỵ là kết cục, hỏi PCI hướng dẫn bằng hình ảnh nội mạch so với PCI hướng dẫn bằng chụp mạch.",
  }), "endpoint", "a history filter cannot cross the comma into the outcome");

  const lad = {
    ...pciCase,
    stem_en: "A 70-year-old man with stable angina undergoes PCI for a de novo lesion in the left anterior descending artery. According to the meta-analysis, what relative risk of target lesion failure does intracoronary imaging guidance provide compared with angiography guidance?",
    stem_vi: "Một bệnh nhân nam 70 tuổi bị đau thắt ngực ổn định được PCI cho tổn thương mới ở động mạch liên thất trước. Theo phân tích gộp, nguy cơ tương đối của thất bại tổn thương đích khi hướng dẫn bằng hình ảnh nội mạch so với chụp mạch là bao nhiêu?",
    explanation_en: "The meta-analysis reported a lower risk of target lesion failure (RR 0.72) with intracoronary imaging compared with angiography guidance.",
    explanation_vi: "Phân tích gộp ghi nhận nguy cơ thất bại tổn thương đích thấp hơn (RR 0,72) khi hướng dẫn bằng hình ảnh nội mạch so với chụp mạch.",
  };
  assert.equal(verdict(lad), "", "a fictional LAD vignette can ask for the pooled estimate");
  for (const [lang, phrase] of [["en", "for patients like him"], ["en", "for patients like her"],
    ["en", "in a patient like this"], ["vi", "đối với bệnh nhân như anh ấy"],
    ["vi", "đối với bệnh nhân như ông ấy"], ["vi", "ở bệnh nhân này"]]) {
    const stem = "stem_" + lang, explanation = "explanation_" + lang;
    assert.equal(verdict({...lad, [stem]: lad[stem].replace("?", " " + phrase + "?")}), "projection", phrase);
    assert.equal(verdict({...lad, [explanation]: lad[explanation].replace(/\.$/, " " + phrase + ".")}), "projection", phrase);
    assert.equal(verdict({...lad, options: [{...lad.options[0], [lang]: lad.options[0][lang] + " " + phrase}, ...lad.options.slice(1)]}),
      "projection", phrase);
  }
  const limitationEn = " The pooled result is not an individual estimate for patients like him.";
  const limitationVi = " Từ kết quả gộp không thể ước tính nguy cơ ở bệnh nhân này.";
  assert.equal(verdict({...lad, explanation_en: lad.explanation_en + limitationEn, explanation_vi: lad.explanation_vi + limitationVi}),
    "", "a pooled result can be followed by an explicit personalized-risk caveat");
  assert.equal(verdict({...lad,
    explanation_en: lad.explanation_en + limitationEn.replace(".", ", but the RR for patients like him is 0.72."),
  }), "projection", "a caveat does not excuse a subsequent individualized claim");
  for (const [lang, claim] of [
    ["en", " Although this is not an individual estimate, for patients like him the RR is 0.72."],
    ["vi", " Mặc dù đây không phải là ước tính cá nhân, ở bệnh nhân này RR là 0,72."],
  ]) {
    const field = "explanation_" + lang;
    assert.equal(verdict({...lad, [field]: lad[field] + claim}), "projection",
      "a concessive clause does not exempt the personalized estimate in the main clause");
  }

  const withImaging = {
    ...cardiacMortality,
    stem_en: "A 72-year-old female with a history of cardiovascular disease will undergo PCI with or without intracoronary imaging guidance. What relative risk for cardiac mortality did the study report?",
    stem_vi: "Bệnh nhân nữ 72 tuổi, tiền sử bệnh tim mạch, sẽ được PCI có hoặc không có hướng dẫn bằng hình ảnh nội mạch. Nghiên cứu báo cáo RR cho tử vong tim là bao nhiêu?",
    options: [{en: "RR 0.73", vi: "RR 0,73"}, ...pciCase.options.slice(1)],
  };
  assert.equal(verdict(withImaging), "comparator", "the live case substituted with-or-without imaging for angiography");
  for (const modality of ["ICI", "IVUS", "OCT", "IVUS/OCT"]) {
    for (const [field, term] of [["stem_en", "intracoronary imaging"], ["stem_vi", "hình ảnh nội mạch"]]) {
      assert.equal(verdict({...cardiacMortality, [field]: withImaging[field].replace(term, modality)}),
        "comparator", field + " with-or-without " + modality + " is not an angiography comparator");
    }
  }
  for (const [field, search, replacement] of [
    ["stem_en", "angiography-guided PCI", "PCI with no imaging guidance"],
    ["stem_vi", "PCI hướng dẫn bằng chụp mạch", "PCI không có hướng dẫn bằng hình ảnh nội mạch"],
    ["explanation_en", "angiography-guided PCI", "PCI without imaging"],
  ]) {
    assert.equal(verdict({...cardiacMortality, [field]: cardiacMortality[field].replace(search, replacement)}), "comparator");
  }
  assert.equal(verdict({...cardiacMortality,
    stem_en: cardiacMortality.stem_en.replace("angiography-guided PCI", "angiography-guided PCI without imaging"),
    stem_vi: cardiacMortality.stem_vi.replace("PCI hướng dẫn bằng chụp mạch", "PCI hướng dẫn bằng chụp mạch không dùng hình ảnh nội mạch"),
  }), "", "explicit angiography guidance may clarify that no intracoronary imaging was used");
  for (const [field, search, replacement] of [
    ["stem_vi", "tử vong tim", "tử vong tim mạch"],
    ["explanation_vi", "tử vong tim", "tử vong tim mạch"],
    ["explanation_en", "cardiac mortality", "cardiovascular mortality"],
  ]) {
    assert.equal(verdict({...cardiacMortality, [field]: cardiacMortality[field].replace(search, replacement)}), "endpoint");
  }
  assert.equal(verdict({...cardiacMortality, options: [{en: "Reduces cardiac mortality", vi: "Giảm tử vong tim mạch"}, ...pciCase.options.slice(1)]}),
    "endpoint", "cardiovascular mortality is not the Vietnamese equivalent of cardiac mortality");
  const cardiovascularMortality = {
    ...cardiacMortality,
    stem_en: cardiacMortality.stem_en.replace("cardiac mortality", "cardiovascular mortality"),
    explanation_en: cardiacMortality.explanation_en.replace("cardiac mortality", "cardiovascular mortality"),
    stem_vi: cardiacMortality.stem_vi.replace("tử vong tim", "tử vong tim mạch"),
    explanation_vi: cardiacMortality.explanation_vi.replace("tử vong tim", "tử vong tim mạch"),
    options: [{en: "Reduces cardiovascular mortality", vi: "Giảm tử vong tim mạch"}, ...pciCase.options.slice(1)],
  };
  assert.equal(verdict(cardiovascularMortality), "endpoint", "bilingual agreement does not ground a different endpoint");
  for (const term of ["mortality from cardiovascular causes", "death from cardiovascular causes"]) {
    const item = {...cardiacMortality,
      stem_en: cardiacMortality.stem_en.replace("cardiac mortality", term),
      stem_vi: cardiacMortality.stem_vi.replace("tử vong tim", "tử vong do nguyên nhân tim mạch"),
    };
    assert.equal(verdict(item), "endpoint", term + " is not cardiac mortality");
  }
  const cardiovascularQuote = pciQuote.replace("cardiac mortality", "cardiovascular mortality");
  assert.equal(CaseQuiz.rejectReason({...cardiovascularMortality, quote: cardiovascularQuote}, {...pciGround, excerpts: [cardiovascularQuote]}),
    "", "cardiovascular mortality passes when the cited excerpt actually names it");

  const mortality = {...pciCase,
    stem_en: "A 66-year-old patient is scheduled for PCI. What is the relative risk for all-cause mortality with imaging guidance compared with angiography?",
    stem_vi: "Bệnh nhân 66 tuổi được lên kế hoạch PCI. Nguy cơ tương đối về tử vong do mọi nguyên nhân khi hướng dẫn bằng hình ảnh nội mạch so với chụp mạch là bao nhiêu?",
    explanation_en: "The meta-analysis reports a relative risk of 0.82 for all-cause mortality with imaging guidance.",
    explanation_vi: "Phân tích gộp báo cáo nguy cơ tương đối 0,82 cho tử vong do mọi nguyên nhân khi hướng dẫn bằng hình ảnh nội mạch.",
    options: [
      {en: "RR 0.82", vi: "RR 0.82"}, {en: "RR 0.95", vi: "RR 0.95"},
      {en: "RR 1.00", vi: "RR 1.00"}, {en: "No difference", vi: "Không có sự khác biệt"},
    ],
  };
  assert.equal(verdict(mortality), "duplicate-options", "the live case presented the null effect twice");
  assert.equal(verdict({...mortality, options: [...mortality.options.slice(0, 3),
    {en: "No significant difference", vi: "Không khác biệt có ý nghĩa thống kê"}]}), "",
  "no statistical significance is not identical to a point estimate of exactly one");
  for (const duplicate of [{en: "Null", vi: "No data"}, {en: "No data", vi: "Không khác biệt"}]) {
    assert.equal(verdict({...mortality, options: [...mortality.options.slice(0, 2),
      {en: "HR 1.0", vi: "HR = 1,0 (không thay đổi)"}, duplicate]}), "duplicate-options",
    "a semantic duplicate in only one language still rejects the case");
  }
  publishLessons([pci]);
  const pciLogs = [];
  let pciCalls = 0;
  virtualTime = 0;
  assert.equal(await main({root, env, date, log: m => pciLogs.push(m), budgetMs: 1, now: () => virtualTime,
    fetchImpl: async (_, request) => {
      const [system] = requestBody(request).messages;
      assert.match(system.content, /root JSON object must have exactly one key, "questions"/);
      assert.match(system.content, /Do not offer its CI bounds 0\.61 or 0\.85 as distractors/);
      assert.match(system.content, /Do not use another endpoint’s effect size/);
      assert.match(system.content, /target lesion failure .*target lesion revascularization .*target vessel revascularization/);
      assert.match(system.content, /Translate angiography guidance as hướng dẫn bằng chụp mạch/);
      assert.match(system.content, /Do not offer both RR\/HR = 1\.00 and “no difference”/);
      if (++pciCalls === 1) return reply({questions: [pciItem]});
      virtualTime++;
      return reply({items: [{...pciItem, type: "theory"}]});
    },
  }), 0);
  assert.match(pciLogs.join("\n"), /ambiguous;.*"option":2,"figures":\["0\.73"\]/);
  assert.match(pciLogs.join("\n"), /ambiguous;.*"option":3,"figures":\["0\.85"\]/);
  assert.match(pciLogs.join("\n"), /got no questions array \(root=object; keys=\["items"\]\)/);
  publishLessons([lesson]);
  console.log("ARNI prompt: potassium threshold is not a regimen; fictional lab concentrations need no regimen citation: OK");

  const afPmid = "42669062";
  const afQuote = "DOAC plus P2Y12 inhibitor reduced intracranial hemorrhage compared with VKA plus DAPT (0.21, 0.07-0.64).";
  const afData = {window: {}};
  vm.runInNewContext(fs.readFileSync(require.resolve("../data/briefings.js"), "utf8"), afData);
  const afTheory = Object.values(afData.window.EBM_BRIEFINGS_DATA.focused_lessons)
    .find(b => b.primary_source.pmid === afPmid);
  const afLesson = {...lesson, primary_source: {...lesson.primary_source, pmid: afPmid},
    quiz_items: afTheory.quiz_items.map(row =>
      row.answer === "0.21" ? withTheoryBlank(row, "0.64", ["0.60", "0.62", "0.66"]) : row),
    quiz_source_texts: {[afPmid]: [afQuote, ...afTheory.quiz_source_texts[afPmid]]}};
  publishLessons([afLesson]);
  const afCases = ["Considering the cited analysis", "When discussing trial evidence", "During a clinical review"].map((intro, i) => ({
    type: "case", pmid: afPmid, excerpt: 1, answer: "A",
    stem_en: `${intro}, a team reviews antithrombotic therapy after PCI for a patient with atrial fibrillation. Which finding was reported?`,
    stem_vi: `${["Khi xem xét phân tích", "Khi trao đổi về bằng chứng", "Khi hội chẩn"][i]}, nhóm điều trị xem xét thuốc chống huyết khối sau PCI ở người bệnh rung nhĩ. Phân tích báo cáo kết quả nào?`,
    options: [
      {en: "Less intracranial hemorrhage; reported estimate 0.21", vi: "Ít xuất huyết nội sọ hơn; ước lượng được báo cáo là 0,21"},
      {en: "More intracranial hemorrhage", vi: "Nhiều xuất huyết nội sọ hơn"},
      {en: "No difference in intracranial hemorrhage", vi: "Không khác biệt về xuất huyết nội sọ"},
      {en: "The analysis did not report intracranial hemorrhage", vi: "Phân tích không báo cáo xuất huyết nội sọ"},
    ],
    explanation_en: "DOAC plus a P2Y12 inhibitor reduced intracranial hemorrhage versus VKA plus DAPT; the reported estimate was 0.21.",
    explanation_vi: "DOAC kết hợp thuốc ức chế P2Y12 làm giảm xuất huyết nội sọ so với VKA kết hợp DAPT; ước lượng được báo cáo là 0,21.",
  }));
  const [afFirst, afSecond, afThird] = afCases;
  const yieldLogs = [], verified = [];
  let yieldReplies = 0;
  virtualTime = 0;
  assert.equal(await main({root, env, date, now: () => virtualTime, budgetMs: 1, log: m => yieldLogs.push(m),
    fetchImpl: async (_, request) => {
      const [system, user] = requestBody(request).messages.map(m => m.content);
      if (system.startsWith("Independently answer")) {
        const [index] = afCases.flatMap((item, i) => user.includes(item.stem_en) ? [i] : []);
        const q = afCases[index];
        assert.ok(q);
        assert.ok(user.endsWith(`EN: ${q.explanation_en}\nVI: ${q.explanation_vi}`));
        verified.push(index);
        if (index === 2) virtualTime++;
        return reply({answers: [["A"]], explanations: [{en: true, vi: true, primary: true}]});
      }
      assert.match(system, /if the excerpt gives an estimate without naming its measure, call it the reported estimate, not HR, RR, or OR/);
      assert.match(system, /Never ask for enrollment counts, sample sizes, or which arm enrolled the most or fewest patients/);
      assert.match(system, /If the excerpt gives only an estimate, CI or P value, report it without calling the effect significant, non-significant, beneficial or equivalent/);
      assert.match(system, /omit phrases like "option B is correct", "đáp án B đúng", or "\(B\)"/);
      switch (++yieldReplies) {
        case 1: return reply({questions: [
          {...afFirst, explanation_en: afFirst.explanation_en.slice(0, -1) + ", so option A is correct.",
            explanation_vi: afFirst.explanation_vi + " Do đó, đáp án (A) đúng."},
          {...afSecond, explanation_en: afSecond.explanation_en.replace("the reported estimate was", "HR")},
          {...afThird, explanation_en: afThird.explanation_en + " Hence option B is the correct choice.",
            explanation_vi: afThird.explanation_vi + " Do đó, đáp án (B) là lựa chọn đúng."},
        ]});
        case 2: return reply({items: [null, {...afSecond,
          explanation_en: afSecond.explanation_en + " Option A is the correct choice.",
          explanation_vi: afSecond.explanation_vi + " Đáp án A là lựa chọn đúng.",
        }, {type: "theory"}], warnings: ["partial reply", {type: "case"}]});
        case 3: return reply(afThird);
        default: assert.fail("the alternate array and bare object should fill the missing slots");
      }
    },
  }), 1);
  assert.deepEqual(verified, [0, 1, 2]);
  assert.match(yieldLogs.join("\n"), /Rejected case item 2: effects;.*hr 0\.21/);
  assert.match(yieldLogs.join("\n"), /Rejected case item 3: letters/);
  assert.ok(yieldLogs.includes("Groq case response: recovered 1 from alternate array."));
  assert.ok(yieldLogs.includes("Groq case response: recovered 1 from bare case object."));
  assert.ok(CaseQuiz.validateCaseSet(afLesson, read()[id][0]));
  fs.unlinkSync(setPath);
  publishLessons([lesson]);

  const oversized = fakeGroq(["oversized"], 900);
  const oversizedLogs = [];
  assert.equal(await main({root, env, date, fetchImpl: oversized.fetchImpl, log: m => oversizedLogs.push(m)}), 3);
  assert.deepEqual(oversized.calls.slice(0, 2).map(({mode, slots}) => [mode, ...slots]), [
    ["generate", 1, 2, 3], ["solve", 1, 2, 3],
  ], "salvage three valid items from five without sending a repair");
  assert.match(oversizedLogs.join("\n"), /expected 3, got 5/);
  assert.match(oversizedLogs.join("\n"), /Rejected case item 1: shape/);
  assert.match(oversizedLogs.join("\n"), /Rejected case item 2: duplicate/);
  fs.unlinkSync(setPath);

  const original = course(901).items.filter(q => q.type === "case").slice(0, 3)
    .map(({quote, ...q}) => ({...q, excerpt: lesson.quiz_source_texts[pmid].indexOf(quote) + 1}));
  const spare = {...original[0], stem_en: original[0].stem_en.replace("?", " in the same trial comparison?"),
    stem_vi: original[0].stem_vi.replace("?", " trong cùng phép so sánh của thử nghiệm?")};
  const lastSpare = {...original[0], stem_en: original[0].stem_en.replace("?", " in that comparison?"),
    stem_vi: original[0].stem_vi.replace("?", " trong phép so sánh đó?")};
  const finalRepairCalls = [];
  const finalRepairLogs = [];
  let generation = 0;
  virtualTime = 0;
  assert.equal(await main({root, env, date, log: m => finalRepairLogs.push(m), budgetMs: 1, now: () => virtualTime,
    fetchImpl: async (_, request) => {
      const [system, user] = requestBody(request).messages.map(m => m.content);
      if (!system.startsWith("Independently answer")) {
        finalRepairCalls.push("generation");
        const invalid = {...original[0], type: "theory"};
        return reply({questions: [[], [invalid, ...original.slice(1)], [invalid], [original[0], spare, lastSpare]][++generation]});
      }
      const stems = [...user.matchAll(/^Q\d+: (.*)$/gm)].map(([, stem]) => stem);
      finalRepairCalls.push(stems);
      if (stems.includes(spare.stem_en)) return reply({answers: []});
      if (stems.includes(lastSpare.stem_en)) virtualTime++;
      return reply({answers: stems.map(stem => stem === original[0].stem_en ? [] : ["A"]),
        explanations: stems.map(() => ({en: true, vi: true, primary: true}))});
    },
  }), 1, "verifier rejection and a malformed spare verdict on the final repair do not discard verified items or the remaining spare");
  assert.deepEqual(finalRepairCalls, ["generation", original.slice(1).map(q => q.stem_en),
    "generation", "generation", [original[0].stem_en], [spare.stem_en], [lastSpare.stem_en]]);
  assert.match(finalRepairLogs.join("\n"), /resolve;.*"expectedCount":1,"answerCount":0/);
  assert.deepEqual(Array.from(read()[id][0].items, q => q.stem_en),
    [lastSpare.stem_en, original[1].stem_en, original[2].stem_en]);
  fs.unlinkSync(setPath);

  const g = fakeGroq(["repair", "indices", "count"]);
  const logs = [];
  assert.equal(await main({root, env, date, fetchImpl: g.fetchImpl, log: m => logs.push(m)}), 3);
  const sets = read()[id];
  assert.equal(sets.length, 3);
  for (const set of sets) {
    assert.equal(set.items.length, 3);
    assert.ok(set.items.every(q => q.type === "case"));
    assert.ok(CaseQuiz.validateCaseSet(lesson, set));
    assert.ok(!CaseQuiz.validateCaseSet(lesson, {...set, items: set.items.slice(1)}));
    assert.ok(!CaseQuiz.validateCaseSet(lesson, {...set, items: set.items.map(q => ({...q, type: "theory"}))}));
    assert.ok(set.items.every(q => CaseQuiz.citedExcerpts(q).includes(caseQuote)), "the cited index yields the exact source text");
  }
  assert.deepEqual(JSON.parse(JSON.stringify(sets[2].items[2].quotes)), [caseQuote, excerpts[0]]);
  assert.ok(!Object.hasOwn(sets[2].items[2], "quote"), "a dual citation stores both exact excerpts");
  assert.ok(sets[0].items.every(q => q.quote === caseQuote), "the single-excerpt artifact shape is unchanged");
  assert.ok(!fs.readFileSync(setPath, "utf8").includes(env.GROQ_API_KEY));
  assert.deepEqual(g.calls.map(({mode, slots}) => [mode, ...slots]), [
    ["generate", 1, 2, 3], ["solve", 3], ["repair", 1, 2], ["solve", 1, 2], ["repair", 1], ["solve", 1],
    ["generate", 1, 2, 3], ["solve", 3], ["repair", 1, 2], ["solve", 1, 2],
    ["generate", 1, 2, 3], ["solve", 1, 2], ["repair", 3], ["solve", 3],
  ]);
  assert.ok(logs.some(m => /Rejected case item 1: numbers; stem=.+; value=\["9\.98"\]/.test(m)));
  const numericRejection = logs.find(m => m.startsWith("Rejected case item 1: numbers;"));
  const evidence = JSON.parse(numericRejection.split("; evidence=")[1]);
  assert.equal(evidence.excerpt, 2);
  assert.equal(evidence.answer, "A");
  assert.equal(evidence.keyedOption.en, "Fewer primary cardiovascular events. ".repeat(7) + "End of the rejected option.");
  assert.equal(evidence.keyedOption.vi, course(1).items.find(q => q.type === "case").options[0].vi);
  let expectedTotal = 0;
  const reservations = logs.flatMap(m => {
    const tokens = m.match(/token budget: estimated=(\d+).*running total=(\d+)$/);
    return tokens ? [{blind: m.startsWith("Groq blind "), estimated: Number(tokens[1]), total: Number(tokens[2])}] : [];
  });
  assert.deepEqual(reservations.filter(r => !r.blind).map(r => r.estimated), g.calls.map(call => call.estimated));
  assert.equal(reservations.filter(r => r.blind).length, 2 * g.calls.filter(call => call.mode === "solve").length);
  assert.deepEqual(reservations.map(r => r.total), reservations.map(r => expectedTotal += r.estimated));
  assert.ok(logs.some(m => /Rejected case item 2: options; stem=.+; value=.*"duplicate":\[1,2\].*"value":"/.test(m)));
  assert.ok(logs.some(m => /Rejected case item 1: resolve; stem=.+; value=\{"expected":"A","got":\["D"\]\}/.test(m)));
  assert.ok(logs.some(m => m.includes('"excerpt":"2.5"') && m.includes("case item 1: quote")));
  assert.ok(logs.some(m => m.includes('"excerpt":"2","quote":') && m.includes("case item 2: quote")));
  assert.ok(logs.includes("Groq case response count: expected 3, got 2."));
  console.log("Excerpt references: numeric, string, bracketed and E-prefixed indices resolve verbatim; invalid citations and missing slots are repaired: OK");
  const never = async () => assert.fail("unnecessary model call");
  assert.equal(await main({root, env, date, fetchImpl: never, log: quiet}), 0, "three valid sets are left alone");
  const saved = {...read(), [id]: sets.slice(0, 2)};
  fs.writeFileSync(setPath, "window.EBM_QUIZ_SETS = " + JSON.stringify({sets: saved}) + ";");
  const topUp = fakeGroq([], 100);
  assert.equal(await main({root, env, date, fetchImpl: topUp.fetchImpl, log: quiet}), 3);
  assert.deepEqual(topUp.calls.map(({mode}) => mode), ["generate", "solve"], "two valid sets leave only one to generate");
  assert.deepEqual(JSON.stringify(read()[id].slice(0, 2)), JSON.stringify(saved[id]));
  const fullArtifact = fs.readFileSync(setPath, "utf8");
  let unexpectedRequests = 0;
  assert.equal(await main({root, env, date, log: quiet, fetchImpl: async () => {
    unexpectedRequests++;
    return badModel();
  }}), 0);
  assert.equal(unexpectedRequests, 0, "later slots do not call Groq after reaching three valid sets");
  assert.equal(fs.readFileSync(setPath, "utf8"), fullArtifact);
  console.log("Normal refresh: retains valid case sets, tops up only the missing pack, and makes zero Groq calls at 3/3: OK");
  assert.equal(await main({root, env, date: nextDate, fetchImpl: never, log: quiet}), 0, "no lesson for that date");
  const nextLesson = {...lesson, id: nextId, date: nextDate};
  publishLessons([lesson, nextLesson]);
  const broken = fakeGroq(Array(6).fill("theory"));
  assert.equal(await main({root, env, date: nextDate, fetchImpl: broken.fetchImpl, log: quiet}), 0);
  assert.deepEqual(broken.calls.map(c => c.mode), Array.from({length: 6}, () => ["generate", "repair"]).flat(),
    "a first repair with no verified cases is followed by a fresh draft");
  assert.ok(broken.calls.every(c => c.mode !== "solve"));
  assert.equal(read()[nextId], undefined, "neither theory sets nor partial sets are published");
  assert.ok(ClinicalQuiz.sourceCourse(nextLesson).items.every(q => q.type === "theory"));
  assert.equal(read()[id].length, 3, "earlier lessons keep their sets");

  const previousPacks = fs.readFileSync(setPath, "utf8");
  const sparse = {...nextLesson, quiz_items: lesson.quiz_items.filter(item => ["70", "0.70"].includes(item.answer))};
  assert.equal(ClinicalQuiz.clinicalCount(sparse), 4);
  publishLessons([lesson, sparse]);
  const fourCases = fakeGroq(["repair"], 300, sparse, 4);
  assert.equal(await main({root, env, date: nextDate, fetchImpl: fourCases.fetchImpl, log: quiet}), 3);
  const fourCaseSets = Array.from(read()[nextId]);
  assert.ok(fourCases.calls.some(({mode, slots}) => mode === "solve" && slots.includes(4)));
  for (const set of fourCaseSets) {
    assert.equal(set.items.length, 4);
    assert.ok(ClinicalQuiz.validatePlayableCaseSet(sparse, set));
    assert.equal(ClinicalQuiz.validatePlayableCaseSet(sparse, {...set, items: set.items.slice(0, 3)}), null);
  }
  const tutorSource = fs.readFileSync(require.resolve("../index.html"), "utf8");
  const startTutor = tutorSource.indexOf("const SocraticTutor =");
  const startPacks = tutorSource.indexOf("quizSets:", startTutor);
  const endPacks = tutorSource.indexOf("isBusy:", startPacks);
  const storage = new Map();
  const packPicker = vm.runInNewContext("const SocraticTutor = {store: {}, " +
    tutorSource.slice(startPacks, endPacks) + "};SocraticTutor.quizSets", {
    CaseQuiz, ClinicalQuiz, window: {EBM_QUIZ_SETS: {sets: {[nextId]: fourCaseSets}},
      localStorage: {getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v)}},
  });
  const freshDevice = packPicker.attach({...sparse});
  const six = ClinicalQuiz.sourceCourse(freshDevice);
  assert.deepEqual(six.items.map(item => item.type), ["theory", "case", "theory", "case", "case", "case"]);
  assert.equal(packPicker.pressesLeft(), 2, "the initial 2/4 set is free on a fresh device");
  assert.equal(CaseQuiz.courseQuestion(six, {index: 5}, "vi").case_type, "case");
  fs.writeFileSync(setPath, previousPacks);
  publishLessons([lesson, nextLesson]);
  console.log("Sparse theory: four independently solved cases publish and fresh devices open the six-question set: OK");

  const upstreamLogs = [];
  const rateLimit = () => new Response(JSON.stringify({error: {message: "Rate limit reached"}}),
    {status: 429, headers: {"Retry-After": "0.001"}});
  const badModel = (usage) => new Response(JSON.stringify({usage, error: {
    message: `Unknown model for ${env.GROQ_API_KEY}\nAuthorization: Bearer gsk_another_credential\n${"x".repeat(500)}`,
    debug: "DO NOT LOG THE FULL BODY",
  }}), {status: 400});
  const failures = [
    rateLimit, () => badModel({prompt_tokens: 8, completion_tokens: 0, total_tokens: 8, extra: "DO NOT LOG THE FULL BODY"}),
    () => new Response("DO NOT LOG THE FULL BODY", {status: 413, statusText: "Content Too Large"}),
    () => { throw new Error(`fetch failed for ${env.GROQ_API_KEY}`, {cause: {code: "ENOTFOUND"}}); },
    () => badModel({prompt_tokens: 5, completion_tokens: "invalid", total_tokens: 5}), badModel, badModel,
  ];
  const before = fs.readFileSync(setPath, "utf8");
  await main({root, env, date: nextDate, fetchImpl: async (_, options) => {
    requestBody(options);
    return failures.shift()();
  }, log: m => upstreamLogs.push(m)});
  assert.equal(failures.length, 0, "a 429 still retries the same generation phase");
  const diagnostics = upstreamLogs.join("\n");
  assert.match(diagnostics, /Groq case request failed \(HTTP 429, model=openai\/gpt-oss-120b, request_bytes=\d+, max_tokens=4650\): Rate limit reached/);
  assert.match(diagnostics, /HTTP 400[^\n]+: Unknown model for \[REDACTED\] Authorization: \[REDACTED\]/);
  assert.match(diagnostics, /HTTP 413[^\n]+: Content Too Large/);
  assert.match(diagnostics, /no HTTP response[^\n]+: fetch failed for \[REDACTED\] — ENOTFOUND/);
  assert.ok(!diagnostics.includes(env.GROQ_API_KEY));
  assert.doesNotMatch(diagnostics, /gsk_another_credential|DO NOT LOG THE FULL BODY|x{401}/);
  assert.equal(upstreamLogs.filter(m => m.includes("token budget:")).length, 7, "count every actual HTTP attempt");
  assert.equal(upstreamLogs.filter(m => m.includes("rate limits:")).length, 6, "every HTTP response logs quota data");
  assert.equal(upstreamLogs.filter(m => !/token budget:|rate limits:| usage:/.test(m)).length, 8);
  assert.ok(upstreamLogs.some(m => /rejected: \{"upstream":6\}/.test(m)));
  const missingUsage = '{"prompt_tokens":null,"completion_tokens":null,"total_tokens":null}';
  const usageReport = '{"prompt_tokens":8,"completion_tokens":0,"total_tokens":8}';
  assert.equal(upstreamLogs.filter(m => m.startsWith("Groq case usage:")).length, 7);
  assert.ok(upstreamLogs.includes(`Groq case usage: request=1; HTTP 429; ${missingUsage}`));
  assert.ok(upstreamLogs.includes(`Groq case usage: request=2; HTTP 400; ${usageReport}`));
  assert.ok(upstreamLogs.includes(`Groq case usage: request=4; no HTTP response; ${missingUsage}`));
  assert.ok(upstreamLogs.at(-1).endsWith('reported summed tokens={"prompt_tokens":13,"completion_tokens":0,"total_tokens":13}; responses reporting each field={"prompt_tokens":2,"completion_tokens":1,"total_tokens":2}'));
  assert.equal(fs.readFileSync(setPath, "utf8"), before, "upstream failures leave previously published sets intact");
  let usageTime = 0;
  const usageLogs = [];
  await main({root, env: {...env, QUIZ_GENERATION_TOKEN_BUDGET: "80000"}, date: nextDate,
    now: () => usageTime, budgetMs: 1, log: m => usageLogs.push(m), fetchImpl: async () => {
      usageTime++;
      return new Response(JSON.stringify({usage: {prompt_tokens: 123, completion_tokens: 45, total_tokens: 168},
        choices: [{finish_reason: "length", message: {content: env.GROQ_API_KEY}}]}));
    }});
  const truncatedUsage = '{"prompt_tokens":123,"completion_tokens":45,"total_tokens":168}';
  assert.ok(usageLogs.includes(`Groq case usage: request=1; HTTP 200; ${truncatedUsage}`));
  const reserved = usageLogs[0].match(/running total=(\d+)$/)[1];
  assert.match(usageLogs.at(-1), new RegExp(`requests=1; estimated_reserved=${reserved}; budget=80000;`));
  assert.ok(usageLogs.at(-1).includes(`reported summed tokens=${truncatedUsage}`));
  assert.ok(!usageLogs.join("\n").includes(env.GROQ_API_KEY));
  let time = 0;
  const paced = [];
  await main({root, env, date: nextDate, log: quiet, now: () => time, wait: async ms => {time += ms;},
    fetchImpl: async (_, options) => {
      const body = requestBody(options);
      paced.push({time, body});
      if (paced.length === 1) return new Response(JSON.stringify({error: {message: "Requested 2300. Please try again in 690ms."}}), {status: 429});
      if (paced.length === 2) return new Response(JSON.stringify({error: {code: "json_validate_failed"}}), {
        status: 400, headers: {"x-ratelimit-remaining-tokens": "10", "x-ratelimit-reset-tokens": "10s"},
      });
      if (paced.length === 3) return new Response(JSON.stringify({error: {message: "Failed to generate JSON."}}), {status: 400});
      return badModel();
    }});
  assert.deepEqual(paced.slice(0, 4).map(p => [p.time, p.body.temperature]), [[0, 0.7], [690, 0.7], [10690, 0.2], [10690, 0.7]]);
  assert.deepEqual(paced[2].body, {...paced[1].body, temperature: 0.2}, "JSON retry preserves the request except for temperature");
  time = 0;
  const minuteRetries = [];
  await main({root, env, date: nextDate, log: quiet, now: () => time, wait: async ms => {time += ms;}, budgetMs: 60_000,
    fetchImpl: async (_, options) => {
      minuteRetries.push({time, body: requestBody(options)});
      if (minuteRetries.length === 1) return new Response(JSON.stringify({error: {
        message: "Rate limit reached on tokens per minute (TPM): Limit 8000, Used 6381, Requested 2488. Please try again in 6.5175s.",
      }}), {status: 429, headers: {"Retry-After": "7", "x-ratelimit-remaining-tokens": "1619", "x-ratelimit-reset-tokens": "47.857s"}});
      if (minuteRetries.length === 2) return new Response(JSON.stringify({error: {message: "Please try again in 127.5ms."}}),
        {status: 429, headers: {"Retry-After": "0.25"}});
      time = 60_000;
      return badModel();
    }});
  const firstRequestTokens = Math.ceil(Buffer.byteLength(JSON.stringify(minuteRetries[0].body)) / 3);
  const firstWait = Math.max(7000, Math.min(47857, Math.ceil((Math.max(firstRequestTokens, 2488) - 1619) * 60_000 / 8000 + 500)));
  assert.deepEqual(minuteRetries.map(call => call.time), [0, firstWait, firstWait + 2000]);
  assert.deepEqual(minuteRetries.slice(1, 3).map(call => call.body), [minuteRetries[0].body, minuteRetries[0].body]);
  let deadlineCalls = 0;
  await main({root, env, date: nextDate, log: quiet, now: () => 0, budgetMs: 1000,
    wait: async () => assert.fail("a wait past the workflow budget is forbidden"),
    fetchImpl: async () => {
      deadlineCalls++;
      return new Response(JSON.stringify({error: {message: "Please try again in 17.2s."}}), {status: 429});
    }});
  assert.equal(deadlineCalls, 1, "a delayed retry cannot run past the job deadline");
  assert.equal(fs.readFileSync(setPath, "utf8"), before);
  console.log("Groq upstream diagnostics: HTTP status, redacted error, retry, transport failure, and no publish: OK");
  const rerunEnv = {...env, REGENERATE_QUIZ_SETS: "true"};
  const primaryModel = "openai/gpt-oss-120b", fallbackModel = "openai/gpt-oss-20b";
  const tpd = () => new Response(JSON.stringify({error: {
    message: "Rate limit reached on tokens per day (TPD): Limit 200000, Used 199803, Requested 1089. Please try again in 6m25.344s.",
  }}), {status: 429, headers: {"Retry-After": "385", "x-ratelimit-remaining-tokens": "0"}});
  const cappedLogs = [], capped = fakeGroq([], 200);
  const cappedEnv = {...rerunEnv, GROQ_FALLBACK_MODELS: "none"};
  const withinBudget = fakeGroq([], 200);
  const budgetBlind = [];
  assert.equal(await main({root, env: {...cappedEnv, QUIZ_GENERATION_TOKEN_BUDGET: "80000"},
    date, log: quiet, fetchImpl: withinBudget.fetchImpl, blindRequests: budgetBlind}), 3);
  const firstSetBudget = [...withinBudget.calls.slice(0, 2), ...budgetBlind.slice(0, 2)].reduce((sum, call) => sum + call.estimated, 0);
  assert.equal(await main({root, env: {...cappedEnv, QUIZ_GENERATION_TOKEN_BUDGET: String(firstSetBudget)},
    date, log: m => cappedLogs.push(m), fetchImpl: capped.fetchImpl}), 1);
  assert.deepEqual(capped.calls.map(call => call.mode), ["generate", "solve"]);
  assert.ok(cappedLogs.some(m => m.includes('"token-budget":1')));
  assert.equal(read()[id].length, 1, "the budget stop retains only completed, re-solved sets");
  const savedCappedSet = fs.readFileSync(setPath, "utf8"), noSolver = fakeGroq([], 200);
  assert.equal(await main({root, env: {...cappedEnv, QUIZ_GENERATION_TOKEN_BUDGET: String(withinBudget.calls[0].estimated)},
    date, log: quiet, fetchImpl: noSolver.fetchImpl}), 0);
  assert.deepEqual(noSolver.calls.map(call => call.mode), ["generate"]);
  assert.equal(fs.readFileSync(setPath, "utf8"), savedCappedSet, "an unverified set cannot replace a verified set");
  const cappedModels = [];
  assert.equal(await main({root, env: cappedEnv, date, log: quiet, fetchImpl: async (_, request) => {
    cappedModels.push(requestBody(request).model);
    return tpd();
  }}), 0);
  assert.deepEqual(cappedModels, [primaryModel], "no fallback model runs when the primary reaches its daily quota");
  fs.writeFileSync(setPath, before);
  for (const capDuring of ["generate", "solve"]) {
    const primary = fakeGroq([], 200), fallback = fakeGroq([], 300);
    const calls = [], failoverLogs = [];
    const options = {root, env: {...rerunEnv, GROQ_FALLBACK_MODELS: fallbackModel}, date, log: m => failoverLogs.push(m),
      wait: async () => assert.fail("neither model should wait on a daily limit"),
      fetchImpl: async (url, request) => {
        const body = requestBody(request);
        const stage = body.messages[0].content.startsWith("Independently answer") ? "solve" : "generate";
        assert.equal(body.reasoning_effort, "low");
        assert.equal(body.include_reasoning, false);
        calls.push([body.model, stage]);
        if (body.model === primaryModel) {
          if (capDuring === "generate" || primary.calls.length === 3) return tpd();
          return primary.fetchImpl(url, request);
        }
        assert.equal(body.model, fallbackModel);
        if (capDuring === "solve" && fallback.calls.length === 2) return tpd();
        return fallback.fetchImpl(url, request);
      }};
    const expectedModels = capDuring === "generate" ? Array(3).fill(fallbackModel) : [primaryModel, fallbackModel];
    assert.equal(await main(options), expectedModels.length);
    assert.deepEqual(calls, capDuring === "generate" ? [
      [primaryModel, "generate"],
      ...expectedModels.flatMap(model => [[model, "generate"], [model, "solve"]]),
    ] : [
      [primaryModel, "generate"], [primaryModel, "solve"],
      [primaryModel, "generate"], [primaryModel, "solve"],
      [fallbackModel, "generate"], [fallbackModel, "solve"], [fallbackModel, "generate"],
    ]);
    const published = Array.from(read()[id]);
    assert.deepEqual(published.map(set => set.model), expectedModels);
    assert.ok(published.every(set => CaseQuiz.validateCaseSet(lesson, set)));
    assert.deepEqual(failoverLogs.filter(m => m.startsWith("Validated quiz case set ")),
      published.map(set => `Validated quiz case set ${set.set_id}; model=${set.model}`));
    assert.match(failoverLogs.join("\n"), /switching to openai\/gpt-oss-20b for generation and re-solve/);
    if (capDuring === "solve") assert.match(failoverLogs.join("\n"), /daily token limit for openai\/gpt-oss-20b; stopping quiz generation/);
  }
  console.log("Groq daily limit: switch both stages once, record pack provenance, and preserve completed packs if both models cap out: OK");
  const thirdModel = "qwen/qwen3.8-27b";
  const primaryWithHeaders = fakeGroq([], 480), third = fakeGroq([], 490);
  const generationHeadroom = () => primaryWithHeaders.calls[0].estimated + 500;
  const quotaCalls = [], quotaLogs = [];
  assert.equal(await main({root, env: rerunEnv, date, log: m => quotaLogs.push(m),
    wait: async () => assert.fail("known daily shortages and daily 429s should switch without waiting"),
    fetchImpl: async (url, request) => {
      const body = requestBody(request);
      quotaCalls.push(body.model);
      if (body.model === fallbackModel) return tpd();
      if (body.model === thirdModel) {
        assert.equal(body.reasoning_effort, "low");
        assert.equal(body.reasoning_format, "hidden");
        assert.equal("include_reasoning" in body, false);
        return third.fetchImpl(url, request);
      }
      assert.equal(body.model, primaryModel);
      const response = await primaryWithHeaders.fetchImpl(url, request);
      return {...response, headers: new Headers({
        "x-ratelimit-remaining-tokens": "8000", "x-ratelimit-reset-tokens": "1ms",
        "x-ratelimit-remaining-requests": primaryWithHeaders.calls.length === 2 ? "1" : "41",
        "x-ratelimit-reset-requests": "23h59m",
        "x-ratelimit-remaining-tokens-day": String([7000, generationHeadroom(), 1000][primaryWithHeaders.calls.length - 1]),
        "x-ratelimit-reset-tokens-day": "23h",
        "x-ratelimit-remaining-requests-minute": "5", "x-ratelimit-reset-requests-minute": "57s",
      })};
    },
  }), 3);
  assert.deepEqual(quotaCalls, [primaryModel, primaryModel, primaryModel, fallbackModel, thirdModel, thirdModel, thirdModel, thirdModel]);
  assert.deepEqual(primaryWithHeaders.calls.map(call => call.mode), ["generate", "solve", "generate"]);
  assert.ok(primaryWithHeaders.calls[2].estimated < generationHeadroom(), "daily balance covers the generation request alone");
  assert.deepEqual(Array.from(read()[id], set => set.model), [primaryModel, thirdModel, thirdModel]);
  assert.match(quotaLogs.join("\n"), /Groq blind re-solve skipped for openai\/gpt-oss-120b: known daily quota cannot cover the request/);
  const loggedQuota = quotaLogs.find(m => m.includes("rate limits:") && m.includes(primaryModel));
  assert.deepEqual(JSON.parse(loggedQuota.slice(loggedQuota.indexOf("{"))), {
    requestsDay: {remaining: 41, limit: null, reset: "23h59m"},
    tokensMinute: {remaining: 8000, limit: null, reset: "1ms"},
    tokensDay: {remaining: 7000, limit: null, reset: "23h"},
    requestsMinute: {remaining: 5, limit: null, reset: "57s"},
    retryAfterSeconds: null,
  });
  assert.ok(quotaLogs.some(m => m.includes("rate limits:") && m.includes("HTTP 429")));
  console.log("Groq quota: log day/minute headers, skip a model short on known daily tokens, and publish with the third model: OK");
  for (const model of [primaryModel, fallbackModel, thirdModel]) {
    const cleanRun = fakeGroq([], 500);
    const budgetLogs = [];
    const blindRequests = [];
    assert.equal(await main({root, env: {...rerunEnv, GROQ_MODEL: model}, date, fetchImpl: cleanRun.fetchImpl,
      log: m => budgetLogs.push(m), blindRequests}), 3);
    assert.ok(Array.from(read()[id]).every(set => set.model === model));
    const estimated = [...cleanRun.calls, ...blindRequests].reduce((total, call) => total + call.estimated, 0);
    assert.ok(budgetLogs.some(m => m.endsWith(`model=${model}; model total=${estimated}; running total=${estimated}`)));
    console.log(`Groq first-pass three-set estimate, ${model}: ${estimated} tokens across ${cleanRun.calls.length + blindRequests.length} calls`);
  }
  const oldIds = read()[id].map(s => s.set_id);
  const fresh = fakeGroq(["explanations"], 10);
  const explanationLogs = [];
  assert.equal(await main({root, env: rerunEnv, date, fetchImpl: fresh.fetchImpl, log: m => explanationLogs.push(m)}), 3,
    "forced regeneration replaces today's sets even when all three already validate");
  assert.deepEqual(fresh.calls.slice(0, 4).map(({mode, slots}) => [mode, ...slots]),
    [["generate", 1, 2, 3], ["solve", 1, 2, 3], ["repair", 1, 2, 3], ["solve", 1, 2, 3]]);
  assert.deepEqual(explanationLogs.filter(m => m.includes(": explanation;")).map(m => m.split("; evidence=")[0].replace(/; stem=.*; value=/, ": ")), [
    'Rejected case item 1: explanation: ["en"]',
    'Rejected case item 2: explanation: ["vi"]',
    'Rejected case item 3: explanation: ["vi"]',
  ]);
  assert.ok(read()[id].flatMap(s => s.items).every(q => q.quote !== ckdQuote),
    "contradictory explanations and unverified slots were replaced");
  console.log("Independent re-solve: rejects contradictory or unverified bilingual explanations and repairs their slots: OK");
  const newIds = read()[id].map(s => s.set_id);
  assert.ok(newIds.every(id => !oldIds.includes(id)));
  const store = read();
  store[nextId] = store[id].map((s, i) => ({...s, set_id: `next-${i}`}));
  store[nextId][0].items[0].options[0].vi = "Giảm tử vong do tim mạch";
  store[nextId][1].items[0].explanation_en = "The trial reduced cardiovascular mortality.";
  fs.writeFileSync(setPath, "window.EBM_QUIZ_SETS = " + JSON.stringify({sets: store}) + ";");
  const offline = async () => badModel();
  assert.equal(await main({root, env: rerunEnv, date: nextDate, fetchImpl: offline, log: quiet}), 0);
  assert.deepEqual(Array.from(read()[nextId], s => s.set_id), ["next-2"],
    "failed regeneration keeps the still-valid set and unpublishes the invalid ones");
  assert.equal(await main({root, env, date: nextDate, fetchImpl: offline, log: quiet}), 0);
  assert.deepEqual(Array.from(read()[id], s => s.set_id), Array.from(newIds), "regeneration does not rewrite prior lessons");
  console.log("Daily rebuild: forced replacement, valid fallback, and invalid set removal: OK");
  for (const [fault, expectedSlots] of [["completion", [1, 3]], ["partial", [1, 3]], ["ambiguous", [3]]]) {
    assert.match(excerpts[0], /40 mg once daily/);
    assert.match(caseQuote, /hazard ratio, 0\.70/);
    const source = fault === "completion" ? lesson : {...lesson, quiz_source_texts: {[pmid]:
      [...lesson.quiz_source_texts[pmid], fault === "partial" ? "Participants received atorvastatin 40 mg."
        : "Participants in the atorvastatin arm received 40 mg once daily."]}};
    publishLessons([source]);
    const mock = fakeGroq([fault], 50, source);
    const rejections = [];
    assert.equal(await main({root, env: rerunEnv, date, fetchImpl: mock.fetchImpl, log: m => rejections.push(m)}), 3);
    assert.deepEqual(mock.calls.slice(1, 3).map(({mode, slots}) => [mode, ...slots]), [
      ["solve", ...expectedSlots], ["repair", ...[1, 2, 3].filter(n => !expectedSlots.includes(n))],
    ], "only grounded items reach the solver; only failed slots reach repair");
    const items = read()[id][0].items;
    if (fault !== "ambiguous") assert.deepEqual(Array.from(items[0].quotes), [caseQuote, excerpts[0]]);
    else assert.equal(items[0].quote, caseQuote, "ambiguous item is replaced, not auto-completed");
    assert.ok(rejections.some(m => /Rejected case item 2: numbers;.*value=\["30"\]/.test(m)));
  }
  publishLessons([lesson]);
  {
    const mock = fakeGroq([], 88);
    const logs = [], blindRequests = [];
    assert.equal(await main({root, env: rerunEnv, date, fetchImpl: mock.fetchImpl, log: m => logs.push(m), blindRequests,
      blindReply: ({followUp}) => blindRequests.length <= 2 ?
        (followUp ? {retests: [["A"], ["B"], ["A"]], challenges: ["keep", "keep", "ambiguous"]} :
          {answers: [["A", "B"], ["A"], ["A"]]}) : undefined}), 3);
    assert.deepEqual(mock.calls[2].slots, [1, 2, 3]);
    assert.equal(logs.filter(m => /Rejected case item \d: blind-resolve/.test(m)).length, 1);
    assert.equal(logs.filter(m => /Rejected case item \d: blind-coaching-resolve/.test(m)).length, 2);
  }
  for (const fault of ["coaching-verdicts", "coaching-missing-verdicts"]) {
    const mock = fakeGroq([fault], 89);
    const logs = [];
    assert.equal(await main({root, env: rerunEnv, date, fetchImpl: mock.fetchImpl, log: m => logs.push(m)}), 3);
    assert.deepEqual(mock.calls[2].slots, [1, 2, 3]);
    assert.equal(logs.filter(m => /Rejected case item \d: coaching-resolve/.test(m)).length, 3);
  }
  for (const fault of ["multi-key", "answer-first", "primary-verdict", "log-explanation"]) {
    const mock = fakeGroq([fault], 90);
    const logs = [];
    assert.equal(await main({root, env: rerunEnv, date, fetchImpl: mock.fetchImpl, log: m => logs.push(m)}), 3);
    if (fault === "multi-key") {
      assert.deepEqual(mock.calls[2].slots, [1, 2, 3], "multiple, missing and malformed keys all require repair");
      assert.ok(logs.filter(m => /Rejected case item \d: resolve/.test(m)).length === 3);
    } else if (fault === "answer-first" || fault === "primary-verdict") {
      assert.deepEqual(mock.calls[1].slots, [1, 2, 3]);
      if (fault === "primary-verdict") {
        assert.deepEqual(mock.calls[2].slots, [1], "a missing primary finding verdict requires repair");
        assert.match(logs.find(m => m.startsWith("Rejected case item 1:")), /citation-order/);
      }
      assert.deepEqual(Array.from(read()[id][0].items[0].quotes), [caseQuote, excerpts[0]]);
    } else {
      const entry = logs.find(m => /Rejected case item 1: numbers/.test(m));
      const evidence = JSON.parse(entry.split("; evidence=")[1]);
      assert.equal(evidence.explanations.en, "The source reports fewer primary cardiovascular events. ".repeat(7) + "A final unsupported figure is 30%.");
      assert.ok(evidence.explanations.vi);
    }
  }
  console.log("Independent solver rejects non-singleton keys; numeric answer citations are reordered; full explanations are logged: OK");
  const countMock = fakeGroq(["count-completion"], 60);
  assert.equal(await main({root, env: rerunEnv, date, fetchImpl: countMock.fetchImpl, log: quiet}), 3);
  assert.deepEqual(countMock.calls[1].slots, [1, 2, 3], "a missing enrollment count doesn't require a repair");
  assert.deepEqual(Array.from(read()[id][0].items[0].quotes), [caseQuote, excerpts[1]]);
  for (const [fault, background] of [["effects-completion", excerpts[1]], ["claims-completion", excerpts[0]],
    ["option-dose-completion", excerpts[0]], ["explanation-dose-completion", excerpts[0]]]) {
    const mock = fakeGroq([fault], 70);
    assert.equal(await main({root, env: rerunEnv, date, fetchImpl: mock.fetchImpl, log: quiet}), 3);
    assert.deepEqual(mock.calls[1].slots, [1, 2, 3], "a grounding failure resolved by the second citation doesn't require a repair");
    assert.deepEqual(Array.from(read()[id][0].items[0].quotes), [caseQuote, background]);
  }
  console.log("Citation completion: qualifying population and enrollment count also complete after claims or effects failures: OK");
  console.log("Citation completion: STAREE population and regimen supported; partial matches ignored; absent 30% and true ambiguity rejected: OK");
  const nov29Lesson = {...lesson, id: "ebm-2026-11-29-p2-focused", date: "2026-11-29"};
  const nov29Root = path.join(root, "nov29");
  const nov29Data = path.join(nov29Root, "data");
  fs.mkdirSync(nov29Data, {recursive: true});
  fs.writeFileSync(path.join(nov29Data, "briefings.js"),
    "window.EBM_BRIEFINGS_DATA = " + JSON.stringify({briefings: [nov29Lesson]}) + ";");
  const nov29Run = fakeGroq([], 0, nov29Lesson);
  assert.equal(await main({root: nov29Root, env: {...pausedEnv, REGENERATE_QUIZ_SETS: "true"},
    date: "2026-11-29", fetchImpl: nov29Run.fetchImpl, log: quiet}), 3,
  "a November 28 pause must not block November 29, including forced regeneration");
  assert.equal(nov29Run.calls.filter(call => call.mode === "generate").length, 3);
  const browser = {window: {}};
  vm.runInNewContext(fs.readFileSync(require.resolve("../data/briefings.js"), "utf8"), browser);
  const dec03 = browser.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-12-03-p8-focused");
  const dec03Pmid = dec03.primary_source.pmid;
  const dec03Quotes = dec03.quiz_source_texts[dec03Pmid];
  assert.equal(dec03Pmid, "42669065");
  assert.equal(dec03Quotes.length, 3);
  const pair = (en, vi) => ({en, vi});
  const dec03Case = {type: "case", pmid: dec03Pmid, answer: "A",
    stem_en: "A patient with ATTR-CM is considering gene-silencing therapy. What relative risk did the analysis report for the primary end point overall?",
    stem_vi: "Một bệnh nhân ATTR-CM đang cân nhắc liệu pháp làm im lặng gen. Phân tích báo cáo nguy cơ tương đối nào cho tiêu chí chính trong toàn bộ quần thể?",
    options: [pair("RR 0.81", "RR 0,81"), pair("RR 0.75", "RR 0,75"), pair("RR 1.05", "RR 1,05"), pair("RR 1.15", "RR 1,15")],
    explanation_en: "The analysis reported a relative risk of 0.81 for the primary end point overall.",
    explanation_vi: "Phân tích báo cáo nguy cơ tương đối là 0,81 cho tiêu chí chính trong toàn bộ quần thể.",
  };
  const ambiguousDec03Case = {...dec03Case, options: [pair("0.69", "0,69"), ...dec03Case.options.slice(1)],
    explanation_en: "The reported value was 0.69.", explanation_vi: "Giá trị báo cáo là 0,69."};
  const unmatchedDec03Case = {...ambiguousDec03Case, options: [pair("0.91", "0,91"), ...dec03Case.options.slice(1)],
    explanation_en: "The reported value was 0.91.", explanation_vi: "Giá trị báo cáo là 0,91."};
  const invalidDec03Case = {...dec03Case, explanation_en: "The analysis reported a relative risk of 0.81 for all-cause mortality."};
  const endpointQuote = "Hospital admission was the primary end point for patients with ATTR-CM.";
  const endpointLesson = {...dec03, quiz_source_texts: {[dec03Pmid]: [dec03Quotes[0], endpointQuote, dec03Quotes[2]]}};
  const endpointCase = {...dec03Case,
    stem_en: "A patient with ATTR-CM asks about the trial. What event was counted as the primary end point in the trial?",
    stem_vi: "Một bệnh nhân ATTR-CM hỏi về thử nghiệm. Biến cố nào được tính là tiêu chí chính trong thử nghiệm?",
    options: [pair("Hospital admission", "Nhập viện"), pair("A clinic visit", "Khám ngoại trú"),
      pair("A lab test", "Xét nghiệm"), pair("A telephone call", "Cuộc gọi điện thoại")],
    explanation_en: "Hospital admission was the primary end point.",
    explanation_vi: "Nhập viện là tiêu chí chính.",
  };
  endpointCase.coaching = coaching(endpointCase);
  endpointCase.coaching.retest.prompt = pair("Which event would count toward the trial’s primary end point?",
    "Biến cố nào sẽ được tính vào tiêu chí chính của thử nghiệm?");
  endpointCase.coaching.retest.explanation = pair(endpointCase.explanation_en, endpointCase.explanation_vi);
  assert.equal(CaseQuiz.rejectReason({...dec03Case, quote: dec03Quotes[1]}, {...CaseQuiz.grounding(dec03), excerpts: [dec03Quotes[1]]}), "");
  for (const [question, expectsSolve, expectedReason, source = dec03] of [
    [dec03Case, true],
    [{...dec03Case, excerpt: 99, quote: "This is not a source excerpt."}, true],
    [ambiguousDec03Case, false, "quote"],
    [unmatchedDec03Case, false, "quote"],
    [invalidDec03Case, false, "claims"],
    [{}, false, "quote"],
    [endpointCase, true, "", endpointLesson],
  ]) {
    publishLessons([source]);
    const calls = [], rejections = [];
    let time = 0;
    assert.equal(await main({root, env, date: dec03.date, now: () => time, budgetMs: 1000, log: m => rejections.push(m),
      fetchImpl: async (_, request) => {
        const [system, user] = requestBody(request).messages.map(m => m.content);
        if (system.startsWith("Independently answer")) {
          calls.push("solve");
          assert.match(user, /^Cited excerpt: \[2\]$/m);
          assert.ok(user.includes(source.quiz_source_texts[dec03Pmid][1]));
          return reply({answers: [["A"]], explanations: [{en: true, vi: true}]});
        }
        if (user.includes("REPAIR SLOTS:")) {
          const slots = JSON.parse(user.match(/^REPAIR SLOTS: (.*)$/m)[1]);
          calls.push(slots.map(({slot}) => slot));
          time = 1001;
          return reply({questions: []});
        }
        calls.push("generate");
        return reply(question === dec03Case ? question : {questions: [question]});
      }}), 0, "an incomplete set is never published");
    const slots = source === endpointLesson ? [1, 2, 3, 4] : [1, 2, 3];
    assert.deepEqual(calls, expectsSolve ? ["generate", "solve", slots.slice(1)] : ["generate", slots]);
    if (expectedReason) assert.ok(rejections.some(m => m.startsWith(`Rejected case item 1: ${expectedReason};`)));
  }
  console.log("December 3 citation fill: unique RR or endpoint reaches re-solve; repeated or absent figures, unsupported mortality and blank items still need repair: OK");
  publishLessons([dec03]);
  const shapeLogs = [], shapeCalls = [];
  const hiddenStem = "This malformed item content must not be logged.";
  const hiddenKey = "arbitrary-model-key-must-not-be-logged";
  const wrongShape = Array.from({length: 35}, () => ({type: "case", [hiddenKey]: hiddenStem}));
  let shapeTime = 0;
  assert.equal(await main({root, env, date: dec03.date, now: () => shapeTime, budgetMs: 1, log: m => shapeLogs.push(m),
    fetchImpl: async (_, request) => {
      const [system, user] = requestBody(request).messages.map(m => m.content);
      if (system.startsWith("Independently answer")) {
        shapeCalls.push("solve");
        return reply({answers: [["B"]], explanations: [{en: false, vi: false}]});
      }
      shapeCalls.push(user.includes("REPAIR SLOTS:") ? "repair" : "draft");
      if (shapeCalls.length === 1) return reply(wrongShape, "stop");
      if (shapeCalls.length === 2) return reply({questions: [
        {...dec03Case, excerpt: 2}, {type: "case", stem_en: hiddenStem}, {},
      ]}, "stop");
      shapeTime++;
      return reply({items: [hiddenStem]}, "stop");
    }}), 0);
  assert.deepEqual(shapeCalls, ["draft", "repair", "solve", "draft"],
    "a locally valid but independently rejected case does not justify a second repair");
  const shapePrefix = "Groq case response shape: ";
  const shapes = shapeLogs.filter(m => m.startsWith(shapePrefix)).map(m => JSON.parse(m.slice(shapePrefix.length)));
  assert.deepEqual(shapes, [
    {type: "array", keys: [], length: 35, items: Array.from({length: 3}, () => ({type: "object", keys: ["type", "<other>"]})), finish_reason: "stop"},
    {type: "object", keys: ["questions"], length: 3, items: [
      {type: "object", keys: [...Object.keys(dec03Case), "excerpt", "<other>"]},
      {type: "object", keys: ["type", "stem_en"]}, {type: "object", keys: []},
    ], finish_reason: "stop"},
    {type: "object", keys: ["items"], length: 1, items: [{type: "string", keys: []}], finish_reason: "stop"},
  ]);
  assert.ok(shapeLogs.every(m => !m.includes(hiddenStem) && !m.includes(hiddenKey)));
  console.log("December 3 malformed reply: 35-item array logged without content; a fruitless first repair starts a fresh draft: OK");
  const dec05Published = browser.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-12-05-p10-focused");
  const dec05Blanks = [["140", ["130", "145", "150"]], ["133.2", ["131.2", "135.2", "137.2"]], ["3.8", ["3.4", "4.2", "4.6"]]];
  const dec05 = {...dec05Published, quiz_items: dec05Published.quiz_items.map((row, i) => withTheoryBlank(row, ...dec05Blanks[i]))};
  const dec05Cases = require("./fixtures/dec05_reported_distractors.json");
  const dec05Ground = CaseQuiz.grounding(dec05);
  const cited = kase => ({...kase, quote: dec05Ground.excerpts[kase.excerpt - 1]});
  for (const kase of dec05Cases) assert.equal(CaseQuiz.rejectReason(cited(kase), dec05Ground), "ambiguous");
  for (const solverAccepts of [true, false]) {
    publishLessons([dec05]);
    const calls = [], logs = [];
    let time = 0;
    assert.equal(await main({root, env: {...env, REGENERATE_QUIZ_SETS: "true"}, date: dec05.date, now: () => time,
      budgetMs: 1, log: m => logs.push(m), fetchImpl: async (_, request) => {
        const [system, user] = requestBody(request).messages.map(m => m.content);
        if (!system.startsWith("Independently answer")) {
          calls.push("draft");
          assert.match(system, /Do not offer its CI bounds 0\.86 or 1\.06 as distractors/);
          assert.match(system, /distinguish assigned targets from achieved measurements/);
          return reply({questions: dec05Cases});
        }
        calls.push("solve");
        assert.equal([...user.matchAll(/^Q\d+: /gm)].length, 3);
        assert.doesNotMatch(user.split("QUESTIONS:\n")[1], /[B-D]\. EN: (?:<140|133\.2|0\.86|1\.06)\b/);
        assert.match(user, /EN: 116\.6 mm Hg \| VI: 116,6 mm Hg/);
        time++;
        return reply({answers: solverAccepts ? [["A"], ["A"], ["A"]] : [["A"], ["A"], ["A", "B"]],
          explanations: dec05Cases.map(() => ({en: true, vi: true}))});
      }}), solverAccepts ? 1 : 0);
    assert.deepEqual(calls, ["draft", "solve"], "local replacements still require one independent re-solve");
    assert.equal(logs.filter(m => m.startsWith("Replaced reported-number distractors")).length, 3);
    if (!solverAccepts) assert.match(logs.join("\n"), /case item 3: resolve/);
  }
  const [target, mean, ratio] = dec05Cases;
  async function replayTwoCitations(question, originalReason, reportedFigure) {
    const original = {...question, quotes: question.excerpt.map(n => dec05Ground.excerpts[n - 1])};
    assert.equal(CaseQuiz.rejectReason(original, dec05Ground), originalReason);
    const calls = [];
    let time = 0;
    assert.equal(await main({root, env: {...env, REGENERATE_QUIZ_SETS: "true"}, date: dec05.date, now: () => time,
      budgetMs: 1, log: quiet, fetchImpl: async (_, request) => {
        const [system, user] = requestBody(request).messages.map(m => m.content);
        if (!system.startsWith("Independently answer")) {
          calls.push(user.includes("REPAIR SLOTS:") ? "repair" : "draft");
          return reply({questions: [question, target, ratio]});
        }
        calls.push(user);
        time++;
        return reply({answers: [["A"], ["A"], ["A"]],
          explanations: dec05Cases.map(() => ({en: true, vi: true, primary: true}))});
      }}), 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[0], "draft");
    const [exam] = calls[1].split("QUESTIONS:\n")[1].split("\n\nQ2: ");
    assert.match(exam, /^Cited excerpt: \[2\], \[1\]$/m);
    assert.ok(!exam.includes("B. EN: " + reportedFigure));
    assert.match(exam, /B\. EN: 116\.6 mm Hg \| VI: 116,6 mm Hg/);
  }
  await replayTwoCitations({...mean, excerpt: [2, 1],
    options: [mean.options[0], {en: "120.0 mm Hg", vi: "120,0 mm Hg"}, ...mean.options.slice(2)]}, "", "120.0 mm Hg");
  const reversedMean = {...mean, excerpt: [1, 2]};
  assert.equal(CaseQuiz.rejectReason({...reversedMean, quotes: dec05Ground.excerpts.slice(0, 2),
    options: [mean.options[0], {en: "116.6 mm Hg", vi: "116,6 mm Hg"}, ...mean.options.slice(2)]}, dec05Ground),
  "citation-order", "ambiguity masks the reversed citations until the options are repaired");
  await replayTwoCitations(reversedMean, "ambiguous", "133.2 mm Hg");
  const unsafe = [
    {...mean, options: [mean.options[0], {en: "The standard arm's mean was 133.2 mm Hg", vi: "Trung bình của nhóm chuẩn là 133,2 mm Hg"}, ...mean.options.slice(2)]},
    {...target, options: [target.options[0], target.options[1], {...target.options[2], vi: "<145 mm Hg"}, target.options[3]]},
    {...ratio, explanation_en: ratio.explanation_en + " The difference was not statistically significant.",
      explanation_vi: ratio.explanation_vi + " Khác biệt không có ý nghĩa thống kê."},
  ];
  assert.deepEqual(unsafe.map(kase => CaseQuiz.rejectReason(cited(kase), dec05Ground)), ["ambiguous", "ambiguous", "claims"]);
  let unsafeTime = 0;
  const unsafeLogs = [];
  assert.equal(await main({root, env: {...env, REGENERATE_QUIZ_SETS: "true"}, date: dec05.date, now: () => unsafeTime,
    budgetMs: 1, log: m => unsafeLogs.push(m), fetchImpl: async (_, request) => {
      assert.doesNotMatch(requestBody(request).messages[0].content, /^Independently answer/);
      unsafeTime++;
      return reply({questions: unsafe});
    }}), 0);
  assert.equal(unsafeLogs.filter(m => /Rejected case item \d: (?:ambiguous|claims)/.test(m)).length, 3);
  console.log("December 5 distractor replay: comparator targets, comparator means and CI bounds replaced locally; complex, mismatched and unsupported claims still rejected: OK");
  const guideline = browser.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-11-26-p1-focused");
  const source_url = guideline.primary_source.source_url;
  const sourceText = guideline.quiz_source_texts[source_url];
  const guidelineRoot = path.join(root, "guideline");
  const guidelineData = path.join(guidelineRoot, "data");
  fs.mkdirSync(guidelineData, {recursive: true});
  fs.writeFileSync(path.join(guidelineData, "briefings.js"),
    "window.EBM_BRIEFINGS_DATA = " + JSON.stringify({briefings: [guideline]}) + ";");
  const guidelineSetPath = path.join(guidelineData, "quiz_sets.js");
  const options = (en, vi) => [{en, vi},
    {en: "Use a fixed goal regardless of individual preferences", vi: "Dùng đích cố định bất kể lựa chọn của từng người"},
    {en: "Base the goal only on the family’s preference", vi: "Chỉ dựa vào lựa chọn của gia đình để đặt mục tiêu"},
    {en: "Treat the goal as a diagnostic threshold", vi: "Xem mục tiêu điều trị là ngưỡng chẩn đoán"}];
  const vignette = [
    ["At a primary care appointment", "Tại buổi khám ban đầu"],
    ["During a routine follow-up", "Trong lần tái khám thường quy"],
    ["At a visit to review treatment preferences", "Tại buổi khám để xem xét lựa chọn điều trị"]
  ];
  const casesFor = ([en, vi]) => [
    {excerpt: 1, stem_en: `${en}, an adult with hypertension asks how to choose a systolic goal. What should the clinician discuss?`,
      stem_vi: `${vi}, một người lớn bị tăng huyết áp hỏi cách chọn đích huyết áp tâm thu. Bác sĩ nên thảo luận điều gì?`,
      options: options("A systolic goal below 130 mmHg, accounting for individual preferences",
        "Đích huyết áp tâm thu dưới 130 mmHg, có xét lựa chọn của từng người"),
      explanation_en: "The guideline recommends a systolic goal below 130 mmHg, depending on patient characteristics and preferences.",
      explanation_vi: "Hướng dẫn khuyến cáo đích huyết áp tâm thu dưới 130 mmHg, tùy đặc điểm và lựa chọn của từng người."},
    {excerpt: 2, stem_en: `${en}, a middle-aged adult with hypertension asks about a diastolic treatment goal. What should the clinician discuss?`,
      stem_vi: `${vi}, một người trung niên bị tăng huyết áp hỏi về đích điều trị tâm trương. Bác sĩ nên thảo luận điều gì?`,
      options: options("A diastolic goal below 90 mmHg, accounting for individual preferences",
        "Đích huyết áp tâm trương dưới 90 mmHg, có xét lựa chọn của từng người"),
      explanation_en: "Excerpt 2: The guideline suggests a diastolic goal below 90 mmHg for people with hypertension aged 30 or older, depending on patient characteristics and preferences.",
      explanation_vi: "Đoạn 2: Hướng dẫn gợi ý đích tâm trương dưới 90 mmHg với người tăng huyết áp từ 30 tuổi trở lên, tùy đặc điểm và lựa chọn của từng người."},
    {excerpt: 3, stem_en: `${en}, a patient with hypertension asks whether to choose the lower diastolic target. What should the clinician say about the evidence?`,
      stem_vi: `${vi}, người bị tăng huyết áp hỏi có nên chọn đích tâm trương thấp hơn hay không. Bác sĩ nên giải thích gì về bằng chứng?`,
      options: [{en: "Evidence is insufficient to favor or oppose the lower goal", vi: "Chưa đủ bằng chứng để ủng hộ hay phản đối đích thấp hơn"},
        {en: "Evidence favors the lower goal for everyone", vi: "Bằng chứng ủng hộ đích thấp hơn cho mọi người"},
        {en: "Evidence rules out the lower goal", vi: "Bằng chứng loại trừ đích thấp hơn"},
        {en: "Evidence proves the goals are equivalent", vi: "Bằng chứng chứng minh hai đích tương đương"}],
      explanation_en: "There is insufficient evidence to recommend for or against the lower diastolic goal.",
      explanation_vi: "Chưa đủ bằng chứng để khuyến cáo thuận hay chống đích huyết áp tâm trương thấp hơn."}
  ].map(item => ({type: "case", source_url, answer: "A", ...item}));
  const guidelineArgs = {root: guidelineRoot, env, date: guideline.date, log: quiet};
  let guidelineRound = 0, verifiedRounds = 0;
  assert.equal(await main({...guidelineArgs, fetchImpl: async (_, request) => {
    const [system, user] = requestBody(request).messages.map(m => m.content);
    if (system.startsWith("Independently answer")) {
      verifiedRounds++;
      assert.match(system, /supported as written in BOTH languages/);
      assert.match(user, /EN: \[2\]: The guideline suggests a diastolic goal below 90 mmHg/);
      assert.match(user, /VI: \[2\]: Hướng dẫn gợi ý đích tâm trương/);
      for (const quote of sourceText) assert.ok(user.includes(quote));
      return reply({answers: [["A"], ["A"], ["A"]],
        explanations: Array.from({length: 3}, () => ({en: true, vi: true, primary: true}))});
    }
    assert.ok(system.includes(`source_url ("${source_url}")`));
    assert.match(system, /chưa đủ bằng chứng để ưu tiên hay phản đối/);
    assert.match(system, /keep reference numbers in the excerpt field only/i);
    assert.match(user, /THEORY BLANKS.*"answer":"130"/);
    assert.doesNotMatch(system, /pmid \("/);
    assert.ok(user.includes(`VA/DoD v5.0, 2026 (${source_url})`));
    const questions = casesFor(vignette[guidelineRound]);
    const enLabel = ["Excerpt 2", "excerpt no. 2", "Excerpt #2"][guidelineRound++];
    questions[1].explanation_en = questions[1].explanation_en.replace("Excerpt 2", enLabel);
    questions[1].explanation_vi = questions[1].explanation_vi.replace("Đoạn 2", "Đoạn số 2");
    return reply({questions});
  }}), 3);
  assert.equal(verifiedRounds, 3);
  const published = fs.readFileSync(guidelineSetPath, "utf8");
  vm.runInNewContext(published, browser);
  const guidelineSets = browser.window.EBM_QUIZ_SETS.sets[guideline.id];
  assert.equal(guidelineSets.length, 3);
  for (const set of guidelineSets) {
    assert.ok(set.items.every(item => item.source_url === source_url && !Object.hasOwn(item, "pmid")));
    assert.ok(CaseQuiz.validateCaseSet(guideline, set));
    const lessonWithCases = {...guideline, generated_quiz: set};
    const compact = ClinicalQuiz.sourceCourse(lessonWithCases);
    assert.equal(compact.items.length, 6);
    assert.equal(compact.items.filter(item => item.type === "theory").length, 3);
    assert.equal(compact.items.filter(item => item.type === "case").length, 3);
    for (const lang of ["vi", "en"]) {
      const shown = CaseQuiz.courseQuestion(compact, {index: 1}, lang);
      const direct = ClinicalQuiz.reviewQuestion(lessonWithCases, 0, 3, lang);
      for (const question of [shown, direct]) {
        assert.equal(question.case_type, "case");
        assert.equal(question.source_url, source_url);
        assert.ok(question.question.includes(`VA/DoD v5.0, 2026 (${source_url})`));
        assert.doesNotMatch(question.explanation, /PMID/);
        assert.ok(question.explanation.includes(sourceText[0]));
      }
    }
  }
  const invalid = casesFor(vignette[0]);
  invalid[0].source_url = "https://example.org/uncited.pdf";
  invalid[1].options[0].en = "A diastolic goal below 75 mmHg";
  invalid[2].pmid = guideline.secondary_source.pmid;
  const rejectedGuideline = [];
  assert.equal(await main({...guidelineArgs, env: {...env, REGENERATE_QUIZ_SETS: "true"},
    log: msg => rejectedGuideline.push(msg), fetchImpl: async (_, request) => {
      assert.doesNotMatch(requestBody(request).messages[0].content, /^Independently answer/);
      return reply({questions: invalid});
    }}), 0);
  assert.match(rejectedGuideline.join("\n"), /Rejected case item 1: source_url/);
  assert.match(rejectedGuideline.join("\n"), /Rejected case item 2: numbers/);
  assert.match(rejectedGuideline.join("\n"), /Rejected case item 3: source_url/);
  assert.equal(fs.readFileSync(guidelineSetPath, "utf8"), published);
  const dec06 = browser.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-12-06-p1-focused");
  const withdrawn = require("./fixtures/dec06_withdrawn_quiz_set.json");
  const guidelineGround = CaseQuiz.grounding(dec06);
  assert.deepEqual(withdrawn.items.map(item => CaseQuiz.rejectReason(item, guidelineGround)),
    ["guideline-qualifier", "guideline-qualifier", "guideline-uncertainty"]);
  assert.equal(CaseQuiz.validateCaseSet(dec06, withdrawn), null);
  const replay = casesFor(vignette[0]);
  const toStored = ({excerpt, ...item}) => ({...item, quote: sourceText[excerpt - 1]});
  const bareTheory = {...replay[0], options: withdrawn.items[0].options};
  assert.equal(CaseQuiz.rejectReason(toStored(bareTheory), guidelineGround), "");
  const mistranslated = toStored({...replay[1], explanation_vi: replay[1].explanation_vi
    .replace("Đoạn 2: ", "").replace("tâm trương", "tâm thu")});
  assert.equal(CaseQuiz.rejectReason(mistranslated, guidelineGround), "guideline-translation");
  let replayTime = 0;
  const replayLogs = [];
  assert.equal(await main({...guidelineArgs, env: {...env, REGENERATE_QUIZ_SETS: "true"},
    now: () => replayTime, budgetMs: 1, log: msg => replayLogs.push(msg), fetchImpl: async (_, request) => {
      const system = requestBody(request).messages[0].content;
      assert.doesNotMatch(system, /^Independently answer/);
      replayTime++;
      return reply({questions: [bareTheory, {...replay[1], explanation_vi: replay[1].explanation_vi.replace("Đoạn 2", "Đoạn số 7")},
        {...replay[2], excerpt: 7}]});
    }}), 0);
  assert.match(replayLogs.join("\n"), /case item 1: duplicate/);
  assert.match(replayLogs.join("\n"), /case item 2: numbers/);
  assert.match(replayLogs.join("\n"), /case item 3: quote/);
  console.log("December 6 replay: rejects missing qualifiers, incorrect uncertainty and BP translations, theory duplication, and invalid citation labels: OK");
  const dec08 = browser.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-12-08-p3-focused");
  const dec08Set = require("./fixtures/dec08_withdrawn_quiz_set.json");
  publishLessons([dec08]);
  let dec08Time = 0;
  const dec08Logs = [];
  assert.equal(await main({root, date: dec08.date, env, now: () => dec08Time, budgetMs: 1,
    log: msg => dec08Logs.push(msg), fetchImpl: async (_, request) => {
      const [system, user] = requestBody(request).messages.map(m => m.content);
      assert.doesNotMatch(system, /^Independently answer/);
      assert.match(system, /keep the same diagnoses, indications, qualifiers and decision state/);
      assert.match(user, /THEORY BLANKS[^\n]+\{"excerpt":2,"answer":"0\.72"\}/);
      dec08Time++;
      return reply({questions: dec08Set.items.map(({quote, ...item}) => ({...item, excerpt: 2}))});
    }}), 0);
  assert.match(dec08Logs.join("\n"), /case item 1: duplicate/);
  assert.match(dec08Logs.join("\n"), /case item 2: rr-translation/);
  assert.match(dec08Logs.join("\n"), /case item 3: stem-parity/);
  assert.equal(read()[dec08.id], undefined);
  const dec09 = browser.window.EBM_BRIEFINGS_DATA.briefings.find(b => b.id === "ebm-2026-12-09-p4-focused");
  const dec09Ground = CaseQuiz.grounding(dec09);
  const endpointReplay = {
    type: "case", pmid: afPmid, excerpt: 2, answer: "A",
    stem_en: "A patient with atrial fibrillation has just undergone PCI. Which regimen was among those in the early landmark finding?",
    stem_vi: "Một bệnh nhân rung nhĩ vừa được PCI. Phác đồ nào nằm trong nhóm được báo cáo ở phân tích mốc giai đoạn sớm?",
    options: [{en: "DOAC plus a P2Y12 inhibitor", vi: "DOAC cộng với một chất ức chế P2Y12"},
      {en: "VKA plus DAPT", vi: "VKA cộng DAPT"}, {en: "DOAC plus DAPT", vi: "DOAC cộng DAPT"},
      {en: "Aspirin alone", vi: "Chỉ dùng aspirin"}],
    explanation_en: "The 14‑day landmark analysis showed an increased risk of myocardial infarction and definite/probable stent thrombosis in patients receiving DOAC + P2Y12 inhibitor (or VKA + SAPT) in the early phase after PCI.",
    explanation_vi: "Phân tích 14 ngày cho thấy nguy cơ nhồi máu cơ tim và thẩm thấu/stent thrombosis xác định hoặc khả năng tăng ở bệnh nhân dùng DOAC + P2Y12 inhibitor (hoặc VKA + SAPT) trong giai đoạn đầu sau PCI.",
  };
  const storedReplay = {...endpointReplay, quote: dec09Ground.excerpts[1]};
  assert.equal(CaseQuiz.rejectReason(storedReplay, dec09Ground), "endpoint");
  const correctedReplay = {...storedReplay,
    explanation_vi: "Phân tích mốc 14 ngày ghi nhận tăng nguy cơ nhồi máu cơ tim và huyết khối stent xác định hoặc có khả năng ở nhóm dùng DOAC cộng thuốc ức chế P2Y12 hoặc VKA cộng SAPT trong giai đoạn sớm sau PCI.",
  };
  assert.equal(CaseQuiz.rejectReason(correctedReplay, dec09Ground), "");
  assert.equal(CaseQuiz.rejectReason({...correctedReplay, options: [...correctedReplay.options.slice(0, 3),
    {en: "Unchanged risk of definite/probable stent thrombosis", vi: "Nguy cơ huyết khối stent không thay đổi"}]}, dec09Ground), "endpoint");
  publishLessons([dec09]);
  let endpointCalls = 0, endpointTime = 0;
  const endpointLogs = [];
  assert.equal(await main({root, date: dec09.date, env, now: () => endpointTime, budgetMs: 1,
    log: msg => endpointLogs.push(msg), fetchImpl: async (_, request) => {
      const [system, user] = requestBody(request).messages.map(m => m.content);
      assert.match(system, /For \[2\], use “definite\/probable stent thrombosis” = “huyết khối stent xác định hoặc có khả năng”/);
      assert.match(system, /including distractors and coaching/);
      assert.match(system, /keep all named regimens together; do not infer no increase or safety for arms not named/);
      assert.match(system, /An excerpt that only lists arm sizes gives context, not a clinical outcome/);
      if (++endpointCalls === 1) return reply({questions: [endpointReplay]});
      assert.match(user, /REPAIR SLOTS:.*"reason":"endpoint"/);
      endpointTime++;
      return reply(endpointReplay);
    }}), 0);
  assert.equal(endpointCalls, 2);
  assert.equal(endpointLogs.filter(m => m.startsWith("Rejected case item 1: endpoint;")).length, 2);
  assert.ok(endpointLogs.some(m => m.includes("endpoint; malformed reply shape")));
  assert.equal(read()[dec09.id], undefined);
  for (const primary_source of [
    {...guideline.primary_source, kind: "expert_consensus"},
    {...guideline.primary_source, source_url: source_url.replace("https:", "http:")},
    {...guideline.primary_source, pmid: guideline.secondary_source.pmid}
  ]) assert.equal(CaseQuiz.grounding({...guideline, primary_source}).excerpts.length, 0);
  console.log("VA/DoD mock: published three six-question sets, rendered URL citations in VI/EN, rejected ungrounded cases: OK");
  console.log("Case-only generation: three cases per set, selective repairs, independent re-solve, no-key theory fallback: OK");
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(root, {recursive: true, force: true}));
