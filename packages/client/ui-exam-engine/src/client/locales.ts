/** User-facing copy for flashcards, timed practice, and Language Class. */
export const NS = 'examEngine'

export const en = {
  'view.label': 'Practice', 'sidebar.title': 'Exam & Flashcard Engine', 'sidebar.description': 'Open flashcards, timed exams, Language Class, and progress in the active session.', 'sidebar.open': 'Open practice in the current session', 'tutor.card.save': 'Save flashcard', 'tutor.card.saved': 'Saved to your Workspace deck.', 'tutor.card.saveError': 'Could not save this card. Please retry.', 'title': 'Study Practice', 'subtitle': 'Build a steady learning habit, one question at a time.',
  'tab.overview': 'Overview', 'tab.flashcards': 'Flashcards', 'tab.exams': 'Exams', 'tab.runner': 'In progress', 'tab.review': 'Review mistakes',
  'xp': 'XP', 'streak': 'Daily streak', 'hearts': 'Hearts', 'due': 'Due cards', 'day': 'days',
  'start.flashcards': 'Review due cards', 'start.exams': 'Choose an exam', 'empty.flashcards': 'No flashcards yet. Add one below or ask your tutor to save a card from a reply.',
  'front': 'Front', 'back': 'Back', 'front.placeholder': 'Term, question, or formula', 'back.placeholder': 'Definition, answer, or explanation',
  'tags': 'Tags (comma separated)', 'tags.placeholder': 'biology, vocabulary', 'save.card': 'Add flashcard', 'show.answer': 'Show answer', 'hide.answer': 'Hide answer',
  'grade.again': 'Again', 'grade.hard': 'Hard', 'grade.good': 'Got it', 'card.count': 'Card {current} of {total}',
  'samples': 'Sample packs', 'import': 'Import JSON exam', 'import.hint': 'Use the documented exam.schema.json format.', 'pack.exam': 'Timed exam', 'pack.class': 'Language Class',
  'start.exam': 'Start timed exam', 'start.class': 'Start Language Class', 'section': 'Section', 'progress': 'Progress', 'question': 'Question {current} of {total}',
  'question.timer': 'Question time', 'exam.timer': 'Time remaining', 'section.progress': 'Section {current} of {total}', 'question.count': 'questions', 'next': 'Next question', 'finish': 'Finish', 'score': 'Score', 'correct': 'Correct', 'wrong': 'Incorrect',
  'result.title': 'Practice complete', 'result.message': 'You answered {correct} of {total} questions correctly.', 'review.open': 'Review mistakes', 'review.empty': 'No mistakes to review. Great work!',
  'your.answer': 'Your answer', 'correct.answer': 'Correct answer', 'ask.why': 'Ask Why', 'why.instruction': 'Please explain this mistake Socratically. Guide me with a short hint or question before revealing a full solution.',
  'question.label': 'Question', 'options.label': 'Options', 'choice.label': 'My answer', 'why.answer.label': 'Correct answer',
  'error.load': 'Could not load this Workspace’s practice data.', 'error.save': 'Could not save practice progress. Please retry.', 'error.import': 'That file is not a valid exam pack. Check its schema and try again.',
  'error.read': 'The exam file could not be read.', 'error.no.questions': 'This exam pack has no questions.', 'loaded': 'Exam pack imported.', 'language.tr': 'Turkish', 'language.en': 'English',
} as const

export type ExamEngineKey = keyof typeof en

export const tr: Record<ExamEngineKey, string> = {
  'view.label': 'Pratik', 'sidebar.title': 'Sınav ve bilgi kartı motoru', 'sidebar.description': 'Etkin oturumda bilgi kartlarını, süreli sınavları, Dil Dersini ve ilerlemeyi aç.', 'sidebar.open': 'Pratiği geçerli oturumda aç', 'tutor.card.save': 'Bilgi kartını kaydet', 'tutor.card.saved': 'Çalışma Alanındaki kart destene kaydedildi.', 'tutor.card.saveError': 'Kart kaydedilemedi. Lütfen yeniden dene.', 'title': 'Çalışma Pratiği', 'subtitle': 'Her seferinde bir soruyla düzenli öğrenme alışkanlığı kur.',
  'tab.overview': 'Genel bakış', 'tab.flashcards': 'Bilgi kartları', 'tab.exams': 'Sınavlar', 'tab.runner': 'Devam ediyor', 'tab.review': 'Hataları incele',
  xp: 'XP', streak: 'Günlük seri', hearts: 'Can', due: 'Bekleyen kart', day: 'gün',
  'start.flashcards': 'Bekleyen kartları çalış', 'start.exams': 'Sınav seç', 'empty.flashcards': 'Henüz bilgi kartı yok. Aşağıdan ekle veya öğretmeninden bir yanıttan kart kaydetmesini iste.',
  front: 'Ön yüz', back: 'Arka yüz', 'front.placeholder': 'Terim, soru veya formül', 'back.placeholder': 'Tanım, yanıt veya açıklama',
  tags: 'Etiketler (virgülle ayır)', 'tags.placeholder': 'biyoloji, kelime', 'save.card': 'Bilgi kartı ekle', 'show.answer': 'Yanıtı göster', 'hide.answer': 'Yanıtı gizle',
  'grade.again': 'Tekrar', 'grade.hard': 'Zor', 'grade.good': 'Biliyorum', 'card.count': 'Kart {current} / {total}',
  samples: 'Örnek paketler', import: 'JSON sınav içe aktar', 'import.hint': 'Belgelendirilmiş exam.schema.json biçimini kullan.', 'pack.exam': 'Süreli sınav', 'pack.class': 'Dil Dersi',
  'start.exam': 'Süreli sınava başla', 'start.class': 'Dil Dersine başla', section: 'Bölüm', progress: 'İlerleme', 'question': 'Soru {current} / {total}',
  'question.timer': 'Soru süresi', 'exam.timer': 'Kalan süre', 'section.progress': 'Bölüm {current} / {total}', 'question.count': 'soru', next: 'Sonraki soru', finish: 'Bitir', score: 'Puan', correct: 'Doğru', wrong: 'Yanlış',
  'result.title': 'Çalışma tamamlandı', 'result.message': '{total} sorunun {correct} tanesini doğru yanıtladın.', 'review.open': 'Hataları incele', 'review.empty': 'İncelenecek hata yok. Harika iş!',
  'your.answer': 'Yanıtın', 'correct.answer': 'Doğru yanıt', 'ask.why': 'Nedenini Sor', 'why.instruction': 'Bu hatayı Sokratik bir yaklaşımla açıkla. Tam çözümü vermeden önce kısa bir ipucu veya soru ile bana yol göster.',
  'question.label': 'Soru', 'options.label': 'Seçenekler', 'choice.label': 'Benim yanıtım', 'why.answer.label': 'Doğru yanıt',
  'error.load': 'Bu Çalışma Alanının pratik verileri yüklenemedi.', 'error.save': 'Çalışma ilerlemesi kaydedilemedi. Lütfen yeniden dene.', 'error.import': 'Bu dosya geçerli bir sınav paketi değil. Şemayı kontrol edip yeniden dene.',
  'error.read': 'Sınav dosyası okunamadı.', 'error.no.questions': 'Bu sınav paketinde soru yok.', loaded: 'Sınav paketi içe aktarıldı.', 'language.tr': 'Türkçe', 'language.en': 'İngilizce',
}

export const zh: Record<ExamEngineKey, string> = {
  'view.label': '练习', 'sidebar.title': '考试与闪卡引擎', 'sidebar.description': '在当前会话中打开闪卡、计时考试、语言课堂和学习进度。', 'sidebar.open': '在当前会话中打开练习', 'tutor.card.save': '保存闪卡', 'tutor.card.saved': '已保存到此学习空间的卡片组。', 'tutor.card.saveError': '无法保存卡片，请重试。', title: '学习练习', subtitle: '一次一道题，养成持续学习的习惯。',
  'tab.overview': '概览', 'tab.flashcards': '闪卡', 'tab.exams': '考试', 'tab.runner': '进行中', 'tab.review': '复习错题',
  xp: '经验值', streak: '连续学习', hearts: '爱心', due: '待复习卡片', day: '天',
  'start.flashcards': '复习到期卡片', 'start.exams': '选择考试', 'empty.flashcards': '还没有闪卡。可在下方添加，或请导师从回复中保存卡片。',
  front: '正面', back: '背面', 'front.placeholder': '术语、问题或公式', 'back.placeholder': '定义、答案或说明',
  tags: '标签（逗号分隔）', 'tags.placeholder': '生物、词汇', 'save.card': '添加闪卡', 'show.answer': '显示答案', 'hide.answer': '隐藏答案',
  'grade.again': '再练一次', 'grade.hard': '有点难', 'grade.good': '掌握了', 'card.count': '第 {current} 张，共 {total} 张',
  samples: '示例套题', import: '导入 JSON 考试', 'import.hint': '请使用文档中的 exam.schema.json 格式。', 'pack.exam': '计时考试', 'pack.class': '语言课堂',
  'start.exam': '开始计时考试', 'start.class': '开始语言课堂', section: '部分', progress: '进度', question: '第 {current} 题，共 {total} 题',
  'question.timer': '本题用时', 'exam.timer': '剩余时间', 'section.progress': '第 {current} / {total} 题', 'question.count': '题', next: '下一题', finish: '完成', score: '得分', correct: '正确', wrong: '错误',
  'result.title': '练习完成', 'result.message': '共 {total} 题，答对 {correct} 题。', 'review.open': '复习错题', 'review.empty': '没有需要复习的错题，做得好！',
  'your.answer': '你的答案', 'correct.answer': '正确答案', 'ask.why': '询问原因', 'why.instruction': '请用苏格拉底式方法解释这道错题。先给我一个简短提示或问题，再揭示完整解法。',
  'question.label': '问题', 'options.label': '选项', 'choice.label': '我的答案', 'why.answer.label': '正确答案',
  'error.load': '无法加载此学习空间的练习数据。', 'error.save': '无法保存练习进度，请重试。', 'error.import': '文件不是有效的考试套题，请检查格式后重试。',
  'error.read': '无法读取考试文件。', 'error.no.questions': '此考试套题没有题目。', loaded: '考试套题已导入。', 'language.tr': '土耳其语', 'language.en': '英语',
}
