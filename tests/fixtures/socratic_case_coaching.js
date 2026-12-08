const letters = "ABCD";
const probes = [
  {en: "Which direction of change does the study describe?", vi: "Nghiên cứu mô tả chiều thay đổi nào?"},
  {en: "Which part of the result distinguishes this answer from no change?", vi: "Phần nào của kết quả phân biệt lựa chọn này với việc không có thay đổi?"},
  {en: "Which words in the study identify what was measured?", vi: "Những từ nào trong nghiên cứu chỉ rõ điều đã được đo lường?"},
];
const alternate = [
  {en: "The trial did not track any outcomes", vi: "Thử nghiệm không theo dõi kết cục nào"},
  {en: "The source did not provide a comparison", vi: "Nguồn không đưa ra phép so sánh"},
  {en: "The study did not report results", vi: "Nghiên cứu không báo cáo kết quả"},
];

function coaching(item) {
  const key = item.options[letters.indexOf(item.answer)];
  if (!key || typeof key.en !== "string" || typeof key.vi !== "string") return null;
  const wrong = Array.from(letters).filter(letter => letter !== item.answer);
  const optionText = lang => key[lang].replace(/^\s*(?:\([A-D]\)|[A-D][.):])\s*/i, "");
  return {
    evidence_refs: [1],
    probe_by_distractor: Object.fromEntries(wrong.map((letter, i) => [letter, {...probes[i]}])),
    retest: {
      prompt: {en: "Which conclusion could the clinician document using the study result?",
        vi: "Bác sĩ có thể ghi nhận kết luận nào dựa trên kết quả nghiên cứu?"},
      options: [{en: optionText("en"), vi: optionText("vi")}, ...alternate],
      answer: "A",
      explanation: item.source_url ? {
        en: item.explanation_en.replace(/^excerpt\s*(?:no\.\s*|#)?\d+:\s*/iu, ""),
        vi: item.explanation_vi.replace(/^đoạn\s*(?:số\s*)?\d+:\s*/iu, ""),
      } : {en: "The conclusion is limited to the results reported in the cited source.",
        vi: "Kết luận chỉ giới hạn trong kết quả được báo cáo ở nguồn trích dẫn."},
    },
    challenge: {distractor: wrong[0], prompt: {en: "Does the evidence justify changing your interpretation?",
      vi: "Bằng chứng có đủ để thay đổi cách diễn giải của bạn không?"}},
  };
}
const solvedCoaching = () => ({evidence: true, probes: true, retest: ["A"], retest_grounded: true,
  challenge: "keep", challenge_grounded: true});

function landmarkCoaching() {
  return {
    evidence_refs: [1],
    probe_by_distractor: {
      A: {en: "Does the landmark analysis describe the same direction for the two outcomes?", vi: "Phân tích theo mốc thời gian có mô tả cùng chiều cho hai kết cục không?"},
      B: {en: "Does the source describe a single outcome or more than one?", vi: "Nguồn có mô tả một hay nhiều kết cục?"},
      D: {en: "Does the question concern the early period or the overall follow-up?", vi: "Câu hỏi đề cập giai đoạn sớm hay toàn bộ thời gian theo dõi?"},
    },
    retest: {
      prompt: {en: "Which statement preserves the time frame of the reported risks after PCI?",
        vi: "Nhận định nào giữ đúng khung thời gian của các nguy cơ được báo cáo sau PCI?"},
      options: [
        {en: "The finding applies to all later follow-up periods", vi: "Phát hiện áp dụng cho tất cả các giai đoạn theo dõi sau đó"},
        {en: "The finding concerns the early phase after PCI", vi: "Phát hiện đề cập giai đoạn sớm sau PCI"},
        {en: "The finding concerns risk before PCI", vi: "Phát hiện đề cập nguy cơ trước PCI"},
        {en: "The source does not specify a time frame", vi: "Nguồn không nêu khung thời gian"},
      ],
      answer: "B",
      explanation: {en: "The landmark analysis reports risks in the early phase after PCI.",
        vi: "Phân tích theo mốc thời gian báo cáo nguy cơ trong giai đoạn sớm sau PCI."},
    },
    challenge: {distractor: "B", prompt: {en: "Does the source justify taking this narrower view of the finding?",
      vi: "Nguồn có đủ căn cứ để diễn giải phát hiện theo phạm vi hẹp hơn như vậy không?"}},
  };
}

module.exports = {coaching, solvedCoaching, landmarkCoaching};
