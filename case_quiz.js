/* Checks Groq-written quiz sets against the lesson's verbatim excerpts. Shared by the browser and generate_quiz_sets.js. */
const CaseQuiz = (() => {
  const KEYS = ['A', 'B', 'C', 'D'];
  const LIMITS = {items: 8, quote: [20, 700], stem: [20, 900], caseStem: 60, option: [1, 300], explanation: [20, 900]};
  const MAX_CASE_EXCERPTS = 2;
  const AI_NOTE = {
    vi: 'Câu hỏi do AI (Groq) soạn từ trích đoạn nguồn, chưa được bác sĩ duyệt.',
    en: 'Written by AI (Groq) from the source excerpt; not physician-reviewed.'
  };
  const squash = s => String(s).replace(/\s+/g, ' ').trim();
  const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const DURATION_WORDS = new RegExp(`(?<![\\w-])(${NUMBER_WORDS.join('|')})(?=[ \\-–‑]+(?:years?|months?|weeks?|days?|hours?|minutes?|seconds?)\\b)`, 'gi');
  const numbers = s => (String(s).replace(DURATION_WORDS, word => NUMBER_WORDS.indexOf(word.toLowerCase()))
    .replace(/\b(\d{1,3})(?:[ \u00a0\u202f]\d{3})+(?!\d)/g, m => m.replace(/\s/g, ''))
    .match(/\d+(?:[.,]\d+)*/g) || []).map(n => n.replace(/,/g, '.')).map(n =>
    /^[1-9]\d{0,2}(?:\.\d{3})+$/.test(n) ? n.replace(/\./g, '') : n.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''));
  const DOSE = /\d+(?:[.,]\d+)?\s?(?:mg|mcg|µg|μg|g|ml|mmol|iu|ui|units?|đơn vị)(?![\p{L}\p{N}])(?:\s*\/\s*(?:kg|m2|m²|min|phút|h|hr|giờ|day|ngày|d)(?![\p{L}\p{N}]))*(?:\s+(?:(?:once|twice)\s+daily|\d+\s+times?\s+(?:daily|per\s+day)|daily|per\s+day)(?![\p{L}\p{N}]))?/giu;
  const EN_DAILY = /\s+(?:once\s+daily|daily|per\s+day)$/i;
  // Lab concentrations and eGFR in a vignette are not doses (mmol/L, mg/dL, mL/min); rates such as mg/min still are.
  const LAB = /\d+(?:[.,]\d+)?\s*(?:(?:mg|g|mmol|µmol|μmol|mcg|µg|μg|ng|pg|mEq)\s*\/\s*d?l|ml\s*\/\s*min(?:\s*\/\s*1[.,]73\s*m(?:2|²))?)(?![\p{L}])/giu;
  const LAB_OR_DOSE = new RegExp(`(${LAB.source})|${DOSE.source}`, 'giu');
  // The app shuffles options, so explanations must not name them by letter.
  const LETTERS = [/(?:[Oo]ptions?|[Cc]hoices?|[Aa]nswers?|[Đđ]áp án|[Pp]hương án|[Ll]ựa chọn|[Cc]họn)\s*\(?[A-D]\)?(?![\p{L}\p{N}])/u,
    /(?:^|[^\p{L}\p{N}])[A-D](?:\s*(?:,|and|và|or|hoặc)\s*[A-D])*\s+(?:(?:is|are|là)\s+)?(?:correct|incorrect|wrong|right|đúng|sai)(?![\p{L}])/u];
  const UNIT_ALIASES = {'phút': 'min', 'giờ': 'h', hr: 'h', 'ngày': 'day', d: 'day', 'm²': 'm2', 'μg': 'mcg', 'µg': 'mcg', ui: 'iu',
    unit: 'units', 'đơn vị': 'units'};
  const doseKey = d => squash(d).toLowerCase().replace(EN_DAILY, '/day').replace(/,/g, '.').replace(/\s*\/\s*/g, '/').replace(/(\d)\s+/, '$1')
    .replace(/[\p{L}²]+(?: vị)?/gu, u => UNIT_ALIASES[u] || u);
  // "A and C give…" names options; "stages B and C" or "class A or B" names a clinical grade.
  const LETTER_LIST = /(?:^|[^\p{L}\p{N}])((?:[Ss]tages?|[Cc]lass(?:es)?|[Tt]ypes?|[Gg]rades?|[Gg]iai đoạn|[Nn]hóm|[Pp]hân độ|[Ll]oại|[Mm]ức)\s+)?[A-D](?:\s*(?:,|and|và|or|hoặc)\s*[A-D])+(?![\p{L}\p{N}])/gu;
  const namesOptions = e => LETTERS.some(r => r.test(e)) || [...String(e).matchAll(LETTER_LIST)].some(m => !m[1]);
  const doses = s => String(s).replace(LAB, ' ').match(DOSE) || [];
  const quotedDoseKeys = excerpts => new Set(excerpts.flatMap(q => doses(squash(q))
    .flatMap(d => [doseKey(d), doseKey(d.replace(EN_DAILY, ''))])));
  const text = (v, [min, max]) => typeof v === 'string' && squash(v).length >= min && v.length <= max;
  const claimWords = s => s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  function claimText(s) {
    const original = claimWords(s.normalize('NFC'));
    const en = original.toLowerCase().replace(/\bnon fatal\b/g, 'nonfatal');
    const vi = claimWords(en.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd'));
    return {en, vi, original};
  }
  const wholeWords = (terms, flags) => new RegExp('(?:^| )(' + terms + ')(?= |$)', flags);
  const CARDIAC_DEATH = ['cardiac (?:mortality|deaths?)|deaths? (?:from|due to) cardiac causes?', 'tu vong (?:do )?tim(?! mach\\b)'];
  const CARDIOVASCULAR_DEATH = ['(?:cardiovascular|cv) (?:mortality|deaths?)|(?:mortality|deaths?) (?:from|due to) cardiovascular causes?', 'tu vong (?:do )?(?:nguyen nhan )?tim mach'];
  const CLAIMS = Object.entries({
    mortality: ['deaths?|died|mortality|fatal', 'tu vong|chet'],
    cardiac_mortality: CARDIAC_DEATH,
    cardiovascular_mortality: CARDIOVASCULAR_DEATH,
    all_cause_mortality: ['all cause (?:deaths?|mortality)|death from any cause', 'tu vong (?:do )?(?:moi|tat ca cac) nguyen nhan'],
    myocardial_infarction: ['myocardial infarctions?|heart attacks?|mi', 'nhoi mau co tim|nmct', 'MI'],
    stroke: ['strokes?|cerebrovascular accidents?', 'dot quy|tai bien mach mau nao'],
    ischemic_stroke: ['isch[ae]emic strokes?', 'dot quy thieu mau(?: cuc bo)?|nhoi mau nao'],
    hemorrhagic_stroke: ['h[ae]emorrhagic strokes?|hemorrhagic strokes?', 'dot quy xuat huyet|xuat huyet nao'],
    hospitalization: ['hospitali[sz]ations?|hospitali[sz]ed|hospital admissions?|admitted to hospital', 'nhap vien|nhap benh vien'],
    heart_failure_hospitalization: ['heart failure hospitali[sz]ations?|hospitali[sz]ations? (?:for|due to) (?:heart failure|hf)', 'nhap vien (?:do|vi|vi benh) suy tim'],
    cardiovascular_events: ['(?:cardiovascular|cv) (?:adverse )?events?', 'bien co tim mach|su kien tim mach'],
    events: ['events?', 'bien co|su kien'],
    major_cardiovascular_events: ['major (?:adverse )?cardiovascular events?|mace', 'bien co tim mach lon|bien co tim mach bat loi chinh', 'MACE'],
    primary_cardiovascular_outcome: ['primary cardiovascular (?:events?|outcomes?|endpoints?)', '(?:bien co|ket cuc|tieu chi) tim mach chinh'],
    heart_failure: ['heart failure|hf', 'suy tim', 'HF'],
    kidney_decline: ['(?:decline|declines|reduction|reductions) in (?:renal|kidney) function|(?:renal|kidney) function (?:decline|declines|reduction|reductions)', 'suy giam (?:chuc nang )?than|giam chuc nang than'],
    egfr: ['egfr|estimated glomerular filtration rate', 'egfr|muc loc cau than uoc tinh|toc do loc cau than uoc tinh'],
    kidney_failure: ['kidney failure|renal failure', 'suy than'],
    ckd_progression: ['(?:ckd|chronic kidney disease) progression|progression of (?:ckd|chronic kidney disease)', 'benh than man(?: tinh)? tien trien'],
    bleeding: ['bleeding|h[ae]emorrhage|hemorrhage', 'xuat huyet|chay mau'],
    major_bleeding: ['major bleeding|major h[ae]emorrhage', 'xuat huyet (?:nang|chinh)|chay mau (?:nang|chinh)'],
    atrial_fibrillation: ['atrial fibrillation|af', 'rung nhi', 'AF'],
    diabetes: ['diabetes|diabetic', 'dai thao duong|tieu duong'],
    type_2_diabetes: ['type 2 diabetes|t2d|t2dm', '(?:dai thao duong|tieu duong) (?:type|typ|tuyp|loai) 2', 'T2D|T2DM'],
    chronic_kidney_disease: ['chronic kidney disease|ckd', 'ckd|benh than man(?: tinh)?|suy than man(?: tinh)?'],
    with_ckd: ['with (?:and without )?(?:ckd|chronic kidney disease)', '(?<!khong )co benh than man(?: tinh)?'],
    without_ckd: ['(?:with and )?without (?:ckd|chronic kidney disease)', 'khong (?:co |mac )?benh than man(?: tinh)?'],
    regardless_of_ckd: ['(?:regardless|irrespective) of (?:ckd|chronic kidney disease)(?: status)?|without heterogeneity by (?:ckd|chronic kidney disease) status|no heterogeneity by (?:ckd|chronic kidney disease) status', 'bat ke (?:tinh trang )?(?:ckd|benh than man(?: tinh)?)'],
    hypertension: ['hypertens(?:ion|ive)', 'tang huyet ap'],
    women: ['women|woman|female(?: patients?| participants?)?', 'phu nu|benh nhan nu'],
    men: ['men|man|male(?: patients?| participants?)?', 'nam gioi|benh nhan nam|dan ong'],
    older_adults: ['older adults?|elderly', 'nguoi cao tuoi|benh nhan cao tuoi'],
    children: ['children|pediatric|paediatric', 'tre em|benh nhi'],
    pregnancy: ['pregnan(?:t|cy)', 'mang thai|thai ky|thai phu'],
    community_dwelling: ['community dwelling', 'song tai cong dong'],
    primary_prevention: ['primary prevention', 'du phong tien phat'],
    secondary_prevention: ['secondary prevention', 'du phong thu phat'],
    composite_endpoint: ['composite (?:outcomes?|endpoints?)', '(?:ket cuc|tieu chi) gop'],
    nonfatal: ['nonfatal', 'khong gay tu vong'],
    reduced_ejection_fraction: ['reduced ejection fraction|hfref', 'phan suat tong mau giam', 'HFrEF|HFREF'],
    preserved_ejection_fraction: ['preserved ejection fraction|hfpef', 'phan suat tong mau bao ton', 'HFpEF|HFPEF'],
    absolute_risk_reduction: ['absolute risk reduction|absolute reduction in risk', 'giam nguy co tuyet doi|giam tuyet doi nguy co'],
    relative_risk_reduction: ['relative risk reduction|relative reduction in risk', 'giam nguy co tuong doi|giam tuong doi nguy co'],
    only: ['only in (?:patients|participants|adults|women|men|children)|exclusively in', 'chi o (?:benh nhan|nguoi|phu nu|nam gioi|tre em)'],
  }).map(([kind, [en, vi, acronym]]) => [kind, {en: wholeWords(en), vi: wholeWords(vi), acronym: acronym && wholeWords(acronym)}]);
  const CKD_STATUS = {
    en: wholeWords('(?:ckd|chronic kidney disease) status'),
    vi: wholeWords('tinh trang (?:ckd|benh than man(?: tinh)?)'),
  };
  const STAGE_VALUE = '([1-5][ab]?|i{1,3}|iv|v)', NYHA_VALUE = '(iv|i{1,3}|[1-4])';
  const QUALIFIERS = {
    en: [['stage', wholeWords('stage ' + STAGE_VALUE, 'g')], ['nyha', wholeWords('nyha (?:class )?' + NYHA_VALUE, 'g')]],
    vi: [['stage', wholeWords('giai doan ' + STAGE_VALUE, 'g')], ['nyha', wholeWords('nyha (?:do )?' + NYHA_VALUE, 'g')]],
  };
  const CLAIM_LANGUAGES = ['vi', 'en'];
  const qualifierClaims = (value, lang) => QUALIFIERS[lang].flatMap(([kind, re]) =>
    [...value[lang].matchAll(re)].map(([, , match]) => kind + ' ' + match));
  const matchesClaim = (re, value, lang) => re[lang].test(value[lang]) || (lang === 'vi' && !!re.acronym?.test(value.original));
  const MORTALITY_SUBTYPES = CLAIMS.filter(([kind]) => ['cardiac_mortality', 'cardiovascular_mortality'].includes(kind));

  function unsupportedClaims(item) {
    const correct = item.options[KEYS.indexOf(item.answer)];
    const quotes = citedExcerpts(item).map(claimText);
    const found = new Set();
    const cited = new Set(quotes.flatMap(q => CLAIM_LANGUAGES.flatMap(lang => qualifierClaims(q, lang))));
    const ckdStatusCited = quotes.some(q => CLAIM_LANGUAGES.some(lang => CKD_STATUS[lang].test(q[lang])));
    for (const lang of CLAIM_LANGUAGES) {
      for (const field of [correct[lang], item['explanation_' + lang]]) {
        const claim = claimText(field);
        for (const [kind, re] of CLAIMS) {
          if (!matchesClaim(re, claim, lang) || quotes.some(q => CLAIM_LANGUAGES.some(lang => matchesClaim(re, q, lang)))) continue;
          if ((kind === 'with_ckd' || kind === 'without_ckd') && ckdStatusCited) continue;
          found.add(kind);
        }
        for (const qualifier of qualifierClaims(claim, lang)) if (!cited.has(qualifier)) found.add(qualifier);
      }
    }
    for (const [en, vi] of [[correct.en, correct.vi], [item.explanation_en, item.explanation_vi]]) {
      const english = claimText(en), vietnamese = claimText(vi);
      for (const [kind, pattern] of MORTALITY_SUBTYPES) {
        if (matchesClaim(pattern, english, 'en') !== matchesClaim(pattern, vietnamese, 'vi')) found.add(kind);
      }
    }
    return [...found];
  }

  const DOAC = {
    en: wholeWords('doacs?|direct oral anticoagulants?'),
    vi: wholeWords('doacs?|(?:thuoc )?(?:chong|khang) dong (?:duong )?uong truc tiep|(?:thuoc )?(?:chong|khang) dong truc tiep (?:duong )?uong'),
  };
  const LAAC = {
    en: wholeWords('left atrial appendage(?: (?:closure|occlusion))?|laa[co]?'),
    vi: wholeWords('tieu nhi trai|laa[co]?'),
  };
  const LAAC_ANATOMY_EN = wholeWords('left atrial appendage');
  const LAAC_ANATOMY_VI = wholeWords('tieu nhi trai');
  const LAAC_BAD_VI = wholeWords('mom tai trai|dong thuy trai|khoi phu trai|khuyet trai nhi');
  const LAAC_VI_EXPANSION = /(?<!\p{L})(?:đóng(?: kín)?|bít)\s+([^.!?;,()]{1,60})\(\s*LAA[CO]?\s*\)/iu;
  const ORAL_ANTICOAGULANT = {
    en: wholeWords('(?:novel|new|non vitamin k antagonist) oral anticoagulants?|noacs?'),
    vi: wholeWords('(?:thuoc )?(?:chong|khang) dong (?:(?:duong )?uong )?(?:moi|the he moi)|noacs?'),
  };
  const ANTICOAGULANT_REFERENCE = {
    en: wholeWords('(?:the|that|this) (?:oral )?anticoagulant(?: arm| group)?'),
    vi: wholeWords('(?:thuoc|nhom (?:dung )?thuoc) (?:chong|khang) dong'),
  };
  const COMPARED = {
    en: wholeWords('compar(?:e|ed|es|ing|ison)|versus|vs|against|relative to|over|between'),
    vi: wholeWords('so sanh|so voi|doi chieu|giua|voi nhom'),
  };
  const namesOralAnticoagulant = (words, lang) => DOAC[lang].test(words) || ORAL_ANTICOAGULANT[lang].test(words);
  const isLaacAnticoagulant = (words, lang) =>
    LAAC[lang].test(words) && COMPARED[lang].test(words) && namesOralAnticoagulant(words, lang);
  const refersToAnticoagulantComparison = (text, lang) => {
    const words = claimText(text)[lang];
    return (namesOralAnticoagulant(words, lang) || ANTICOAGULANT_REFERENCE[lang].test(words)) &&
      (COMPARED[lang].test(words) || RESULT_STATEMENT.test(text));
  };
  const STENT_THROMBOSIS = {
    en: wholeWords('stent thrombosis'),
    vi: wholeWords('huyet khoi (?:trong |o |tai )?stent'),
  };
  const DEFINITE_STENT_VI = '(?:chac chan|xac dinh)';
  const PROBABLE_STENT_VI = '(?:co the|co kha nang)';
  const QUALIFIED_STENT_THROMBOSIS = {
    en: wholeWords('(?:definite (?:or |and )?probable|probable (?:or |and )?definite) stent thrombosis'),
    vi: wholeWords('huyet khoi (?:trong |o |tai )?stent (?:muc do |loai )?(?:' + DEFINITE_STENT_VI +
      ' (?:hoac|hay|va) ' + PROBABLE_STENT_VI + '|' + PROBABLE_STENT_VI + ' (?:hoac|hay|va) ' + DEFINITE_STENT_VI + ')'),
  };
  const SIGNIFICANCE = {
    en: [
      wholeWords('(?<!not )(?<!no )(?<!non )(?<!clinically )(?<!functionally )(?<!hemodynamically )(?<!haemodynamically )(?<!statistically )(?:statistically )?significant(?:ly)?(?!(?: stenosis| lesions?)\\b)|(?:reached|achieved|demonstrated) statistical significance'),
      wholeWords('(?:not |no |non ?)(?:statistically )?significant(?:ly)?|(?:did not reach|failed to reach|without) statistical significance|no statistical differences?'),
    ],
    vi: [
      wholeWords('(?<!khong )(?<!khong khac biet )(?<!khong co khac biet )co y nghia thong ke|(?<!khong )(?<!khong giam )(?<!khong tang )dang ke'),
      wholeWords('khong (?:(?:(?:co|ghi nhan|tim thay) )?(?:su )?khac biet (?:co y nghia thong ke|dang ke|thong ke)|co y nghia thong ke|(?:(?:tang|giam) )?dang ke)'),
    ],
  };
  const SIGNIFICANCE_ENDPOINTS = [
    ...CLAIMS.filter(([kind]) => /^(?:\w+_mortality|mortality|myocardial_infarction|\w+_stroke|stroke|\w*hospitalization|\w+_cardiovascular_events|cardiovascular_events|primary_cardiovascular_outcome|major_bleeding|bleeding|egfr|kidney_failure|ckd_progression|kidney_decline)$/.test(kind)),
    ['intracranial_hemorrhage', {en: wholeWords('intracranial (?:h[ae]emorrhage|hemorrhage|bleeding)'), vi: wholeWords('(?:xuat huyet|chay mau) noi so')}],
    ['hyperkalemia', {en: wholeWords('hyperkala?emia|(?:high|elevated) potassium'), vi: wholeWords('(?:tang|cao) kali(?: mau)?')}],
    ['hypotension', {en: wholeWords('hypotension|low blood pressure'), vi: wholeWords('ha huyet ap|huyet ap thap')}],
    ['worsening_renal_function', {en: wholeWords('worsening (?:renal|kidney) function'), vi: wholeWords('chuc nang than xau di')}],
    ['stent_thrombosis', STENT_THROMBOSIS],
    ['primary_efficacy', {en: wholeWords('primary efficacy (?:outcomes?|end ?points?)'),
      vi: wholeWords('(?:ket qua|ket cuc|tieu chi)(?: ve| danh gia)? hieu qua chinh|hieu qua chinh')}],
  ];
  const SIGNIFICANCE_CLAUSE = /[!?;\r\n]|\.(?!\d)|\b(?:while|whereas|but|however)\b|(?<!\p{L})(?:trong khi|tuy nhiên|nhưng)(?!\p{L})/iu;
  function significanceEndpoints(words, lang) {
    const found = new Set(SIGNIFICANCE_ENDPOINTS.filter(([, pattern]) => matchesClaim(pattern, words, lang)).map(([kind]) => kind));
    for (const [generic, specific] of [
      ['bleeding', ['intracranial_hemorrhage', 'major_bleeding']],
      ['mortality', ['cardiac_mortality', 'cardiovascular_mortality', 'all_cause_mortality']],
      ['stroke', ['ischemic_stroke', 'hemorrhagic_stroke']],
      ['hospitalization', ['heart_failure_hospitalization']],
      ['cardiovascular_events', ['major_cardiovascular_events', 'primary_cardiovascular_outcome']],
    ]) if (specific.some(endpoint => found.has(endpoint))) found.delete(generic);
    return found;
  }

  function significancePolarity(clause, lang) {
    const [positive, negative] = SIGNIFICANCE[lang];
    const parts = comparativeClauses(clause, lang)
      .map(part => withoutDisclaimedComparativeSignificance(claimText(part)[lang], lang));
    return [parts.some(words => positive.test(words.replace(new RegExp(negative.source, 'g'), ' '))),
      parts.some(words => negative.test(words))];
  }

  function unsupportedSignificance(item, key, evidence) {
    const cited = citedExcerpts(item).flatMap(quote => quote.split(SIGNIFICANCE_CLAUSE))
      .map(clause => ({endpoints: significanceEndpoints(claimText(clause), 'en'), polarity: significancePolarity(clause, 'en')}));
    return CLAIM_LANGUAGES.some(lang => {
      const context = [key[lang], item['stem_' + lang], item['explanation_' + lang]]
        .map(value => significanceEndpoints(claimText(value), lang)).find(endpoints => endpoints.size);
      return evidence.some(field => field[lang].split(SIGNIFICANCE_CLAUSE).some(clause => {
        const polarities = significancePolarity(clause, lang);
        if (!polarities.some(Boolean)) return false;
        const named = significanceEndpoints(claimText(clause), lang);
        const endpoints = named.size ? named : context?.size === 1 ? context : null;
        return polarities.some((claimed, index) => claimed &&
          (!endpoints || !cited.some(q => sameSet(q.endpoints, endpoints) && q.polarity[index])));
      }));
    });
  }

  const NULL_RESULT = {
    en: [
      wholeWords('no (?:(?:clear|appreciable|material|meaningful|detectable|observed) )?differences?|(?:essentially |nearly )?equivalent (?:event rates?|outcomes?)|(?:outcomes?|event rates?) (?:were |are )?(?:the same|equivalent)'),
      wholeWords('(?:did|does) not (?:lower|reduce|decrease) (?:the )?(?:risk|incidence)|no (?:(?:clear|appreciable|meaningful) )?(?:risk reduction|benefit|advantage)(?! (?:is|was|were|are) (?:similar|comparable))|no (?:reduction|decrease) in (?:the )?risk'),
    ],
    vi: [
      wholeWords('khong (?:(?:co|ghi nhan|tim thay|quan sat thay) )?(?:su )?khac biet(?! (?:co y nghia thong ke|dang ke|thong ke))|(?:tan suat|ty le|ti le|ket cuc)(?: \\w+){0,5} (?:gan nhu )?(?:tuong duong|nhu nhau)'),
      wholeWords('khong (?:lam )?giam (?:duoc )?(?:nguy co|rui ro)|khong (?:co|mang lai|cho thay) (?:loi ich|uu the)(?: ro (?:ret|rang))?'),
    ],
  };
  const CKD_HETEROGENEITY = {
    en: wholeWords('(?:no|without) heterogeneity by ckd status'),
    vi: wholeWords('khac biet ve do dong nhat (?:heterogeneity )?theo tinh trang ckd'),
  };
  const NULL_RESULT_DISCLAIMER = {
    en: /(?:^| )(?:not|cannot|can not|do not|does not|did not|could not|rather than) (?:by itself )?(?:establish|prove|demonstrate|show|conclude|infer|mean|imply|support)(?: that)?(?: there (?:is|was|were))?(?: the)?$/,
    vi: /(?:^| )(?:khong (?:the )?|chua (?:the )?)(?:chung minh|chung to|cho thay|ket luan|suy ra|ham y|co nghia)(?: rang| la)?(?: cac)?$/,
  };
  function assertsNullResult(words, lang, pattern) {
    return [...words.matchAll(new RegExp(pattern.source, 'g'))].some(match => {
      const start = match.index + match[0].length - match[1].length;
      return !NULL_RESULT_DISCLAIMER[lang].test(words.slice(0, start).trimEnd());
    });
  }
  function unsupportedNullResult(item, key, evidence) {
    const cited = citedExcerpts(item).flatMap(quote => quote.split(SIGNIFICANCE_CLAUSE)).map(claimText);
    const ckdCited = cited.some(q => CKD_HETEROGENEITY.en.test(q.en));
    return CLAIM_LANGUAGES.some(lang => {
      const context = [key[lang], item['stem_' + lang], item['explanation_' + lang]]
        .map(value => significanceEndpoints(claimText(value), lang)).find(endpoints => endpoints.size);
      return evidence.some(field => field[lang].split(SIGNIFICANCE_CLAUSE).map(claimText).some(words => {
        const named = significanceEndpoints(words, lang);
        const endpoints = named.size ? named : context;
        return NULL_RESULT[lang].some((pattern, index) => assertsNullResult(words[lang], lang, pattern) &&
          !cited.some(q => assertsNullResult(q.en, 'en', NULL_RESULT.en[index]) &&
            sameSet(significanceEndpoints(q, 'en'), endpoints || new Set())) &&
          !(index === 0 && ckdCited && (CKD_HETEROGENEITY[lang].test(words[lang]) ||
            (!named.size && CKD_HETEROGENEITY[lang].test(claimText(field[lang])[lang])))));
      }));
    });
  }

  const STENT_HISTORY_SUBJECT = {
    en: /^(?:(?:in|for) )?(?:(?:a|an|the|this) (?:\d+ year old )?(?:patient|man|woman|adult)|he|she)\b/,
    vi: /^(?:(?:o|voi) )?(?:(?:mot )?benh nhan|(?:ong|ba|anh|co) (?:ay|\d+ tuoi))\b/,
  };
  const STENT_HISTORY = {
    en: wholeWords('(?:history of|prior|previous|past|previously (?:had|experienced|developed)) (?:(?:definite|probable)(?: (?:or |and )?(?:probable|definite))? )?stent thrombosis', 'g'),
    vi: wholeWords('(?:tien su(?: mac| bi)?|(?:da )?tung (?:mac|bi)|truoc day (?:da )?(?:mac|bi)) huyet khoi (?:trong |o |tai )?stent', 'g'),
  };
  function stentOutcomeWords(value, lang, mayContainHistory) {
    const fragments = mayContainHistory ? value.normalize('NFC').split(PCI_STEM_BOUNDARY[lang]) : [value];
    return fragments.map(fragment => {
      const words = claimText(lang === 'vi' ? fragment.replace(/\//g, ' hoặc ') : fragment)[lang];
      return mayContainHistory && STENT_HISTORY_SUBJECT[lang].test(words) ? words.replace(STENT_HISTORY[lang], ' ') : words;
    }).join(' ');
  }

  const CLINICAL_TERMS = [
    ['symptomatic embol(?:ic events?|ism)', ['thuyên tắc có triệu chứng', 'tắc mạch có triệu chứng']],
    ['infective endocarditis', ['viêm nội tâm mạc nhiễm khuẩn', 'viêm nội tâm mạc nhiễm trùng']],
    ['all cause (?:deaths?|mortality)|deaths? from any cause', ['tử vong mọi nguyên nhân', 'tử vong do mọi nguyên nhân', 'tử vong do bất kỳ nguyên nhân nào']],
    ['unplanned cardiac surgery', ['phẫu thuật tim ngoài kế hoạch', 'phẫu thuật tim không dự kiến']],
    ['left atrial appendage', ['tiểu nhĩ trái']],
    ['aortic dissection', ['bóc tách động mạch chủ']],
    ['aortic surgery', ['phẫu thuật động mạch chủ', 'mổ động mạch chủ']],
    ['aortic valve replacements?', ['thay van động mạch chủ']],
    ['(?:cardiac )?surgeons?', ['phẫu thuật viên', 'bác sĩ phẫu thuật']],
    ['an(?:a)?esthesiologists?', ['bác sĩ gây mê']],
    ['perfusionists?', ['kỹ thuật viên tuần hoàn ngoài cơ thể']],
    ['cardiopulmonary bypass', ['tuần hoàn ngoài cơ thể']],
    ['single lung ventilation', ['thông khí một phổi']],
  ].map(([en, renderings]) => ({en: wholeWords(en), renderings: renderings.map(vi => ({vi, pattern: wholeWords(claimText(vi).en)}))}));

  function lessonTerms(lesson) {
    const teaching = lesson?.teaching;
    const section = value => Array.isArray(value) && value.every(text => typeof text === 'string') ? value.join(' ') : value;
    const pairs = [
      [lesson?.title_en, lesson?.title_vi],
      [lesson?.topic_focus_en, lesson?.topic_focus_vi],
      [lesson?.part2_en_markdown, lesson?.part1_vi_markdown],
      ...Object.entries(teaching?.en || {}).map(([key, en]) => [section(en), section(teaching?.vi?.[key])]),
    ].filter(pair => pair.every(value => typeof value === 'string'))
      .map(pair => pair.map(value => claimText(value).en));
    return CLINICAL_TERMS.flatMap(({en, renderings}) => {
      const matched = renderings.filter(({pattern}) => pairs.some(([english, vietnamese]) => en.test(english) && pattern.test(vietnamese)));
      return matched.length ? [{en, renderings: matched}] : [];
    });
  }

  function caseLanguageReason(item, ground) {
    const key = item.options[KEYS.indexOf(item.answer)];
    const excerpts = citedExcerpts(item).map(claimText);
    const qualifiedExcerpt = excerpts.some(q => QUALIFIED_STENT_THROMBOSIS.en.test(q.en));
    const evidence = [{en: item.stem_en, vi: item.stem_vi}, {en: item.explanation_en, vi: item.explanation_vi}, key];
    for (const [index, field] of [...evidence, ...item.options.filter(o => o !== key)].entries()) {
      const en = claimText(field.en).en, translated = claimText(field.vi), vi = translated.vi;
      if (LAAC.en.test(en) !== LAAC.vi.test(vi) ||
          (LAAC.en.test(en) && (LAAC_BAD_VI.test(vi) || LAAC_ANATOMY_EN.test(claimText(field.vi).en) ||
            (LAAC_ANATOMY_EN.test(en) && !LAAC_ANATOMY_VI.test(vi)) ||
            (LAAC_VI_EXPANSION.test(field.vi) && !LAAC_ANATOMY_VI.test(claimText(field.vi.match(LAAC_VI_EXPANSION)[1]).vi))))) return 'endpoint';
      if (ground.terms?.some(term => term.en.test(translated.en) || (term.en.test(en) &&
        !term.renderings.some(({pattern}) => pattern.test(translated.en)))) ||
        (wholeWords('aortic dissection').test(en) && wholeWords('loan duong dong mach chu').test(vi))) return 'lesson-terms';
      if (DOAC.en.test(en) !== DOAC.vi.test(vi)) return 'claims';
      if (STENT_THROMBOSIS.en.test(vi) || STENT_THROMBOSIS.en.test(en) !== STENT_THROMBOSIS.vi.test(vi)) return 'endpoint';
      if (!STENT_THROMBOSIS.en.test(en)) continue;
      const outcomeEn = stentOutcomeWords(field.en, 'en', index < 2);
      const outcomeVi = stentOutcomeWords(field.vi, 'vi', index < 2);
      const stentEn = STENT_THROMBOSIS.en.test(outcomeEn), stentVi = STENT_THROMBOSIS.vi.test(outcomeVi);
      const qualifiedEn = QUALIFIED_STENT_THROMBOSIS.en.test(outcomeEn), qualifiedVi = QUALIFIED_STENT_THROMBOSIS.vi.test(outcomeVi);
      if (stentEn !== stentVi || qualifiedEn !== qualifiedVi) return 'endpoint';
      if (index >= evidence.length) continue;
      if (stentEn && qualifiedEn !== qualifiedExcerpt) return 'endpoint';
    }
    return unsupportedSignificance(item, key, evidence) || unsupportedNullResult(item, key, evidence) ? 'claims' : '';
  }

  function grounding(lesson) {
    const source = lesson && lesson.primary_source || {};
    const pmid = typeof source.pmid === 'string' ? source.pmid : '';
    const source_url = lesson?.lesson_format === 'single_source' && source.kind === 'guideline' &&
      !source.pmid && typeof source.source_url === 'string' && source.source_url.startsWith('https://')
      ? source.source_url : '';
    const excerpts = (lesson && lesson.quiz_source_texts && lesson.quiz_source_texts[pmid || source_url] || [])
      .filter(t => typeof t === 'string' && t.trim());
    return {pmid, ...(source_url ? {source_url, citation: guidelineCitation(source)} : {}),
      kind: source.kind || '', title: source.title || source.name || '', excerpts, terms: lessonTerms(lesson),
      imagingPci: excerpts.some(comparesImagingPci), trialExclusions: trialExclusions(excerpts, lesson)};
  }

  function guidelineCitation(source) {
    const label = [source.issuer, source.version].filter(Boolean).join(' ');
    return label ? `${label} (${source.source_url})` : source.source_url;
  }

  const citedExcerpts = item => item?.quotes ?? [item?.quote];
  const CITATION_REF = /\[\s*\d+\s*\]|\b(?:excerpts?|trích đoạn|đoạn trích|trích dẫn|câu trích|phần trích|đoạn)\s*(?:số\s*)?\[?\d+\]?/giu;
  const answerNumbers = value => numbers(value.replace(CITATION_REF, ' '));

  function hasSecondaryAnswer(item) {
    if (!item.quotes) return false;
    const key = item.options[KEYS.indexOf(item.answer)];
    const figures = [...answerNumbers(key.en), ...answerNumbers(key.vi)];
    const [first, second] = item.quotes.map(numbers);
    return figures.every(n => second.includes(n)) && figures.some(n => !first.includes(n));
  }

  // Numbers in the correct option and explanations must come from the source or the stem; "excerpt 2" / "[2]" are references.
  function unsupportedNumbers(item, ground) {
    const fields = item.quotes ? citedExcerpts(item) : [ground.title, ...ground.excerpts, item.stem_vi, item.stem_en];
    const allowed = new Set(fields.flatMap(numbers));
    const correct = item.options[KEYS.indexOf(item.answer)];
    return [correct.vi, correct.en, item.explanation_vi, item.explanation_en]
      .flatMap(answerNumbers).filter(n => !allowed.has(n));
  }

  const CKD_GROUP = {
    en: /\b(?:ckd|chronic kidney disease)\b/,
    vi: /\b(?:ckd|(?:benh|suy) than man(?: tinh)?)\b/,
  };
  const WITHOUT_CKD = {
    en: /\b(?:without|no|non) (?:ckd|chronic kidney disease)\b/,
    vi: /\bkhong (?:co |mac )?(?:ckd|benh than man(?: tinh)?)\b/,
  };
  const BOTH_CKD = {
    en: /\b(?:with and without|with or without) (?:ckd|chronic kidney disease)\b|\b(?:no|without) heterogeneity by (?:ckd|chronic kidney disease) status\b/,
    vi: /\bco va khong (?:co )?(?:ckd|benh than man(?: tinh)?)\b|\bkhong (?:co )?(?:khac biet(?: theo| ve)?|dong nhat) theo tinh trang (?:ckd|benh than man)\b/,
  };
  function ckdGroups(value, lang) {
    if (BOTH_CKD[lang].test(value)) return ['with_ckd', 'without_ckd'];
    const negative = WITHOUT_CKD[lang].test(value);
    return [...(negative ? ['without_ckd'] : []),
      ...(CKD_GROUP[lang].test(value.replace(WITHOUT_CKD[lang], ' ')) ? ['with_ckd'] : [])];
  }

  const PERCENT = /(\d+(?:[.,]\d+)?)\s*(%|percentage points?|điểm phần trăm|phần trăm)/giu;
  const RATIO = /\b(relative risk|risk ratio|hazard ratio|odds ratio|rr|hr|or)(?:\s*\[(?:rr|hr|or)\])?(?:\s+(?:of|was|is|là)\s+|\s*[:=,]?\s*)(\d+(?:[.,]\d+)?)/gi;
  const RATIO_KIND = {'relative risk': 'rr', 'risk ratio': 'rr', 'hazard ratio': 'hr', 'odds ratio': 'or'};
  function effectFigures(value, includePercent = true) {
    return [
      ...(includePercent ? [...value.matchAll(PERCENT)].map(([, n, unit]) => numbers(n)[0] + (/point|điểm/iu.test(unit) ? ' pp' : '%')) : []),
      ...[...value.matchAll(RATIO)].filter(([, measure]) => measure !== 'or')
        .map(([, measure, n]) => (RATIO_KIND[measure.toLowerCase()] || measure.toLowerCase()) + ' ' + numbers(n)[0]),
    ];
  }

  const PCI_ENDPOINT_TERMS = Object.entries({
    lesion_failure: ['target lesion failures?|tlf', 'that bai ton thuong (?:dich|muc tieu)|tlf'],
    vessel_failure: ['target vessel failures?|tvf', 'that bai mach (?:dich|muc tieu)|tvf'],
    lesion_revascularization: ['target lesion revasculari[sz]ations?|tlr', 'tai (?:thong|tuoi mau|can thiep) ton thuong (?:dich|muc tieu)|tlr'],
    vessel_revascularization: ['target vessel revasculari[sz]ations?|tvr', 'tai (?:thong|tuoi mau|can thiep) mach (?:dich|muc tieu)|tvr'],
    cardiac_death: CARDIAC_DEATH,
    cardiovascular_death: CARDIOVASCULAR_DEATH,
    infarction: ['myocardial infarctions?|mis?', 'nhoi mau co tim|nmct|mi'],
    stent_thrombosis: ['stent thrombos(?:is|es)', 'huyet khoi (?:trong )?(?:stent|gia do)'],
    all_cause_death: ['all cause (?:mortality|deaths?)|deaths? from any cause', 'tu vong (?:do )?(?:moi nguyen nhan|tat ca cac nguyen nhan|toan nguyen)'],
    stroke: ['strokes?', 'dot quy|tai bien mach mau nao'],
    sudden_death: ['sudden cardiac deaths?', 'dot tu tim|tu vong tim dot ngot'],
    non_st_infarction: ['non st elevation myocardial infarctions?|nstemis?', 'nhoi mau co tim khong st chenh len|nstemi'],
  });
  const PCI_ENDPOINTS = PCI_ENDPOINT_TERMS.map(([name, [en, vi]]) => [name, {en: wholeWords(en), vi: wholeWords(vi)}]);
  const pciHistoryTerms = (lang, prefix) => prefix + ' (?:' +
    PCI_ENDPOINT_TERMS.map(([, terms]) => terms[lang === 'en' ? 0 : 1]).join('|') + ')';
  const PCI_HISTORY = {
    en: new RegExp('(?:^| )(?:with|has|had) (?:an? )?' + pciHistoryTerms('en', '(?:history of|prior|previous|past)') + '$'),
    vi: new RegExp('(?:^| )co ' + pciHistoryTerms('vi', '(?:tien su(?: mac)?|(?:da )?tung (?:bi|mac))') + '$'),
  };
  const PCI_HISTORY_SCOPE = {
    en: wholeWords('(?:patients|participants|people) (?:with|who had|who have) (?:a )?' +
      pciHistoryTerms('en', '(?:history of|prior|previous|past)') + '|' +
      pciHistoryTerms('en', '(?:prior|previous|past)') + ' (?:patients|participants)'),
    vi: wholeWords('(?:nhung |cac )?(?:benh nhan|nguoi) (?:co )?' +
      pciHistoryTerms('vi', '(?:tien su(?: mac)?|(?:da )?tung (?:bi|mac))')),
  };
  const PCI_RECURRENCE = {en: wholeWords('recurrent|recurrences?|recurs?'), vi: wholeWords('tai phat')};
  const PCI_VIGNETTE = {
    en: /^(?:a|an|the|one) (?:\d+ year old )?(?:patient|man|woman|male|female)\b/,
    vi: /^(?:mot )?benh nhan\b/,
  };
  const PCI_STEM_BOUNDARY = {
    en: /[,;!?]|\.(?!\d)|(?=\b(?:asks?|wonders?|wants? to know|undergoes|is (?:scheduled|planned))\b)/iu,
    vi: /[,;!?]|\.(?!\d)|(?=(?<!\p{L})(?:hỏi|muốn biết|được lên kế hoạch|chuẩn bị)(?!\p{L}))/iu,
  };
  const pciEndpointNames = (words, lang) => {
    const found = new Set(PCI_ENDPOINTS.filter(([, patterns]) => patterns[lang].test(words)).map(([name]) => name));
    if (found.has('sudden_death')) found.delete('cardiac_death');
    if (found.has('non_st_infarction')) found.delete('infarction');
    return found;
  };
  const pciEndpoints = (field, lang) => pciEndpointNames(claimText(field)[lang], lang);

  function pciStemFragments(stem, lang) {
    return stem.normalize('NFC').split(PCI_STEM_BOUNDARY[lang]).map(fragment => {
      const words = claimText(fragment)[lang];
      return PCI_VIGNETTE[lang].test(words) ? words.replace(PCI_HISTORY[lang], '') : words;
    });
  }
  const PCI_IMAGING_TERMS = {
    en: '(?:(?:intracoronary |intravascular )?imaging|ici|ivus|oct)',
    vi: '(?:hinh anh(?: noi mach)?|ici|ivus|oct)',
  };
  const PCI_GUIDANCE = [
    {en: wholeWords('angiograph(?:y|ic)'), vi: wholeWords('chup (?:dong )?mach(?: vanh)?')},
    {en: wholeWords(PCI_IMAGING_TERMS.en), vi: wholeWords(PCI_IMAGING_TERMS.vi)},
  ];
  const PCI_BAD_TRANSLATION = wholeWords('nhieu anh|angiograph(?:y|ic)|chi dinh noi mach|chi dan noi mach');
  const PCI_WITH_OR_WITHOUT_IMAGING = {
    en: wholeWords('with or without ' + PCI_IMAGING_TERMS.en),
    vi: wholeWords('co (?:hoac|hay|va) khong(?: co)? (?:huong dan bang )?' + PCI_IMAGING_TERMS.vi),
  };
  const PCI_NO_IMAGING = {
    en: wholeWords('(?:no|without) (?:intracoronary |intravascular )?imaging|(?:not |non )imaging guided'),
    vi: wholeWords('khong(?: co| dung| su dung)? (?:huong dan bang )?hinh anh'),
  };
  const PCI = wholeWords('pci|percutaneous coronary intervention');
  const sameSet = (a, b) => a.size === b.size && [...a].every(n => b.has(n));

  function comparesImagingPci(quote) {
    const words = claimText(quote).en;
    return PCI.test(words) && PCI_GUIDANCE.every(term => term.en.test(words));
  }

  function pciEvidenceReason(item, ground) {
    if (!ground.imagingPci && !ground.excerpts.some(comparesImagingPci)) return '';
    const results = new Map();
    for (const quote of citedExcerpts(item)) {
      for (const endpoint of pciEndpoints(quote, 'en')) if (!results.has(endpoint)) results.set(endpoint, []);
      for (const [, label, values] of quote.matchAll(/([^(),]+)\(([^()]*)\)/g)) {
        for (const endpoint of pciEndpoints(label, 'en')) {
          results.set(endpoint, [...(results.get(endpoint) || []), ...effectFigures(values)]);
        }
      }
    }
    const key = item.options[KEYS.indexOf(item.answer)];
    const fields = [key, ...['stem', 'explanation'].map(name => ({en: item[name + '_en'], vi: item[name + '_vi'], isStem: name === 'stem'}))];
    const fragments = (field, lang, isStem) => isStem ? pciStemFragments(field, lang) : [claimText(field)[lang]];
    const endpoints = (field, lang, isStem) => new Set(fragments(field, lang, isStem).flatMap(words => [...pciEndpointNames(words, lang)]));
    const claims = patterns => fields.some(field => CLAIM_LANGUAGES.some(lang =>
      fragments(field[lang], lang, field.isStem).some(words => patterns[lang].test(words))));
    if (citedExcerpts(item).some(quote => comparesImagingPci(quote)) && fields.some(field =>
      CLAIM_LANGUAGES.some(lang => projectionClauses(field[lang], lang).some(clause =>
        PCI_WITH_OR_WITHOUT_IMAGING[lang].test(clause) ||
        PCI_NO_IMAGING[lang].test(clause) && !PCI_GUIDANCE[0][lang].test(clause))))) return 'comparator';
    if (claims(PCI_HISTORY_SCOPE)) return 'effects';
    const named = fields.map(({en, vi, isStem}) => [endpoints(en, 'en', isStem), endpoints(vi, 'vi', isStem)]);
    const expected = new Set(named.flatMap(([en]) => [...en]));
    if (named.some(([en, vi]) => !sameSet(en, vi)) || [...expected].some(endpoint => !results.has(endpoint))) return 'endpoint';
    for (const [index, field] of fields.entries()) {
      const [names] = named[index];
      if (names.size && !sameSet(names, expected)) return 'endpoint';
      for (const lang of CLAIM_LANGUAGES) {
        for (const clause of field[lang].split(STUDY_CLAUSE)) {
          const local = endpoints(clause, lang, field.isStem);
          const targets = local.size ? local : expected;
          const figures = effectFigures(clause).filter(figure => /^(?:rr|hr|or) /.test(figure));
          if (targets.size && figures.some(figure => ![...targets].some(name => results.get(name)?.includes(figure)))) return 'endpoint';
        }
      }
      const en = claimText(field.en).en, vi = claimText(field.vi).vi;
      if (PCI_BAD_TRANSLATION.test(vi) || PCI_GUIDANCE.some(term => term.en.test(en) !== term.vi.test(vi))) return 'comparator';
    }
    if (claims(PCI_RECURRENCE) && !citedExcerpts(item).some(quote => PCI_RECURRENCE.en.test(claimText(quote).en))) return 'effects';
    return '';
  }

  const NULL_EFFECT = {
    en: /^(?:(?:there (?:is|was) )?no (?:difference|change|effect)|null(?: effect)?|(?:the )?risk (?:is |was )?unchanged)$/,
    vi: /^(?:khong (?:co )?(?:su )?(?:khac biet|thay doi|anh huong|tac dong)|nguy co khong doi)$/,
  };
  const NULL_RATIO = /^(rr|hr|or|relative risk|risk ratio|hazard ratio|odds ratio)\s*(?:[:=]|of\b|la\b|là\b)?\s*1(?:[.,]0+)?\s*(?:\(([^()]*)\))?[.!]?$/i;

  function hasDuplicateEffectOptions(item) {
    return CLAIM_LANGUAGES.some(lang => {
      const kinds = new Set();
      for (const option of item.options) {
        const value = squash(option[lang]);
        const ratio = value.match(NULL_RATIO);
        const kind = NULL_EFFECT[lang].test(claimText(value)[lang]) ? 'null' :
          ratio && (!ratio[2] || NULL_EFFECT[lang].test(claimText(ratio[2])[lang])) &&
          (RATIO_KIND[ratio[1].toLowerCase()] || ratio[1].toLowerCase());
        if (!kind) continue;
        if (kinds.has(kind) || kinds.has('null') || (kind === 'null' && kinds.size)) return true;
        kinds.add(kind);
      }
      return false;
    });
  }

  const ENDPOINT_CONTEXT = {
    en: /\b(?:risk|rate|declines?|decreases?|increases?|reductions?|outcomes?|endpoints?)\b/,
    vi: /\b(?:nguy co|ty le|ti le|suy giam|giam|tang|ket cuc|tieu chi)\b/,
  };
  const EFFECT_CONTEXT = {
    en: /\b(?:events?|deaths?|mortality|hospitali[sz]ations?|incidence|benefit|effect|improvement|change)\b/,
    vi: /\b(?:bien co|su kien|tu vong|nhap vien|loi ich|tac dong|hieu qua|cai thien|thay doi)\b/,
  };
  const BASELINE_MEASUREMENT = /\b(?:(lvef|ef|(?:left ventricular )?ejection fraction|phân suất tống máu(?: thất trái)?)|(egfr|estimated glomerular filtration rate|(?:tốc độ |mức )?lọc cầu thận ước tính))\s*(?:[:=]|of\b|là\b)?\s*(\d+(?:[.,]\d+)?)(?:\s*(%|phần trăm\b))?(?![\d.,]*\d)/giu;
  const REPORTED_MEASUREMENT = /\b(?:increas\w*|decreas\w*|reduc\w*|declin\w*|improv\w*|report\w*|found|showed|fell|rose|tăng|giảm|cải thiện|báo cáo|ghi nhận)(?:\s+(?:in|of|the|an?))*\s*$/iu;
  const STUDY_CLAUSE = /[!?;]|\.(?!\d)/;
  const COMPARATIVES = [
    ['shorter|of shorter duration', 'ngan hon'],
    ['longer|of longer duration', 'dai hon'],
    ['better|more beneficial', 'tot hon|co loi hon'],
    ['worse|less beneficial', 'kem hon|xau hon|it co loi hon'],
    ['safer|more safe', '(?<!kem |it )an toan hon'],
    ['less safe', 'kem an toan hon|it an toan hon'],
    ['more effective', '(?<!kem |it )hieu qua hon'],
    ['less effective', 'kem hieu qua hon|it hieu qua hon'],
  ].map(([en, vi]) => ({en: wholeWords(en, 'g'), vi: wholeWords(vi, 'g')}));
  const COMPARATIVE_SENTENCE = /[!?\r\n]|\.(?!\d)/;
  const POSSESSIVE_COMPARATIVE_SENTENCE = /\bwhose\b|\p{L}['’]s\b|\bs['’](?=\s)|(?<!\p{L})của(?!\p{L})/iu;
  const NEW_COMPARATIVE_CLAUSE = {
    en: /(?:,\s*(?:and\s+)?|(?<=\b(?:show|establish|prove|demonstrate)\b[^,;]*)\band\s+)(?!(?:which|that|who|whom|whose)\b)(?=(?:[\p{L}\p{N}'’–-]+\s+){1,8}(?:is|are|was|were|would be|could be|may be|seems?|appears?|became|remained)\b)/iu,
    vi: /(?:,\s*(?:và\s+)?|(?<=(?<!\p{L})(?:cho thấy|chứng minh)(?!\p{L})[^,;]*)(?<!\p{L})và\s+)(?!(?:mà|vốn)(?!\p{L}))(?=(?:[\p{L}\p{N}–-]+\s+){1,10}(?:là|đã|được|không|ngắn hơn|dài hơn|tốt hơn|kém hơn|xấu hơn|an toàn hơn|hiệu quả hơn|có lợi hơn)(?!\p{L}))/iu,
  };
  function comparativeClauses(value, lang) {
    return value.split(SIGNIFICANCE_CLAUSE).flatMap(clause => clause.split(NEW_COMPARATIVE_CLAUSE[lang]));
  }
  const COMPARATIVE_DEGREE = {
    en: /\b(?:any|more|significantly|meaningfully|materially|on average|overall)$/,
    vi: /\b(?:dang ke|nhieu|xet trung binh|trung binh|nhin chung)$/,
  };
  const COMPARATIVE_PREDICATE = /\b(?:is|are|was|were|(?:would|could|may) be|seems?|appears?|became|remained)$/;
  const EVIDENCE_DISCLAIMER = {
    en: /(?:^| )(?:not|cannot|can not|(?:doesn|didn|don|couldn|can) t) (?:by itself )?(?:show|establish|prove|demonstrate)(?: that| (?:a|an|the))?$/,
    vi: /(?:^| )khong (?:the )?(?:chung minh|cho thay)(?: rang| la)?(?: (?:phac do|lieu phap|thuoc|dieu tri)(?: nay| moi)?(?: la)?)?$/,
  };
  const NEGATED_COMPARATIVE = {
    en: /(?:^| )(?:not|never|no|(?:isn|aren|wasn|weren) t)(?: (?:a|an|the))?$/,
    vi: /(?:^| )(?:khong|chua)(?: (?:phai|la|mot))*$/,
  };
  const SENTENCE_NEGATION = /\b(?:not|no|never|cannot|(?:isn|aren|wasn|weren|doesn|didn|don|couldn|can) t|khong|chua)\b/;
  const RELATIVE_SUBJECT = {en: /\b(?:which|that|who)$/, vi: /\b(?:ma|von)(?: (?:da|dang|la|duoc))*$/};
  const SUBJECT_STOP = new Set(('a an the this that these those which who whom whose i it we us he me my our no by to of at on in is as be do ' +
    'they them their she her his its you your but ' +
    'was were has have had been being with from than patient patients study trial group groups participants average overall ' +
    'mot cac nhung phac benh nhan von nay kia cua voi trong bang duoc rang').split(' '));
  const SUBJECT_COORDINATOR = /^(?:and|or|va|hoac)$/;
  const SUBJECT_END = /\b(?:than|versus|vs|after|before|during|within|compared|is|are|was|were|so voi|trong|sau|truoc)\b/;

  function withoutComparativeDegree(prefix, lang) {
    while (COMPARATIVE_DEGREE[lang].test(prefix)) prefix = prefix.replace(COMPARATIVE_DEGREE[lang], '').trimEnd();
    return prefix;
  }

  function disclaimsComparison(prefix, suffix, lang) {
    if (lang === 'vi') return EVIDENCE_DISCLAIMER.vi.test(prefix) &&
      /^(?:$|so (?:voi|sanh voi) |trong )/.test(suffix.replace(/^(?:dang ke|nhieu)(?: |$)/, ''));
    const predicate = prefix.match(COMPARATIVE_PREDICATE);
    if (!predicate) return EVIDENCE_DISCLAIMER.en.test(prefix) &&
      !/\b(?:is|are|was|were|would be|could be)\b/.test(suffix);
    const clause = prefix.slice(0, predicate.index).trimEnd().match(/^(.*\bthat) ([\w ]+)$/);
    return !!clause && EVIDENCE_DISCLAIMER.en.test(clause[1]) &&
      !/\b(?:is|are|was|were|and|or|nor)\b/.test(clause[2]);
  }

  function withoutDisclaimedComparativeSignificance(words, lang) {
    return words.replace(lang === 'en' ? /\bsignificantly(?= )/g : /\bdang ke\b/g, (degree, index) => {
      const prefix = withoutComparativeDegree(words.slice(0, index).trimEnd(), lang);
      const rest = words.slice(index + degree.length).trimStart();
      const disclaimed = COMPARATIVES.some(patterns => {
        const match = rest.matchAll(patterns[lang]).next().value;
        if (match?.index === 0 && disclaimsComparison(prefix, rest.slice(match[0].length).trim(), lang)) return true;
        return lang === 'vi' && [...prefix.matchAll(patterns.vi)].some(left =>
          left.index + left[0].length === prefix.length && disclaimsComparison(prefix.slice(0, left.index).trimEnd(), rest, lang));
      });
      return disclaimed ? ' ' : degree;
    });
  }

  function comparativeSubject(prefix, suffix, lang) {
    const before = prefix.replace(NEGATED_COMPARATIVE[lang], '').trimEnd();
    const predicate = before.match(COMPARATIVE_PREDICATE);
    const following = suffix.split(SUBJECT_END)[0].trim();
    const subject = (predicate ? before.slice(0, predicate.index) : before).trimEnd();
    const relative = subject.match(RELATIVE_SUBJECT[lang]);
    const preceding = (relative ? subject.slice(0, relative.index) : subject)
      .split(/\b(?:that|whether|but|however|whereas|nhung|tuy nhien|rang)\b/).at(-1).trim();
    const phrase = !relative && !predicate && lang === 'en' && following ? following : preceding;
    return phrase.split(' ').filter(word => word && !SUBJECT_STOP.has(word));
  }

  function comparisons(value, lang, pattern, cited = false) {
    return value.split(COMPARATIVE_SENTENCE).flatMap(sentence => {
      if (cited && POSSESSIVE_COMPARATIVE_SENTENCE.test(sentence.normalize('NFC'))) return [];
      const sentenceNegated = SENTENCE_NEGATION.test(claimText(sentence)[lang]);
      return comparativeClauses(sentence, lang).map(clause => claimText(clause)[lang]).flatMap(words =>
        [...words.matchAll(pattern)].flatMap(match => {
          const prefix = withoutComparativeDegree(words.slice(0, match.index).trimEnd(), lang);
          const suffix = words.slice(match.index + match[0].length).trim();
          if (disclaimsComparison(prefix, suffix, lang)) return [];
          return [{subject: comparativeSubject(prefix, suffix, lang),
            negated: NEGATED_COMPARATIVE[lang].test(prefix), sentenceNegated}];
        }));
    });
  }

  function sameComparativeSubject(subject, source) {
    return subject.some(word => !SUBJECT_COORDINATOR.test(word)) && subject.join(' ') === source.join(' ');
  }

  function unsupportedComparative(item) {
    const fields = [{en: item.stem_en, vi: item.stem_vi}, {en: item.explanation_en, vi: item.explanation_vi}, ...item.options];
    const quotes = citedExcerpts(item);
    return COMPARATIVES.some(patterns => {
      const cited = Object.fromEntries(CLAIM_LANGUAGES.map(lang =>
        [lang, quotes.flatMap(quote => comparisons(quote, lang, patterns[lang], true))]));
      const supported = (claim, lang) => cited[lang].some(source => source.negated === claim.negated &&
        (claim.negated || !source.sentenceNegated) && sameComparativeSubject(claim.subject, source.subject));
      return fields.some(field => {
        const en = comparisons(field.en, 'en', patterns.en);
        const vi = comparisons(field.vi, 'vi', patterns.vi);
        return en.some(claim => !supported(claim, 'en') &&
          !vi.some(translation => translation.negated === claim.negated && supported(translation, 'vi'))) ||
          vi.some(claim => !supported(claim, 'vi') &&
            !en.some(translation => translation.negated === claim.negated && supported(translation, 'en')));
      });
    });
  }
  function withoutVignetteBaseline(clause, lang) {
    if (!PATIENT[lang].test(claimText(clause)[lang])) return clause;
    return clause.replace(BASELINE_MEASUREMENT, (match, ef, _egfr, _value, unit, index) =>
      (ef && !unit) || REPORTED_MEASUREMENT.test(clause.slice(0, index)) ? match : ' ');
  }
  const RESULT_COUNT = /(\d+(?:[.,]\d+|[ \u00a0\u202f]\d{3})*)\s+(?:fewer |more )?(?:cases?|events?|deaths?|participants?|hospitali[sz]ations?|studies|trường hợp|biến cố|ca tử vong|người tham gia|ca nhập viện|nghiên cứu)(?![\p{L}\p{N}])/giu;
  const RESULT_STATEMENT = /\b(?:report(?:s|ed)?|found|showed|identified|included|fewer|more|ghi nhận|cho thấy|báo cáo|xác định|bao gồm)\b/iu;
  const ABSOLUTE_RISK_LEVEL = /\b(?:increas(?:e|ed|es)|decreas(?:e|ed|es)|reduc(?:e|ed|es)|rais(?:e|ed|es)|tăng|giảm)\b[^.;!?]*?\b(?:to|lên|xuống|còn)\s+(\d+(?:[.,]\d+)?)\s*%/giu;
  const DECLINE_THRESHOLD = /(?:≥|>=|at least|ít nhất)\s*(\d+(?:[.,]\d+)?)\s*%|(\d+(?:[.,]\d+)?)\s*%\s*(?:or greater|or more|trở lên)/giu;
  const declineThresholds = text => [...text.matchAll(DECLINE_THRESHOLD)].map(([, before, after]) => numbers(before || after)[0]);
  function pairedDeclineEffects(quote) {
    const [outcomes, estimates] = quote.split(/\bdeclines by\b/i);
    const levels = declineThresholds(outcomes);
    const groups = estimates ? estimates.split(/(?:\s*,\s*(?:and\s+)?|\s+and\s+)(?=\d+(?:[.,]\d+)?\s*%)/i)
      .map(group => new Set(effectFigures(group))) : [];
    return levels.length > 1 && levels.length === groups.length ? new Map(levels.map((n, i) => [n, groups[i]])) : new Map();
  }
  const PATIENT = {
    en: /\b(?:patient|person|woman|man|adult|child)\b/,
    vi: /\b(?:benh nhan|nguoi phu nu|nguoi dan ong)\b/,
  };

  const VIGNETTE_AGE = /\b(?:aged?\s+\d{1,3}(?![\d.,])|\d{1,3}\s*(?:[-‐‑– ]\s*years?[-‐‑– ]\s*old|tuổi\b))/giu;
  const VIGNETTE_STAGE = /\b(?:stage|grade|giai đoạn|phân độ)\s+\d+(?![\d.,])/giu;
  const VIGNETTE_BP = /\b(?:bp|sbp|(?:systolic )?blood pressure|huyết áp(?: tâm thu)?)\s*(?:of |is |là |[:=]\s*)?\d+(?:\s*\/\s*\d+)?\s*mm\s*hg\b/giu;
  const VIGNETTE_DBP = /\b(?:dbp|diastolic blood pressure|huyết áp tâm trương)\s*(?:of |is |là |[:=]\s*)?\d+\s*mm\s*hg\b/giu;
  const BP_GOAL = {en: /\b(?:targets?|goals?)\b/, vi: /\bmuc tieu\b/};
  const LAB_CUTOFF = {
    en: /\b(?:below|above|under|over|less than|more than|greater than|at least|at most|eligible|eligibility|qualif\w*|criteri(?:a|on)|cut[- ]?offs?|thresholds?|inclusion|exclusion|requir\w*|defin\w*|must)\b/,
    vi: /\b(?:duoi|tren|nho hon|lon hon|thap hon|cao hon|it nhat|toi da|du dieu kien|dieu kien|tieu chi|nguong|yeu cau|dinh nghia|phai)\b/,
  };
  const LAB_STUDY = {
    en: /\b(?:trials?|stud(?:y|ies)|arms?|groups?|participants?|patients enrolled|medians?|means?|cohorts?)\b/,
    vi: /\b(?:nghien cuu|thu nghiem|nhom|trung vi|trung binh|doan he|nguoi tham gia)\b/,
  };
  const PATIENT_POSSESSIVE = {en: /\b(?:her|his|their)\b/, vi: /\b(?:ba|ong|co|anh) ay\b/};
  const LAB_FRAGMENT = /^\s*(?:k\+|ldl|hdl|egfr|creatinine|potassium|sodium|glucose|kali|natri)\s*[:=]?\s*\d/iu;
  const namesPatient = (text, lang) => PATIENT[lang].test(text) || lang === 'vi' && /\b(?:ba|ong) \d+ tuoi\b/.test(text);

  function unsupportedStemNumbers(item) {
    const cited = new Set(citedExcerpts(item).flatMap(numbers));
    return CLAIM_LANGUAGES.flatMap(lang => item['stem_' + lang].normalize('NFC').split(STUDY_CLAUSE).flatMap((clause, index, clauses) => {
      const worded = claimText(clause)[lang];
      const patient = namesPatient(worded, lang);
      const vignette = patient || !RESULT_STATEMENT.test(clause) && !EFFECT_CONTEXT[lang].test(worded);
      const groundedLab = /[<>≤≥]/.test(clause) || LAB_CUTOFF[lang].test(worded) || LAB_STUDY[lang].test(worded);
      const hasLab = clause.search(LAB) !== -1;
      const baseline = hasLab && groundedLab ? clause : withoutVignetteBaseline(clause, lang);
      const vignetteText = vignette && !groundedLab && !BP_GOAL[lang].test(worded)
        ? baseline.replace(VIGNETTE_DBP, (match, offset) => RESULT_STATEMENT.test(baseline.slice(0, offset)) ? match : ' ')
        : baseline;
      const checked = vignette ? vignetteText
        .replace(VIGNETTE_AGE, ' ').replace(VIGNETTE_STAGE, ' ').replace(VIGNETTE_BP, ' ') : clause;
      const withoutNullBound = checked.replace(UPPER_BOUND, (bound, value, offset) => {
        const before = checked.slice(0, offset);
        const after = checked.slice(offset + bound.length);
        return boundValue(value) === 1 && RATIO_BEFORE_BOUND.test(before) && BOUND_END.test(after) ? ' ' : bound;
      });
      const labFragment = LAB_FRAGMENT.test(clause) && clauses.slice(0, index).some(prior => namesPatient(claimText(prior)[lang], lang));
      const patientLab = (patient || PATIENT_POSSESSIVE[lang].test(worded) || labFragment) &&
        !groundedLab && !RESULT_STATEMENT.test(clause);
      return answerNumbers(withoutNullBound.replace(LAB_OR_DOSE, (match, lab) => lab && !patientLab ? match : ' '))
        .filter(n => !cited.has(n));
    }));
  }

  const FUTURE_EVENT = {
    en: /\b(?:will|would) (?:experience|have|develop|suffer)\b/,
    vi: /\b(?:se|co the) (?:gap|mac|co|trai qua)\b/,
  };
  const PROJECTION = {
    en: /\b(?:predict\w*|project\w*|would (?:you )?expect|how many (?:\w+ ){0,4}will|over the next)\b/,
    vi: /\b(?:du doan|uoc tinh|trong \d+(?: \d+)? nam toi|bao nhieu (?:\w+ ){0,4}se)\b/,
  };
  const isProjection = (value, lang) => PROJECTION[lang].test(value) || FUTURE_EVENT[lang].test(value);
  const PERSONAL = {
    en: /\b(?:this patient|this person|this (?:woman|man|adult)|(?:her|his|your) risk|she|he|a patient)\b/,
    vi: /\b(?:benh nhan nay|nguoi nay|mot benh nhan|nguy co cua (?:ba|ong|co|anh) ay)\b/,
  };
  const COHORT = {
    en: /\b(?:hypothetical|cohort of \d|in \d+(?: \d+)* (?:patients|adults|people|participants))\b/,
    vi: /\b(?:gia dinh|nhom \d+(?: \d+)* (?:nguoi|benh nhan))\b/,
  };
  const PERSONAL_RISK = {
    en: /\b(?:(?:her|his|your|this patient s) (?:risk|incidence|event rate)(?: of \w+(?: \w+){0,4})? (?:is|will be|was) \d|(?:risk|incidence|event rate) (?:in|for) this patient (?:is|will be))\b/,
    vi: /\b(?:nguy co|ty le|ti le)(?: \w+){0,8} (?:cua|o) (?:benh nhan nay|anh ay|ong ay|ba ay|co ay) (?:la|se la)\b/,
  };
  const HYPOTHETICAL_COUNT = {
    en: /\b(?:hypothetical|suppose|imagine|if)\b.*\bhow many\b/,
    vi: /\b(?:gia dinh|gia su|neu)\b.*\bbao nhieu\b/,
  };
  const PROJECTION_LIMIT = {
    en: /\b(?:(?:cannot|can t|(?:does|do|did|could) not|is unable to) (?:\w+ ){0,8}(?:predict|estimate|project|determine|tell|establish|apply)|not (?:an? )?(?:individual|personal|patient specific) (?:risk|prediction|estimate))\b/,
    vi: /\b(?:(?:khong the|khong du de|khong dung de) (?:\w+ ){0,8}(?:du doan|uoc tinh|ngoai suy|xac dinh|ap dung)|khong ap dung|khong phai (?:la )?(?:nguy co|du doan|uoc tinh) ca nhan)\b/,
  };
  const VIGNETTE_APPLICATION = {
    en: /\b(?:for|in|to|among) (?:(?:a )?patients? like (?:him|her|this|that|these|them)|this patient)\b/,
    vi: /\b(?:doi voi|o|cho|ap dung cho) (?:(?:mot )?benh nhan nhu (?:anh ay|ong ay|ba ay|co ay|nguoi nay|the nay|vay)|benh nhan nay)\b/,
  };
  const POSSESSIVE_RISK = {
    en: /\b(?:his|her|your|this patient s) (?:risk(?! factors?\b)|incidence|event rate)\b/,
    vi: /\b(?:nguy co|ty le|ti le)(?: \w+){0,8} cua (?:anh ay|ong ay|ba ay|co ay|benh nhan nay)\b/,
  };
  const PERSONAL_RISK_QUESTION = {
    en: /\b(?:risk|incidence|event rate)(?: \w+){0,3} (?:does|did|would|will) (?:he|she|this patient) (?:have|face)\b/,
    vi: /\b(?:benh nhan nay|anh ay|ong ay|ba ay|co ay) co nguy co gi\b/,
  };
  const APPLICATION_CONTRAST = {
    en: /\b(?:but|however|nevertheless|yet|although|even though|though)\b/,
    vi: /\b(?:the nhung|nhung|tuy nhien|du vay|mac du|tuy rang)\b/,
  };
  const LEADING_CONCESSION = {
    en: /^(?:although|even though|though)\b/,
    vi: /^(?:mac du|tuy rang)\b/,
  };
  const APPLICATION_RESULT = {
    en: /\b(?:reported|found|result|estimate|pooled|apply|applies|applied|lower|higher|fewer|reduc\w*|increas\w*|what|how|whether)\b/,
    vi: /\b(?:bao cao|ghi nhan|ket qua|uoc tinh|phan tich gop|ap dung|thap hon|cao hon|giam|tang|bao nhieu|the nao|lieu|gi)\b/,
  };
  const PROJECTION_SENTENCE_BREAK = /[!?;\r\n\u2028\u2029]|\.(?!\d)/;
  function projectionClauses(value, lang) {
    return value.split(PROJECTION_SENTENCE_BREAK).map(clause => claimText(clause)[lang]);
  }

  function applicationClauses(value, lang) {
    return value.split(PROJECTION_SENTENCE_BREAK).flatMap(sentence => {
      const words = claimText(sentence)[lang];
      const comma = sentence.search(/,(?!\d)/);
      if (comma < 0 || !LEADING_CONCESSION[lang].test(words)) return words.split(APPLICATION_CONTRAST[lang]);
      return [sentence.slice(0, comma), sentence.slice(comma + 1)]
        .flatMap(clause => claimText(clause)[lang].split(APPLICATION_CONTRAST[lang]));
    });
  }

  function projectsGroupResult(item) {
    const correct = item.options[KEYS.indexOf(item.answer)];
    return CLAIM_LANGUAGES.some(lang => {
      const stemClauses = projectionClauses(item['stem_' + lang], lang);
      const keyClauses = projectionClauses(correct[lang], lang);
      const limit = clause => PROJECTION_LIMIT[lang].test(clause);
      const stem = stemClauses.filter(c => !limit(c)).join(' ');
      const key = keyClauses.filter(c => !limit(c)).join(' ');
      if (stemClauses.some(limit) && !keyClauses.some(limit) &&
          stemClauses.some(c => limit(c) && isProjection(c, lang))) return true;
      const resultContext = clause => ENDPOINT_CONTEXT[lang].test(clause) || EFFECT_CONTEXT[lang].test(clause) ||
        /\b(?:hazard ratio|hr|rr|or|ti so nguy co|ty so nguy co)\b/.test(clause);
      const applies = (value, keyed = false) => applicationClauses(value, lang)
        .some(clause => !limit(clause) && (
          VIGNETTE_APPLICATION[lang].test(clause) && (keyed || resultContext(clause) || APPLICATION_RESULT[lang].test(clause)) ||
          PERSONAL_RISK_QUESTION[lang].test(clause) ||
          POSSESSIVE_RISK[lang].test(clause) && (keyed || APPLICATION_RESULT[lang].test(clause) ||
            isProjection(clause, lang) || PERSONAL_RISK[lang].test(clause))));
      if (applies(item['stem_' + lang]) || applies(correct[lang], true) || applies(item['explanation_' + lang])) return true;
      const result = resultContext(stem + ' ' + key);
      return result && (PERSONAL_RISK[lang].test(key) ||
        COHORT[lang].test(stem) && (isProjection(stem, lang) || HYPOTHETICAL_COUNT[lang].test(stem)) ||
        isProjection(stem, lang) && PERSONAL[lang].test(stem) ||
        FUTURE_EVENT[lang].test(stem) && PATIENT[lang].test(stem) ||
        isProjection(key, lang) && (COHORT[lang].test(key) || PERSONAL[lang].test(key) || PATIENT[lang].test(stemClauses.join(' '))));
    });
  }

  const ENROLLMENT_RECALL = {
    en: /\b(?:how many (?:patients|participants|subjects|people) (?:\w+ ){0,6}(?:enroll(?:ed)?|recruit(?:ed)?|includ(?:e|ed)|assign(?:ed)?|randomi[sz](?:e|ed)|(?:were|are) in)|(?:which|what) (?:\w+ ){0,8}(?:enrolled|recruited) (?:\w+ ){0,4}(?:most|fewest|largest|greatest|highest|lowest|smallest) (?:\w+ ){0,3}(?:patients|participants|subjects)|(?:what|which) (?:\w+ ){0,8}(?:sample size|enroll?ment|size of (?:the |each )?(?:\w+ ){0,3}(?:group|arm)|number of enrolled (?:patients|participants)))\b/,
    vi: /\b(?:bao nhieu (?:benh nhan|nguoi tham gia) (?:\w+ ){0,5}(?:tuyen|dua vao|phan bo|phan ngau nhien)|(?:nao|gi) (?:\w+ ){0,9}(?:so luong|so) (?:benh nhan|nguoi tham gia|tham gia) (?:lon|cao|thap|nho|nhieu|it) nhat|(?:co mau|so luong (?:benh nhan|nguoi tham gia)) (?:la )?bao nhieu)\b/,
  };

  const UPPER_BOUND = /(?:\b(?:below|less than|under|dưới|nhỏ hơn|thấp hơn)\s+|<\s*)(\d+(?:[.,]\d+)?|one\b|một\b)/iu;
  const RATIO_BEFORE_BOUND = /(?:\b(?:hazard ratio|risk ratio|relative risk|odds ratio|HR|RR|OR)|(?:tỉ|tỷ) số nguy cơ)(?:\s+nào)?\s*\(?\s*$/iu;
  const BOUND_END = /^\s*\)?\s*(?:$|[?!.,;:]|(?:is|was|did|for|được|cho|là)(?![\p{L}\p{N}]))/iu;
  const boundValue = value => Number(numbers(value)[0] ?? 1);
  const RATE_DENOMINATOR = /(?:\bper|trên|\/)\s*\d+(?:[., \u00a0\u202f]\d{3})*\s*(?:person[\s\-–‑]*years?|người[\s\-–‑]*năm|PY)(?![\p{L}\p{N}])|\/\s*(?:1[., \u00a0\u202f]?000|100)(?![\p{L}\p{N}]|[.,]\d)/giu;
  const optionFigures = value => answerNumbers(value.normalize('NFC').replace(RATE_DENOMINATOR, ' '));

  function* reportedDistractors(item) {
    const answer = KEYS.indexOf(item.answer);
    const evidence = citedExcerpts(item).map(quote => ({
      figures: numbers(quote), ratios: effectFigures(quote, false),
    }));
    for (const lang of CLAIM_LANGUAGES) {
      const key = item.options[answer][lang];
      const keyFigures = optionFigures(key);
      const keyRatios = effectFigures(key, false);
      for (const [index, option] of item.options.entries()) {
        if (index === answer) continue;
        const offered = optionFigures(option[lang]);
        const conflicting = offered.filter(n => !keyFigures.includes(n));
        if (!conflicting.length) continue;
        const excerpts = evidence.flatMap(({figures, ratios}, i) =>
          (keyFigures.length === 1 && figures.includes(keyFigures[0]) || keyRatios.some(ratio => ratios.includes(ratio))) &&
          offered.every(n => figures.includes(n)) ? [i + 1] : []);
        if (excerpts.length) yield {lang, option: index + 1, figures: [...new Set(conflicting)], citedExcerptPositions: excerpts};
      }
    }
  }

  const POOLED_CONTROL = wholeWords('pooled|overall|all (?:controls?|control subjects?|control patients?|control participants?)|(?:contemporary |standard |usual )?medical therapy');
  function laacAnticoagulantEffects(excerpt) {
    const clauses = excerpt.split(STUDY_CLAUSE).filter(clause => clause.trim());
    const words = clauses.map(clause => claimText(clause).en);
    const direct = words.map(clause => isLaacAnticoagulant(clause, 'en') && !POOLED_CONTROL.test(clause));
    return clauses.flatMap((clause, i) => direct[i] ||
      (direct[i - 1] && !POOLED_CONTROL.test(words[i]) && !COMPARED.en.test(words[i])) ? effectFigures(clause) : []);
  }

  function unsupportedCaseEffects(item) {
    const excerpts = citedExcerpts(item);
    const evidence = excerpts.map(text => {
      const quote = claimText(text);
      return {quote, figures: effectFigures(text), numbers: numbers(text), declines: pairedDeclineEffects(text),
        ckd: CLAIM_LANGUAGES.flatMap(lang => ckdGroups(quote[lang], lang))};
    });
    const cited = new Set(evidence.flatMap(e => e.figures));
    const citedNumbers = new Set(evidence.flatMap(e => e.numbers));
    const citedCkd = new Set(evidence.flatMap(e => e.ckd));
    const citedLevels = new Set(excerpts.flatMap(q => [...q.matchAll(ABSOLUTE_RISK_LEVEL)].map(([, n]) => numbers(n)[0])));
    const pairedFigures = new Set(evidence.flatMap(e => [...e.declines.values()].flatMap(figures => [...figures])));
    const relative = [...cited].some(figure => /^(?:rr|hr|or) /.test(figure));
    const egfr = CLAIMS.find(([kind]) => kind === 'egfr')[1];
    const citedEgfr = evidence.some(e => CLAIM_LANGUAGES.some(lang => matchesClaim(egfr, e.quote, lang)));
    const correct = item.options[KEYS.indexOf(item.answer)];
    const found = new Set();
    const laacAnticoagulantFigures = new Set(excerpts.flatMap(laacAnticoagulantEffects));
    for (const lang of CLAIM_LANGUAGES) {
      const stem = item['stem_' + lang];
      const stemWords = claimText(stem)[lang];
      const groups = ckdGroups(stemWords, lang);
      const thresholds = [...new Set(declineThresholds(stem))];
      const stemClauses = stem.split(STUDY_CLAUSE).filter(clause => clause.trim());
      const question = stemClauses.at(-1) || '';
      const stemNamesComparison = stemClauses.some(clause => isLaacAnticoagulant(claimText(clause)[lang], lang));
      for (const clause of stemClauses) {
        if (isLaacAnticoagulant(claimText(clause)[lang], lang) ||
            (stemNamesComparison && refersToAnticoagulantComparison(clause, lang))) {
          for (const figure of effectFigures(withoutVignetteBaseline(clause, lang))) {
            if (!laacAnticoagulantFigures.has(figure)) found.add(figure + ' not reported for LAAC versus oral anticoagulants');
          }
        }
      }
      const comparison = [stem, correct[lang], item['explanation_' + lang]].some(field =>
        isLaacAnticoagulant(claimText(field)[lang], lang)) &&
        [question, correct[lang], item['explanation_' + lang]].some(field => refersToAnticoagulantComparison(field, lang));
      if (comparison) {
        const estimates = new Set([correct[lang], item['explanation_' + lang]].flatMap(text => effectFigures(text)));
        const keyNumbers = optionFigures(correct[lang]);
        for (const figure of cited) {
          if (keyNumbers.includes(figure.split(' ').at(-1).replace(/%$/, ''))) estimates.add(figure);
        }
        for (const figure of estimates) {
          if (!laacAnticoagulantFigures.has(figure)) found.add(figure + ' not reported for LAAC versus oral anticoagulants');
        }
      }
      const expectedDeclineEffects = thresholds.length === 1 ? evidence.map(e => e.declines.get(thresholds[0])).filter(Boolean) : [];
      const fitsPopulation = e => !e.ckd.length || (groups.length
        ? groups.every(group => e.ckd.includes(group)) : new Set(e.ckd).size !== 1 || !PATIENT[lang].test(stemWords));
      if (citedCkd.size === 1 && !groups.length && PATIENT[lang].test(stemWords)) {
        found.add('vignette does not establish ' + [...citedCkd][0]);
      }
      for (const group of groups) {
        if (!citedCkd.has(group)) found.add(group + ' not covered by the citation');
      }
      for (const [field, isStem] of [[stem, true], [correct[lang], false], [item['explanation_' + lang], false]]) {
        const checked = isStem ? field.normalize('NFC').split(STUDY_CLAUSE).map(clause => withoutVignetteBaseline(clause, lang)).join(';') : field;
        const clauses = checked.split(STUDY_CLAUSE);
        const figures = isStem ? clauses.flatMap(clause => {
          const normalized = claimText(clause)[lang];
          const hasEffect = ENDPOINT_CONTEXT[lang].test(normalized) || EFFECT_CONTEXT[lang].test(normalized) || RESULT_STATEMENT.test(clause);
          return effectFigures(clause, hasEffect);
        }) : effectFigures(checked);
        for (const figure of figures) {
          if (!cited.has(figure)) found.add(figure);
          else if (evidence.length > 1 && !evidence.some(e => e.figures.includes(figure) && fitsPopulation(e))) {
            found.add(figure + ' not supported for the vignette population');
          }
          if (expectedDeclineEffects.length && pairedFigures.has(figure) && !expectedDeclineEffects.some(expected => expected.has(figure))) {
            found.add(figure + ' belongs to a different decline threshold');
          }
        }
        for (const [, n] of checked.matchAll(ABSOLUTE_RISK_LEVEL)) {
          const number = numbers(n)[0];
          if (relative && cited.has(number + '%') && !citedLevels.has(number)) found.add('absolute risk level ' + number + '%');
        }
        for (const clause of clauses) {
          const normalized = claimText(clause);
          if (isStem && !citedEgfr && ENDPOINT_CONTEXT[lang].test(normalized[lang]) && matchesClaim(egfr, normalized, lang)) {
            found.add('eGFR endpoint not cited');
          }
          if (!isStem || RESULT_STATEMENT.test(clause)) {
            for (const [, count] of clause.matchAll(RESULT_COUNT)) {
              const n = numbers(count)[0];
              if (!citedNumbers.has(n)) found.add('result figure ' + n);
              else if (evidence.length > 1 && !evidence.some(e => e.numbers.includes(n) && fitsPopulation(e))) {
                found.add('result figure ' + n + ' not supported for the vignette population');
              }
            }
          }
        }
      }
    }
    return [...found];
  }

  const ATTRIBUTION = [
    ['recommend\\w*|advises?|suggests?|should', 'khuyen (?:nghi|cao)|goi y|nen'],
    ['requir\\w*|must|mandatory', 'bat buoc|doi hoi|phai(?! (?:la|do)(?: |$))'],
    ['responsib\\w*|duties|duty', 'chiu trach nhiem|nhiem vu|dam nhiem'],
    ['simultaneous\\w*|at the same time', 'dong thoi|cung luc'],
    ['continuous\\w*|ongoing', 'lien tuc'],
  ].map(([en, vi]) => ({en: wholeWords(en), vi: wholeWords(vi)}));
  const QUALITATIVE_CLAIMS = [
    ['control\\w*|manag\\w*|maintain\\w*', 'kiem soat|quan ly|duy tri'],
    ['improv\\w*|optimi[sz]\\w*|benefits?', 'cai thien|toi uu\\w*|loi ich'],
    ['causes?|caused|causing|leads? to|enables?', 'gay ra|dan den|cho phep'],
    ['blood pressure', 'huyet ap'],
    ['ventilat\\w*', 'thong khi'],
    ['circulatory support', 'ho tro tuan hoan'],
    ['blood flow', 'luu luong mau'],
  ].map(([en, vi]) => ({en: wholeWords(en), vi: wholeWords(vi)}));
  const CLAIM_NEGATION = wholeWords('not|no|never|without|cannot');
  const CLAIM_FRAME = new Set('a an and are as at based be because been being by excerpt for from has have in is it mentions of on or our outlines says see source states describes statement such that the their them these they this those to was were which who will with'.split(' '));
  const claimContent = value => claimText(value).en.split(' ').filter(word => word && !CLAIM_FRAME.has(word))
    .map(word => word.replace(/^(perspectives?|viewpoints?)$/, 'viewpoint')
      .replace(/^approach(?:es|ing|ed)?$/, 'approach')
      .replace(/^patients?$/, 'patient')
      .replace(/^recommend(?:s|ed|ing|ation|ations)?$/, 'recommend')
      .replace(/^requires?$/, 'require'));
  const splitClaims = value => value.split(STUDY_CLAUSE).filter(clause => clause.trim());
  const qualitativeExcerpts = (excerpts, ground) => ground?.kind === 'expert_consensus' ||
    excerpts.every(quote => !numbers(quote).length);

  function unsupportedAttribution(item, ground) {
    const key = item.options[KEYS.indexOf(item.answer)];
    const quotes = citedExcerpts(item).filter(Boolean);
    if (!quotes.length) return false;
    const qualitative = qualitativeExcerpts(quotes, ground);
    const sentences = quotes.flatMap(splitClaims).map(value => ({words: claimContent(value), en: claimText(value).en}));
    const fields = [key, {en: item.explanation_en, vi: item.explanation_vi}];
    const question = {en: questionText(item, 'en'), vi: questionText(item, 'vi')};
    for (const field of [...fields, ...(qualitative ? [question] : [])]) {
      const englishText = claimText(field.en).en, vietnameseText = claimText(field.vi).vi;
      const markers = qualitative && field !== question ? [...ATTRIBUTION, ...QUALITATIVE_CLAIMS] : ATTRIBUTION;
      for (const marker of markers) {
        const english = marker.en.test(englishText), vietnamese = marker.vi.test(vietnameseText);
        if (!english && !vietnamese) continue;
        if (!sentences.some(sentence => marker.en.test(sentence.en)) || (qualitative && english !== vietnamese)) return true;
      }
    }
    const supported = value => {
      const words = claimContent(value);
      if (!words.length) return true;
      return sentences.some(sentence => {
        if (CLAIM_NEGATION.test(claimText(value).en) !== CLAIM_NEGATION.test(sentence.en)) return false;
        let position = -1;
        return words.every(word => {
          position = sentence.words.indexOf(word, position + 1);
          return position >= 0;
        });
      });
    };
    if (!qualitative) {
      return ground.kind !== 'guideline' && fields.some(field => splitClaims(field.en).some(clause =>
        ATTRIBUTION.some(marker => marker.en.test(claimText(clause).en)) && !supported(clause)));
    }
    return !claimContent(key.en).length || fields.some(field => splitClaims(field.en).some(clause => !supported(clause)));
  }

  const INSUFFICIENT_FOR_OR_AGAINST = /\binsufficient evidence to recommend for or against\b/;
  const VI_INSUFFICIENT_FOR_OR_AGAINST = /\b(?:chua|khong) (?:co )?du bang chung de (?:khuyen cao |khuyen nghi )?(?:uu tien|ung ho|thuan) (?:hay|hoac|va) (?:phan doi|chong)\b/;
  const BP_MEASURES = [
    [/\b(?:systolic|sbp)\b/, /\b(?:tam thu|sbp)\b/],
    [/\b(?:diastolic|dbp)\b/, /\b(?:tam truong|dbp)\b/],
  ];

  function guidelineCaseReason(item) {
    const primary = claimText(citedExcerpts(item)[0]).en;
    const key = item.options[KEYS.indexOf(item.answer)];
    const explanation = claimText(item.explanation_vi);
    const english = claimText(item.explanation_en);
    if (/\bdepending on patient characteristics and preferences\b/.test(primary) &&
        (!/\b(?:characteristics|individual factors)\b/.test(english.en) || !/\bpreferences\b/.test(english.en) ||
          !/\b(?:dac diem|yeu to ca nhan)\b/.test(explanation.vi) ||
          !/\b(?:lua chon|mong muon|so thich|uu tien|nguyen vong)\b/.test(explanation.vi))) return 'guideline-qualifier';
    if (INSUFFICIENT_FOR_OR_AGAINST.test(primary) &&
        (!VI_INSUFFICIENT_FOR_OR_AGAINST.test(explanation.vi) ||
          !VI_INSUFFICIENT_FOR_OR_AGAINST.test(claimText(key.vi).vi))) return 'guideline-uncertainty';
    for (const [en, vi] of [[item.stem_en, item.stem_vi], [key.en, key.vi], [item.explanation_en, item.explanation_vi]]) {
      const measuresEn = BP_MEASURES.map(([re]) => re.test(claimText(en).en));
      const measuresVi = BP_MEASURES.map(([, re]) => re.test(claimText(vi).vi));
      if (measuresEn.some(Boolean) && measuresVi.some(Boolean) &&
          measuresEn.some((present, i) => present !== measuresVi[i])) return 'guideline-translation';
    }
    return '';
  }

  const COMMUNITY = {
    en: wholeWords('community dwelling|(?:live|lives|living) in the community'),
    vi: wholeWords('song (?:doc lap )?(?:tai|trong|o) cong dong'),
  };
  const COMMUNITY_NEGATION = {
    en: wholeWords('not (?:community dwelling|living in the community)'),
    vi: wholeWords('khong song (?:doc lap )?(?:tai|trong|o) cong dong'),
  };
  const MEDIAN = {en: wholeWords('median'), vi: wholeWords('trung vi')};
  const PRIMARY_CV_EVENT = {
    en: wholeWords('primary cardiovascular events?'),
    wrongVi: wholeWords('su kien tim mach (?:chinh|so cap)|bien co tim mach so cap'),
  };
  const EXCLUSION_TERMS = [
    ['(?:established )?(?:cardiovascular disease|cvd)', 'benh tim mach'],
    ['(?:type [12] )?(?:diabetes(?: mellitus)?|t[12]dm)|diabetic', '(?:benh )?(?:dai thao duong|tieu duong)(?: (?:type|typ|tuyp|loai) [12])?'],
    ['dementia', '(?:benh )?(?:sa sut tri tue|mat tri nho)'],
    ['(?:chronic kidney disease|ckd)', '(?:benh|suy) than man(?: tinh)?|ckd'],
    ['(?:atrial fibrillation|af)', 'rung nhi'],
  ];
  const exclusionList = (terms, join) => terms + '(?: (?:(?:' + join + ') )?' + terms + ')*';
  const SOURCE_EXCLUSIONS = wholeWords('(?:with no (?:history of )?|without (?:a history of )?|excluded (?:patients |participants )?(?:with )?)(' +
    exclusionList('(?:' + EXCLUSION_TERMS.map(([en]) => en).join('|') + ')', 'and|or') + ')', 'g');
  const PATIENT_EXCLUSION = {
    en: {negation: 'with no(?: history of)?|without(?: a history of)?|no(?: history of)?|(?:does not|doesn t) have|(?:has|had) neither',
      negativeHistory: '(?:(?:a )?history of )?',
      join: 'and|or|nor', positive: 'with(?: (?:a )?history of)?|(?:has|had|have)(?: (?:a )?history of)?|history of|diagnosed with|(?:living|lives) with',
      modifier: '(?:(?:well|poorly) controlled|controlled|uncontrolled|known|newly diagnosed|long standing|longstanding|mild|moderate|severe|advanced|possible|suspected)',
      trial: '(?:the )?(?:trial|study) (?:excluded|did not enroll) (?:any patient|patients|people|adults|participants|anyone) with(?: (?:a )?history of)? ',
      passive: '(?:any patient|patients|people|adults|participants|anyone) with(?: (?:a )?history of)? ',
      passiveEnd: ' (?:was|were) (?:excluded|ineligible)(?: from (?:the )?(?:trial|study))?',
      linked: /\b(?:he|she|they) (?=(?:also |now )?(?:has|have|had|is|are|was|were|does|did|may|might|lives?)\b)/,
      own: /^(?:he|she|they|the patient)\b/},
    vi: {negation: 'khong(?: co(?: tien su(?: mac)?)?| mac| bi)?|chua(?: co| tung)?(?: mac| bi)?',
      negativeHistory: '(?:tien su(?: mac)? )?',
      join: 'va|hay|hoac|lan', positive: 'co(?: tien su(?: mac)?)?|mac|bi|da tung (?:mac|bi)',
      modifier: '(?:nghi ngo|co the|moi duoc chan doan)',
      trial: '(?:thu nghiem|nghien cuu) (?:loai tru|khong tuyen) (?:(?:nhung|cac) )?(?:nguoi|benh nhan|nguoi tham gia) (?:co(?: tien su(?: mac)?)?|mac|bi) ',
      passive: '(?:nhung|cac) (?:nguoi|benh nhan|nguoi tham gia) (?:co(?: tien su(?: mac)?)?|mac|bi) ',
      passiveEnd: ' (?:bi loai tru|khong duoc tuyen|khong du dieu kien)(?: khoi (?:thu nghiem|nghien cuu))?',
      linked: /\b(?:ong|ba|anh|co) ay (?=(?:cung |hien )?(?:co|mac|bi|la|thuoc|khong|chua)\b)/,
      own: /^(?:benh nhan|mot (?:phu nu|dan ong|nguoi \d+ tuoi)|(?:ong|ba|anh|co) ay)\b/},
  };
  function trialExclusions(excerpts, lesson) {
    const sections = lesson?.teaching?.en;
    const criteria = [sections?.design, sections?.limits].flat().filter(s => typeof s === 'string');
    const lists = [...excerpts, ...criteria].flatMap(s => splitClaims(s).flatMap(clause =>
      [...claimText(clause).en.matchAll(SOURCE_EXCLUSIONS)].map(match => match[2])));
    return EXCLUSION_TERMS.filter(([en]) => lists.some(list => wholeWords(en).test(list)));
  }

  function trialPopulationReason(item, ground) {
    const excerpts = citedExcerpts(item).map(claimText);
    const community = excerpts.some(q => COMMUNITY.en.test(q.en));
    const median = excerpts.some(q => MEDIAN.en.test(q.en));
    const primaryCvEvent = excerpts.some(q => PRIMARY_CV_EVENT.en.test(q.en));
    const exclusions = ground.trialExclusions ?? trialExclusions(ground.excerpts);
    if (community || median || primaryCvEvent) {
      for (const {en, vi} of [{en: item.stem_en, vi: item.stem_vi},
        {en: item.explanation_en, vi: item.explanation_vi}, ...item.options]) {
        const first = claimText(en).en, second = claimText(vi).vi;
        if (community && COMMUNITY.en.test(first) &&
          (!COMMUNITY.vi.test(second) || COMMUNITY_NEGATION.en.test(first) !== COMMUNITY_NEGATION.vi.test(second))) return 'trial-translation';
        if (median && MEDIAN.en.test(first) && !MEDIAN.vi.test(second)) return 'trial-translation';
        if (primaryCvEvent && PRIMARY_CV_EVENT.en.test(first) && PRIMARY_CV_EVENT.wrongVi.test(second)) return 'trial-translation';
      }
    }
    if (!exclusions.length) return '';
    for (const [i, lang] of ['en', 'vi'].entries()) {
      const {negation, negativeHistory, join, positive, modifier, trial, passive, passiveEnd, linked, own} = PATIENT_EXCLUSION[lang];
      const conditions = '(?:' + EXCLUSION_TERMS.map(pair => pair[i]).join('|') + ')';
      const terms = '(?:' + modifier + ' ){0,3}' + conditions;
      const list = exclusionList(terms, join);
      const criteria = wholeWords(trial + list + '|' + passive + list + passiveEnd, 'g');
      const negativeList = wholeWords('(?:' + negation + ') ' + exclusionList(negativeHistory + conditions, join), 'g');
      const uncertain = wholeWords('(?:' + negation + ') ' + negativeHistory + '(?:' + modifier + ' ){1,3}(' + conditions + ')', 'g');
      const present = wholeWords('(?:' + positive + ') (' + list + ')', 'g');
      const stem = projectionClauses(item['stem_' + lang], lang).map(clause => clause.replace(criteria, ' ').trim());
      const adjective = lang === 'en' && exclusions.some(([term]) => wholeWords(term).test('diabetic')) &&
        stem.some(clause => wholeWords('diabetic (?:patient|man|woman|adult)')
          .test(clause.replace(wholeWords('non diabetic|not diabetic', 'g'), ' ')));
      if (adjective || stem.some(clause => {
        const subject = namesPatient(clause, lang) || own.test(clause) ? 0 : clause.search(linked);
        if (subject < 0) return false;
        const patient = clause.slice(subject);
        const affirmed = [...patient.matchAll(uncertain), ...patient.replace(negativeList, ' ').matchAll(present)].map(match => match[2]);
        return exclusions.some(pair => affirmed.some(list => wholeWords(pair[i]).test(list)));
      })) return 'trial-exclusion';
    }
    return '';
  }

  const STEM_FACTS = [
    ['(?:stable )?coronary (?:artery |heart )?disease|cad', 'benh (?:dong )?mach vanh|cad'],
    ['stable coronary (?:artery |heart )?disease|stable cad', 'benh (?:dong )?mach vanh on dinh|cad on dinh'],
  ].map(pair => pair.map(pattern => wholeWords(pattern)));
  const STEM_DECISION = {
    en: {
      decided: wholeWords('(?<!not |never )decid(?:ed|es) to (?:use|perform|choose)'),
      considering: wholeWords('(?<!not |never )(?:consider(?:s|ing) (?:using|performing|whether to use|whether to perform)|weigh(?:s|ing) (?:the use of|whether to use))'),
    },
    vi: {
      decided: wholeWords('(?<!khong |chua |chua tung )(?:da )?quyet dinh (?:su dung|dung|thuc hien|chon)'),
      considering: wholeWords('(?<!khong |chua |khong dang )can nhac (?:su dung|dung|thuc hien|chon|giua)'),
    },
  };
  const RELATIVE_RISK = wholeWords('relative risks?|rr');
  const WRONG_RR_VI = wholeWords('ty le rui ro|ti le rui ro');

  function bilingualCaseReason(item) {
    const en = claimText(item.stem_en).en, vi = claimText(item.stem_vi).vi;
    if (STEM_FACTS.some(([english, vietnamese]) => english.test(en) !== vietnamese.test(vi))) return 'stem-parity';
    const state = (text, lang) => {
      const {decided, considering} = STEM_DECISION[lang];
      const hasDecision = decided.test(text), hasConsideration = considering.test(text);
      return hasDecision === hasConsideration ? '' : hasDecision ? 'decided' : 'considering';
    };
    const english = state(en, 'en'), vietnamese = state(vi, 'vi');
    if (english && vietnamese && english !== vietnamese) return 'stem-parity';
    if ([{en: item.stem_en, vi: item.stem_vi}, {en: item.explanation_en, vi: item.explanation_vi}, ...item.options]
      .some(field => RELATIVE_RISK.test(claimText(field.en).en) &&
        WRONG_RR_VI.test(claimText(field.vi).vi))) return 'rr-translation';
    return '';
  }

  function caseItemReason(item, ground) {
    if (!item || typeof item !== 'object' || !['theory', 'case'].includes(item.type)) return 'shape';
    if (ground.source_url) {
      if (Object.hasOwn(item, 'pmid') || item.source_url !== ground.source_url) return 'source_url';
    } else if (item.pmid !== ground.pmid || !/^[1-9][0-9]{0,8}$/.test(ground.pmid)) return 'pmid';
    if (item.quotes !== undefined) {
      if (item.type !== 'case' || item.quote !== undefined || !Array.isArray(item.quotes) || item.quotes.length !== MAX_CASE_EXCERPTS ||
          new Set(item.quotes).size !== item.quotes.length ||
          !item.quotes.every(q => text(q, LIMITS.quote) && ground.excerpts.includes(q))) return 'quote';
    } else if (!text(item.quote, LIMITS.quote) || !ground.excerpts.some(e => squash(e).includes(squash(item.quote)))) return 'quote';
    const stemMin = item.type === 'case' ? [LIMITS.caseStem, LIMITS.stem[1]] : LIMITS.stem;
    if (!['vi', 'en'].every(l => text(item['stem_' + l], stemMin) && text(item['explanation_' + l], LIMITS.explanation))) return 'text';
    if (!Array.isArray(item.options) || item.options.length !== 4 || !KEYS.includes(item.answer)) return 'options';
    if (!item.options.every(o => o && text(o.vi, LIMITS.option) && text(o.en, LIMITS.option))) return 'options';
    for (const l of ['vi', 'en']) if (new Set(item.options.map(o => squash(o[l]).toLowerCase())).size !== 4) return 'options';
    if (unsupportedNumbers(item, ground).length) return 'numbers';
    if ([item.explanation_vi, item.explanation_en].some(namesOptions)) return 'letters';
    if (unsupportedDoses(item).length) return 'dose';
    if (item.type !== 'case') return '';
    if (hasDuplicateEffectOptions(item)) return 'duplicate-options';
    const pciReason = pciEvidenceReason(item, ground);
    if (pciReason) return pciReason;
    if (unsupportedClaims(item).length) return 'claims';
    if (unsupportedCaseEffects(item).length) return 'effects';
    if (projectsGroupResult(item)) return 'projection';
    if (CLAIM_LANGUAGES.some(lang => projectionClauses(item['stem_' + lang], lang)
      .some(clause => ENROLLMENT_RECALL[lang].test(clause)))) return 'application';
    const languageReason = caseLanguageReason(item, ground);
    if (languageReason) return languageReason;
    if (unsupportedAttribution(item, ground)) return 'attribution';
    if (unsupportedComparative(item)) return 'comparative';
    if (!reportedDistractors(item).next().done) return 'ambiguous';
    if (unsupportedStemNumbers(item).length) return 'stem-numbers';
    if (hasSecondaryAnswer(item)) return 'citation-order';
    return (ground.source_url ? guidelineCaseReason(item) : trialPopulationReason(item, ground)) ||
      (repeatsTheoryEstimate(item, ground.theoryRows, ground.source_url) ? 'duplicate' : '') ||
      bilingualCaseReason(item);
  }

  const exactFields = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
  const bilingualText = (value, limit) => exactFields(value, ['en', 'vi']) &&
    CLAIM_LANGUAGES.every(lang => text(value[lang], limit)) &&
    sameSet(new Set(numbers(value.en)), new Set(numbers(value.vi)));
  const coachingQuestion = (value, lang) => value[lang].trim().endsWith('?') && !namesOptions(value[lang]);
  const wording = (value, lang) => claimText(value)[lang];
  const wordingContains = (value, phrase, lang) => (` ${wording(value, lang)} `).includes(` ${wording(phrase, lang)} `);
  const STEM_ABBREVIATION = /(?:^|[^\p{L}])(?:e\.g|i\.e|vs|etc|et al|dr|mr|mrs|ms|bs|pgs|gs|ths|ts|vd|v\.d|v\.v|[\p{Lu}])\.$/iu;
  function questionPrefix(value) {
    const end = value.match(/\?(?:\s*\([^()]*\))?\s*$/)?.index;
    if (end === undefined) return '';
    let prefix = '';
    for (const {0: mark, index} of value.slice(0, end).matchAll(/[.!?](?=\s)/g)) {
      const before = value.slice(0, index + 1);
      if (mark !== '.' || !STEM_ABBREVIATION.test(before)) prefix = before;
    }
    return prefix.trim();
  }
  const caseRetestStem = (item, prompt, lang) => `${questionPrefix(item['stem_' + lang])} ${prompt[lang]}`.trim();
  const COACHING_TIME = {
    en: /\b(before|after|at|within|over|for)\s+(\d+(?:[.,]\d+)?)\s*[-‑ ]?\s*(day|week|month|year)s?\b/gi,
    vi: /\b(truoc|sau|tai|trong|qua|suot)\s+(\d+(?:[.,]\d+)?)\s*(ngay|tuan|thang|nam)\b/g,
  };
  const TIME_PARTS = {truoc: 'before', sau: 'after', tai: 'at', trong: 'within', qua: 'over', suot: 'for',
    ngay: 'day', tuan: 'week', thang: 'month', nam: 'year'};
  const timingClaims = (value, lang) => [...(lang === 'vi' ?
    value.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').toLowerCase() : value)
    .matchAll(COACHING_TIME[lang])].map(([, relation, number, unit]) =>
    [TIME_PARTS[relation.toLowerCase()] || relation.toLowerCase(), numbers(number)[0], TIME_PARTS[unit.toLowerCase()] || unit.toLowerCase()].join(' '));
  const COACHING_ARMS = [
    {en: wholeWords('placebo'), vi: wholeWords('gia duoc')},
    {en: wholeWords('usual care|standard care'), vi: wholeWords('cham soc (?:thuong quy|tieu chuan)')},
    ...PCI_GUIDANCE,
  ];

  function coachingReason(item, ground) {
    const c = item.coaching;
    if (!exactFields(c, ['evidence_refs', 'probe_by_distractor', 'retest', 'challenge'])) return 'coaching-shape';
    const cited = citedExcerpts(item);
    if (!Array.isArray(c.evidence_refs) || !c.evidence_refs.length || c.evidence_refs.length > cited.length ||
        new Set(c.evidence_refs).size !== c.evidence_refs.length ||
        !c.evidence_refs.every(ref => Number.isInteger(ref) && ref >= 1 && ref <= cited.length)) return 'coaching-refs';
    const distractors = KEYS.filter(key => key !== item.answer);
    const key = item.options[KEYS.indexOf(item.answer)];
    const prefixes = Object.fromEntries(CLAIM_LANGUAGES.map(lang => [lang, questionPrefix(item['stem_' + lang])]));
    const originalText = lang => [item['stem_' + lang], key[lang], item['explanation_' + lang]].join(' ');
    const sharesContext = (value, lang) => {
      const original = originalText(lang);
      const originalWords = wording(original, lang);
      const words = wording(value, lang);
      return numbers(value).every(n => numbers(original).includes(n)) &&
        timingClaims(value, lang).every(time => timingClaims(original, lang).includes(time)) &&
        COACHING_ARMS.every(arm => !arm[lang].test(words) || arm[lang].test(originalWords)) &&
        CLAIMS.every(([, patterns]) => !matchesClaim(patterns, claimText(value), lang) ||
          matchesClaim(patterns, claimText(original), lang)) &&
        [...pciEndpointNames(words, lang)].every(name => pciEndpointNames(originalWords, lang).has(name)) &&
        [...significanceEndpoints(claimText(value), lang)].every(name => significanceEndpoints(claimText(original), lang).has(name));
    };
    const leaksKey = (value, lang) => wordingContains(value, key[lang].replace(/^(?:both|cả)\s+/iu, ''), lang) ||
      numbers(key[lang]).some(n => numbers(value).includes(n));
    const variant = (prompt, options = item.options, answer = item.answer, explanation = {
      en: item.explanation_en, vi: item.explanation_vi
    }, retainQuestion = false) => {
      const {coaching, ...base} = item;
      const stem = lang => retainQuestion ? `${item['stem_' + lang]} ${prompt[lang]}` : caseRetestStem(item, prompt, lang);
      return {...base, stem_en: stem('en'), stem_vi: stem('vi'),
        explanation_en: explanation.en, explanation_vi: explanation.vi, options, answer};
    };
    const validPrompt = prompt => bilingualText(prompt, LIMITS.stem) &&
      CLAIMS.every(([, pattern]) => matchesClaim(pattern, claimText(prompt.en), 'en') === matchesClaim(pattern, claimText(prompt.vi), 'vi')) &&
      CLAIM_LANGUAGES.every(lang => coachingQuestion(prompt, lang) && sharesContext(prompt[lang], lang) && !leaksKey(prompt[lang], lang));
    if (!exactFields(c.probe_by_distractor, distractors) ||
        CLAIM_LANGUAGES.some(lang => new Set(distractors.map(letter => squash(c.probe_by_distractor[letter]?.[lang]))).size !== distractors.length) ||
        distractors.some(letter => {
      const prompt = c.probe_by_distractor[letter];
      return !validPrompt(prompt) || caseItemReason(variant(prompt, item.options, item.answer, undefined, true), ground);
    })) return 'coaching-probe';
    const r = c.retest;
    if (!exactFields(r, ['prompt', 'options', 'answer', 'explanation']) || !validPrompt(r.prompt) ||
        !bilingualText(r.explanation, LIMITS.explanation) || !Array.isArray(r.options) || r.options.length !== KEYS.length ||
        !r.options.every(o => bilingualText(o, LIMITS.option)) || !KEYS.includes(r.answer)) return 'coaching-retest';
    const retest = variant(r.prompt, r.options, r.answer, r.explanation);
    const retestKey = r.options[KEYS.indexOf(r.answer)];
    if (CLAIM_LANGUAGES.some(lang =>
      !prefixes[lang] || wording(item['stem_' + lang].slice(prefixes[lang].length).replace(/\([^()]*\)\s*$/, ''), lang) === wording(r.prompt[lang], lang) ||
      sameSet(new Set(r.options.map(o => wording(o[lang], lang))), new Set(item.options.map(o => wording(o[lang], lang)))) ||
      !sharesContext(retestKey[lang], lang) || !sharesContext(r.explanation[lang], lang))) return 'coaching-retest';
    if (caseItemReason(retest, ground)) return 'coaching-retest-grounding';
    const challenge = c.challenge;
    if (!exactFields(challenge, ['distractor', 'prompt']) || !distractors.includes(challenge.distractor) ||
        !validPrompt(challenge.prompt) || caseItemReason(variant(challenge.prompt, item.options, item.answer, undefined, true), ground)) {
      return 'coaching-challenge';
    }
    return '';
  }

  function rejectReason(item, ground) {
    return caseItemReason(item, ground) ||
      (item.coaching === undefined ? '' : item.type === 'case' ? coachingReason(item, ground) : 'coaching-shape');
  }

  function unsupportedDoses(item) {
    const everything = [item.stem_vi, item.stem_en, item.explanation_vi, item.explanation_en,
      ...item.options.flatMap(o => [o.vi, o.en])].join('\n');
    const quoted = quotedDoseKeys(citedExcerpts(item));
    return doses(everything).filter(d => !quoted.has(doseKey(d)));
  }

  const validItem = (item, ground) => !rejectReason(item, ground);

  function clean(item) {
    const pick = (o, l) => squash(o[l]);
    const citation = item.quotes ? {quotes: item.quotes.slice()} : {quote: squash(item.quote)};
    const identity = item.pmid ? {pmid: item.pmid} : {source_url: item.source_url};
    return {type: item.type, ...identity, ...citation, answer: item.answer,
      stem_vi: squash(item.stem_vi), stem_en: squash(item.stem_en),
      explanation_vi: squash(item.explanation_vi), explanation_en: squash(item.explanation_en),
      options: item.options.map(o => ({vi: pick(o, 'vi'), en: pick(o, 'en')})), ai_generated: item.ai_generated !== false,
      ...(item.coaching ? {coaching: JSON.parse(JSON.stringify(item.coaching))} : {})};
  }

  function validateSet(lesson, items) {
    const ground = grounding(lesson);
    const valid = (Array.isArray(items) ? items : []).slice(0, LIMITS.items).filter(i => i?.quotes === undefined && validItem(i, ground)).map(clean);
    const types = new Set(valid.map(i => i.type));
    return types.has('theory') && types.has('case') ? valid : [];
  }

  const COURSE_VERSION = 2;
  const CASE_SET_VERSION = 3, CASES_PER_SET = 3;
  const FORMATS = ['predict', 'explain', 'critique', 'apply', 'connect'];
  const TIERS = ['easy', 'medium', 'hard'];
  const LANGS = ['vi', 'en'];
  const PRACTICE_PER_SKILL = 3;
  const hasMixedTypes = items => ['theory', 'case'].every(type => items.some(item => item?.type === type));

  const DEFINITION_QUESTION = wholeWords('(?:what|which) (?:\\w+ ){0,8}(?:end point|endpoint|outcome|composite|components?)|(?:ket cuc|tieu chi|diem cuoi|thanh phan) (?:\\w+ ){0,8}(?:nao|gi)');
  const DEFINITION_OTHER_TASK = wholeWords('how (?:many|much|long|often)|(?:what|which) (?:\\w+ ){0,4}(?:rate|ratio|estimate|risk|time point|margin|result|difference|interpretation)|bao nhieu|ty le nao');
  const questionText = (item, lang) => claimText(item['stem_' + lang].split(STUDY_CLAUSE).filter(part => part.trim()).at(-1) || '')[lang];
  const distinctiveWords = value => new Set(value.split(' ').filter(word => word.length > 2));
  function endpointAnswerWords(answer, lang) {
    const words = claimText(answer)[lang]
      .replace(/\b(?:composite of|all cause|from any cause|tong hop|hon hop|(?:do |vi )?moi nguyen nhan)\b/g, '')
      .replace(/\b(?:within|trong vong) \d+ (?:days?|weeks?|months?|years?|ngay|tuan|thang|nam)\b.*$/, '');
    return distinctiveWords(words);
  }
  const substantialOverlap = (a, b, min = 1) =>
    [...a].filter(word => b.has(word)).length >= Math.max(min, Math.max(a.size, b.size) * 0.65);
  const FOCUSES = [
    ['how many|how much', 'bao nhieu'],
    ['why|purpose|aim|goal', 'vi sao|tai sao|muc dich|muc tieu'],
    ['scope|population|(?:what|which) patients?', 'pham vi|doi tuong|benh nhan nao'],
    ['whose|who|roles?|duties|responsib\\w*', 'ai|vai tro|nhiem vu|trach nhiem'],
    ['recommend\\w*|what should', 'khuyen (?:nghi|cao)|nen lam gi'],
  ].map(([en, vi]) => ({en: wholeWords(en), vi: wholeWords(vi)}));
  function sameConcept(questionA, questionB, keyA, keyB, lang) {
    const tokens = value => lang === 'en' ? new Set(claimContent(value)) : distinctiveWords(value);
    if (FOCUSES.some(focus => focus[lang].test(questionA) !== focus[lang].test(questionB))) return false;
    const first = tokens(keyA), second = tokens(keyB);
    if (first.size && first.size === second.size && [...first].every(word => second.has(word))) return true;
    return substantialOverlap(first, second, 2) && substantialOverlap(tokens(questionA), tokens(questionB), 2);
  }

  function keyedRatio(item, excerpt) {
    const key = item.options[KEYS.indexOf(item.answer)].en;
    const named = effectFigures(key, false);
    const figures = numbers(key);
    if (figures.length !== 1) return '';
    const [value] = figures;
    if (numbers(excerpt).filter(n => n === value).length !== 1) return '';
    const sourceRatio = effectFigures(excerpt, false).find(figure => figure.endsWith(' ' + value));
    if (named.length) return named[0] === sourceRatio ? sourceRatio : '';
    if (!/^\s*\d+(?:[.,]\d+)?\s*$/.test(key)) return '';
    return sourceRatio && (effectFigures(item.explanation_en, false).includes(sourceRatio) ||
      new RegExp('\\b(?:' + Object.keys(RATIO_KIND).filter(measure => RATIO_KIND[measure] === sourceRatio.split(' ')[0])
        .concat(sourceRatio.split(' ')[0]).join('|') + ')\\b', 'i').test(questionText(item, 'en'))) ? sourceRatio : '';
  }

  function nearDuplicateCase(a, b, ground) {
    const [primary] = citedExcerpts(a);
    if (primary !== citedExcerpts(b)[0]) return false;
    const ratio = keyedRatio(a, primary);
    if (ratio && ratio === keyedRatio(b, primary)) return true;
    return CLAIM_LANGUAGES.some(lang => {
      const key = item => item.options[KEYS.indexOf(item.answer)][lang];
      const aq = questionText(a, lang), bq = questionText(b, lang);
      const first = effectFigures(key(a)), second = effectFigures(key(b));
      if (first.length && first.join(' ') === second.join(' ') &&
        substantialOverlap(distinctiveWords(aq), distinctiveWords(bq))) return true;
      if ([aq, bq].every(q => DEFINITION_QUESTION.test(q) && !DEFINITION_OTHER_TASK.test(q)) &&
          substantialOverlap(endpointAnswerWords(key(a), lang), endpointAnswerWords(key(b), lang), 4)) return true;
      return qualitativeExcerpts(citedExcerpts(a), ground) && qualitativeExcerpts(citedExcerpts(b), ground) &&
        sameConcept(aq, bq, key(a), key(b), lang);
    });
  }

  const theoryFigures = text => [...text.matchAll(/(?<![\p{L}\p{N}.,])\d+(?:,\d{3})*(?:[.,]\d+)?%?(?![\p{L}\p{N}]|[.,]\d)/gu)]
    .map(([value]) => Number(value.replace(/,(?=\d{3}(?:[,%.]|$))/g, '').replace(',', '.').replace('%', '')) + (value.endsWith('%') ? '%' : ''));

  function repeatsTheoryEstimate(item, rows, sourceUrl) {
    if (!rows?.length) return false;
    const cited = citedExcerpts(item);
    const key = item.options[KEYS.indexOf(item.answer)].en.trim();
    const bare = key.match(/^(?:[<≥]\s*)?(\d+(?:[.,]\d+)?)\s*(?:mm\s*Hg)?$/i)?.[1];
    const figures = theoryFigures(key);
    if (!figures.length) return false;
    const estimates = effectFigures(key, false);
    const asksForNumber = wholeWords('how (?:much|many)|what (?:was|is) the (?:reported |pooled )?(?:estimate|relative risk|hazard ratio|odds ratio|rate|percentage|value|number)')
      .test(questionText(item, 'en'));
    const numericChoices = item.options.filter(option => theoryFigures(option.en).length).length > 1;
    return rows.some(row => {
      if (row.kind === 'wording' || !cited.includes(row.quote)) return false;
      if (sourceUrl && bare === row.answer) return true;
      const [answer] = theoryFigures(row.answer);
      return (bare || asksForNumber || numericChoices || estimates.some(estimate => estimate.endsWith(' ' + answer))) &&
        answer !== undefined && figures.includes(answer) &&
        theoryFigures(row.quote).filter(value => value === answer).length === 1;
    });
  }

  function validateCaseSet(lesson, set, expectedCount = CASES_PER_SET, theoryRows) {
    if (lesson?.quiz_mode !== 'source_excerpt' || set?.version !== CASE_SET_VERSION ||
        !Number.isInteger(expectedCount) || expectedCount < CASES_PER_SET || expectedCount > 6 ||
        typeof set.set_id !== 'string' || !set.set_id.trim() || !Array.isArray(set.items) || set.items.length !== expectedCount) return null;
    const ground = {...grounding(lesson), theoryRows};
    const seen = {vi: new Set(), en: new Set()};
    const items = [];
    for (const item of set.items) {
      if (item?.type !== 'case') return null;
      const excerpts = citedExcerpts(item);
      if (!Array.isArray(excerpts) || !excerpts.every(q => ground.excerpts.includes(q))) return null;
      const cited = {...ground, title: '', excerpts};
      if (rejectReason(item, cited)) return null;
      const parsed = {...clean(item), ...(item.quotes ? {} : {quote: item.quote}), ai_generated: true};
      if (items.some(previous => nearDuplicateCase(previous, parsed, ground))) return null;
      for (const lang of ['vi', 'en']) {
        const key = parsed['stem_' + lang].toLowerCase();
        if (seen[lang].has(key)) return null;
        seen[lang].add(key);
      }
      items.push(parsed);
    }
    return {version: CASE_SET_VERSION, set_id: set.set_id, model: set.model, items};
  }

  function courseItemReason(item, ground) {
    const reason = rejectReason(item, {...ground, title: '', excerpts: [item?.quote]});
    if (reason) return reason;
    if (!FORMATS.includes(item.format) || !TIERS.includes(item.tier)) return 'shape';
    if (item.phase === 'practice' && LANGS.some(l => {
      const hint = item['hint_' + l];
      const answer = squash(item.options[KEYS.indexOf(item.answer)][l]).toLowerCase();
      return !text(hint, [12, 300]) || !hint.trim().endsWith('?') || namesOptions(hint) ||
        squash(hint).toLowerCase().includes(answer) || squash(hint).toLowerCase() === squash(item['stem_' + l]).toLowerCase() ||
        doses(hint).some(d => !quotedDoseKeys([item.quote]).has(doseKey(d)));
    })) return 'hint';
    return '';
  }

  function validateCourse(lesson, set) {
    if (lesson?.quiz_mode !== 'source_excerpt' || set?.version !== COURSE_VERSION || typeof set.set_id !== 'string' || !set.set_id.trim() ||
        !Array.isArray(set.skills) || set.skills.length < 4 || set.skills.length > 10 ||
        !Array.isArray(set.items) || !set.skills.every(s => s && LANGS.every(l => text(s[l], [3, 100])))) return null;
    const {skills, items} = set;
    const ground = grounding(lesson);
    const diagnosis = items.filter(i => i?.phase === 'diagnostic');
    if (diagnosis.length < 3 || diagnosis.length > 5 ||
        items.length !== diagnosis.length + skills.length * (PRACTICE_PER_SKILL + 1) + 1) return null;
    if (!LANGS.every(l => new Set(skills.map(s => squash(s[l]).toLowerCase())).size === skills.length)) return null;
    const seen = {vi: new Set(), en: new Set()}, covered = {diagnostic: new Set(), final: new Set()};
    const practice = skills.map(() => []);
    const cleaned = [];
    let tier = -1, phase = 0, integration = 0;
    for (const item of items) {
      if (!item || typeof item.quote !== 'string' || !ground.excerpts.some(e => e.includes(item.quote)) ||
          courseItemReason(item, ground)) return null;
      const p = ['diagnostic', 'practice', 'final'].indexOf(item.phase);
      const t = TIERS.indexOf(item.tier);
      if (p < phase) return null;
      phase = p;
      const idx = item.skill;
      if (idx === null) {
        if (p !== 2 || item.format !== 'connect' || ++integration > 1) return null;
      } else {
        if (!Number.isInteger(idx) || !skills[idx]) return null;
        if (p === 1) practice[idx].push(item);
        else {
          if (covered[item.phase].has(idx)) return null;
          covered[item.phase].add(idx);
        }
      }
      if (p === 0) {
        if (t < tier) return null;
        tier = t;
      }
      for (const l of LANGS) {
        const stem = squash(item['stem_' + l]).toLowerCase();
        if (seen[l].has(stem)) return null;
        seen[l].add(stem);
      }
      const base = clean(item);
      if (rejectReason(base, {...ground, title: '', excerpts: [item.quote]})) return null;
      cleaned.push({...base, quote: item.quote, phase: item.phase, skill: idx, format: item.format, tier: item.tier,
        ...(p === 1 ? {hint_vi: squash(item.hint_vi), hint_en: squash(item.hint_en)} : {})});
    }
    if (diagnosis[0].tier !== 'easy' || tier !== 2 || integration !== 1 || covered.final.size !== skills.length ||
        practice.some(group => group.length !== PRACTICE_PER_SKILL ||
          group.filter(q => q.tier === 'hard').length < 2 || !hasMixedTypes(group)) ||
        !items.some(i => i.phase === 'final' && i.type === 'case') ||
        !FORMATS.every(f => items.some(i => i.format === f))) return null;
    return {version: COURSE_VERSION, set_id: set.set_id, model: set.model,
      skills: skills.map(s => ({vi: squash(s.vi), en: squash(s.en)})), items: cleaned};
  }

  const subskill = (item, sourceKind) => item.type === 'case' ? 3 : sourceKind === 'guideline' ? 0 : 1;

  function question(item, lang, slotIdx, variantIdx, sourceId, difficulty, sourceKind, required, guidelineLabel) {
    const l = lang === 'en' ? 'en' : 'vi', en = l === 'en';
    const offset = (variantIdx + Math.floor(variantIdx / 4)) % 4, correctIdx = KEYS.indexOf(item.answer);
    const order = KEYS.map((_, j) => (j - offset + correctIdx + 4) % 4);
    const correct = KEYS[order.indexOf(correctIdx)];
    const label = item.type === 'case' ? (en ? 'Clinical case' : 'Tình huống lâm sàng') : (en ? 'Theory' : 'Lý thuyết');
    const ai = item.ai_generated !== false;
    const sourceUrl = item.pmid ? '' : item.source_url;
    const citation = sourceUrl ? guidelineLabel || sourceUrl : `PMID ${item.pmid}`;
    const quotes = sourceUrl ? citedExcerpts(item) : [item.quote];
    const quoted = sourceUrl ? quotes.join('” “') : item.quote;
    return {
      question: `${label} (${citation}): ${item['stem_' + l]}`,
      options: KEYS.map((key, j) => ({key, text: item.options[order[j]][l]})), correct_key: correct,
      explanation: `${en ? 'Correct answer' : 'Đáp án đúng'}: ${correct}. ${item['explanation_' + l]} “${quoted}” (${citation}).` +
        (ai ? ` ${AI_NOTE[l]}` : ''),
      source_quote: quotes[0], ...(sourceUrl ? {source_url: sourceUrl} : {source_pmid: item.pmid}),
      ai_generated: ai, case_type: item.type,
      option_ids: Object.fromEntries(KEYS.map((key, j) => [key, String(order[j])])),
      generation: {slot_idx: slotIdx, variant_idx: variantIdx, source_id: sourceId, difficulty},
      question_kind: item.type === 'case' ? 'case' : 'theory', difficulty, subskill_idx: subskill(item, sourceKind),
      required_subskills: required
    };
  }

  function startCourse(course) {
    return {stage: course.compact ? 'practice' : 'diagnostic', ...(course.compact ? {compact: true} : {}),
      index: 0, attempts: 0, result: '', review: false, used: [], history: [], revealed: {},
      skills: course.skills.map(() => ({level: 0, checks: [], last: -1})), final: []};
  }

  function courseQuestion(course, state, lang) {
    const item = course.items[state?.index];
    const previous = (state.history || []).slice(0, state.result ? -1 : undefined);
    const variant = state.index + previous.filter(i => i === state.index).length;
    return item ? question(item, lang, 0, variant, '', item.tier, '', [], course.guidelineCitation) : null;
  }

  function courseFollowUp(course, state, lang) {
    const item = course.items[state?.index];
    const coaching = item?.coaching;
    if (!coaching || !state.followUp) return null;
    const vi = lang === 'vi';
    const t = (v, e) => vi ? v : e;
    const selected = () => courseQuestion(course, state, lang).options.find(option => option.key === state.choice)?.text;
    const answer = () => item.options[KEYS.indexOf(item.answer)][lang];
    const choose = (title, prompt, choices, action) => {
      const offset = (state.index + (state.history?.length || 0) + state.attempts) % choices.length;
      return {title, prompt, options: choices.map((_, i) => {
        const value = (i + offset) % choices.length;
        return {action, value: String(value), text: choices[value][lang]};
      })};
    };
    if (state.followUp === 'evidence') {
      return choose(t('Giải thích lựa chọn', 'Support your choice'),
        t(`Bạn chọn “${selected()}”. Trích đoạn hoặc cách đối chiếu nào giúp kiểm tra lựa chọn này?`,
          `You chose “${selected()}”. Which excerpt or reason lets you check that choice?`), coaching.evidence, 'evidence');
    }
    if (state.followUp === 'probe') {
      const current = courseQuestion(course, state, lang);
      const earlier = current.options.find(option => option.key === state.missedChoice)?.text;
      const probe = coaching.probe_by_distractor?.[KEYS[Number(current.option_ids[state.missedChoice])]];
      if (probe) return {title: t('Chưa đúng. Xem lại một chi tiết', 'Not quite. Check one detail'),
        question: item['stem_' + lang],
        prompt: t(`Bạn vừa chọn “${earlier}”. ${probe.vi}`, `You chose “${earlier}”. ${probe.en}`),
        options: current.options.map(option => ({action: 'answer', value: option.key, text: option.text}))};
      return choose(t('Chưa đúng. Xem lại một chi tiết', 'Not quite. Check one detail'),
        t(`Để kiểm tra “${earlier}”, hãy xác định đúng cụm từ bao quanh chỗ trống. Cụm nào cần đối chiếu?`,
          `To check “${earlier}”, locate the words around the blank. Which source phrase do you need to check?`), coaching.context, 'probe');
    }
    if (state.followUp === 'challenge') {
      const authored = coaching.challenge.prompt;
      const alternative = authored ? item.options[KEYS.indexOf(coaching.challenge.distractor)][lang] : '';
      return {title: t('Thử bảo vệ lựa chọn', 'Defend your choice'),
        prompt: authored ? t(`Bạn chọn “${selected()}”. Một cách hiểu khác là “${alternative}”. ${authored.vi}`,
          `You chose “${selected()}”. Another interpretation is “${alternative}”. ${authored.en}`) :
          t(`Bạn chọn “${selected()}”. Nếu dùng trích đoạn “${coaching.challenge}” để đối chiếu, bạn giữ hay đổi lựa chọn?`,
          `You chose “${selected()}”. If someone pointed to “${coaching.challenge}” as evidence, would you keep or change your answer?`),
        options: [{action: 'defend', value: 'keep', text: t('Giữ và chọn bằng chứng', 'Keep and cite evidence')},
          {action: 'defend', value: 'change', text: t('Xem lại lựa chọn', 'Reconsider my answer')}]};
    }
    if (state.followUp === 'transfer') {
      if (coaching.retest) {
        const r = coaching.retest;
        return {...choose(t('Kiểm tra lại từ góc khác', 'Try a different angle'),
          caseRetestStem(item, r.prompt, lang), r.options, 'transfer'),
          result: state.transferResult, keyValue: String(KEYS.indexOf(r.answer)), explanation: r.explanation[lang]};
      }
      return {...choose(t('Kiểm tra lại từ góc khác', 'Try a different angle'),
        t(`Trong nguồn, cụm từ nào đi liền với “${answer()}”?`, `In the source, which words appear next to “${answer()}”?`),
        coaching.transfer, 'transfer'), result: state.transferResult};
    }
    return null;
  }

  function spacedRecall(state, index) {
    if (!(index in state.revealed)) return true;
    const since = Math.max(state.revealed[index], state.history.lastIndexOf(index) + 1);
    return new Set(state.history.slice(since)).size >= 2;
  }

  function selectRecall(state, candidates) {
    return candidates.find(i => !(i in state.revealed)) ??
      candidates.find(i => spacedRecall(state, i));
  }

  function nextAssessment(course, state) {
    const slots = course.items.flatMap((q, i) => q.phase === 'final' ? [i] : []);
    if (state.final.length === slots.length) return false;
    let index = slots[state.final.length];
    if (state.finalFailed) {
      const completed = new Set(state.final.map(attempt => course.items[attempt.index].skill));
      index = undefined;
      for (const slot of slots) {
        const {skill, tier, type} = course.items[slot];
        if (completed.has(skill)) continue;
        const alternatives = skill === null ? [] : course.items.flatMap((q, i) =>
          i !== slot && q.phase !== 'diagnostic' && q.skill === skill && q.type === type &&
          TIERS.indexOf(q.tier) >= TIERS.indexOf(tier) ? [i] : [])
          .sort((a, b) => Number(state.used.includes(a)) - Number(state.used.includes(b)));
        index = selectRecall(state, [slot, ...alternatives]);
        if (index != null) break;
      }
    }
    Object.assign(state, {stage: index == null ? 'exhausted' : 'final', index: index ?? -1});
    return true;
  }

  function nextPractice(course, state, revisit) {
    const practice = course.items.map((item, i) => ({...item, i})).filter(q => q.phase === 'practice');
    if (state.remediation?.length) {
      const hard = practice.filter(q => state.remediation.includes(q.skill) && q.tier === 'hard').map(q => q.i);
      const gap = practice.map(q => q.i).filter(i => !hard.includes(i) && !state.history.slice(-2).includes(i));
      const index = selectRecall(state, hard) ?? selectRecall(state, gap);
      Object.assign(state, {stage: index == null ? 'exhausted' : 'practice', index: index ?? -1, review: false, coached: true});
      return;
    }
    let candidates = practice.filter(q => !state.used.includes(q.i));
    const practiceCount = state.used.filter(i => course.items[i].phase === 'practice').length;
    const spaced = practiceCount % 3 === 2;
    const focus = revisit ?? (Number.isInteger(state.focus) ? state.focus : null);
    const reviews = spaced ? candidates.filter(q => {
      const s = state.skills[q.skill];
      return s.last >= 0 && s.last < state.used.length - 2 && s.level > 0;
    }) : [];
    if (reviews.length && focus == null) candidates = reviews;
    else if (candidates.some(q => q.skill === focus)) candidates = candidates.filter(q => q.skill === focus);
    const requested = candidates.filter(q => q.tier === state.prefer);
    if (requested.length) candidates = requested;
    const placement = q => practiceCount === 0 && state.skills[q.skill].diagnostic === false ? 0 : 1;
    candidates.sort((a, b) => placement(a) - placement(b) || state.skills[a.skill].level - state.skills[b.skill].level ||
      state.skills[a.skill].last - state.skills[b.skill].last);
    const next = candidates[0];
    state.stage = next ? 'practice' : 'exhausted';
    state.index = next?.i ?? -1;
    state.review = Boolean(next && reviews.some(q => q.i === next.i));
    state.coached = Boolean(next && revisit === next.skill);
    delete state.focus;
    delete state.prefer;
  }

  function compactTurn(course, previous, action, value, lang) {
    if (!previous?.compact || action === 'restart') return startCourse(course);
    const state = JSON.parse(JSON.stringify(previous));
    const item = course.items[state.index];
    if (state.stage === 'final_review' && action === 'next') {
      Object.assign(state, {stage: 'practice', index: 0, attempts: 0, result: '', review: true, replay: true, final: []});
      return state;
    }
    if (!item) return state;
    const final = state.stage === 'final', count = course.items.length;
    if (action === 'next' && state.result) {
      if (!final && state.result === 'wrong' && (item.coaching?.transfer || item.coaching?.retest) &&
          !state.transferResult && state.followUp !== 'transfer') {
        state.followUp = 'transfer';
        return state;
      }
      if (state.followUp === 'transfer' && !state.transferResult) return state;
      Object.assign(state, {attempts: 0, result: ''});
      for (const field of ['followUp', 'choice', 'missedChoice', 'challenged', 'transferResult']) delete state[field];
      if (final && state.final.length === count) {
        state.final = state.final.filter(a => !a.correct);
        Object.assign(state, {index: -1, stage: state.final.length ? 'final_review' : 'mastered', finalFailed: Boolean(state.final.length)});
      } else if (final) {
        state.index = (state.index + 1) % count;
      } else if (state.review && !state.replay && !state.index) {
        Object.assign(state, {stage: 'final', index: 1, review: false});
      } else if (state.index + 1 < count) {
        state.index++;
      } else if (count >= 3) {
        if (state.replay) Object.assign(state, {stage: 'final', index: 0, review: false, replay: false});
        else Object.assign(state, {index: 0, review: true});
      } else Object.assign(state, {stage: 'exhausted', index: -1});
      return state;
    }
    const acceptFollowUp = () => courseFollowUp(course, state, lang)?.options.some(option => option.action === action && option.value === value);
    if (state.followUp === 'transfer') {
      if (!state.transferResult && acceptFollowUp()) {
        const keyValue = courseFollowUp(course, state, lang).keyValue ?? '0';
        state.transferResult = value === keyValue ? 'correct' : 'wrong';
      }
      return state;
    }
    if (state.result) return state;
    const coaching = item.coaching;
    let correct, choice = value;
    if (coaching && state.followUp === 'evidence' && acceptFollowUp()) {
      choice = state.choice;
      correct = (coaching.evidenceKeys ?? ['0']).includes(value) && courseQuestion(course, state, lang).correct_key === choice;
      if (!final && correct && !state.attempts && !state.review && !state.challenged &&
          coaching.challenge && (coaching.retest ? course.items.slice(0, state.index).filter(q => q.coaching?.retest).length : state.index) % 3 === 0) {
        state.challenged = true;
        state.followUp = 'challenge';
        return state;
      }
    } else if (coaching && state.followUp === 'challenge' && acceptFollowUp()) {
      if (value === 'keep') state.followUp = 'evidence';
      else { delete state.followUp; delete state.choice; }
      return state;
    } else if (coaching && state.followUp === 'probe' && acceptFollowUp()) {
      if (coaching.probe_by_distractor) {
        state.choice = value;
        state.followUp = 'evidence';
        return state;
      }
      if (value === '0') {
        delete state.followUp;
        return state;
      }
      correct = false;
    } else if (!state.followUp && action === 'answer' && KEYS.includes(value)) {
      if (coaching) {
        state.choice = value;
        state.followUp = 'evidence';
        return state;
      }
      correct = courseQuestion(course, state, lang).correct_key === value;
    } else return state;
    delete state.followUp;
    delete state.choice;
    if (!final && !correct && !state.attempts) {
      state.attempts = 1;
      state.missedChoice = choice;
      if (coaching?.context || coaching?.probe_by_distractor && choice !== courseQuestion(course, state, lang).correct_key) state.followUp = 'probe';
      return state;
    }
    if (final) state.final.push({index: state.index, correct: correct && spacedRecall(state, state.index)});
    else {
      const skill = state.skills[item.skill];
      if (!state.used.includes(state.index)) {
        state.used.push(state.index);
        const evidence = citedExcerpts(item)[0];
        if (correct && !state.attempts && !skill.checks.some(c => c.index === state.index || c.evidence === evidence)) {
          skill.checks.push({index: state.index, evidence});
          if (skill.checks.length >= 2) skill.level = item.type === 'case' ? 4 : 3;
        }
      }
      state.revealed[state.index] = state.history.length + 1;
    }
    state.history.push(state.index);
    state.result = correct ? 'correct' : 'wrong';
    return state;
  }

  function courseTurn(course, previous, action, value, lang) {
    if (course.compact) return compactTurn(course, previous, action, value, lang);
    if (!previous || action === 'restart') return startCourse(course);
    const state = JSON.parse(JSON.stringify(previous));
    state.history ??= state.used.slice();
    state.revealed ??= Object.fromEntries(state.used.filter(i => course.items[i].phase === 'practice' ||
      (state.finalFailed && course.items[i].phase === 'final')).map(i => [i, state.history.indexOf(i) + 1]));
    if (state.stage === 'final_review') {
      if (action === 'next') {
        for (const {index} of state.final) state.revealed[index] = state.history.length;
        state.final = [];
        nextPractice(course, state, null);
      }
      return state;
    }
    const item = course.items[state.index];
    if (state.stage === 'practice' && action === 'focus' && course.skills[value]) {
      state.focus = value;
      if (!state.attempts && !state.result && state.used.every(i => course.items[i].phase === 'diagnostic')) {
        nextPractice(course, state, null);
      }
      return state;
    }
    if (state.stage === 'practice' && (value === 'medium' || value === 'hard') && action === 'difficulty') {
      state.prefer = value;
      return state;
    }
    if (!item) return state;
    const skill = state.skills[item.skill];
    if (action === 'next' && state.result) {
      const result = state.result;
      const failedReview = state.stage === 'practice' && state.review && state.attempts > 0;
      Object.assign(state, {attempts: 0, result: '', review: false});
      if (state.stage === 'diagnostic' && course.items[state.index + 1]?.phase === 'diagnostic') {
        state.index++;
      } else if (state.stage === 'final' && nextAssessment(course, state)) {
        return state;
      } else if (state.stage === 'final' && state.final.every(attempt => attempt.correct)) {
        Object.assign(state, {stage: 'mastered', index: -1});
      } else if (state.stage !== 'final' && !state.remediation?.length && state.skills.every(s => s.level >= 4)) {
        state.final = [];
        nextAssessment(course, state);
      } else if (state.stage === 'final') {
        const missed = state.final.filter(attempt => !attempt.correct);
        const affected = missed.map(attempt => course.items[attempt.index].skill);
        state.remediation = affected.includes(null) ? state.skills.map((_, i) => i) : affected;
        for (const i of state.remediation) state.skills[i].level = 3;
        Object.assign(state, {stage: 'final_review', index: -1, final: missed, finalFailed: true});
      } else {
        nextPractice(course, state, failedReview || result === 'wrong' || result === 'told' ? item.skill : null);
      }
      return state;
    }
    if (state.result || (action !== 'answer' && action !== 'tell') ||
        (action === 'answer' && !KEYS.includes(value)) || (action === 'tell' && state.stage !== 'practice')) return state;
    const correct = action === 'answer' && courseQuestion(course, state, lang).correct_key === value;
    const independent = correct && state.attempts === 0 && !state.used.includes(state.index);
    if (state.stage === 'practice' && action === 'answer' && !correct && !state.attempts) {
      state.attempts = 1;
      if (state.review && skill) { skill.level = Math.max(0, skill.level - 1); skill.checks = []; }
      return state;
    }
    if (state.stage === 'practice' && state.remediation?.includes(item.skill) && item.tier === 'hard' &&
        correct && !state.attempts && spacedRecall(state, state.index)) {
      skill.level = 4;
      state.remediation = state.remediation.filter(i => i !== item.skill);
    } else if (state.stage !== 'final' && skill && independent && !state.remediation?.includes(item.skill)) {
      skill.checks.push({level: TIERS.indexOf(item.tier) + 2, unprompted: !state.coached});
      if (skill.checks.length >= 2) {
        for (let target = 4; target > skill.level; target--) {
          const qualifying = skill.checks.filter(check => check.level >= target);
          if (qualifying.length >= 2 && qualifying.some(check => check.unprompted)) {
            skill.level = target;
            break;
          }
        }
      }
    }
    if (skill) skill.last = state.used.length;
    if (state.stage === 'diagnostic') skill.diagnostic = correct;
    if (!state.used.includes(state.index)) state.used.push(state.index);
    if (state.stage === 'final') state.final.push({index: state.index, correct: correct && spacedRecall(state, state.index)});
    state.history.push(state.index);
    if (state.stage === 'practice') state.revealed[state.index] = state.history.length;
    state.result = action === 'tell' ? 'told' : correct ? 'correct' : 'wrong';
    return state;
  }

  return {grounding, clean, rejectReason, courseItemReason, unsupportedNumbers, unsupportedStemNumbers, doses, unsupportedDoses, unsupportedClaims, unsupportedCaseEffects, reportedDistractors, validItem, validateSet, validateCourse,
    question, subskill, startCourse, courseQuestion, courseFollowUp, courseTurn, AI_NOTE, LIMITS, TIERS, COURSE_VERSION, PRACTICE_PER_SKILL, hasMixedTypes,
    citedExcerpts, caseRetestStem, nearDuplicateCase, validateCaseSet, CASE_SET_VERSION, CASES_PER_SET, MAX_CASE_EXCERPTS};
})();
if (typeof module !== 'undefined') module.exports = CaseQuiz;
