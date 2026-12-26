import datetime
import json
import unittest
import urllib.parse
import xml.etree.ElementTree as ET
from unittest.mock import patch

import crawl_cardiology_news as crawler


def _make_article_xml(
    pmid: str,
    title: str,
    journal: str = "Eur Heart J",
    pub_year: str = "2026",
    pub_month: str = "",
    pub_day: str = "",
    electronic_date: tuple[str, str, str] | None = None,
    epub_history: tuple[str, str, str] | None = None,
    pub_types: list[str] | None = None,
    abstract: str = "Summary of recommendations.",
    doi: str = "",
) -> str:
    pub_date_xml = f"<Year>{pub_year}</Year>"
    if pub_month:
        pub_date_xml += f"<Month>{pub_month}</Month>"
    if pub_day:
        pub_date_xml += f"<Day>{pub_day}</Day>"
    elec_xml = ""
    if electronic_date:
        ey, em, ed = electronic_date
        elec_xml = f'<ArticleDate DateType="Electronic"><Year>{ey}</Year><Month>{em}</Month><Day>{ed}</Day></ArticleDate>'
    hist_xml = ""
    if epub_history:
        hy, hm, hd = epub_history
        hist_xml = f'<History><PubMedPubDate PubStatus="epublish"><Year>{hy}</Year><Month>{hm}</Month><Day>{hd}</Day></PubMedPubDate></History>'
    pt_xml = "".join(f"<PublicationType>{pt}</PublicationType>" for pt in (pub_types or ["Journal Article"]))
    doi_xml = f'<ArticleIdList><ArticleId IdType="doi">{doi}</ArticleId></ArticleIdList>' if doi else ""
    abs_xml = f"<Abstract><AbstractText>{abstract}</AbstractText></Abstract>" if abstract else ""
    return f"""
    <PubmedArticle>
      <MedlineCitation>
        <PMID>{pmid}</PMID>
        <MedlineJournalInfo><MedlineTA>{journal}</MedlineTA></MedlineJournalInfo>
        <Article>
          <Journal><JournalIssue><Volume>47</Volume><PubDate>{pub_date_xml}</PubDate></JournalIssue><Title>{journal}</Title></Journal>
          <ArticleTitle>{title}</ArticleTitle>
          {abs_xml}
          <PublicationTypeList>{pt_xml}</PublicationTypeList>
          {elec_xml}
        </Article>
      </MedlineCitation>
      <PubmedData>
        {hist_xml}
        {doi_xml}
      </PubmedData>
    </PubmedArticle>
    """


def _wrap_pubmed_xml(*articles: str) -> bytes:
    return f"<PubmedArticleSet>{''.join(articles)}</PubmedArticleSet>".encode("utf-8")


class _FakeResponse:
    def __init__(self, payload: bytes):
        self._payload = payload

    def read(self) -> bytes:
        return self._payload

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


class GuidelineSearchTests(unittest.TestCase):
    def test_extract_article_dates_prefers_electronic_date_over_year_only_pubdate(self):
        xml = _make_article_xml(
            "90000001",
            "2026 ESC Guidelines for hypertension",
            pub_year="2026",
            electronic_date=("2026", "12", "18"),
        )
        art = ET.fromstring(xml)
        year, month, day, iso, display = crawler._extract_article_dates(art, datetime.date(2026, 12, 26))
        self.assertEqual((year, month, day, iso, display), (2026, 12, 18, "2026-12-18", "2026 Dec 18"))

    def test_extract_article_dates_prefers_current_epub_over_far_future_print_date(self):
        xml = _make_article_xml(
            "90000002",
            "2026 iCARDIO Alliance Guidelines on Heart Failure",
            journal="J Card Fail",
            pub_year="2027", pub_month="Oct", pub_day="13",
            electronic_date=("2026", "11", "02"),
        )
        art = ET.fromstring(xml)
        year, month, day, iso, display = crawler._extract_article_dates(art, datetime.date(2026, 12, 26))
        self.assertEqual((year, month, day, iso, display), (2026, 11, 2, "2026-11-02", "2026 Nov 02"))

    def test_tier3_guideline_outranks_newer_commentary_and_newer_tier3_wins(self):
        ref = datetime.date(2026, 12, 26)
        nov_gl = {
            "pmid": "100",
            "title": "2026 ESC Guidelines for the management of hypertension",
            "source": "Eur Heart J",
            "year": 2026, "month_num": 11, "day_num": 10,
            "pub_types": ["Practice Guideline"],
            "has_abstract": True,
        }
        dec_gl = {
            "pmid": "101",
            "title": "2026 AHA/ACC Clinical Practice Guideline for hypertension",
            "source": "Circulation",
            "year": 2026, "month_num": 12, "day_num": 20,
            "pub_types": ["Journal Article"],
            "has_abstract": True,
        }
        dec_comment = {
            "pmid": "102",
            "title": "Perspectives from the editors on hypertension care",
            "source": "Eur Heart J",
            "year": 2026, "month_num": 12, "day_num": 24,
            "pub_types": ["Journal Article"],
            "has_abstract": True,
        }
        ranked = sorted(
            [dec_comment, nov_gl, dec_gl],
            key=lambda it: crawler._score_guideline_candidate(it, reference_date=ref),
            reverse=True,
        )
        self.assertEqual([r["pmid"] for r in ranked], ["101", "100", "102"])
        self.assertEqual(crawler._score_guideline_candidate(nov_gl, reference_date=ref)[0], 3)
        self.assertEqual(crawler._score_guideline_candidate(dec_comment, reference_date=ref)[0], 0)

    def test_future_year_in_title_does_not_inflate_pub_year(self):
        xml = _wrap_pubmed_xml(
            _make_article_xml(
                "200",
                "ESC Scientific Statement on Hypertension: Outlook for 2028",
                journal="Eur Heart J",
                pub_year="2026",
                pub_month="Nov",
                pub_day="05",
            )
        )

        def fake_urlopen(req, timeout=12):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "esearch.fcgi" in url:
                return _FakeResponse(json.dumps({"esearchresult": {"idlist": ["200"]}}).encode())
            return _FakeResponse(xml)

        with patch.object(crawler.urllib.request, "urlopen", side_effect=fake_urlopen), patch.object(crawler.time, "sleep"):
            items = crawler.crawl_latest_guidelines(1, max_results=3, allow_widen=False, today=datetime.date(2026, 12, 26))
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["year"], 2026)
        self.assertEqual(items[0]["published_date"], "2026-11-05")
        self.assertEqual(items[0]["guideline_year"], 2028)

    def test_deduplicates_copublished_guidelines_across_journals(self):
        xml = _wrap_pubmed_xml(
            _make_article_xml(
                "301",
                "2026 AHA/ACC Guideline for the Management of Heart Failure: A Report of the Joint Committee",
                journal="Circulation",
                pub_year="2026",
                electronic_date=("2026", "12", "15"),
                pub_types=["Practice Guideline"],
                doi="10.1161/CIR.0000000000009999",
            ),
            _make_article_xml(
                "302",
                "2026 AHA/ACC Guideline for the Management of Heart Failure: A Report of the Joint Committee",
                journal="J Am Coll Cardiol",
                pub_year="2026",
                electronic_date=("2026", "12", "15"),
                pub_types=["Practice Guideline"],
                doi="10.1016/j.jacc.2026.9999",
            ),
            _make_article_xml(
                "303",
                "2026 AHA/ACC Guideline for the Management of Heart Failure: An Executive Summary",
                journal="J Am Coll Cardiol",
                pub_year="2026",
                electronic_date=("2026", "12", "16"),
                pub_types=["Journal Article"],
            ),
        )

        def fake_urlopen(req, timeout=12):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "esearch.fcgi" in url:
                return _FakeResponse(json.dumps({"esearchresult": {"idlist": ["301", "302", "303"]}}).encode())
            return _FakeResponse(xml)

        with patch.object(crawler.urllib.request, "urlopen", side_effect=fake_urlopen), patch.object(crawler.time, "sleep"):
            items = crawler.crawl_latest_guidelines(5, max_results=5, allow_widen=False, today=datetime.date(2026, 12, 26))
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["authority_tier"], 3)
        self.assertEqual(set(items[0]["co_published_pmids"]), {"301", "303"})

    def test_rejects_corrections_letters_comments_retractions_and_llm_papers(self):
        ref = datetime.date(2026, 12, 26)
        bad_cases = [
            {"pmid": "1", "title": "Correction to: 2026 ESC Guidelines", "pub_types": ["Journal Article"]},
            {"pmid": "2", "title": "Corrigendum: Hypertension guideline", "pub_types": ["Journal Article"]},
            {"pmid": "3", "title": "2026 ESC Guidelines for hypertension", "pub_types": ["Comment"]},
            {"pmid": "4", "title": "2026 ESC Guidelines for hypertension", "pub_types": ["Letter"]},
            {"pmid": "5", "title": "2026 ESC Guidelines for hypertension", "pub_types": ["Retracted Publication"]},
            {"pmid": "6", "title": "ChatGPT evaluation of 2026 hypertension guidelines", "pub_types": ["Journal Article"]},
            {"pmid": "7", "title": "Large language model concordance with AHA guidelines", "pub_types": ["Journal Article"]},
            {"pmid": "8", "title": "2026 ESC Guidelines", "pub_types": ["Published Erratum"]},
            {"pmid": "9", "title": "Expression of Concern: 2026 AHA/ACC Guideline for Heart Failure", "pub_types": ["Practice Guideline"]},
        ]
        for item in bad_cases:
            item.setdefault("source", "Eur Heart J")
            item.setdefault("year", 2026)
            item.setdefault("month_num", 12)
            item.setdefault("day_num", 20)
            with self.subTest(title=item["title"], pub_types=item["pub_types"]):
                self.assertEqual(crawler._score_guideline_candidate(item, reference_date=ref)[0], -1)

    def test_progressive_auto_widening_finds_180_day_guideline(self):
        today = datetime.date(2026, 12, 26)
        older_xml = _wrap_pubmed_xml(
            _make_article_xml(
                "401",
                "2026 ESC Guidelines for the management of cardiomyopathies",
                journal="Eur Heart J",
                pub_year="2026",
                electronic_date=("2026", "08", "15"),
                pub_types=["Practice Guideline"],
            )
        )
        seen_terms = []

        def fake_urlopen(req, timeout=12):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "esearch.fcgi" in url:
                raw_q = req.data.decode("utf-8") if getattr(req, "data", None) else urllib.parse.urlparse(url).query
                term = urllib.parse.unquote_plus(urllib.parse.parse_qs(raw_q)["term"][0])
                seen_terms.append(term)
                # Return empty for 90-day window (2026/09/27), hit on 180-day window (2026/06/29)
                if "2026/06/29" in term:
                    return _FakeResponse(json.dumps({"esearchresult": {"idlist": ["401"]}}).encode())
                return _FakeResponse(json.dumps({"esearchresult": {"idlist": []}}).encode())
            return _FakeResponse(older_xml)

        with patch.object(crawler.urllib.request, "urlopen", side_effect=fake_urlopen), patch.object(crawler.time, "sleep"):
            items = crawler.crawl_latest_guidelines(8, max_results=3, days_back=90, allow_widen=True, today=today)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["pmid"], "401")
        self.assertFalse(items[0]["within_window"])
        self.assertTrue(any("2026/06/29" in t for t in seen_terms))
        # Must NOT widen to 365 days once 180-day pass found >=1 Tier >=2 guideline
        self.assertFalse(any("2025/12/26" in t for t in seen_terms))

    def test_detects_new_societies_and_clinical_consensus_statement_tier2(self):
        cases = [
            ("KDIGO 2026 Clinical Practice Guideline for Blood Pressure", "KDIGO"),
            ("HRS Expert Consensus Statement on Arrhythmia", "HRS"),
            ("HFSA Scientific Statement on Heart Failure", "HFSA"),
            ("VA/DoD Clinical Practice Guideline for Hypertension", "VA/DoD"),
            ("NICE Guideline on Atrial Fibrillation", "NICE"),
            ("ESC/ERS Guidelines for Pulmonary Hypertension", "ESC / ERS"),
        ]
        for title, expected in cases:
            with self.subTest(title=title):
                self.assertEqual(crawler._detect_guideline_society(title), expected)

        consensus = {
            "pmid": "501",
            "title": "2026 ESC Clinical Consensus Statement on myocarditis",
            "source": "Eur Heart J",
            "year": 2026, "month_num": 11, "day_num": 1,
            "pub_types": ["Journal Article"],
            "has_abstract": True,
        }
        self.assertEqual(crawler._score_guideline_candidate(consensus, reference_date=datetime.date(2026, 12, 26))[0], 2)

    def test_year_boundary_keeps_late_prior_year_guidelines_when_min_year_none(self):
        jan_today = datetime.date(2027, 1, 5)
        xml = _wrap_pubmed_xml(
            _make_article_xml(
                "601",
                "2026 ESC Guidelines for the management of hypertension",
                journal="Eur Heart J",
                pub_year="2026",
                electronic_date=("2026", "11", "20"),
                pub_types=["Practice Guideline"],
            )
        )
        captured_terms = []

        def fake_urlopen(req, timeout=12):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "esearch.fcgi" in url:
                raw_q = req.data.decode("utf-8") if getattr(req, "data", None) else urllib.parse.urlparse(url).query
                term = urllib.parse.unquote_plus(urllib.parse.parse_qs(raw_q)["term"][0])
                captured_terms.append(term)
                return _FakeResponse(json.dumps({"esearchresult": {"idlist": ["601"]}}).encode())
            return _FakeResponse(xml)

        with patch.object(crawler.urllib.request, "urlopen", side_effect=fake_urlopen), patch.object(crawler.time, "sleep"):
            items = crawler.crawl_latest_guidelines(1, max_results=3, min_year=None, days_back=90, allow_widen=False, today=jan_today)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["year"], 2026)
        self.assertTrue(items[0]["within_window"])
        self.assertTrue(any("2026/10/07" in t for t in captured_terms))


if __name__ == "__main__":
    unittest.main()
