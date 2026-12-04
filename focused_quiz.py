"""Verbatim PubMed abstract passages with numeric or wording blanks."""

import re


EXCERPTS = {
    "26551272": (
        "We randomly assigned 9361 persons with a systolic blood pressure of [[130]] mm Hg or higher and an increased cardiovascular risk, but without diabetes, to a systolic blood-pressure target of less than [[120]] mm Hg (intensive treatment) or a target of less than [[140]] mm Hg (standard treatment).",
    ),
    "36876740": (
        "A total of [[13,970]] patients underwent randomization; 6992 were assigned to the bempedoic acid group and 6978 to the placebo group.",
        "The median duration of follow-up was [[40.6]] months.",
    ),
    "30266608": (
        "The primary endpoint was the mean difference in angina severity at [[6]] months (assessed by the Seattle Angina Questionnaire summary score).",
        "One hundred fifty-one (39%) patients without angiographically obstructive CAD were randomized (n = [[76]] intervention group; n = [[75]] blinded control group).",
    ),
    "31556978": (
        "We enrolled 9006 patients, and [[7119]] underwent randomization after [[3]] months.",
        "After 3 months of treatment with ticagrelor plus aspirin, patients who had not had a major bleeding event or ischemic event continued to take ticagrelor and were randomly assigned to receive aspirin or placebo for [[1]] year.",
    ),
    "36027570": (
        "We randomly assigned [[6263]] patients with heart failure and a left ventricular ejection fraction of more than [[40%]] to receive dapagliflozin (at a dose of 10 mg once daily) or matching placebo, in addition to usual therapy.",
        "Over a median of [[2.3]] years, the primary outcome occurred in 512 of 3131 patients (16.4%) in the dapagliflozin group and in 610 of 3132 patients (19.5%) in the placebo group (hazard ratio, [[0.82]]; 95% confidence interval [CI], 0.73 to 0.92; P<0.001).",
    ),
    "34449189": (
        "In this double-blind trial, we randomly assigned 5988 patients with class II-IV heart failure and an ejection fraction of more than [[40%]] to receive empagliflozin (10 mg once daily) or placebo, in addition to usual therapy.",
        "Over a median of [[26.2]] months, a primary outcome event occurred in 415 of 2997 patients (13.8%) in the empagliflozin group and in 511 of 2991 patients (17.1%) in the placebo group (hazard ratio, [[0.79]]; 95% confidence interval [CI], 0.69 to 0.90; P<0.001).",
    ),
    "32865375": (
        "In 135 centers, 2789 patients with early atrial fibrillation (median time since diagnosis, [[36]] days) underwent randomization.",
        "The trial was stopped for efficacy at the third interim analysis after a median of [[5.1]] years of follow-up per patient.",
    ),
    "30152252": (
        "In all patients, antibiotic treatment was administered intravenously for at least [[10]] days.",
        "The primary composite outcome occurred in 24 patients (12.1%) in the intravenously treated group and in 18 (9.0%) in the orally treated group (between-group difference, [[3.1]] percentage points; 95% confidence interval, -3.4 to 9.6; P=0.40), which met noninferiority criteria.",
    ),
    "32871100": (
        "In this phase 3, randomised, double-blind, placebo-controlled trial (EXPLORER-HCM) in 68 clinical cardiovascular centres in 13 countries, patients with hypertrophic cardiomyopathy with an LVOT gradient of [[50]] mm Hg or greater and New York Heart Association (NYHA) class II-III symptoms were assigned (1:1) to receive mavacamten (starting at 5 mg) or placebo for [[30]] weeks.",
    ),
    "26308684": (
        "A primary end-point event occurred in 18%, 34%, and 28% of the participants in these groups, respectively, and in [[31%]] of the pooled-monotherapy group (the two monotherapy groups combined).",
        "The hazard ratio for the primary end point in the combination-therapy group versus the pooled-monotherapy group was [[0.50]] (95% confidence interval [CI], 0.35 to 0.72; P<0.001).",
    ),
    "32970396": (
        "We randomly assigned 4304 participants with an estimated glomerular filtration rate (GFR) of [[25]] to [[75]] ml per minute per 1.73 m2 of body-surface area and a urinary albumin-to-creatinine ratio (with albumin measured in milligrams and creatinine measured in grams) of [[200]] to 5000 to receive dapagliflozin (10 mg once daily) or placebo.",
    ),
}


WORDING_GROUPS = {
    "role": ("surgeon", "anesthesiologist", "perfusionist", "intensivist", "cardiologist", "radiologist", "neurologist"),
    "respiratory_support": ("single-lung ventilation", "two-lung ventilation", "continuous positive airway pressure",
                            "high-flow nasal oxygen"),
    "procedure": ("aortic surgery", "mitral valve repair", "coronary artery bypass grafting",
                  "pulmonary endarterectomy", "catheter ablation"),
    "population": ("adults with hypertension", "adults with diabetes", "adults with atrial fibrillation",
                   "adults with chronic kidney disease", "adults with heart failure"),
    "recommendation": ("is recommended", "should be considered", "may be considered", "is not recommended"),
}
WORDING_SENTENCE = re.compile(r"[^;!?]+?(?:\.(?!\d)|[;!?]|$)")
VIEWPOINT_COUNT = re.compile(r"^\s+(?:different\s+)?(?:viewpoints|perspectives|roles)\b", re.I)
EXCERPT_NUMBER = re.compile(r"(?:\d{1,3}(?:[, \u00a0\u202f]\d{3})+|\d+)(?:[.,]\d+)?")


def excerpt_numbers(text):
    return {float(re.sub(r"[, \u00a0\u202f](?=\d{3}(?!\d))", "", value).replace(",", "."))
            for value in EXCERPT_NUMBER.findall(text)}


def independent_numeric_rows(items):
    independent = []
    for item in items:
        values = excerpt_numbers(item["quote"])
        answer = next(iter(excerpt_numbers(item["answer"])))
        if not any(answer in other_values or other_answer in values for other_values, other_answer in independent):
            independent.append((values, answer))
    return independent


def theory_count(items):
    wording = {(item["quote"], item["start"]) for item in items if item.get("kind") == "wording"}
    return len(wording) + len(independent_numeric_rows(item for item in items if item.get("kind") != "wording"))


def wording_occurrences(text, phrase):
    return list(re.finditer(rf"(?<!\w){re.escape(phrase)}(?!\w)", text, re.I))


def valid_wording_choices(quote, answer, choices):
    if not isinstance(choices, list) or len(choices) != 3 or not all(isinstance(choice, str) for choice in choices):
        return False
    values = [answer.lower(), *(choice.lower() for choice in choices)]
    return (len(set(values)) == 4 and any(set(values).issubset(group) for group in WORDING_GROUPS.values())
            and len(wording_occurrences(quote, answer)) == 1
            and not any(wording_occurrences(quote, choice) for choice in choices))


def wording_rows(passages, identity, numeric_rows, limit):
    used_quotes = {item["quote"] for item in numeric_rows}
    counted_roles = {item["quote"] for item in numeric_rows
                     if VIEWPOINT_COUNT.match(item["quote"][item["start"] + len(item["answer"]):])}
    candidates = []
    for quote in dict.fromkeys(passages):
        for sentence in WORDING_SENTENCE.finditer(quote):
            for category, group in WORDING_GROUPS.items():
                if category == "role" and quote in counted_roles:
                    continue
                present = [(phrase, wording_occurrences(sentence[0], phrase)) for phrase in group]
                present = [(phrase, matches[0]) for phrase, matches in present if len(matches) == 1]
                choices = [phrase for phrase in group if not wording_occurrences(quote, phrase)][:3]
                for phrase, match in present:
                    concept = (category, tuple(term for term, _ in present) if category == "role" else phrase)
                    if not valid_wording_choices(quote, match[0], choices):
                        continue
                    candidates.append((concept, {**identity, "kind": "wording", "quote": quote,
                                       "answer": match[0], "start": sentence.start() + match.start(),
                                       "distractors": [c.capitalize() if match[0][0].isupper() else c for c in choices]}))
                    break
    rows, used_concepts = [], set()
    for require_new_quote in (True, False):
        for concept, item in candidates:
            if concept in used_concepts or (require_new_quote and item["quote"] in used_quotes):
                continue
            rows.append(item)
            used_quotes.add(item["quote"])
            used_concepts.add(concept)
            if len(rows) == limit:
                return rows
    return rows


def build_source_quiz(pmid, marked_passages=None, *, source_url=None, wording_fallback=False):
    identity = {"source_url": source_url} if source_url is not None else {"pmid": pmid}
    passages, items = [], []
    for marked in EXCERPTS.get(pmid, ()) if marked_passages is None else marked_passages:
        quote = marked.replace("[[", "").replace("]]", "")
        passages.append(quote)
        for index, match in enumerate(re.finditer(r"\[\[([^\[\]]+)\]\]", marked)):
            answer = match[1]
            number = answer.rstrip("%").replace(",", "")
            decimals = len(number.partition(".")[2])
            step = max(10 ** -decimals, round(float(number) / 10, decimals))
            suffix = "%" if answer.endswith("%") else ""
            offsets = (-1, 1, 2) if float(number) >= step else (1, 2, 3)
            grouping = "," if "," in answer else ""
            distractors = [f"{float(number) + n * step:{grouping}.{decimals}f}{suffix}" for n in offsets]
            items.append({**identity, "quote": quote, "answer": answer,
                          "start": match.start() - 4 * index, "distractors": distractors})
    if wording_fallback and (missing := 3 - theory_count(items)) > 0:
        items.extend(wording_rows(passages, identity, items, missing))
    return {"quiz_source_texts": {source_url if source_url is not None else pmid: passages}, "quiz_items": items}
