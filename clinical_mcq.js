/* Offline mirror of clinical_mcq.py and socratic_quiz.py. No AI answer keys. */
const ClinicalQuiz = (() => {
  const distractors = typeof module !== 'undefined' ? require('./clinical_distractors.js') : ClinicalDistractors;
  const cases = typeof module !== 'undefined' ? require('./case_quiz.js') : CaseQuiz;
  const normalized = s => String(s).toLowerCase().replace(/đ/g,'d').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
  function alternatives(text,numericOnly=false,target=null) {
    target=target||distractors.numericTargets(text).find(t=>t.numeric||!numericOnly);
    if(!target)return null;
    const {start,end,value:original}=target;let replacements;
    if (!target.numeric) {
      replacements=['I','IIa','IIb','III'].filter(x=>x.toLowerCase()!==original.toLowerCase()).slice(0,3);
    }
    else {
      const number=Number(original.replace(',','.')), decimals=(original.split(/[.,]/)[1]||'').length;
      const delta=number<2 && decimals ? 0.1 : (decimals && number<10 ? 0.5 : (number>=20 ? 5 : 1));
      const offsets=number>=85?[-1,-2,-3]:(number>delta?[-1,1,2]:[1,2,3]);
      replacements=offsets.map(i=>(number+delta*i).toFixed(decimals).replace('.',original.includes(',') ? ',' : '.'));
    }
    return [[text,original],...replacements.map(r=>[text.slice(0,start)+r+text.slice(end),r])];
  }
  const sourceIdentity = source => source?.pmid || source?.source_url;
  const wordingGroups = [
    ['surgeon', 'anesthesiologist', 'perfusionist', 'intensivist', 'cardiologist', 'radiologist', 'neurologist'],
    ['single-lung ventilation', 'two-lung ventilation', 'continuous positive airway pressure', 'high-flow nasal oxygen'],
    ['aortic surgery', 'mitral valve repair', 'coronary artery bypass grafting', 'pulmonary endarterectomy', 'catheter ablation'],
    ['adults with hypertension', 'adults with diabetes', 'adults with atrial fibrillation', 'adults with chronic kidney disease', 'adults with heart failure'],
    ['is recommended', 'should be considered', 'may be considered', 'is not recommended'],
  ];
  function validWordingChoices(quote, answer, choices) {
    if (!Array.isArray(choices) || choices.length !== 3 || !choices.every(choice => typeof choice === 'string')) return false;
    const values = [answer, ...choices].map(value => value.toLowerCase());
    if (new Set(values).size !== 4 || !wordingGroups.some(group => values.every(value => group.includes(value)))) return false;
    const occurrences = value => [...quote.toLowerCase().matchAll(new RegExp('(?<![\\p{L}\\p{N}_])' + value + '(?![\\p{L}\\p{N}_])', 'gu'))].length;
    return occurrences(values[0]) === 1 && values.slice(1).every(value => occurrences(value) === 0);
  }
  const sourceReviewKey = item => item.kind === 'wording' ? JSON.stringify([item.quote, item.start]) : item.quote;
  const guidelineSource = primary => primary.lesson_format === 'single_source'
    ? (primary.primary_source?.kind === 'guideline' ? primary.primary_source : null)
    : primary.guideline_evolution?.current_guideline;
  function sourceItems(primary) {
    if (primary?.quiz_mode!=='source_excerpt'||!Array.isArray(primary.quiz_items)) return [];
    const guideline=primary.guideline_evolution?.current_guideline?.pmid;
    const recommendation=primary.guideline_evolution?.recommendation_id, evidence=primary.supporting_evidence;
    const allowed=new Set([primary.lesson_format==='single_source'?primary.primary_source?.pmid:guideline]);
    const source=guidelineSource(primary);
    const guidelineUrl=['single_source','single_guideline'].includes(primary.lesson_format) && source?.kind==='guideline' &&
      !source.pmid && typeof source.source_url==='string' && source.source_url.startsWith('https://')
      ? source.source_url : null;
    if (primary.lesson_format!=='single_source'&&guideline&&recommendation&&evidence?.guideline_pmid===guideline&&evidence.recommendation_id===recommendation) allowed.add(evidence.pmid);
    return primary.quiz_items.map((item,i)=>[i,item]).filter(([,item])=>{
      if (!item) return false;
      const {pmid,quote,answer,start,distractors}=item;
      if (Object.hasOwn(item,'source_url')) {
        if (Object.hasOwn(item,'pmid')||!guidelineUrl||item.source_url!==guidelineUrl) return false;
      } else if (typeof pmid!=='string'||pmid.trim()!==pmid||!/^[1-9][0-9]{0,8}$/.test(pmid)||!allowed.has(pmid)) return false;
      const source=primary.quiz_source_texts?.[sourceIdentity(item)];
      if (typeof quote!=='string'||!quote.trim()||!Array.isArray(source)||!source.includes(quote)) return false;
      if (typeof answer!=='string'||!answer||!Number.isInteger(start)||start<0) return false;
      const chars=Array.from(quote),end=start+Array.from(answer).length, alnum=/[\p{L}\p{N}]/u;
      if (chars.slice(start,end).join('')!==answer||alnum.test(chars[start-1]||'')||alnum.test(chars[end]||'')) return false;
      if (item.kind === 'wording') return primary.lesson_format === 'single_source' && validWordingChoices(quote, answer, distractors);
      if (![...quote.matchAll(/[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?%?/g)].some(m=>m[0]===answer&&Array.from(quote.slice(0,m.index)).length===start)) return false;
      return Array.isArray(distractors)&&distractors.length===3&&distractors.every(c=>typeof c==='string'&&
        c.trim()===c&&/^[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?%?$/.test(c)&&c.endsWith('%')===answer.endsWith('%'))&&
        new Set([answer,...distractors].map(c=>Number(c.replace(/[,%]/g,'')))).size===4;
    });
  }
  function excerptValues(quote) {
    const values = quote.match(/(?:\d{1,3}(?:[, \u00a0\u202f]\d{3})+|\d+)(?:[.,]\d+)?/g) || [];
    return new Set(values.map(value => Number(value.replace(/[, \u00a0\u202f](?=\d{3}(?!\d))/g, '').replace(',', '.'))));
  }

  const QUESTIONS_PER_SET = 6, MAX_THEORY_PER_SET = 3;

  function sourceTheoryRows(primary, ground = cases.grounding(primary)) {
    const rows = [];
    const addIndependent = row => {
      if (rows.length >= MAX_THEORY_PER_SET) return;
      if (row.kind === 'wording') {
        if (!rows.some(other => sourceReviewKey(row) === sourceReviewKey(other))) rows.push(row);
        return;
      }
      const values = excerptValues(row.quote);
      const [answer] = excerptValues(row.answer);
      if (rows.some(other => other.values?.has(answer) || values.has(other.answerValue))) return;
      rows.push({...row, values, answerValue: answer});
    };
    for (const [, row] of sourceItems(primary)) addIndependent(row);
    for (const quote of rows.some(row => row.kind === 'wording') ? [] : ground.excerpts) {
      if (rows.length >= MAX_THEORY_PER_SET) break;
      for (const match of quote.matchAll(/(?<![\p{L}\p{N}.,-])\d+%(?![\p{L}\p{N}])/gu)) {
        const start = Array.from(quote.slice(0, match.index)).length;
        const answer = match[0];
        const choices = alternatives(quote, true, {numeric: true, value: answer.slice(0, -1), start: match.index, end: match.index + answer.length - 1});
        const identity = ground.source_url ? {source_url: ground.source_url} : {pmid: ground.pmid};
        addIndependent({...identity, quote, start, answer, distractors: choices.slice(1).map(([, n]) => n + '%')});
        if (rows.length >= MAX_THEORY_PER_SET) break;
      }
    }
    return rows;
  }

  const clinicalCount = primary => QUESTIONS_PER_SET - sourceTheoryRows(primary).length;
  function validatePlayableCaseSet(primary, set, rows = sourceTheoryRows(primary)) {
    return cases.validateCaseSet(primary, set, QUESTIONS_PER_SET - rows.length, rows);
  }

  const bilingualQuote = quote => ({en: quote, vi: quote});
  const escapedPattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function evidenceChoices(excerpts, cited, display = value => value) {
    const correct = cited.map(display).join(' / ');
    const others = [...new Set([...(cited.length > 1 ? cited.map(display) : []),
      ...excerpts.filter(quote => !cited.includes(quote)).map(display)])].filter(quote => quote !== correct).slice(0, 2);
    if (others.length) return [correct, ...others].map(bilingualQuote);
    return [
      {en: 'Check the finding and its context in the exact source wording.', vi: 'Đối chiếu kết quả và bối cảnh với lời văn nguyên gốc.'},
      {en: 'Choose what sounds plausible without checking the source.', vi: 'Chọn điều nghe có vẻ hợp lý mà không đối chiếu nguồn.'},
    ];
  }

  function caseEvidence(item, excerpts, display) {
    const cited = cases.citedExcerpts(item);
    const selected = item.coaching?.evidence_refs.map(ref => cited[ref - 1]) ?? cited;
    const evidence = evidenceChoices(excerpts, selected, display);
    const key = item.options['ABCD'.indexOf(item.answer)].en.replace(/^both\s+/i, '');
    const phrase = normalized(key);
    const direct = quote => /[a-z]/.test(phrase) && (` ${normalized(quote)} `).includes(` ${phrase} `);
    const evidenceKeys = evidence.flatMap((option, i) =>
      i === 0 || cited.some(quote => display(quote) === option.en && direct(quote)) ? [String(i)] : []);
    return {...item.coaching, evidence, evidenceKeys};
  }

  function theoryCoaching(row, blank, excerpts, display) {
    const {quote, answer, start} = row;
    const context = text => display(text).trim().split(/\s+/).slice(0, 12).join(' ');
    const words = Array.from(quote);
    const prefix = words.slice(0, start).join('').trim().split(/\s+/).slice(-6).join(' ');
    const suffix = words.slice(start + Array.from(answer).length).join('').trim().split(/\s+/).slice(0, 6).join(' ');
    const relevant = display([prefix, '____', suffix].filter(Boolean).join(' '));
    const otherContexts = [...new Set(excerpts.filter(text => text !== quote).map(context))].slice(0, 2);
    const contrasts = otherContexts.filter(text => text && !relevant.includes(text) && !text.includes(relevant));
    const unrelated = {en: 'A different outcome or population, not named here.', vi: 'Một kết cục hoặc nhóm đối tượng khác, không được nêu ở đây.'};
    const options = [bilingualQuote(relevant), ...(contrasts.length ? contrasts.map(bilingualQuote) : [unrelated])];
    const hasWord = text => /\p{L}{2,}/u.test(text);
    const continuation = [suffix, prefix].map(display).find(hasWord);
    const otherPhrases = contrasts.map(text => text.split(/\s+/).slice(-6).join(' '))
      .filter(text => hasWord(text) && text !== continuation && !relevant.includes(text));
    const transfer = continuation ?
      [bilingualQuote(continuation), ...(otherPhrases.length ? otherPhrases.map(bilingualQuote) : [unrelated])] : null;
    return {evidence: evidenceChoices(excerpts, [quote], text => text === quote ? display(blank) : display(text)),
      context: options, transfer, ...(contrasts.length ? {challenge: contrasts[0]} : {})};
  }

  function sourceCourse(primary) {
    if (primary?.quiz_mode !== 'source_excerpt' || primary.lesson_format !== 'single_source') return null;
    const ground = cases.grounding(primary);
    const rows = sourceTheoryRows(primary, ground);
    const pack = validatePlayableCaseSet(primary, primary.generated_quiz, rows);
    const answers = rows.map(row => row.answer).sort((a, b) => b.length - a.length).map(answer =>
      /^\d/.test(answer) ? '(?<!\\d[.,])' + escapedPattern(answer) + '(?![.,]\\d)' : escapedPattern(answer));
    const mask = answers.length && new RegExp('(?<![\\p{L}\\p{N}])(?:' + answers.join('|') + ')(?![\\p{L}\\p{N}])', 'giu');
    const display = text => mask ? text.replace(mask, '____') : text;
    const theory = rows.map(row => {
      const {pmid, source_url, quote, start, answer, distractors, kind} = row;
      const chars = Array.from(quote);
      const blank = chars.slice(0, start).join('') + ' ____ ' + chars.slice(start + Array.from(answer).length).join('');
      return {type: 'theory', ...(source_url ? {source_url} : {pmid}), quote, answer: 'A', ai_generated: false, tier: 'medium', phase: 'practice', skill: 0,
        stem_vi: `Giá trị nào hoàn thành câu trích nguyên văn? “${blank}”`,
        stem_en: `Which value completes the verbatim excerpt? “${blank}”`,
        explanation_vi: 'Đối chiếu giá trị được báo cáo cùng kết quả và nhóm đối tượng trong câu trích.',
        explanation_en: 'Check the reported value against the outcome and population in the source sentence.',
        hint_vi: 'Chỗ trống mô tả kết quả nào? Loại phương án vừa chọn rồi đối chiếu lại cụm từ ngay cạnh chỗ trống.',
        hint_en: 'What result is the blank describing? Set aside your last choice and recheck the words immediately around the blank.',
        options: [answer, ...distractors].map(n => ({vi: n, en: n})),
        coaching: theoryCoaching(row, blank, ground.excerpts, display),
        ...(kind === 'wording' ? {
          stem_vi: `Cụm từ nào hoàn thành câu trích nguyên văn? “${blank}”`,
          stem_en: `Which wording completes the verbatim excerpt? “${blank}”`,
          explanation_vi: 'Đối chiếu cách diễn đạt trong trích đoạn nguyên văn.',
          explanation_en: 'Check the exact wording in the verbatim excerpt.',
          hint_vi: 'Đọc các từ ngay trước và sau chỗ trống.',
          hint_en: 'Read the words immediately before and after the blank.'
        } : {})};
    });
    const applications = (pack?.items || []).map(item => ({...item, tier: 'hard', phase: 'practice', skill: theory.length ? 1 : 0,
      coaching: caseEvidence(item, ground.excerpts, display),
      hint_vi: 'Bệnh nhân có đặc điểm nào quyết định việc áp dụng kết quả? Đối chiếu với nhóm đối tượng và kết quả trong câu hỏi.',
      hint_en: 'Which patient feature determines whether the finding applies? Compare it with the population and outcome in the question.'}));
    const items = Array.from({length: Math.max(theory.length, applications.length)}, (_, i) => [theory[i], applications[i]]).flat().filter(Boolean);
    if (!items.length) return null;
    const skills = [];
    if (theory.length) skills.push({vi: 'Đọc kết quả từ nguồn', en: 'Interpret source findings'});
    if (applications.length) skills.push({vi: 'Áp dụng vào lâm sàng', en: 'Apply findings clinically'});
    return {compact: true, items, skills, ...(ground.source_url ? {guidelineCitation: ground.citation} : {})};
  }

  function aiItems(primary) {
    if (primary?.quiz_mode!=='source_excerpt') return [];
    const set=primary.generated_quiz;
    const generated=set?.version===undefined&&typeof set?.set_id==='string'?cases.validateSet(primary,set.items):[];
    if (generated.length) return generated.map((item,i)=>[`gen:${set.set_id}:${i}`,item]);
    const ground=cases.grounding(primary);
    const pack=ground.source_url && validatePlayableCaseSet(primary,set);
    if (pack) return pack.items.map((item,i)=>[`case:${pack.set_id}:${i}`,item]);
    return (Array.isArray(primary.case_quiz_items)?primary.case_quiz_items:[]).map((item,i)=>[`case:${i}`,item])
      .filter(([,item])=>cases.validItem(item,ground));
  }
  function sourceReviewIds(primary) {
    const ai = aiItems(primary);
    if (ai.length && ai[0][0].startsWith('gen:')) return ai.map(([id])=>id);
    const ids = new Map();
    for (const [i, item] of sourceItems(primary)) {
      const key = sourceReviewKey(item);
      if (!ids.has(key)) ids.set(key, `source:${i}`);
    }
    return [...ids.values(), ...ai.map(([id])=>id)];
  }
  function aiQuestion(primary,slotIdx,variantIdx,lang,difficulty,sourceId) {
    const ai=aiItems(primary), found=ai.find(([id])=>id===sourceId);
    if (!found) return null;
    const kind=primary.primary_source?.kind;
    const required=[...new Set([...ai.map(([,item])=>cases.subskill(item,kind)),
      ...(sourceId.startsWith('gen:')?[]:sourceItems(primary).map(()=>kind==='guideline'?0:1))])].sort();
    return cases.question(found[1],lang,slotIdx,variantIdx,sourceId,difficulty,kind,required,
      found[1].source_url ? cases.grounding(primary).citation : undefined);
  }
  function reviewQuestion(primary,slotIdx,questionIndex,lang,difficulty) {
    const id = sourceReviewIds(primary)[questionIndex];
    if (!id) return null;
    const q = sourceQuestion(primary,slotIdx,questionIndex,lang,difficulty,id);
    q.generation.review_order = true;
    return q;
  }
  function matchesSourceQuestion(current, canonical) {
    return canonical && ['correct_key','source_quote','source_pmid','source_url'].every(k=>current[k]===canonical[k]) &&
      current.generation.source_id===canonical.generation.source_id && current.options?.length===4 &&
      current.options.every((o,i)=>o?.key===canonical.options[i].key&&o?.text===canonical.options[i].text);
  }
  function migrateSourceReview(primary, state, lang) {
    const current=state.current_question, ref=current?.generation, i=state.question_index||0;
    if (primary?.quiz_mode!=='source_excerpt' || !ref || ref.review_order || !Number.isInteger(i) || i<0 ||
        ref.variant_idx!==i || !Number.isInteger(ref.slot_idx)) return null;
    const expected=reviewQuestion(primary,ref.slot_idx,i,lang,ref.difficulty);
    if (matchesSourceQuestion(current,expected)) return {index:i,question:expected,keep:true};
    const old=sourceQuestion(primary,ref.slot_idx,i,lang,ref.difficulty);
    if (!matchesSourceQuestion(current,old)) return null;
    const distinct=new Set(sourceItems(primary).slice(0,i).map(([,item])=>sourceReviewKey(item)));
    const index=distinct.size;
    const question=reviewQuestion(primary,ref.slot_idx,index,lang,ref.difficulty);
    return {index,question,keep:false,revealed:state.question_revealed===true && question?.source_quote===current.source_quote};
  }
  function sourceQuestion(primary,slotIdx,variantIdx,lang,difficulty,sourceId) {
    if (/^(gen|case):/.test(sourceId||'')) return aiQuestion(primary,slotIdx,variantIdx,lang,difficulty,sourceId);
    const items=sourceItems(primary), available=sourceId?items.filter(([i])=>sourceId===`source:${i}`):items;
    if (!available.length) return null;
    const [i,item]=available[variantIdx%available.length];
    const {pmid,source_url,quote,answer,start,distractors}=item;
    const citation=pmid?`PMID ${pmid}`:(guidelineSource(primary).issuer || source_url);
    const end=start+Array.from(answer).length, chars=Array.from(quote), texts=[answer,...distractors];
    const keys=Array.from('ABCD'), offset=(variantIdx+Math.floor(variantIdx/4))%4;
    const order=keys.map((_,j)=>(j-offset+4)%4), en=lang==='en', correct=keys[offset];
    const prompt=en?'Complete the verbatim source excerpt':'Điền vào chỗ trống trong trích đoạn nguyên văn';
    const explanation=en?'Correct answer':'Đáp án đúng';
    const guideline=sourceIdentity(guidelineSource(primary)), kind=sourceIdentity(item)===guideline?'guideline':'trial';
    return {
      question:`${prompt} (${citation}): ${chars.slice(0,start).join('')}____${chars.slice(end).join('')}`,
      options:keys.map((key,j)=>({key,text:texts[order[j]]})), correct_key:correct,
      explanation:`${explanation}: ${correct}. “${quote}” (${citation})`,
      source_quote:quote,...(source_url?{source_url}:{source_pmid:pmid}),
      option_ids:Object.fromEntries(keys.map((key,j)=>[key,String(order[j])])),
      generation:{slot_idx:slotIdx,variant_idx:variantIdx,source_id:`source:${i}`,difficulty},
      question_kind:kind,difficulty,subskill_idx:kind==='guideline'?0:1,
      required_subskills:[...new Set(items.map(([,item])=>sourceIdentity(item)===guideline?0:1))].sort(),
      option_kinds:Object.fromEntries(keys.map(k=>[k,kind])),
      distractor_types:Object.fromEntries(keys.filter(k=>k!==correct).map(k=>[k,item.kind === 'wording' ? 'wording' : 'numeric']))
    };
  }
  function build(primary,slotIdx,variantIdx,lang,difficulty='normal',sourceId=null) {
    if (primary.quiz_mode==='source_excerpt') return sourceQuestion(primary,slotIdx,variantIdx,lang,difficulty,sourceId);
    const en=lang==='en', suffix=en?'en':'vi', pools=[[],[],[],[]];
    for (const s of primary.guideline_evolution?.steps || []) pools[0].push([s['title_'+suffix]||'',s['desc_'+suffix]||'']);
    for (const t of (primary.landmark_trials || []).filter(distractors.isTrial)) {
      if (t.value) pools[1].push([t.name||'',en?`The reported result is ${t.value}.`:`Kết quả được báo cáo là ${t.value}.`]);
      pools[3].push([t.name||'',t['caution_'+suffix]||'']);
    }
    for (const p of primary.pearls || []) pools[2].push([primary['title_'+suffix]||'',p['text_'+suffix]||'']);
    const peerSuffix=en?'vi':'en',trials=(primary.landmark_trials||[]).filter(distractors.isTrial);
    const peerFacts=[(primary.guideline_evolution?.steps||[]).map(s=>s['desc_'+peerSuffix]||''),trials.filter(t=>t.value).map(t=>en?`Kết quả được báo cáo là ${t.value}.`:`The reported result is ${t.value}.`),(primary.pearls||[]).map(p=>p['text_'+peerSuffix]||''),trials.map(t=>t['caution_'+peerSuffix]||'')];
    const candidates=[];
    for (const [source,raw,poolIdx,entryIdx] of [slotIdx%4,1,0,2,3].flatMap(i=>pools[i].map(([s,f],j)=>[s,f,i,j]))) {
      const fact=String(raw||'').split(/\s+/).join(' ').trim();
      if (!fact || fact.includes('...') || fact.includes('…')) continue;
      if (['khong duoc dung','khong ngung','khong dung cac thuoc','never withdraw','never discontinue','do not stop'].some(p=>normalized(fact).includes(p))) continue;
      const peer=String(peerFacts[poolIdx][entryIdx]||'').split(/\s+/).join(' ').trim();
      const local=new Map(distractors.numericTargets(fact).map(t=>[t.id,t])),remote=new Map(distractors.numericTargets(peer).map(t=>[t.id,t]));
      const shared=[...(en?local:remote).keys()].filter(id=>local.has(id)&&remote.has(id)).map(id=>local.get(id));
      const variants=shared.length?alternatives(fact,false,shared[0]):null;
      if (variants && new Set(variants.map(([t])=>normalized(t))).size===4) candidates.push([source,variants,poolIdx,`fact:${poolIdx}:${entryIdx}`,shared]);
    }
    let question,texts,reasons,subskillIdx=null,selectedId='appraisal',shared=[];
    if (!candidates.length) {
      question=en?'A briefing lacks the trial population and safety criteria. What is the best next step before applying its result?':'Bản tin chưa nêu quần thể nghiên cứu và tiêu chí an toàn. Cần làm gì trước khi áp dụng kết quả?';
      texts=en?['Check the full report for eligibility criteria and safety exclusions.','Use the effect estimate from another trial in the same drug class.','Use the abstract conclusion to set the starting dose.','Infer eligibility from the trial title.']:['Đối chiếu báo cáo đầy đủ về tiêu chuẩn chọn bệnh và tiêu chí loại trừ vì an toàn.','Dùng ước lượng hiệu quả từ thử nghiệm khác của cùng nhóm thuốc.','Dựa vào kết luận tóm tắt để chọn liều khởi đầu.','Suy ra tiêu chuẩn chọn bệnh từ tên thử nghiệm.'];
      reasons=en?[texts[0],'An effect estimate does not establish eligibility.','A conclusion alone does not establish dosing.','A title does not define eligibility.']:[texts[0],'Ước lượng hiệu quả không xác định tiêu chuẩn chọn bệnh.','Kết luận tóm tắt không đủ để xác định liều.','Tên thử nghiệm không xác định tiêu chuẩn chọn bệnh.'];
    } else {
      const filtered=sourceId?candidates.filter(c=>c[3]===sourceId):candidates,available=filtered.length?filtered:candidates;
      const [source,variants,idx,id,targets]=available[variantIdx%available.length];
      shared=targets;
      selectedId=id;
      subskillIdx=idx;
      question=en?`According to ${source}, which statement is correct?`:`Theo ${source}, nhận định nào đúng?`;
      texts=variants.map(([t])=>t);
      reasons=[en?`The briefing reports ${source}: ${texts[0]}`:`Bản tin nêu tại ${source}: ${texts[0]}`,...variants.slice(1).map(([,r])=>en?`This changes the documented parameter from ${variants[0][1]} to ${r}; the briefing does not support that value for this statement.`:`Lựa chọn này đổi thông số được ghi nhận từ ${variants[0][1]} thành ${r}; bản tin không nêu giá trị này cho nhận định trên.`)];
    }
    let types=['correct','numeric','numeric','numeric'];
    let kind=candidates.length?'fact':'appraisal';
    let choiceIds=['correct','numeric:0','numeric:1','numeric:2'];
    const cards=distractors.cards(primary,lang,alternatives),preferred=cards.filter(c=>c.kind===(slotIdx%4===0?'guideline':'trial'));
    const required=[...new Set(cards.length?cards.map(c=>c.kind==='guideline'?0:1):candidates.map(c=>c[2]))].sort();
    const available=sourceId?cards.filter(c=>c.source_id===sourceId):(preferred.length?preferred:cards);
    let hardChoices=null;
    if (available.length) {
      const card=available[variantIdx%available.length];
      hardChoices=card.hard_choices;
      selectedId=card.source_id;
      kind=card.kind;
      subskillIdx=kind==='guideline'?0:1;
      ({question,texts,reasons,types}=card);
      choiceIds=card.choice_ids;
    }
    if (sourceId && selectedId!==sourceId) return null;
    if (difficulty==='hard') {
      const target=shared.find(t=>t.numeric),variants=hardChoices===null&&target?alternatives(texts[0],false,target):null;
      if(hardChoices?.length) {
        texts=[texts[0],...hardChoices.map(c=>c[1])];reasons=[reasons[0],...hardChoices.map(c=>c[2])];
        types=['correct',...hardChoices.map(c=>c[0])];choiceIds=['correct',...hardChoices.map(c=>c[3])];
      }
      if (variants && new Set(variants.map(([t])=>normalized(t))).size===4) {
        texts=variants.map(([t])=>t);
        reasons=[reasons[0],...variants.slice(1).map(([,r])=>en?`The reported parameter is ${variants[0][1]}, not ${r}.`:`Thông số được báo cáo là ${variants[0][1]}, không phải ${r}.`)];
        types=['correct','numeric','numeric','numeric'];
        choiceIds=['correct','numeric:0','numeric:1','numeric:2'];
      }
      question=(en?'Precision check — ':'Kiểm tra thông số chính xác — ')+question;
    }
    const briefingSeed=Array.from(String(primary.id||'')).reduce((n,c)=>n+c.codePointAt(0),0);
    let seed=briefingSeed+slotIdx*17+variantIdx*31;
    const order=[0,1,2,3];
    for (let i=3;i>0;i--) {seed=(seed*1664525+1013904223)>>>0;const j=(seed>>>16)%(i+1);[order[i],order[j]]=[order[j],order[i]];}
    let blockSeed=briefingSeed*7+Math.floor(variantIdx/4)*131;const targets=[0,1,2,3];
    for (let i=3;i>0;i--) {blockSeed=(blockSeed*1664525+1013904223)>>>0;const j=(blockSeed>>>16)%(i+1);[targets[i],targets[j]]=[targets[j],targets[i]];}
    const target=targets[variantIdx%4],correctPosition=order.indexOf(0);
    [order[target],order[correctPosition]]=[order[correctPosition],order[target]];
    const options=order.map((n,i)=>({key:'ABCD'[i],text:texts[n]})),correct_key='ABCD'[order.indexOf(0)];
    if (difficulty==='easy') {
      const choices=order.map((n,i)=>[n,'ABCD'[i]]).filter(([n])=>n===0||n===1).map(([,k])=>k).join(', ');
      question+=en?` Hint: compare only options ${choices}.`:` Gợi ý: chỉ cần so sánh hai lựa chọn ${choices}.`;
    }
    const explanation=(en?'Correct answer: ':'Đáp án đúng: ')+correct_key+'. '+reasons[0]+' '+order.map((n,i)=>n?`${'ABCD'[i]}: ${reasons[n]}`:'').filter(Boolean).join(' ');
    return {question,options,correct_key,explanation,option_ids:Object.fromEntries(order.map((n,i)=>['ABCD'[i],choiceIds[n]])),generation:{slot_idx:slotIdx,variant_idx:variantIdx,source_id:selectedId,difficulty},question_kind:kind,difficulty,subskill_idx:subskillIdx,required_subskills:required,option_kinds:Object.fromEntries(options.map(o=>[o.key,kind])),distractor_types:Object.fromEntries(order.map((n,i)=>['ABCD'[i],types[n]]).filter(([k])=>k!==correct_key))};
  }
  function translate(primary,current,lang) {
    const ref=current?.generation;
    if (!ref||!current.option_ids) return null;
    const translated=ref.review_order ? reviewQuestion(primary,ref.slot_idx,ref.variant_idx,lang,ref.difficulty)
      : build(primary,ref.slot_idx,ref.variant_idx,lang,ref.difficulty,ref.source_id);
    return translated && Object.keys(current.option_ids).every(k=>translated.option_ids[k]===current.option_ids[k])?translated:null;
  }
  function turn(primary,input,lang,action,userAnswer='',selectedChoice='') {
    const state=JSON.parse(JSON.stringify(input)),en=lang==='en';
    const sourceOnly=primary.quiz_mode==='source_excerpt';
    delete state.revealed_source_pmid;
    delete state.revealed_source_url;
    const migration=migrateSourceReview(primary,state,lang);
    if (migration && action!=='start_diagnostic') {
      const {index,question,keep,revealed}=migration;
      state.question_index=index;
      state.current_question=question;
      if (!keep) {
        Object.assign(state,{current_options:question?.options||[],correct_key:question?.correct_key||'',
          explanation:question?.explanation||'',last_question:question?.question||'',options_lang:lang,
          question_revealed:revealed,attempts_on_current:revealed?(state.attempts_on_current||0):0,
          phase:question?'diagnostic':'complete'});
        return {reply:question?.question||(en?'Review complete.':'Hoàn tất ôn tập.'),state,eval:'partial'};
      }
    }
    let current=state.current_question;
    const choice=String(selectedChoice||userAnswer).trim().toUpperCase().replace(/[.:)]+$/,'');
    let valid=current && ['A','B','C','D'].includes(current.correct_key) && current.options?.length===4 && current.explanation;
    if (valid && sourceOnly) {
      const {slot_idx,variant_idx,difficulty}=current.generation||{};
      const canonical=Number.isInteger(slot_idx)&&Number.isInteger(variant_idx)&&variant_idx>=0&&
        variant_idx===(state.question_index||0)&&reviewQuestion(primary,slot_idx,variant_idx,lang,difficulty);
      valid=matchesSourceQuestion(current,canonical);
      if (valid) current=state.current_question=canonical;
    }
    if (['answer','just_tell_me'].includes(action) && !valid) return {reply:en?'Please restart the quiz; this saved question has no reliable answer rationale.':'Vui lòng bắt đầu lại bài trắc nghiệm; câu đã lưu chưa có giải thích đáp án đáng tin cậy.',state,eval:'partial'};
    const correct=valid && choice===current.correct_key;
    const legacySet=sourceOnly && current?.generation?.source_id?.startsWith('gen:');
    const pendingRetry=legacySet && !state.question_revealed && state.attempts_on_current===1;
    if (action==='answer' && !correct && legacySet && !state.question_revealed && !state.attempts_on_current) {
      Object.assign(state,{attempts_on_current:1,answered_count:(state.answered_count||0)+1,streak:0,
        last_updated_idx:-1,last_delta:0,last_eval:'wrong'});
      const hint=current.case_type==='case'
        ? (en?'Which detail in the vignette decides whether your choice applies?':'Chi tiết nào trong tình huống quyết định lựa chọn của bạn có phù hợp không?')
        : (en?'Which part of the claim in your chosen option would the cited excerpt need to support?':'Trích đoạn được dẫn cần xác nhận phần nào trong nhận định bạn đã chọn?');
      return {reply:(en?'Not quite. Try again: ':'Chưa đúng. Thử lại: ')+hint,state,eval:'wrong'};
    }
    if (['answer','just_tell_me'].includes(action) && sourceOnly) {
      if (current.source_url) state.revealed_source_url=current.source_url;
      else state.revealed_source_pmid=current.source_pmid;
    }
    if (action==='just_tell_me' || (action==='answer' && !correct)) {
      Object.assign(state,{correct_key:current.correct_key,explanation:current.explanation,current_options:current.options,last_question:current.question});
      if (action==='answer' && !state.question_revealed) {state.answered_count=(state.answered_count||0)+Number(!pendingRetry);state.attempts_on_current=(state.attempts_on_current||0)+1;state.streak=0;}
      Object.assign(state,{question_revealed:true,last_updated_idx:-1,last_delta:0,streak:0});
      state.last_eval=action==='answer'?'wrong':'partial';
      return {reply:(en?'Review the same question. ':'Ôn lại chính câu hỏi này. ')+current.explanation,state,eval:state.last_eval};
    }
    let feedback='';
    const evaluation=state.question_revealed||pendingRetry?'partial':'correct';
    if (action==='start_diagnostic') {
      Object.assign(state,{phase:'diagnostic',diag_step:0,focus_idx:0,answered_count:0,correct_count:0,attempts_on_current:0,streak:0,question_index:0});
      for (const s of state.subskills||[]) Object.assign(s,{level:0,checks:0,answered:0,correct:0});
    } else if (action==='answer') {
      feedback=current.explanation+'\n\n';
      const idx=current.subskill_idx ?? ({guideline:0,trial:1}[current.question_kind]),skills=state.subskills||[];
      const earned=!state.question_revealed&&!pendingRetry;
      const credit=earned && Number.isInteger(idx) && idx>=0 && idx<4 && skills.length===4;
      if (credit) {skills[idx].level=Math.min(5,Math.max(2,(skills[idx].level||0)+1));for (const k of ['checks','answered','correct']) skills[idx][k]=(skills[idx][k]||0)+1;}
      Object.assign(state,{last_updated_idx:credit?idx:-1,last_delta:credit?1:0,answered_count:(state.answered_count||0)+Number(earned),correct_count:(state.correct_count||0)+Number(earned),streak:earned?(state.streak||0)+1:0,attempts_on_current:0,focus_idx:((state.focus_idx||0)+1)%4,diag_step:Math.min(3,(state.diag_step||0)+1),question_index:(state.question_index||0)+1});
      if (state.question_index>=4 && state.phase!=='final_exam') state.phase='loop';
      const required=current.required_subskills||[0,1,2,3];
      if (earned && state.question_index>=4 && skills.length===4 && required.every(i=>skills[i].level>=4)) {
        if (state.phase==='final_exam') {Object.assign(state,{phase:'mastered',current_options:[],correct_key:'',explanation:'',current_question:null});return {reply:feedback+(en?'Review complete.':'Hoàn tất ôn tập.'),state,eval:'correct'};}
        state.phase='final_exam';
      }
    } else if (['harder','easier'].includes(action)) {state.difficulty=action==='harder'?'hard':'easy';state.question_index=(state.question_index||0)+1;}
    const next=sourceOnly?reviewQuestion:build;
    const question=next(primary,state.focus_idx||0,state.question_index||0,lang,state.difficulty||'normal');
    if (!question) {
      Object.assign(state,{current_question:null,correct_key:'',explanation:'',current_options:[],last_question:''});
      if (sourceOnly && action==='answer') {
        Object.assign(state,{phase:'complete',question_revealed:false,last_eval:evaluation});
        return {reply:feedback+(en?'Review complete.':'Hoàn tất ôn tập.'),state,eval:evaluation};
      }
      return {reply:en?'No source-supported questions are available for this lesson.':'Bài này chưa có câu hỏi đối chiếu được với nguồn gốc.',state,eval:'partial'};
    }
    Object.assign(state,{current_question:question,correct_key:question.correct_key,explanation:question.explanation,current_options:question.options,last_question:question.question,required_subskills:question.required_subskills,options_lang:lang,question_revealed:false,last_eval:action==='answer'?evaluation:''});
    return {reply:feedback+question.question,state,eval:action==='answer'?evaluation:'start'};
  }
  return {build,turn,translate,normalized,reviewQuestion,migrateSourceReview,sourceCourse,sourceTheoryRows,clinicalCount,validatePlayableCaseSet,
    sourceQuestionCount:primary=>sourceReviewIds(primary).length,
    hasSourceItems:primary=>sourceItems(primary).length>0||aiItems(primary).length>0,
    grounding:cases.grounding,validateSet:cases.validateSet};
})();
if (typeof module !== 'undefined') module.exports=ClinicalQuiz;
