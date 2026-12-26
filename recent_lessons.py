"""One recent primary source per pillar, published within three months of the catalog edition."""

import datetime
import re
from pathlib import Path

from focused_quiz import build_source_quiz, theory_count

RECENT_EDITION_DATE = "2026-12-26"
RECENT_START_DATE = "2026-11-25"
RECENT_LESSON_VERSION = 6
# Freshness window of every recent lesson version, so archived lessons are checked against their own edition.
WINDOW_DAYS_BY_VERSION = {5: 92, 6: 92}
SOURCE_WINDOW_DAYS = WINDOW_DAYS_BY_VERSION[RECENT_LESSON_VERSION]
SOURCE_KINDS = ("guideline", "systematic_review_meta_analysis", "landmark_rct",
                "real_world_cohort_registry", "expert_consensus")
BLOCK_A_SECTIONS = ("summary", "mechanism", "evidence_shift", "application", "pitfalls")
BLOCK_B_SECTIONS = ("design", "findings", "limits")
SECTIONS = ("summary", *BLOCK_B_SECTIONS, "pearls")
DEPTH_SECTIONS = (*BLOCK_A_SECTIONS, *BLOCK_B_SECTIONS, "pearls")
DIRECTORY = Path(__file__).with_name("lessons") / "recent"
NEJM = "Copyright © 2026 Massachusetts Medical Society."

SOURCE_LABELS = {
    "vi": {"guideline": "Guideline", "systematic_review_meta_analysis": "Tổng quan hệ thống & phân tích gộp",
           "landmark_rct": "Thử nghiệm ngẫu nhiên có đối chứng", "real_world_cohort_registry": "Đoàn hệ / sổ bộ thực tế",
           "expert_consensus": "Đồng thuận chuyên gia"},
    "en": {"guideline": "Guideline", "systematic_review_meta_analysis": "Systematic review & meta-analysis",
           "landmark_rct": "Randomized controlled trial", "real_world_cohort_registry": "Real-world cohort / registry",
           "expert_consensus": "Expert consensus"},
}
SECTION_LABELS = {
    "vi": {"summary": "Nguồn này hỏi gì và kết luận gì", "design": "Thiết kế và cách đọc",
           "mechanism": "Vì sao chụp mạch có thể bỏ sót vấn đề",
           "evidence_shift": "Bằng chứng đã thay đổi cách nghĩ ra sao",
           "application": "Áp dụng qua một ca giả định", "pitfalls": "Những bẫy khi áp dụng",
           "findings": "Kết quả chính", "limits": "Giới hạn áp dụng", "pearls": "Điểm cần nhớ khi đi buồng"},
    "en": {"summary": "What this source asks and concludes", "design": "Design and how to read it",
           "mechanism": "What angiography can miss",
           "evidence_shift": "How evidence changed the question",
           "application": "Applying the evidence to a teaching case", "pitfalls": "Pitfalls in application",
           "findings": "Main results", "limits": "Limits of application", "pearls": "Take-home points for rounds"},
}


MECHANISM_LABELS = {
    "intracoronary-imaging-pci-ma": ("Vì sao chụp mạch có thể bỏ sót vấn đề", "What angiography can miss"),
    "af-pci-antithrombotic-ipd-nma": ("Vì sao cần cân bằng huyết khối và chảy máu", "Why thrombosis and bleeding must be balanced"),
    "laac-high-risk-af-ipd-ma": ("Vì sao đóng tiểu nhĩ làm thay đổi nguy cơ", "How appendage closure changes risk"),
    "va-dod-hypertension-goals": ("Vì sao tâm thu và tâm trương cần đọc riêng", "Why systolic and diastolic targets need separate evidence"),
    "attr-cm-gene-silencer-ma": ("Vì sao TTR lắng đọng làm tổn thương tim", "How transthyretin damages the heart"),
    "bproad-intensive-bp-cognition": ("Huyết áp và não: cơ chế", "Blood pressure and the brain"),
    "poet-ii-response-tailored-antibiotics": ("Cơ sở sinh lý bệnh", "Pathophysiology"),
    "staree-atorvastatin-older-adults": ("Vì sao hạ LDL-C có thể giảm biến cố tim mạch",
                                        "Why lowering LDL-C can reduce cardiovascular events"),
    "ez-pave-statin-ezetimibe-ascvd": ("Vì sao phối hợp sớm statin–ezetimibe hạ LDL-C nhanh hơn",
                                       "Why early statin–ezetimibe combination lowers LDL-C faster"),
    "icare-faster-poc-troponin-acs": ("Vì sao troponin siêu nhạy tại chỗ rút ngắn thời gian loại trừ",
                                      "Why point-of-care high-sensitivity troponin speeds rule-out"),
    "oceanic-stroke-asundexian-bleeding": ("Vì sao ức chế yếu tố XIa nhắm tách huyết khối khỏi cầm máu",
                                           "Why Factor XIa inhibition aims to separate thrombosis from hemostasis"),
    "tri-fr-teer-tricuspid-extended": ("Vì sao hở van ba lá nặng gây vòng xoắn suy tim phải",
                                       "Why severe tricuspid regurgitation drives right heart failure"),
    "helios-b-vutrisiran-extension": ("Vì sao làm im lặng gene TTR sớm giúp bảo tồn cơ tim lâu dài",
                                      "Why early TTR gene silencing preserves myocardium over time"),
}


def section_label(lang, key, source=None):
    if key == "mechanism" and source:
        pair = MECHANISM_LABELS.get(source.get("id"))
        if pair:
            return pair[0 if lang == "vi" else 1]
        return "Cơ chế và bối cảnh lâm sàng" if lang == "vi" else "Mechanism and clinical rationale"
    return SECTION_LABELS[lang][key]


# Verbatim guideline recommendation lines entered by a physician from the original PDF, keyed by source id.
# Each line is {"text": "... [[number]] ...", "class": "I", "level": "A", "locator": "Table 5, p. 12"};
# mark one number per line with [[ ]] so the quiz can blank it. Guidelines without lines have no quiz.
PHYSICIAN_LINES = {}

GRADE_STRENGTHS = ("Strong for", "Weak for", "Neither for nor against")
PUBLIC_DOMAIN_NOTES = {
    "vi": "Văn bản của chính phủ Mỹ (public domain); VA/DoD không bảo trợ ứng dụng này.",
    "en": "US government work (public domain); VA/DoD does not endorse this app.",
}

def _source(pid, slug, kind, pmid, doi, name, journal, online_date, title, quiz=(), copyright="", label="",
            *, source_url=None, issuer=None, version=None, guideline_lines=(), secondary_source=None):
    if source_url is not None:
        if kind != "guideline" or pmid or doi or issuer != "VA/DoD" or not version:
            raise ValueError("A URL-only source must identify a VA/DoD guideline and its version")
        return dict(pillar_id=pid, id=slug, kind=kind, name=name, label=label, online_date=online_date,
                    title=title, source_url=source_url, issuer=issuer, version=version,
                    guideline_lines=tuple(guideline_lines), secondary_source=secondary_source)
    if issuer or version or guideline_lines or secondary_source is not None:
        raise ValueError("URL-only guideline metadata requires a source URL")
    return dict(pillar_id=pid, id=slug, kind=kind, pmid=pmid, doi=doi, name=name, journal=journal,
                online_date=online_date, title=title, quiz=quiz, copyright=copyright, label=label,
                physician_lines=tuple(PHYSICIAN_LINES.get(slug, ())))


CKD_META_ANALYSIS = _source(
    1, "intensive-bp-ckd-ma", "systematic_review_meta_analysis", "42842238", "10.1001/jamacardio.2026.4445",
    "Intensive vs Standard Blood Pressure Lowering in People With and Without Chronic Kidney Disease: A Systematic Review and Meta-Analysis",
    "JAMA Cardiol", "2026-10-07",
    ("Hạ huyết áp tích cực ở người có và không có bệnh thận mạn: phân tích gộp",
     "Intensive blood pressure lowering with and without chronic kidney disease: meta-analysis"),
)

VADOD_HTN_URL = "https://www.healthquality.va.gov/HEALTHQUALITY/guidelines/CD/htn/HTN-CPG_2026-Guideline_final_20261027.pdf"
VADOD_HTN_NAME = "VA/DoD Clinical Practice Guideline for the Diagnosis and Treatment of Hypertension in Primary Care"
VADOD_HTN_VERSION = "v5.0, 2026"
VADOD_SBP_RECOMMENDATION = {
    "recommendation": 4, "strength": "Strong for", "locator": "p. 33",
    "text": "For individuals with hypertension, we recommend treating to a target systolic blood pressure goal of <[[130]] mmHg to reduce adverse cardiovascular outcomes, depending on patient characteristics and preferences.",
}

SOURCES = {s["pillar_id"]: s for s in (
    _source(1, "va-dod-hypertension-goals", "guideline", None, None,
            VADOD_HTN_NAME,
            "", "2026-10-27",
            ("Mục tiêu huyết áp theo VA/DoD: đọc riêng tâm thu và tâm trương",
             "VA/DoD blood pressure goals: reading systolic and diastolic targets separately"),
            source_url=VADOD_HTN_URL,
            issuer="VA/DoD", version=VADOD_HTN_VERSION, secondary_source=CKD_META_ANALYSIS,
            guideline_lines=(
                VADOD_SBP_RECOMMENDATION,
                {"recommendation": 5, "strength": "Weak for", "locator": "p. 35",
                 "text": "For individuals ≥[[30]] years old with hypertension, we suggest treating to a target diastolic blood pressure goal of <90mmHg to reduce adverse cardiovascular outcomes, depending on patient characteristics and preferences. (See Recommendation 6)"},
                {"recommendation": 6, "strength": "Neither for nor against", "locator": "p. 36",
                 "text": "For individuals with hypertension, there is insufficient evidence to recommend for or against treating to a target diastolic blood pressure goal of <[[80]] mmHg, versus a target of <90 mmHg."},
            )),
    _source(2, "ez-pave-statin-ezetimibe-ascvd", "landmark_rct", "42998308", "10.1161/CIRCULATIONAHA.126.083811",
            "Statin-Ezetimibe Combination Therapy versus Statin Monotherapy in Atherosclerotic Cardiovascular Disease: A Prespecified Secondary Analysis of the Randomized Ez-PAVE Trial",
            "Circulation", "2026-11-07",
            ("Phối hợp sớm statin–ezetimibe hay statin đơn trị theo đích LDL-C (Ez-PAVE)",
             "Initial statin-ezetimibe combination vs statin monotherapy in target-directed care (Ez-PAVE)"),
            quiz=(
                "In this prespecified second randomization of the randomized Ez-PAVE trial (Effects of Ezetimibe Combination Therapy for Patients With Atherosclerotic Cardiovascular Disease: Randomized Comparison of LDL Cholesterol Targeting <70 versus <55 mg/dL) conducted at 17 centers in South Korea, a total of [[3048]] patients with atherosclerotic cardiovascular disease were enrolled between January 2021 and July 2022.",
                "The incidence of the primary end point did not differ between statin-ezetimibe combination therapy (128 patients [8.5%]) and statin monotherapy (119 patients [7.9%]; hazard ratio, [[1.07]] [95% CI, 0.83-1.37]; P=0.596).",
                "During follow-up, ezetimibe was added to the treatment regimen of 241 patients ([[34.3%]]) and 177 patients (24.8%) who initially received statin monotherapy in the intensive- and conventional-targeting strategies, respectively.",
            )),
    _source(3, "icare-faster-poc-troponin-acs", "landmark_rct", "42895015", "10.1161/CIRCULATIONAHA.126.080866",
            "ICare-FASTER (Improving Care by Faster Risk Stratification Through Use of High-Sensitivity Point-of-Care Troponin in Patients Presenting With Possible Acute Coronary Syndrome in the Emergency Department): A Stepped-Wedge Cluster-Randomized Trial",
            "Circulation", "2026-10-19",
            ("Troponin siêu nhạy tại chỗ ở cấp cứu nghi ACS (ICare-FASTER)",
             "Point-of-care high-sensitivity troponin in suspected ACS (ICare-FASTER)"),
            quiz=(
                "Six sites participated, with 59\u2009980 ED presentations (44\u2009747 individuals; mean 61±19 years of age; [[49.5%]] female) from February 2023 through January 2025; 31\u2009392 presentations were during the intervention arm.",
                "After adjustment for covariates associated with length of stay, the intervention reduced length of stay by [[13%]] (95% CI, 9%-16%; P<0.001), corresponding to a reduction of [[47]] minutes (95% CI, 33-61 minutes) from a mean length of stay in the control arm of 376 minutes.",
                "The 30-day myocardial infarction or cardiac death rate was similar in the control and intervention arms ([[0.39%]] and 0.39%, respectively; P=0.54).",
            )),
    _source(4, "oceanic-stroke-asundexian-bleeding", "landmark_rct", "42866879", "10.1161/CIRCULATIONAHA.126.081836",
            "Bleeding With Asundexian Versus Placebo in Patients With Noncardioembolic Ischemic Stroke or High-Risk TIA: OCEANIC-STROKE Randomized Trial",
            "Circulation", "2026-10-13",
            ("Phân tích chảy máu với asundexian sau đột quỵ không do tim (OCEANIC-STROKE)",
             "Bleeding profile with asundexian in noncardioembolic stroke (OCEANIC-STROKE)"),
            quiz=(
                "Major bleeding occurred in 117 (1.9%) participants with asundexian and 107 (1.7%) with placebo (cause-specific hazard ratio [csHR], [[1.10]] [95% CI, 0.85-1.44]; P=0.46).",
                "Symptomatic intracranial hemorrhage occurred in [[41]] (0.7%) and 36 (0.6%) participants.",
                "Any gastrointestinal bleeding occurred in 186 (3.0%) and 147 (2.4%) (csHR, 1.28 [95% CI, 1.03-1.59]), and lower gastrointestinal bleeding in 102 (1.7%) and 59 (1.0%) (csHR, [[1.75]] [95% CI, 1.27-2.41]), primarily rectal bleeding.",
            )),
    _source(5, "arni-renal-outcomes-hf-ma", "systematic_review_meta_analysis", "43012096", "10.1093/eschf/xvag177",
            "Angiotensin receptor neprilysin inhibitors and renal outcomes in patients with heart failure: a systematic review and meta-analysis",
            "ESC Heart Fail", "2026-11-11",
            ("ARNI và kết cục thận ở bệnh nhân suy tim: phân tích gộp", "ARNI and kidney outcomes in heart failure: meta-analysis"),
            quiz=(
                "Mean age was [[67]] years and 33% were female.",
                "ARNi significantly reduced the incidence of worsening renal function events [relative risk (RR): [[0.83]], 95% confidence interval (CI): 0.71-0.96; P = .01], corresponding to 13 fewer events per 1000 patients.",
                "There was no significant difference in the incidence of hyperkalaemia >5.5 mmol/L between groups, while ARNi were associated with a higher incidence of symptomatic hypotension (RR: [[1.54]], CI 95%: 1.35-1.76; I2 = 69%; P < .001).",
            ), copyright="© The Author(s) 2026. Published by Oxford University Press on behalf of the European Society of Cardiology."),
    _source(6, "laac-high-risk-af-ipd-ma", "systematic_review_meta_analysis", "43018508", "10.1016/j.jacc.2026.09.033",
            "Left Atrial Appendage Closure in Atrial Fibrillation Patients With High Risk of Stroke and Bleeding: An Individual Participant Data Meta-Analysis of Randomized Trials",
            "J Am Coll Cardiol", "2026-10-29",
            ("Đóng tiểu nhĩ trái ở rung nhĩ nguy cơ cao: phân tích gộp dữ liệu từng người", "Left atrial appendage closure in high-risk atrial fibrillation: individual participant data meta-analysis"),
            quiz=(
                "Bibliographic databases and trial registries through August 5, 2026, were searched for randomized trials comparing percutaneous LAAC with contemporary medical therapy in populations with a trial-level mean CHA2DS2-VASc score ≥[[4]].",
                "CLOSURE-AF (Left Atrial Appendage CLOSURE in Patients With Atrial Fibrillation Compared to Medical Therapy) and PRAGUE-17 (Left Atrial Appendage Closure vs. Novel Anticoagulation Agents in Atrial Fibrillation) contributed [[1,290]] participants (647 assigned to LAAC and 643 to control).",
                "The primary efficacy outcome occurred in 142 LAAC participants (21.9%) and 133 control subjects (20.7%) (adjusted HR: [[0.98]]; 95% CI: 0.77-1.24; P = 0.842).",
            ), copyright="Copyright © 2026 American College of Cardiology Foundation. Published by Elsevier Inc. All rights reserved."),
    _source(7, "tri-fr-teer-tricuspid-extended", "landmark_rct", "43074159", "10.1161/CIRCULATIONAHA.126.080397",
            "Transcatheter Edge-to-Edge Repair for Severe Isolated Tricuspid Regurgitation After Extended Follow-Up: The TRI-FR Randomized Clinical Trial",
            "Circulation", "2026-11-23",
            ("Kẹp van ba lá qua da theo dõi kéo dài (TRI-FR)",
             "Extended follow-up of tricuspid TEER in severe TR (TRI-FR)"),
            quiz=(
                "In total, [[300]] patients were randomized (152 to T-TEER plus OMT and 148 to OMT alone).",
                "Among 81 patients with a first composite event, T-TEER plus OMT reduced the risk versus OMT alone (hazard ratio, [[0.56]] [95% CI, 0.36-0.88]; P=0.0109).",
                "Severe or greater tricuspid regurgitation at the last core laboratory assessment was present in [[6.77%]] with T-TEER plus OMT and [[53.5%]] with OMT alone (P<0.0001).",
            )),
    _source(8, "helios-b-vutrisiran-extension", "landmark_rct", "42974684", "10.1161/CIRCULATIONAHA.126.080735",
            "Long-Term Impact of Vutrisiran in Patients With TTR Amyloidosis With Cardiomyopathy: 1-Year Efficacy and Safety Outcomes From the HELIOS-B Open-Label Extension",
            "Circulation", "2026-11-03",
            ("Vutrisiran dài hạn đến tháng 48 trong ATTR-CM (HELIOS-B OLE)",
             "Long-term vutrisiran through month 48 in ATTR-CM (HELIOS-B OLE)"),
            quiz=(
                "Of [[654]] participants in HELIOS-B (vutrisiran, n=326; placebo, n=328), 478 completed double-blind treatment and 466 (vutrisiran, n=243; placebo, n=223) entered the open-label extension.",
                "In the continuous vutrisiran group, the risk of first cardiovascular event or ACM was reduced by 37% (hazard ratio, [[0.63]] [95% CI, 0.51, 0.79]; P=0.0001) and ACM by 37% (hazard ratio, 0.63 [95% CI, 0.46, 0.84]; P=0.0023) versus the placebo/vutrisiran group.",
                "Through month 48, patients in the continuous vutrisiran group had preserved health status and quality of life per Kansas City Cardiomyopathy Questionnaire-Overall Summary score (least squares mean difference, [[9.0]] [95% CI, 5.3, 12.6]; P<0.0001) and more patients had improved or stable New York Heart Association class (odds ratio, [[1.6]] [95% CI, 1.1, 2.2]; P=0.0084) versus the placebo/vutrisiran group.",
            )),
    _source(9, "aha-2026-aortic-surgery-team", "expert_consensus", "42910416", "10.1161/CIR.0000000000001490",
            "Multidisciplinary Collaboration in the Performance of Aortic Surgery: A Scientific Statement From the American Heart Association",
            "Circulation", "2026-10-22",
            ("Phối hợp đa chuyên khoa trong phẫu thuật động mạch chủ: tuyên bố khoa học AHA", "Multidisciplinary collaboration in aortic surgery: AHA scientific statement"),
            quiz=(
                "This scientific statement is intended to approach the patient undergoing aortic surgery from [[3]] different viewpoints: that of the surgeon, the anesthesiologist, and the perfusionist.",
                "Aortic surgery adds a level of complexity, with the need for interventions such as single-lung ventilation, systemic cooling (and subsequent rewarming), and myocardial, cerebral, and visceral protection.",
            ), label="AHA"),
    _source(10, "bproad-intensive-bp-cognition", "landmark_rct", "43020520", "10.1136/bmj-2026-101209",
            "Effect of intensive blood pressure control on cognitive outcomes and brain structures in adults with type 2 diabetes: prespecified analysis of secondary outcomes of BPROAD randomised controlled trial",
            "BMJ", "2026-11-12",
            ("Hạ huyết áp tích cực và nhận thức ở người đái tháo đường type 2 (BPROAD)", "Intensive blood pressure control and cognition in type 2 diabetes (BPROAD)"),
            quiz=(
                "Participants were randomly assigned to receive intensive treatment targeting SBP <[[120]] mm Hg or standard treatment targeting SBP <140 mm Hg for up to five years.",
                "After one year, mean SBP was [[121.6]] mm Hg in the intensive treatment group and 133.2 mm Hg in the standard treatment group.",
                "During a median follow-up of 3.8 years, the primary cognitive outcome of all cause dementia or mild cognitive impairment occurred in 747 participants (3.69 events per 100 person years) in the intensive treatment group and 783 participants (3.89 events per 100 person years) in the standard treatment group (hazard ratio [[0.96]], 95% confidence interval (CI) 0.86 to 1.06; P=0.38).",
            ), copyright="© Author(s) (or their employer(s)) 2019. Re-use permitted under CC BY-NC. No commercial re-use. See rights and permissions. Published by BMJ."),
)}


def source_age_days(source, edition_date=RECENT_EDITION_DATE):
    return (datetime.date.fromisoformat(edition_date) - datetime.date.fromisoformat(source["online_date"])).days


def is_recent(source, edition_date=RECENT_EDITION_DATE, window_days=SOURCE_WINDOW_DAYS):
    return 0 <= source_age_days(source, edition_date) <= window_days


def load_recent_teaching(slug, identity_key="pmid"):
    path = DIRECTORY / f"{slug}.md"
    header, *languages = re.split(r"^# (vi|en)\s*\n", path.read_text(encoding="utf-8"), flags=re.M)
    identity, *secondary = header.strip().splitlines()
    notes = {identity_key: identity}
    if secondary:
        if identity_key != "source_url" or len(secondary) != 1:
            raise ValueError(f"Invalid secondary-source header in {path.name}")
        notes["secondary_pmid"] = secondary[0]
    for index in range(0, len(languages), 2):
        lang, body = languages[index:index + 2]
        preamble, *parts = re.split(r"^## ([a-z_]+)\s*\n", body, flags=re.M)
        if preamble.strip() or tuple(parts[::2]) not in (SECTIONS, DEPTH_SECTIONS) or lang in notes:
            raise ValueError(f"Invalid editorial sections in {path.name} ({lang})")
        notes[lang] = {
            key: text.strip().splitlines() if key == "pearls"
            else [paragraph.strip() for paragraph in text.strip().split("\n\n")]
            for key, text in zip(parts[::2], parts[1::2])
        }
    if not {"vi", "en"} <= notes.keys():
        raise ValueError(f"{path.name} must have Vietnamese and English sections")
    if notes["vi"].keys() != notes["en"].keys():
        raise ValueError(f"{path.name} must have matching Vietnamese and English sections")
    return notes


def citation_url(source):
    if "source_url" in source:
        return source["source_url"]
    return f"https://pubmed.ncbi.nlm.nih.gov/{source['pmid']}/"


def source_anchor(source):
    if "source_url" in source:
        return {"title": source["name"], "url": citation_url(source), "source": source["issuer"],
                "source_url": source["source_url"]}
    return {"title": source["name"], "pmid": source["pmid"], "doi": source["doi"], "url": citation_url(source)}


def source_excerpts(source):
    if "source_url" in source:
        return [{"kind": "guideline_verbatim", "source_url": citation_url(source), "url": citation_url(source),
                 "text": line["text"].replace("[[", "").replace("]]", ""),
                 "strength": line["strength"], "recommendation": line["recommendation"], "locator": line["locator"]}
                for line in source["guideline_lines"]]
    if source["physician_lines"]:
        return [{"kind": "physician_entered", "pmid": source["pmid"], "url": citation_url(source),
                 "text": line["text"].replace("[[", "").replace("]]", ""),
                 "class": line["class"], "level": line["level"], "locator": line["locator"]}
                for line in source["physician_lines"]]
    return [{"kind": "pubmed_abstract", "pmid": source["pmid"], "url": citation_url(source),
             "text": marked.replace("[[", "").replace("]]", ""), "copyright": source["copyright"]}
            for marked in source["quiz"]]


def quiz_passages(source):
    if source["kind"] == "guideline":
        return tuple(line["text"] for line in source[
            "guideline_lines" if "source_url" in source else "physician_lines"])
    return source["quiz"]


def _escape(text):
    return re.sub(r"([\\`*_{}\[\]<>#|])", r"\\\1", text)


def citation_line(source, lang):
    labels = SOURCE_LABELS[lang]
    if "source_url" in source:
        return (f"**[{_escape(source['name'])}]({citation_url(source)})**\n\n"
                f"{labels[source['kind']]} · {source['issuer']} · {source['version']}\n\n"
                f"*{PUBLIC_DOMAIN_NOTES[lang]}*")
    online = "Đăng trực tuyến" if lang == "vi" else "Published online"
    return (f"**[{_escape(source['name'])}](https://doi.org/{source['doi']})**\n\n"
            f"{labels[source['kind']]} · {source['journal']} · {online} {source['online_date']} · "
            f"[PubMed {source['pmid']}]({citation_url(source)})")


def excerpt_markdown(excerpt, lang):
    if excerpt["kind"] == "guideline_verbatim":
        label = "Trích nguyên văn VA/DoD (tiếng Anh)" if lang == "vi" else "Verbatim from VA/DoD"
        recommendation = "Khuyến cáo" if lang == "vi" else "Recommendation"
        meta = (f"{recommendation} {excerpt['recommendation']} · GRADE: {_escape(excerpt['strength'])} · "
                f"{_escape(excerpt['locator'])} · [VA/DoD]({excerpt['url']})")
    elif excerpt["kind"] == "physician_entered":
        label = "Dòng khuyến cáo do bác sĩ nhập (nguyên văn)" if lang == "vi" else "Physician-entered recommendation line (verbatim)"
        meta = f"Class {_escape(excerpt['class'])} · Level {_escape(excerpt['level'])} · {_escape(excerpt['locator'])}"
    else:
        label = "Trích nguyên văn từ abstract PubMed (tiếng Anh)" if lang == "vi" else "Verbatim from the PubMed abstract"
        meta = f"[PubMed {excerpt['pmid']}]({excerpt['url']})" + (f" · {_escape(excerpt['copyright'])}" if excerpt["copyright"] else "")
    return f"\n\n**{label}**\n\n> {_escape(excerpt['text'])}\n\n{meta}"


def recent_markdown(lesson, lang):
    source, notes = lesson["primary_source"], lesson["teaching"][lang]
    labels = SECTION_LABELS[lang]
    curated = ("Biên soạn từ nguồn trích dẫn — chưa được bác sĩ duyệt" if lang == "vi"
               else "Curated from the cited source — not yet physician-reviewed")

    def sections(keys):
        return "".join(f"\n\n### {section_label(lang, key, source)}\n\n" + "\n\n".join(notes[key]) for key in keys if key in notes)

    a = "Nguồn chính" if lang == "vi" else "Primary source"
    secondary = lesson.get("secondary_source")
    b = ("Bằng chứng bổ trợ" if lang == "vi" else "Supporting evidence") if secondary else (
        "Đọc kỹ cùng nguồn" if lang == "vi" else "Close reading of the same source")
    body = f"## Block A — {a}\n\n{citation_line(source, lang)}\n\n*{curated}*" + sections(BLOCK_A_SECTIONS)
    excerpts = "".join(excerpt_markdown(excerpt, lang) for excerpt in lesson["source_excerpts"])
    if "source_url" in source:
        body += excerpts
    body += f"\n\n## Block B — {b}\n\n{citation_line(secondary or source, lang)}\n\n*{curated}*" + sections(BLOCK_B_SECTIONS)
    if "source_url" not in source:
        body += excerpts
    body += f"\n\n## {labels['pearls']}\n\n" + "\n".join(f"- {pearl}" for pearl in notes["pearls"])
    return f"{body}\n\n*{lesson[f'disclaimer_{lang}']}*"


ABSTRACT_BOUNDARY = re.compile(r"(?<=[.!?])\s+(?=[A-Z])")


def quiz_abstract_sentences(abstract):
    for block in re.split(r"\n[ \t]*\n", abstract):
        start = 0
        for boundary in ABSTRACT_BOUNDARY.finditer(block):
            sentence = block[start:boundary.start()].strip()
            if re.search(r"\b(?:(?i:e\.g|i\.e|vs|et al|fig|dr)|[A-Z])\.$", sentence):
                continue
            start = boundary.end()
            if sentence:
                yield sentence
        if sentence := block[start:].strip():
            yield sentence


def enrich_quiz_passages(pmid, passages, abstract):
    passages = tuple(passages)
    count = theory_count(build_source_quiz(pmid, passages, wording_fallback=True)["quiz_items"])
    for sentence in quiz_abstract_sentences(abstract):
        if count >= 3 or len(passages) >= 8:
            break
        if not 20 <= len(sentence) <= 700 or "[[" in sentence or "]]" in sentence or any(
            sentence == passage.replace("[[", "").replace("]]", "") for passage in passages
        ):
            continue
        trial = (*passages, sentence)
        eligible = theory_count(build_source_quiz(pmid, trial, wording_fallback=True)["quiz_items"])
        if eligible > count:
            passages, count = trial, eligible
    return passages


def build_recent_lesson(pillar, date_str, *, quiz_abstract=""):
    datetime.date.fromisoformat(date_str)
    pid = pillar["id"]
    source = SOURCES[pid]
    if quiz_abstract and source["kind"] != "guideline":
        source = {**source, "quiz": enrich_quiz_passages(source["pmid"], source["quiz"], quiz_abstract)}
    url_only = "source_url" in source
    keys = ("online_date", "source_url", "issuer", "version") if url_only else ("journal", "online_date", "pmid", "doi")
    public = {key: source[key] for key in ("id", "kind", "label", "name", *keys)}
    excerpts = source_excerpts(source)
    lesson = {
        "id": f"ebm-{date_str}-p{pid}-focused",
        "date": date_str,
        "time": "06:00 AM",
        "pillar_id": pid,
        "pillar_name": pillar["name"],
        "pillar_vi": pillar["vi_name"],
        "content_source": "recent_source_rotation",
        "curated_edition_date": RECENT_EDITION_DATE,
        "model_used": "none",
        "verified_step0": False,
        "lesson_format": "single_source",
        "lesson_version": RECENT_LESSON_VERSION,
        "primary_source": {**public, "url": citation_url(source), "window_days": SOURCE_WINDOW_DAYS},
        "teaching": load_recent_teaching(source["id"], "source_url" if url_only else "pmid"),
        "source_excerpts": excerpts,
        "pubmed_anchors": [source_anchor(source)],
        "lesson_provenance": {
            "primary_source": "official_guideline" if url_only else "pubmed_metadata",
            "teaching": "curated_unreviewed",
            "excerpts": excerpts[0]["kind"] if excerpts else None,
        },
    }
    secondary = source.get("secondary_source")
    if secondary is not None:
        lesson["secondary_source"] = {
            key: secondary[key] for key in ("id", "kind", "label", "name", "journal", "online_date", "pmid", "doi")
        }
        lesson["secondary_source"]["url"] = citation_url(secondary)
        lesson["pubmed_anchors"].append(source_anchor(secondary))
    passages = quiz_passages(source)
    if passages:
        lesson["quiz_mode"] = "source_excerpt"
        lesson.update(build_source_quiz(source.get("pmid"), passages, source_url=source.get("source_url"),
                                        wording_fallback=source["kind"] != "guideline"))
    else:
        lesson["quiz_status"] = "awaiting_guideline_excerpts" if url_only else "awaiting_physician_excerpts"
        lesson["quiz_items"] = []
    for i, lang in enumerate(("vi", "en")):
        lesson[f"title_{lang}"] = source["title"][i]
        lesson[f"topic_focus_{lang}"] = source["title"][i]
        lesson[f"disclaimer_{lang}"] = ("Chỉ dùng cho mục đích học tập. Đối chiếu tài liệu gốc trước khi áp dụng."
                                        if lang == "vi" else "For education only. Consult the original source before applying.")
    lesson["part1_vi_markdown"] = recent_markdown(lesson, "vi")
    lesson["part2_en_markdown"] = recent_markdown(lesson, "en")
    lesson["word_count_vi"] = len(lesson["part1_vi_markdown"].split())
    return lesson


def build_recent_templates(pillars):
    return {str(p["id"]): build_recent_lesson(p, RECENT_EDITION_DATE) for p in pillars}
