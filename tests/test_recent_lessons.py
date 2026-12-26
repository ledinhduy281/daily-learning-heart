import copy
import datetime
import io
import json
import unittest
from pathlib import Path
from unittest.mock import patch

import recent_lessons
from clinical_mcq import build_source_review_question
from fetch_daily_ebm import PILLARS
from pipeline.validate_lesson import validate_lesson
from socratic_quiz import turn
from recent_lessons import (RECENT_EDITION_DATE, SOURCES, build_recent_lesson, build_recent_templates,
                            is_recent, source_age_days)

PRIORITY = {"guideline": 0, "systematic_review_meta_analysis": 1, "landmark_rct": 2,
            "real_world_cohort_registry": 3, "expert_consensus": 4}

GUIDELINE_PDF = ("https://www.healthquality.va.gov/HEALTHQUALITY/guidelines/CD/htn/"
                 "HTN-CPG_2026-Guideline_final_20261027.pdf")


def _archived_briefing(briefing_id):
    import fetch_daily_ebm as app
    bundle = app.parse_briefings_bundle(app.BRIEFINGS_JS_PATH.read_text(encoding="utf-8"))
    return next(b for b in bundle["briefings"] if b.get("id") == briefing_id)


class RecentLessonTests(unittest.TestCase):
    def test_sparse_theory_refresh_adds_verbatim_pubmed_sentence_without_a_model(self):
        import fetch_daily_ebm as app

        date = "2027-01-03"
        pillar = PILLARS[8]
        reviewed = SOURCES[9]
        fixture = Path(__file__).with_name("fixtures").joinpath("pubmed_42910416.xml").read_bytes()
        abstract = fixture.decode().split("<AbstractText>")[1].split("</AbstractText>")[0]
        with patch.dict(SOURCES, {9: {**reviewed, "quiz": reviewed["quiz"][:1]}}):
            base = build_recent_lesson(pillar, date)
            self.assertEqual(len(base["quiz_items"]), 2)
            with patch.object(app, "_today_vn", return_value=datetime.date.fromisoformat(date)), \
                 patch.object(app, "load_existing_briefings", return_value=[]), \
                 patch.object(app, "load_rotation_state", return_value={}), \
                 patch.object(app, "save_rotation_state"), patch.object(app, "save_briefings_js"), \
                 patch.object(app.urllib.request, "urlopen", return_value=io.BytesIO(fixture)) as efetch:
                lesson = app.refresh_today_briefing(force=True)["briefing"]
            efetch.assert_called_once_with(
                "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=42910416&retmode=xml", timeout=10)
            validate_lesson(lesson, pillar, date)
        supplement, = lesson["source_excerpts"][1:]
        self.assertIn(supplement["text"], abstract)
        self.assertEqual(supplement["pmid"], "42910416")
        self.assertEqual(supplement["text"], reviewed["quiz"][1])
        self.assertEqual(lesson["source_excerpts"][:1], base["source_excerpts"])
        self.assertEqual({item["answer"] for item in lesson["quiz_items"]}, {"3", "aortic surgery", "single-lung ventilation"})

    def guideline_fixture(self, *, with_excerpt=True, with_secondary=True):
        line = {"text": "Synthetic test sentence with [[120]] units.", "strength": "Strong for",
                "recommendation": 4, "locator": "p. 12"}
        source = recent_lessons._source(
            1, "fixture-guideline", "guideline", None, None, "VA/DoD guideline fixture", "", "2026-10-27",
            ("Khuyến cáo thử nghiệm", "Guideline fixture"), source_url=GUIDELINE_PDF, issuer="VA/DoD",
            version="v5.0, 2026", guideline_lines=(line,) if with_excerpt else (),
            secondary_source=recent_lessons.CKD_META_ANALYSIS if with_secondary else None,
        )
        header = GUIDELINE_PDF + ("\n42842238" if with_secondary else "")
        body = ""
        for lang in ("vi", "en"):
            body += f"\n# {lang}\n" + "".join(
                f"\n## {key}\n\n{lang} {key} fixture.\n" + (f"{lang} second takeaway.\n" if key == "pearls" else "")
                for key in recent_lessons.SECTIONS)
        with patch.dict(SOURCES, {1: source}), patch.object(Path, "read_text", return_value=header + body):
            lesson = build_recent_lesson(PILLARS[0], RECENT_EDITION_DATE)
            validate_lesson(lesson, PILLARS[0], RECENT_EDITION_DATE)
        return lesson

    def test_url_guideline_uses_primary_for_theory_and_secondary_only_for_block_b(self):
        lesson = self.guideline_fixture()
        self.assertFalse(lesson["verified_step0"])
        self.assertEqual(lesson["primary_source"]["url"], GUIDELINE_PDF)
        self.assertNotIn("pmid", lesson["primary_source"])
        excerpt, = lesson["source_excerpts"]
        self.assertEqual(excerpt["kind"], "guideline_verbatim")
        self.assertEqual(lesson["quiz_source_texts"], {GUIDELINE_PDF: [excerpt["text"]]})
        for lang, field in (("vi", "part1_vi_markdown"), ("en", "part2_en_markdown")):
            a, b = lesson[field].split("## Block B")
            for text in (GUIDELINE_PDF, "v5.0, 2026", "GRADE: Strong for", "p. 12", recent_lessons.PUBLIC_DOMAIN_NOTES[lang]):
                self.assertIn(text, a)
            self.assertNotIn("PMID", a)
            self.assertNotIn("physician-entered", a)
            self.assertNotIn(excerpt["text"], b)
            self.assertIn("https://pubmed.ncbi.nlm.nih.gov/42842238/", b)
        question = build_source_review_question(lesson, 0, 0, "en", "normal")
        self.assertIn("____", question["question"])
        self.assertNotIn("PMID", question["explanation"])
        _, state, _ = turn(lesson, {"current_question": question}, "en", "just_tell_me")
        self.assertEqual(state["revealed_source_url"], GUIDELINE_PDF)

    def test_url_guideline_without_excerpts_or_secondary_has_no_theory(self):
        lesson = self.guideline_fixture(with_excerpt=False, with_secondary=False)
        self.assertNotIn("secondary_source", lesson)
        self.assertEqual(lesson["quiz_status"], "awaiting_guideline_excerpts")
        self.assertEqual(lesson["quiz_items"], [])
        self.assertIsNone(build_source_review_question(lesson, 0, 0, "vi", "normal"))

    def test_url_guideline_rejects_wrong_identity_or_undeclared_secondary_evidence(self):
        lesson = self.guideline_fixture()
        for label, mutate, error in (
            ("undeclared", lambda b: b.pop("secondary_source"), "mismatched lesson citation"),
            ("wrong study", lambda b: b["teaching"].update(secondary_pmid="123"), "walkthrough must match"),
            ("wrong strength", lambda b: b["source_excerpts"][0].update(strength="Class I"), "GRADE strength"),
            ("missing page", lambda b: b["source_excerpts"][0].update(locator="Table A"), "PDF page locator"),
            ("wrong PDF", lambda b: b["primary_source"].update(source_url="https://example.com/x.pdf"), "official VA/DoD PDF"),
            ("foreign excerpt", lambda b: b["quiz_items"][0].update(source_url=GUIDELINE_PDF + ".other"), "marked offset"),
            ("mixed identity", lambda b: b["quiz_items"][0].update(pmid="42842238"), "marked offset"),
        ):
            with self.subTest(label=label):
                invalid = copy.deepcopy(lesson)
                mutate(invalid)
                with self.assertRaisesRegex(ValueError, error):
                    validate_lesson(invalid, PILLARS[0], RECENT_EDITION_DATE, recorded=True)

    def test_url_guideline_chat_cites_the_pdf_without_pubmed_lookup(self):
        import fetch_daily_ebm as app
        lesson = self.guideline_fixture()
        with patch.object(app, "load_existing_briefings", return_value=[lesson]), \
                patch.object(app, "_load_chat_quota", return_value={}), \
                patch.object(app, "_resolve_chat_llm_key", return_value=("", "")), \
                patch.object(app, "_fetch_openfda_drug_note", return_value=""), \
                patch.object(app, "_fetch_pubmed_with_abstracts") as pubmed:
            result = app.answer_ebm_chat_query({"query": "What is the hypertension guideline?", "lang": "en"})
        pubmed.assert_not_called()
        self.assertTrue(result["ok"])
        self.assertEqual(result["sources"][0]["url"], GUIDELINE_PDF)
        self.assertNotIn("pmid", result["sources"][0])

    def test_every_pillar_has_one_primary_source_from_the_last_three_months(self):
        self.assertEqual(sorted(SOURCES), list(range(1, 11)))
        for pid, source in SOURCES.items():
            with self.subTest(pid=pid):
                self.assertIn(source["kind"], PRIORITY)
                self.assertTrue(is_recent(source))
                self.assertGreaterEqual(source["online_date"], "2026-09-25")
        self.assertFalse(is_recent({**SOURCES[2], "online_date": "2022-08-27"}))
        self.assertEqual(source_age_days(SOURCES[10]), 44)

    def test_lessons_and_templates_pass_the_gate_in_both_languages(self):
        for pillar in PILLARS:
            lesson = build_recent_lesson(pillar, RECENT_EDITION_DATE)
            with self.subTest(pid=pillar["id"]):
                validate_lesson(lesson, pillar, RECENT_EDITION_DATE)
                source = lesson["primary_source"]
                if "source_url" in source:
                    self.assertEqual(lesson["pubmed_anchors"][0]["url"], GUIDELINE_PDF)
                else:
                    self.assertEqual([a["pmid"] for a in lesson["pubmed_anchors"]], [source["pmid"]])
                for field in ("part1_vi_markdown", "part2_en_markdown"):
                    block_a, block_b = lesson[field].split("## Block B")
                    if "source_url" in source:
                        self.assertIn(GUIDELINE_PDF, block_a)
                        self.assertNotIn(GUIDELINE_PDF, block_b)
                    else:
                        self.assertIn(source["url"], block_a)
                        self.assertIn(f"https://doi.org/{source['doi']}", block_a)
                    b_source = lesson.get("secondary_source", source)
                    self.assertIn(f"https://pubmed.ncbi.nlm.nih.gov/{b_source['pmid']}/", block_b)
                    self.assertIn(f"https://doi.org/{b_source['doi']}", block_b)
                for key in ("vi", "en"):
                    self.assertTrue(all(lesson["teaching"][key][s] for s in recent_lessons.SECTIONS))
        templates = build_recent_templates(PILLARS)
        for pillar in PILLARS:
            validate_lesson(templates[str(pillar["id"])], pillar, RECENT_EDITION_DATE, fallback=True)

    def test_refreshed_v6_pillars_have_depth_and_three_independent_theory_items(self):
        from focused_quiz import theory_count

        expected = {
            2: ("42998308", "Vì sao phối hợp sớm statin–ezetimibe hạ LDL-C nhanh hơn", "Why early statin–ezetimibe combination lowers LDL-C faster"),
            3: ("42895015", "Vì sao troponin siêu nhạy tại chỗ rút ngắn thời gian loại trừ", "Why point-of-care high-sensitivity troponin speeds rule-out"),
            4: ("42866879", "Vì sao ức chế yếu tố XIa nhắm tách huyết khối khỏi cầm máu", "Why Factor XIa inhibition aims to separate thrombosis from hemostasis"),
            7: ("43074159", "Vì sao hở van ba lá nặng gây vòng xoắn suy tim phải", "Why severe tricuspid regurgitation drives right heart failure"),
            8: ("42974684", "Vì sao làm im lặng gene TTR sớm giúp bảo tồn cơ tim lâu dài", "Why early TTR gene silencing preserves myocardium over time"),
        }
        for pid, (pmid, vi_head, en_head) in expected.items():
            with self.subTest(pid=pid):
                lesson = build_recent_lesson(PILLARS[pid - 1], RECENT_EDITION_DATE)
                self.assertEqual(lesson["lesson_version"], 6)
                self.assertEqual(lesson["primary_source"]["pmid"], pmid)
                self.assertGreaterEqual(theory_count(lesson["quiz_items"]), 3)
                validate_lesson(lesson, PILLARS[pid - 1], RECENT_EDITION_DATE)
                for lang, field, head in (("vi", "part1_vi_markdown", vi_head), ("en", "part2_en_markdown", en_head)):
                    self.assertEqual(tuple(lesson["teaching"][lang]), recent_lessons.DEPTH_SECTIONS)
                    block_a, _ = lesson[field].split("## Block B")
                    self.assertIn(f"### {head}\n", block_a)

    def test_bundle_deduplication_round_trips_identically(self):
        import fetch_daily_ebm as app
        from tempfile import TemporaryDirectory

        templates = build_recent_templates(PILLARS)
        b1 = build_recent_lesson(PILLARS[0], "2026-12-26")
        b2 = build_recent_lesson(PILLARS[0], "2026-12-26")
        b2["id"] = "ebm-2027-01-05-p1-focused"
        b2["date"] = "2027-01-05"
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "briefings.js"
            with patch.object(app, "BRIEFINGS_JS_PATH", path):
                app.save_briefings_js([b1, b2], {"last_updated": "2027-01-05"})
            raw = path.read_text(encoding="utf-8")
            self.assertIn("shared_content", raw)
            self.assertIn("delete d.shared_content", raw)
            hydrated = app.parse_briefings_bundle(raw)
        self.assertNotIn("shared_content", hydrated)
        self.assertEqual(hydrated["focused_lessons"]["1"], templates["1"])
        self.assertEqual(hydrated["briefings"][0], b1)
        self.assertEqual(hydrated["briefings"][1], b2)

    def test_intracoronary_imaging_walkthrough_keeps_depth_in_block_a(self):
        lesson = _archived_briefing("ebm-2026-11-28-p3-focused")
        self.assertEqual(lesson["primary_source"]["pmid"], "42747372")
        for lang, field in (("vi", "part1_vi_markdown"), ("en", "part2_en_markdown")):
            with self.subTest(lang=lang):
                notes = lesson["teaching"][lang]
                block_a, block_b = lesson[field].split("## Block B")
                for keys, block, other in ((recent_lessons.BLOCK_A_SECTIONS, block_a, block_b),
                                           (recent_lessons.BLOCK_B_SECTIONS, block_b, block_a)):
                    for key in keys:
                        self.assertIn(f"### {recent_lessons.SECTION_LABELS[lang][key]}\n", block)
                        for paragraph in notes[key]:
                            self.assertIn(paragraph, block)
                            self.assertNotIn(paragraph, other)
                for excerpt in lesson["source_excerpts"]:
                    self.assertIn("> " + excerpt["text"], block_b.replace(r"\[", "[").replace(r"\]", "]"))
        self.assertGreaterEqual(sum(len(p.split()) for key in recent_lessons.BLOCK_A_SECTIONS
                                    for p in lesson["teaching"]["vi"][key]), 1200)

    def test_bproad_walkthrough_expands_block_a_and_keeps_one_primary_source(self):
        pillar, day = PILLARS[9], RECENT_EDITION_DATE
        lesson = build_recent_lesson(pillar, day)
        self.assertEqual(lesson["primary_source"]["pmid"], "43020520")
        for lang, field, heading in (
            ("vi", "part1_vi_markdown", "Huyết áp và não: cơ chế"),
            ("en", "part2_en_markdown", "Blood pressure and the brain"),
        ):
            with self.subTest(lang=lang):
                block_a, block_b = lesson[field].split("## Block B")
                self.assertIn(f"### {heading}\n", block_a)
                self.assertNotIn(f"### {heading}\n", block_b)
                for key in recent_lessons.BLOCK_A_SECTIONS:
                    for paragraph in lesson["teaching"][lang][key]:
                        self.assertIn(paragraph, block_a)
                        self.assertNotIn(paragraph, block_b)
                self.assertIn("https://pubmed.ncbi.nlm.nih.gov/43020520/", block_a)
                self.assertIn("https://pubmed.ncbi.nlm.nih.gov/43020520/", block_b)
        self.assertGreaterEqual(sum(len(p.split()) for key in recent_lessons.BLOCK_A_SECTIONS
                                    for p in lesson["teaching"]["vi"][key]), 1200)

    def test_pillar_9_aortic_surgery_walkthrough_keeps_depth_and_generic_heading(self):
        lesson = build_recent_lesson(PILLARS[8], RECENT_EDITION_DATE)
        self.assertEqual(lesson["primary_source"]["pmid"], "42910416")
        for lang, field, expected_heading in (
            ("vi", "part1_vi_markdown", "Cơ chế và bối cảnh lâm sàng"),
            ("en", "part2_en_markdown", "Mechanism and clinical rationale"),
        ):
            with self.subTest(lang=lang):
                notes = lesson["teaching"][lang]
                block_a, block_b = lesson[field].split("## Block B")
                self.assertIn(f"### {expected_heading}\n", block_a)
                self.assertNotIn("chụp mạch", block_a.lower())
                self.assertNotIn("angiography", block_a.lower())
                for keys, block, other in ((recent_lessons.BLOCK_A_SECTIONS, block_a, block_b),
                                           (recent_lessons.BLOCK_B_SECTIONS, block_b, block_a)):
                    for key in keys:
                        label = recent_lessons.section_label(lang, key, lesson["primary_source"])
                        self.assertIn(f"### {label}\n", block)
                        for paragraph in notes[key]:
                            self.assertIn(paragraph, block)
                            self.assertNotIn(paragraph, other)
                for excerpt in lesson["source_excerpts"]:
                    self.assertIn("> " + excerpt["text"], block_b.replace(r"\[", "[").replace(r"\]", "]"))
        self.assertGreaterEqual(sum(len(p.split()) for key in recent_lessons.BLOCK_A_SECTIONS
                                    for p in lesson["teaching"]["vi"][key]), 1200)

    def test_attr_cm_walkthrough_keeps_depth_and_its_own_mechanism_heading(self):
        lesson = _archived_briefing("ebm-2026-12-03-p8-focused")
        self.assertEqual(lesson["primary_source"]["pmid"], "42669065")
        validate_lesson(lesson, PILLARS[7], lesson["date"], recorded=True)
        for lang, field, heading in (("vi", "part1_vi_markdown", "Vì sao TTR lắng đọng làm tổn thương tim"),
                                     ("en", "part2_en_markdown", "How transthyretin damages the heart")):
            with self.subTest(lang=lang):
                self.assertEqual(tuple(lesson["teaching"][lang]), recent_lessons.DEPTH_SECTIONS)
                block_a, block_b = lesson[field].split("## Block B")
                self.assertIn(f"### {heading}\n", block_a)
                self.assertNotRegex(lesson[field], r"(?i)angiograph|chụp mạch")
                for key in recent_lessons.BLOCK_A_SECTIONS:
                    for paragraph in lesson["teaching"][lang][key]:
                        self.assertIn(paragraph, block_a)
                        self.assertNotIn(paragraph, block_b)
        self.assertGreaterEqual(sum(len(p.split()) for key in recent_lessons.BLOCK_A_SECTIONS
                                    for p in lesson["teaching"]["vi"][key]), 1200)

    def test_recorded_walkthrough_rejects_partial_and_mismatched_depth(self):
        pillar, day = PILLARS[2], RECENT_EDITION_DATE
        lesson = build_recent_lesson(pillar, day)
        del lesson["teaching"]["en"]["mechanism"]
        with self.assertRaisesRegex(ValueError, "Incomplete en walkthrough"):
            validate_lesson(lesson, pillar, day, recorded=True)
        for key in recent_lessons.BLOCK_A_SECTIONS[2:]:
            del lesson["teaching"]["en"][key]
        with self.assertRaisesRegex(ValueError, "must have matching sections"):
            validate_lesson(lesson, pillar, day, recorded=True)

    def test_af_pci_walkthrough_keeps_depth_in_block_a(self):
        pillar, day = PILLARS[3], "2026-11-29"
        lesson = _archived_briefing("ebm-2026-11-29-p4-focused")
        self.assertEqual(lesson["primary_source"]["pmid"], "42669062")
        validate_lesson(lesson, pillar, day, recorded=True)
        for lang, field, minimum, mechanism in (
            ("vi", "part1_vi_markdown", 1200, "Vì sao cần cân bằng huyết khối và chảy máu"),
            ("en", "part2_en_markdown", 800, "Why thrombosis and bleeding must be balanced"),
        ):
            with self.subTest(lang=lang):
                notes = lesson["teaching"][lang]
                block_a, block_b = lesson[field].split("## Block B")
                self.assertIn(f"### {mechanism}\n", block_a)
                self.assertNotIn(recent_lessons.SECTION_LABELS[lang]["mechanism"], block_a)
                for keys, block, other in ((recent_lessons.BLOCK_A_SECTIONS, block_a, block_b),
                                           (recent_lessons.BLOCK_B_SECTIONS, block_b, block_a)):
                    for key in keys:
                        for paragraph in notes[key]:
                            self.assertIn(paragraph, block)
                            self.assertNotIn(paragraph, other)
                self.assertGreaterEqual(sum(len(p.split()) for key in recent_lessons.BLOCK_A_SECTIONS
                                            for p in notes[key]), minimum)

    def test_arni_walkthrough_is_published_in_the_pillar_five_fallback(self):
        import fetch_daily_ebm as app
        pillar, day = PILLARS[4], RECENT_EDITION_DATE
        lesson = build_recent_lesson(pillar, day)
        validate_lesson(lesson, pillar, day)
        data = Path(__file__).resolve().parents[1] / "data" / "briefings.js"
        bundle = app.parse_briefings_bundle(data.read_text(encoding="utf-8"))
        template = bundle["focused_lessons"]["5"]
        self.assertEqual(template, build_recent_lesson(pillar, RECENT_EDITION_DATE))
        self.assertEqual(lesson["primary_source"]["pmid"], "43012096")
        self.assertEqual(lesson["source_excerpts"], template["source_excerpts"])
        for lang, field in (("vi", "part1_vi_markdown"), ("en", "part2_en_markdown")):
            with self.subTest(lang=lang):
                block_a, block_b = lesson[field].split("## Block B")
                labels = {**recent_lessons.SECTION_LABELS[lang], "mechanism":
                          "Cơ chế và bối cảnh lâm sàng" if lang == "vi" else "Mechanism and clinical rationale"}
                for key in recent_lessons.BLOCK_A_SECTIONS:
                    self.assertIn(f"### {labels[key]}\n", block_a)
                    for paragraph in lesson["teaching"][lang][key]:
                        self.assertIn(paragraph, block_a)
                        self.assertNotIn(paragraph, block_b)

    def test_left_atrial_appendage_closure_walkthrough_keeps_depth_in_block_a(self):
        lesson = build_recent_lesson(PILLARS[5], "2026-12-01")
        self.assertEqual(lesson["primary_source"]["pmid"], "43018508")
        self.assertEqual(lesson["primary_source"]["doi"], "10.1016/j.jacc.2026.09.033")
        for lang, field, mechanism in (
            ("vi", "part1_vi_markdown", "Vì sao đóng tiểu nhĩ làm thay đổi nguy cơ"),
            ("en", "part2_en_markdown", "How appendage closure changes risk"),
        ):
            with self.subTest(lang=lang):
                notes = lesson["teaching"][lang]
                self.assertEqual(tuple(notes), recent_lessons.DEPTH_SECTIONS)
                block_a, block_b = lesson[field].split("## Block B")
                self.assertIn(f"### {mechanism}\n", block_a)
                self.assertNotIn(recent_lessons.SECTION_LABELS[lang]["mechanism"], block_a)
                for key in recent_lessons.BLOCK_A_SECTIONS[1:]:
                    self.assertGreaterEqual(len(notes[key]), 2, key)
                for keys, block, other in ((recent_lessons.BLOCK_A_SECTIONS, block_a, block_b),
                                           (recent_lessons.BLOCK_B_SECTIONS, block_b, block_a)):
                    for key in keys:
                        for paragraph in notes[key]:
                            self.assertIn(paragraph, block)
                            self.assertNotIn(paragraph, other)
                for excerpt in lesson["source_excerpts"]:
                    self.assertIn("> " + excerpt["text"], block_b.replace(r"\[", "[").replace(r"\]", "]"))
        self.assertTrue(lesson["quiz_items"])

    def test_va_dod_walkthrough_keeps_depth_in_block_a_and_ckd_in_block_b(self):
        lesson = build_recent_lesson(PILLARS[0], "2026-11-26")
        self.assertEqual(lesson["primary_source"]["source_url"], GUIDELINE_PDF)
        self.assertEqual(lesson["primary_source"]["version"], "v5.0, 2026")
        self.assertEqual(lesson["secondary_source"]["pmid"], "42842238")
        self.assertEqual(lesson["secondary_source"]["doi"], "10.1001/jamacardio.2026.4445")
        self.assertEqual([(e["recommendation"], e["strength"], e["locator"]) for e in lesson["source_excerpts"]],
                         [(4, "Strong for", "p. 33"), (5, "Weak for", "p. 35"), (6, "Neither for nor against", "p. 36")])
        self.assertEqual([i["answer"] for i in lesson["quiz_items"]], ["130", "30", "80"])
        for lang, field, mechanism in (("vi", "part1_vi_markdown", "Vì sao tâm thu và tâm trương cần đọc riêng"),
                                       ("en", "part2_en_markdown", "Why systolic and diastolic targets need separate evidence")):
            with self.subTest(lang=lang):
                notes = lesson["teaching"][lang]
                self.assertEqual(tuple(notes), recent_lessons.DEPTH_SECTIONS)
                block_a, block_b = lesson[field].split("## Block B")
                self.assertIn(f"### {mechanism}\n", block_a)
                for keys, block, other in ((recent_lessons.BLOCK_A_SECTIONS, block_a, block_b),
                                           (recent_lessons.BLOCK_B_SECTIONS, block_b, block_a)):
                    for key in keys:
                        for paragraph in notes[key]:
                            self.assertIn(paragraph, block)
                            self.assertNotIn(paragraph, other)
        self.assertGreaterEqual(sum(len(p.split()) for key in recent_lessons.BLOCK_A_SECTIONS
                                    for p in lesson["teaching"]["vi"][key]), 1200)
        self.assertTrue(lesson["quiz_items"])

    def test_staree_walkthrough_keeps_trial_results_distinct(self):
        lesson = _archived_briefing("ebm-2026-11-27-p2-focused")
        self.assertEqual(lesson["primary_source"]["pmid"], "42670961")
        self.assertEqual(lesson["primary_source"]["kind"], "landmark_rct")
        for lang, field, mechanism, rates, survival in (
            ("vi", "part1_vi_markdown", "Vì sao hạ LDL-C có thể giảm biến cố tim mạch", "15,5 xuống 10,9", "HR 0,94"),
            ("en", "part2_en_markdown", "Why lowering LDL-C can reduce cardiovascular events", "15.5 to 10.9", "HR was 0.94"),
        ):
            with self.subTest(lang=lang):
                notes = lesson["teaching"][lang]
                block_a, block_b = lesson[field].split("## Block B")
                self.assertEqual(tuple(notes), recent_lessons.DEPTH_SECTIONS)
                self.assertIn(f"### {mechanism}", block_a)
                self.assertIn(rates, " ".join(notes["evidence_shift"]))
                self.assertIn(survival, " ".join(notes["evidence_shift"]))
                for key in recent_lessons.BLOCK_A_SECTIONS:
                    self.assertGreaterEqual(len(notes[key]), 2)
                    for paragraph in notes[key]:
                        self.assertIn(paragraph, block_a)
                        self.assertNotIn(paragraph, block_b)
                for excerpt in lesson["source_excerpts"]:
                    self.assertEqual(excerpt["kind"], "pubmed_abstract")
                    rendered = block_b.replace(r"\[", "[").replace(r"\]", "]").replace(r"\<", "<")
                    self.assertIn("> " + excerpt["text"], rendered)

    def test_staree_short_answer_reports_cardiovascular_hazard_ratio(self):
        import fetch_daily_ebm as app
        lesson = _archived_briefing("ebm-2026-11-27-p2-focused")
        for lang, question, estimate, interval in (
            ("en", "What was the hazard ratio for major cardiovascular events in STAREE?", "0.70", "0.61 to 0.82"),
            ("vi", "STAREE tỉ số nguy cơ biến cố tim mạch", "0,70", "0,61–0,82"),
        ):
            with self.subTest(lang=lang):
                answer, _ = app._compose_deterministic_ebm_answer(question, [lesson], [], lang, verbosity="short")
                self.assertIn(estimate, answer)
                self.assertIn(interval, answer)

    def test_quizzes_quote_the_pubmed_abstract_and_guidelines_wait_for_physician_lines(self):
        for pillar in PILLARS:
            lesson = build_recent_lesson(pillar, RECENT_EDITION_DATE)
            source = lesson["primary_source"]
            with self.subTest(pid=pillar["id"]):
                if source["kind"] == "guideline" and "source_url" not in source:
                    self.assertEqual(lesson["quiz_items"], [])
                    self.assertEqual(lesson["quiz_status"], "awaiting_physician_excerpts")
                    self.assertEqual(lesson["source_excerpts"], [])
                    continue
                identity = "source_url" if "source_url" in source else "pmid"
                texts = lesson["quiz_source_texts"][source[identity]]
                self.assertEqual(texts, [e["text"] for e in lesson["source_excerpts"]])
                for item in lesson["quiz_items"]:
                    self.assertEqual(item[identity], source[identity])
                    self.assertIn(item["quote"], texts)
                    self.assertEqual(item["quote"][item["start"]:item["start"] + len(item["answer"])], item["answer"])

    def test_physician_lines_need_class_level_and_locator(self):
        pillar = PILLARS[4]
        line = {"text": "Example recommendation for [[2]] groups.", "class": "I", "level": "A", "locator": "Table 4"}
        with patch.dict(recent_lessons.PHYSICIAN_LINES, {SOURCES[5]["id"]: (line,)}), \
                patch.dict(SOURCES, {5: {**SOURCES[5], "kind": "guideline", "quiz": (), "physician_lines": (line,)}}):
            lesson = build_recent_lesson(pillar, RECENT_EDITION_DATE)
            self.assertEqual(lesson["source_excerpts"][0]["class"], "I")
            self.assertEqual(lesson["quiz_items"][0]["answer"], "2")
            validate_lesson(lesson, pillar, RECENT_EDITION_DATE, recorded=True)
            broken = copy.deepcopy(lesson)
            broken["source_excerpts"][0]["locator"] = " "
            with self.assertRaises(ValueError):
                validate_lesson(broken, pillar, RECENT_EDITION_DATE, recorded=True)

    def test_archived_lessons_survive_a_catalog_version_bump(self):
        lesson = build_recent_lesson(PILLARS[1], RECENT_EDITION_DATE)
        with patch("pipeline.validate_lesson.RECENT_LESSON_VERSION", 7), \
                patch.dict("pipeline.validate_lesson.WINDOW_DAYS_BY_VERSION", {7: 60}):
            validate_lesson(lesson, PILLARS[1], RECENT_EDITION_DATE, recorded=True)
            with self.assertRaises(ValueError):
                validate_lesson(lesson, PILLARS[1], RECENT_EDITION_DATE)
        widened = copy.deepcopy(lesson)
        widened["primary_source"]["window_days"] = 100
        with self.assertRaises(ValueError):
            validate_lesson(widened, PILLARS[1], RECENT_EDITION_DATE, recorded=True)

    def test_local_chat_does_not_grade_pasted_questions_on_recent_lessons(self):
        import fetch_daily_ebm as app
        lesson = build_recent_lesson(PILLARS[6], RECENT_EDITION_DATE)
        query = "Which is true about antibiotic duration in endocarditis?\nA. Longer\nB. Response-tailored\nC. None\nD. All"
        for lang, notice in (("en", "does not grade"), ("vi", "không chấm")):
            answer, _ = app._compose_deterministic_ebm_answer(query, [lesson], [], lang)
            self.assertIn(notice, answer)
            self.assertNotRegex(answer, r"(?i)\b(correct answer|đáp án đúng)\b")
        with patch.dict(SOURCES, {3: {**SOURCES[3], "kind": "guideline", "quiz": ()}}):
            guideline = build_recent_lesson(PILLARS[2], RECENT_EDITION_DATE)
        answer, _ = app._compose_deterministic_ebm_answer(query, [guideline], [], "en")
        self.assertIn("no quiz until a physician", answer)
        self.assertNotIn("Use the lesson quiz", answer)

    def test_local_chat_reads_both_pci_teaching_blocks(self):
        import fetch_daily_ebm as app
        lesson = _archived_briefing("ebm-2026-11-28-p3-focused")
        sections = json.loads((Path(__file__).parent / "fixtures" / "chat_teaching_sections.json").read_text())
        for lang, notes in sections.items():
            lesson["teaching"][lang].update(notes)
        options = "\nA. First\nB. Second\nC. Third\nD. Fourth"
        for lang, question, evidence in (
            ("en", "How many patients were included in the intracoronary imaging-guided PCI meta-analysis?", r"24[ ,]634"),
            ("en", "How many patients did the PCI meta-analysis include?", r"24[ ,]634"),
            ("en", "How many patients did the meta-analysis include in trials evaluating imaging guidance to prevent stent thrombosis?", r"24[ ,]634"),
            ("vi", "Phân tích gộp PCI hướng dẫn bằng hình ảnh nội mạch gồm bao nhiêu bệnh nhân?", r"24\.634"),
            ("en", "What is the difference between stent underexpansion and malapposition?", r"Underexpansion is not malapposition"),
            ("vi", "Stent nở chưa đủ và áp thành không hoàn toàn khác nhau như thế nào?", r"nở không đủ và áp thành kém"),
            ("en", "How many patients need to be treated to prevent one target lesion failure?", "does not provide an NNT"),
            ("vi", "Cần điều trị bao nhiêu bệnh nhân để ngăn một thất bại tổn thương đích?", "Không suy ra NNT"),
            ("vi", "Có bao nhiêu bệnh nhân cần được điều trị để ngăn một biến cố (NNT)?", "Không suy ra NNT"),
            ("en", "How can absolute benefit be derived from the relative risk of target lesion failure?", "baseline risk, a time horizon and a relevant population"),
            ("en", "How do I calculate absolute benefit using the relative risk of target lesion failure?", "baseline risk, a time horizon and a relevant population"),
            ("vi", "Làm sao suy ra lợi ích tuyệt đối từ nguy cơ tương đối?", "nguy cơ nền, thời gian theo dõi và tính tương đồng với quần thể nghiên cứu"),
            ("vi", "Làm sao tính lợi ích tuyệt đối với nguy cơ tương đối?", "nguy cơ nền, thời gian theo dõi và tính tương đồng với quần thể nghiên cứu"),
            ("en", "What was the relative risk of target lesion failure?", r"target lesion failure[: (]+RR 0\.72"),
            ("vi", "Nguy cơ tương đối của thất bại tổn thương đích là bao nhiêu?", r"thất bại tổn thương đích[, (]+RR 0,72"),
            ("en", "What was the mean follow-up in the intracoronary imaging-guided PCI meta-analysis?", r"22 months"),
            ("vi", "Thời gian theo dõi trung bình trong phân tích gộp PCI là bao lâu?", r"22 tháng"),
        ):
            with self.subTest(lang=lang, question=question):
                answer, _ = app._compose_deterministic_ebm_answer(question + options, [lesson], [], lang)
                self.assertRegex(answer, evidence)
                self.assertNotRegex(answer, r"\*\*[A-D]\*\*")

    def test_direct_chat_prefers_matching_primary_study_findings(self):
        import fetch_daily_ebm as app
        lesson = build_recent_lesson(PILLARS[9], "2026-11-25")
        for lang, question, estimate in (
            ("en", "BPROAD white matter lesions?", "−0.09"),
            ("vi", "BPROAD tổn thương chất trắng?", "−0,09"),
        ):
            for level in ("short", "medium"):
                with self.subTest(lang=lang, level=level):
                    answer, sources = app._compose_deterministic_ebm_answer(
                        question, [lesson], [], lang, verbosity=level,
                    )
                    self.assertIn(estimate, answer)
                    self.assertNotIn("SPRINT MIND", answer)
                    self.assertEqual([source["pmid"] for source in sources], ["43020520"])
        answer, _ = app._compose_deterministic_ebm_answer(
            "What did SPRINT MIND find for probable dementia?", [lesson], [], "en",
        )
        self.assertIn("did not significantly reduce probable dementia", answer)
        answer, _ = app._compose_deterministic_ebm_answer("zzzxxyy", [lesson], [], "en")
        self.assertEqual(answer, "")

    def test_chat_keeps_substudy_qualifier_in_enrollment_questions(self):
        import fetch_daily_ebm as app
        lesson = build_recent_lesson(PILLARS[9], "2026-11-25")
        for lang, question in (
            ("en", "How many people joined BPROAD's MRI substudy?"),
            ("en", "How many patients were included in the BPROAD MRI substudy?"),
            ("vi", "Nghiên cứu phụ MRI của BPROAD gồm bao nhiêu người tham gia?"),
        ):
            for suffix in ("", "\nA. First\nB. Second\nC. Third\nD. Fourth"):
                with self.subTest(lang=lang, question=question, pasted=bool(suffix)):
                    answer, _ = app._compose_deterministic_ebm_answer(
                        question + suffix, [lesson], [], lang, verbosity="short",
                    )
                    self.assertIn("n=862", answer)
                    self.assertIn("n=605", answer)
                    self.assertNotRegex(answer, r"12[ ,](?:434|821)")

    def test_chat_prefers_primary_excerpts_over_comparison_study_context(self):
        import fetch_daily_ebm as app
        lesson = {
            "lesson_format": "single_source",
            "teaching": {"en": {"evidence_shift": ["The prior study reported safety outcomes."]}},
            "source_excerpts": [{"text": "The primary study measured safety outcomes."}],
        }
        self.assertEqual(
            app._focused_question_excerpt("What were the safety outcomes?", lesson, "en", "short"),
            "The primary study measured safety outcomes.",
        )

    def test_chat_matches_alternate_qualifier_wording_and_keeps_study_arm_counts(self):
        import fetch_daily_ebm as app
        lesson = build_recent_lesson(PILLARS[9], "2026-11-25")
        for question, expected in (
            ("How many people joined BPROAD's cognition substudy?", "12 434"),
            ("How many participants were assigned to the intensive arm in BPROAD's cognition substudy?", "6219 participants in the intensive group"),
        ):
            for suffix in ("", "\nA. First\nB. Second\nC. Third\nD. Fourth"):
                with self.subTest(question=question, pasted=bool(suffix)):
                    answer, _ = app._compose_deterministic_ebm_answer(
                        question + suffix, [lesson], [], "en", verbosity="short",
                    )
                    self.assertIn(expected, answer)
                    self.assertNotIn("n=862", answer)

    def test_chat_returns_trial_counts_in_the_requested_language(self):
        import fetch_daily_ebm as app
        lesson = _archived_briefing("ebm-2026-11-28-p3-focused")
        for lang, question, estimate in (
            ("en", "How many trials were included in the PCI meta-analysis?", r"\b28 trials\b"),
            ("en", "How many RCTs were included in the PCI meta-analysis?", r"\b28 trials\b"),
            ("vi", "Phân tích gộp PCI gồm bao nhiêu thử nghiệm?", r"\b28 thử nghiệm\b"),
        ):
            for suffix in ("", "\nA. First\nB. Second\nC. Third\nD. Fourth"):
                with self.subTest(lang=lang, pasted=bool(suffix)):
                    answer, _ = app._compose_deterministic_ebm_answer(
                        question + suffix, [lesson], [], lang, verbosity="short",
                    )
                    self.assertRegex(answer, estimate)
        lesson["teaching"]["en"] = {"design": ["No enrollment count was reported here."]}
        question = "How many trials were included in the PCI meta-analysis?"
        self.assertEqual(app._focused_question_excerpt(question, lesson, "en", "short"), "")
        del lesson["teaching"]["en"]
        answer, _ = app._compose_deterministic_ebm_answer(
            question, [lesson], [], "en", verbosity="short",
        )
        self.assertRegex(answer, r"\b28 thử nghiệm\b")

    def test_direct_chat_keeps_pci_effect_and_mechanism_answers(self):
        import fetch_daily_ebm as app
        lesson = _archived_briefing("ebm-2026-11-28-p3-focused")
        for lang, question, expected in (
            ("en", "What was the relative risk of target lesion failure in imaging-guided PCI?", "RR 0.72"),
            ("vi", "Nguy cơ tương đối của thất bại tổn thương đích trong PCI là bao nhiêu?", "RR 0,72"),
            ("en", "What is the difference between stent underexpansion and malapposition?", "Underexpansion is not malapposition"),
        ):
            with self.subTest(question=question):
                answer, _ = app._compose_deterministic_ebm_answer(question, [lesson], [], lang)
                self.assertIn(expected, answer)

    def test_trial_counts_accept_numbers_written_as_words(self):
        import fetch_daily_ebm as app
        lesson = _archived_briefing("ebm-2026-11-29-p4-focused")
        for suffix in ("", "\nA. First\nB. Second\nC. Third\nD. Fourth"):
            answer, _ = app._compose_deterministic_ebm_answer(
                "How many trials were included in the AF-PCI meta-analysis?" + suffix,
                [lesson], [], "en", verbosity="short",
            )
            self.assertIn("Six trials with 10,634 patients were pooled", answer)
            self.assertNotIn("Gộp 6 thử nghiệm", answer)

    def test_chat_keeps_pci_mortality_results_ahead_of_overlapping_abstract(self):
        import fetch_daily_ebm as app
        lesson = _archived_briefing("ebm-2026-11-28-p3-focused")
        for lang, question, expected in (
            ("en", "PCI imaging all-cause mortality?", "all-cause mortality 0.82"),
            ("en", "cardiac mortality?", "cardiac mortality 0.73"),
            ("en", "PCI imaging cardiac mortality?", "cardiac mortality 0.73"),
            ("en", "What was the effect of intravascular imaging-guided PCI on all-cause mortality?", "all-cause mortality 0.82"),
            ("vi", "PCI hình ảnh nội mạch tử vong mọi nguyên nhân?", "tử vong do mọi nguyên nhân 0,82"),
            ("vi", "tử vong tim?", "tử vong tim 0,73"),
        ):
            with self.subTest(question=question):
                answer, _ = app._compose_deterministic_ebm_answer(
                    question, [lesson], [], lang, verbosity="short",
                )
                self.assertIn(expected, answer)
                self.assertNotRegex(answer, r"0[.,]72")

    def test_local_chat_can_find_reported_absolute_event_rates(self):
        import fetch_daily_ebm as app
        lesson = _archived_briefing("ebm-2026-11-27-p2-focused")
        options = "\nA. First\nB. Second\nC. Third\nD. Fourth"
        for lang, question, evidence in (
            ("en", "What was the reported absolute risk of serious adverse events in STAREE?", "Serious adverse events were 2.7% in each group"),
            ("vi", "STAREE báo cáo nguy cơ tuyệt đối của biến cố bất lợi nghiêm trọng là bao nhiêu?", "Biến cố bất lợi nghiêm trọng là 2,7% ở mỗi nhóm"),
        ):
            with self.subTest(lang=lang):
                answer, _ = app._compose_deterministic_ebm_answer(question + options, [lesson], [], lang)
                self.assertIn(evidence, answer)

    def test_local_chat_distinguishes_af_pci_major_bleeding_from_ischemic_composite(self):
        import fetch_daily_ebm as app
        lesson = _archived_briefing("ebm-2026-11-29-p4-focused")
        options = "\nA. First\nB. Second\nC. Third\nD. Fourth"
        for lang, question, expected in (
            ("en", "What was the hazard ratio for major bleeding with DOAC plus P2Y12 compared with VKA plus DAPT?",
             ("0.48",)),
            ("vi", "HR của chảy máu nặng theo TIMI với DOAC cộng P2Y12 so với VKA cộng DAPT là bao nhiêu?",
             ("0,48",)),
            ("en", "What was the hazard ratio for TIMI major bleeding and what happened to early stent thrombosis?",
             ("0.48", "stent thrombosis")),
            ("vi", "Phân tích mốc 14 ngày ghi nhận gì về huyết khối stent sớm, và HR chảy máu nặng theo TIMI là bao nhiêu?",
             ("0,48", "huyết khối stent")),
            ("en", "Can the 14-day landmark analysis be used as an aspirin stop date?",
             ("does not set an aspirin stop date",)),
            ("vi", "Phân tích mốc 14 ngày về huyết khối stent có ấn định ngày ngừng aspirin không?",
             ("không ấn định ngày ngừng aspirin",)),
        ):
            with self.subTest(lang=lang):
                answer, sources = app._compose_deterministic_ebm_answer(question + options, [lesson], [], lang)
                for evidence in expected:
                    self.assertIn(evidence, answer)
                self.assertNotRegex(answer, r"1[.,]16")
                self.assertEqual(sources[0]["pmid"], "42669062")

    def test_local_chat_returns_conversion_requirements_and_reported_rr(self):
        import fetch_daily_ebm as app
        lesson = _archived_briefing("ebm-2026-11-28-p3-focused")
        for lang, question, requirement, estimate in (
            ("en", "How can absolute benefit be calculated using a relative risk of target lesion failure?", "requires a baseline risk", "RR 0.72"),
            ("en", "How can absolute benefit for target lesion failure be calculated using the pooled relative risk?", "requires a baseline risk", "RR 0.72"),
            ("en", "How do I calculate absolute benefit for target lesion failure in patients with complex lesions using the pooled relative risk?", "requires a baseline risk", "RR 0.72"),
            ("vi", "Làm sao tính lợi ích tuyệt đối với nguy cơ tương đối của thất bại tổn thương đích?", "cần biết nguy cơ nền", "RR 0,72"),
            ("vi", "Làm sao tính lợi ích tuyệt đối cho thất bại tổn thương đích từ nguy cơ tương đối gộp?", "cần biết nguy cơ nền", "RR 0,72"),
            ("vi", "Làm sao tính lợi ích tuyệt đối cho tử vong do tim từ nguy cơ tương đối gộp?", "cần biết nguy cơ nền", "0,73"),
        ):
            with self.subTest(lang=lang):
                answer, _ = app._compose_deterministic_ebm_answer(question + "\nA. First\nB. Second\nC. Third\nD. Fourth", [lesson], [], lang)
                self.assertIn(requirement, answer)
                self.assertIn(estimate, answer)
                self.assertIn(lesson["teaching"][lang]["limits"][0], answer)

    def test_local_chat_preserves_study_limits_for_subgroup_conversions(self):
        import fetch_daily_ebm as app
        lesson = _archived_briefing("ebm-2026-11-28-p3-focused")
        for lang, question, requirement in (
            ("en", "How do I calculate absolute benefit for complex lesions using the pooled relative risk?", "requires a baseline risk"),
            ("vi", "Tính lợi ích tuyệt đối ở nhóm tổn thương phức tạp từ nguy cơ tương đối gộp như thế nào?", "cần biết nguy cơ nền"),
        ):
            with self.subTest(lang=lang):
                answer, _ = app._compose_deterministic_ebm_answer(question + "\nA. First\nB. Second\nC. Third\nD. Fourth", [lesson], [], lang)
                self.assertIn(requirement, answer)
                self.assertIn(lesson["teaching"][lang]["limits"][0], answer)

    def test_local_chat_matches_the_requested_risk_endpoint(self):
        import fetch_daily_ebm as app
        lesson = build_recent_templates(PILLARS)["1"]
        for lang, question, expected in (
            ("en", "What was the relative risk of kidney failure from intensive blood pressure lowering in CKD?", "kidney failure (RR 0.97"),
            ("vi", "Nguy cơ tương đối của suy thận khi hạ huyết áp tích cực ở CKD là bao nhiêu?", "suy thận (RR 0,97"),
            ("en", "How do I calculate absolute benefit using a relative risk of 0.97 for kidney failure?", "kidney failure (RR 0.97"),
            ("vi", "Làm sao tính lợi ích tuyệt đối với nguy cơ tương đối 0,97 cho suy thận?", "suy thận (RR 0,97"),
        ):
            with self.subTest(lang=lang):
                answer, _ = app._compose_deterministic_ebm_answer(question + "\nA. First\nB. Second\nC. Third\nD. Fourth", [lesson], [], lang)
                self.assertIn(expected, answer)
                self.assertNotRegex(answer, r"RR 0[.,]85")
        for lang, question, expected in (
            ("en", "How do I calculate absolute benefit using the relative risk of 30% or greater eGFR decline?", "RR 1.42"),
            ("en", "What was the relative risk of 30% or higher eGFR decline?", "RR 1.42"),
            ("en", "What was the relative risk of 30% or greater eGFR decline in the study?", "RR 1.42"),
            ("vi", "Tỉ số nguy cơ cho các biến cố tim mạch là bao nhiêu?", "RR 0,85"),
        ):
            with self.subTest(lang=lang):
                answer, _ = app._compose_deterministic_ebm_answer(question + "\nA. First\nB. Second\nC. Third\nD. Fourth", [lesson], [], lang)
                self.assertIn(expected, answer)
        answer, _ = app._compose_deterministic_ebm_answer(
            "How do I calculate absolute benefit using the relative risk of a 30% or greater reduction in cardiovascular events?\nA. First\nB. Second\nC. Third\nD. Fourth",
            [lesson], [], "en",
        )
        self.assertNotIn("RR 1.42", answer)
        for lang, question in (
            ("en", "What were the risk ratios for cardiovascular events and kidney failure?"),
            ("vi", "Tỉ số nguy cơ của biến cố tim mạch và suy thận là bao nhiêu?"),
        ):
            with self.subTest(lang=lang):
                answer, _ = app._compose_deterministic_ebm_answer(question + "\nA. First\nB. Second\nC. Third\nD. Fourth", [lesson], [], lang)
                self.assertRegex(answer, r"RR 0[.,]85")
                self.assertRegex(answer, r"RR 0[.,]97")

    def test_local_chat_finds_total_enrollment_before_arm_counts(self):
        import fetch_daily_ebm as app
        lesson = next(b for b in build_recent_templates(PILLARS).values() if b["primary_source"].get("pmid") == "43020520")
        for lang, question in (
            ("en", "How many participants were included in the BPROAD cognitive ancillary study?"),
            ("en", "How many BPROAD cognitive study participants were randomized across both groups?"),
            ("en", "How many BPROAD cognitive study participants were assigned to treatment overall?"),
            ("vi", "Nghiên cứu phụ về nhận thức BPROAD gồm bao nhiêu người tham gia?"),
            ("vi", "BPROAD có bao nhiêu người được phân vào cả hai nhóm?"),
        ):
            with self.subTest(lang=lang):
                answer, _ = app._compose_deterministic_ebm_answer(question + "\nA. First\nB. Second\nC. Third\nD. Fourth", [lesson], [], lang)
                self.assertIn("12 434", answer)
                self.assertNotIn("6219", answer)
        for lang, question, expected in (
            ("en", "How many BPROAD participants received intensive treatment?", "6219 participants in the intensive group"),
            ("en", "How many BPROAD participants were assigned to the intensive group in total?", "6219 participants in the intensive group"),
            ("vi", "BPROAD có bao nhiêu người được phân vào nhóm điều trị tích cực?", "6219 người ở nhóm tích cực"),
            ("vi", "BPROAD tổng cộng có bao nhiêu người được phân vào nhóm điều trị tích cực?", "6219 người ở nhóm tích cực"),
        ):
            with self.subTest(lang=lang):
                answer, _ = app._compose_deterministic_ebm_answer(question + "\nA. First\nB. Second\nC. Third\nD. Fourth", [lesson], [], lang)
                self.assertIn(expected, answer)
        poet = _archived_briefing("ebm-2026-12-02-p7-focused")
        for lang, question, expected in (
            ("en", "How many patients were assigned to the tailored arm in POET II?", "255 tailored"),
            ("vi", "POET II có bao nhiêu người được phân vào nhóm điều chỉnh?", "255 điều chỉnh"),
        ):
            with self.subTest(lang=lang):
                answer, _ = app._compose_deterministic_ebm_answer(question + "\nA. First\nB. Second\nC. Third\nD. Fourth", [poet], [], lang)
                self.assertIn(expected, answer)

    def test_local_chat_answers_poet_ii_antibiotic_free_days(self):
        import fetch_daily_ebm as app

        lesson = _archived_briefing("ebm-2026-12-02-p7-focused")
        for lang, question, expected in (
            ("en", "How many antibiotic-free days did POET II find?", "13 additional days alive without antibiotics"),
            ("en", "How many days alive without antibiotics did POET II report?", "13 additional days alive without antibiotics"),
            ("vi", "POET II ghi nhận thêm bao nhiêu ngày sống không kháng sinh?", "thêm 13 ngày sống không dùng kháng sinh"),
        ):
            for verbosity in ("short", "medium"):
                with self.subTest(lang=lang, verbosity=verbosity):
                    answer, sources = app._compose_deterministic_ebm_answer(
                        question, [lesson], [], lang, verbosity=verbosity,
                    )
                    self.assertIn(expected, answer)
                    self.assertEqual(sources[0]["pmid"], "42663314")

    def test_local_chat_keeps_reported_absolute_and_relative_risk_together(self):
        import fetch_daily_ebm as app
        lesson = build_recent_templates(PILLARS)["1"]
        for lang, question, rr, absolute in (
            ("en", "What was the absolute risk reduction and relative risk of cardiovascular events from intensive blood pressure lowering?", "RR 0.85", "4.3 events per 1000 person-years"),
            ("en", "What absolute risk reduction and relative risk of cardiovascular events did the authors calculate?", "RR 0.85", "4.3 events per 1000 person-years"),
            ("vi", "Mức giảm nguy cơ tuyệt đối và nguy cơ tương đối của biến cố tim mạch khi hạ huyết áp tích cực là bao nhiêu?", "RR 0,85", "4,3 biến cố/1000 người-năm"),
        ):
            with self.subTest(lang=lang):
                answer, _ = app._compose_deterministic_ebm_answer(question + "\nA. First\nB. Second\nC. Third\nD. Fourth", [lesson], [], lang)
                self.assertIn(rr, answer)
                self.assertIn(absolute, answer)

    def test_gate_rejects_stale_or_extra_sources(self):
        pillar = PILLARS[1]
        lesson = build_recent_lesson(pillar, "2026-11-26")
        stale = copy.deepcopy(lesson)
        stale["primary_source"]["online_date"] = "2022-08-27"
        extra = copy.deepcopy(lesson)
        extra["pubmed_anchors"].append({**extra["pubmed_anchors"][0], "pmid": "36017548"})
        legacy = copy.deepcopy(lesson)
        legacy["supporting_evidence"] = {"pmid": "26551272"}
        for broken in (stale, extra, legacy):
            with self.assertRaises(ValueError):
                validate_lesson(broken, pillar, "2026-11-26", recorded=True)


if __name__ == "__main__":
    unittest.main()
