/** Study Stage voice-call copy, kept in lockstep for English, Turkish, and Chinese. */
export const NS = 'voiceTutor'
export type VoiceTutorKey =
  | 'open' | 'title' | 'close' | 'subtitle' | 'activeTutor' | 'you' | 'mood' | 'speaking' | 'idle'
  | 'transcript' | 'transcriptPlaceholder' | 'listenReply' | 'pushToTalk' | 'holdToTalk' | 'toggleToTalk'
  | 'mute' | 'unmute' | 'settings' | 'sttProvider' | 'whisper' | 'browserSpeech' | 'ttsProvider'
  | 'fishAudio' | 'openaiTts' | 'browserTts' | 'endpoint' | 'apiKey' | 'model' | 'voice' | 'testVoice'
  | 'testingVoice' | 'save' | 'settingsSaved' | 'keyPrivacy' | 'micDenied' | 'recording' | 'transcribing'
  | 'noTranscript' | 'requestFailed' | 'speechUnavailable' | 'audioFailed' | 'personaDefault' | 'moodHappy' | 'moodThinking' | 'moodExplaining' | 'moodSurprised' | 'voiceMissing'

export const en: Record<VoiceTutorKey, string> = {
  open: 'Voice call', title: 'Voice tutor', close: 'Close', subtitle: 'Talk with your Study Stage tutor.',
  activeTutor: 'Active tutor', you: 'You', mood: 'Mood', speaking: 'Speaking', idle: 'Ready', transcript: 'Live transcript',
  transcriptPlaceholder: 'Your speech and tutor captions appear here.', listenReply: 'Speak latest tutor reply',
  pushToTalk: 'Push to talk', holdToTalk: 'Hold to talk', toggleToTalk: 'Tap to start or stop', mute: 'Mute microphone',
  unmute: 'Unmute microphone', settings: 'Audio settings', sttProvider: 'Speech recognition', whisper: 'Whisper API',
  browserSpeech: 'Browser speech', ttsProvider: 'Tutor voice', fishAudio: 'Fish Audio', openaiTts: 'OpenAI-compatible TTS',
  browserTts: 'Device voice', endpoint: 'API endpoint', apiKey: 'API key', model: 'Model', voice: 'Voice ID',
  testVoice: 'Test voice', testingVoice: 'Speaking test…', save: 'Save settings', settingsSaved: 'Settings saved.',
  keyPrivacy: 'API keys stay in memory for this page and are sent only to the endpoint you choose.',
  micDenied: 'Microphone access was not granted.', recording: 'Listening… release to send.', transcribing: 'Transcribing…',
  noTranscript: 'No speech was recognized.', requestFailed: 'The speech request failed.', speechUnavailable: 'Browser speech recognition is unavailable.',
  audioFailed: 'Audio playback failed.', personaDefault: 'Study Guide',
  moodHappy: 'Happy', moodThinking: 'Thinking', moodExplaining: 'Explaining', moodSurprised: 'Surprised',
  voiceMissing: 'Add a voice ID for this persona before using Fish Audio.',
}

export const tr: Record<VoiceTutorKey, string> = {
  open: 'Sesli görüşme', title: 'Sesli öğretmen', close: 'Kapat', subtitle: 'Çalışma Sahnesi öğretmeninle konuş.',
  activeTutor: 'Etkin öğretmen', you: 'Sen', mood: 'Ruh hâli', speaking: 'Konuşuyor', idle: 'Hazır', transcript: 'Canlı döküm',
  transcriptPlaceholder: 'Konuşman ve öğretmenin altyazıları burada görünür.', listenReply: 'Son öğretmen yanıtını seslendir',
  pushToTalk: 'Konuşmak için bas', holdToTalk: 'Konuşmak için basılı tut', toggleToTalk: 'Başlatmak veya durdurmak için dokun',
  mute: 'Mikrofonu sustur', unmute: 'Mikrofonu aç', settings: 'Ses ayarları', sttProvider: 'Konuşma tanıma',
  whisper: 'Whisper API', browserSpeech: 'Tarayıcı konuşması', ttsProvider: 'Öğretmen sesi', fishAudio: 'Fish Audio',
  openaiTts: 'OpenAI uyumlu TTS', browserTts: 'Cihaz sesi', endpoint: 'API uç noktası', apiKey: 'API anahtarı',
  model: 'Model', voice: 'Ses kimliği', testVoice: 'Sesi test et', testingVoice: 'Test konuşması…', save: 'Ayarları kaydet',
  settingsSaved: 'Ayarlar kaydedildi.', keyPrivacy: 'API anahtarları bu sayfa açıkken bellekte tutulur ve yalnızca seçtiğin uç noktaya gönderilir.',
  micDenied: 'Mikrofon erişimine izin verilmedi.', recording: 'Dinleniyor… göndermek için bırak.', transcribing: 'Yazıya dökülüyor…',
  noTranscript: 'Konuşma algılanmadı.', requestFailed: 'Konuşma isteği başarısız oldu.', speechUnavailable: 'Tarayıcı konuşma tanıma kullanılamıyor.',
  audioFailed: 'Ses oynatılamadı.', personaDefault: 'Çalışma Rehberi',
  moodHappy: 'Mutlu', moodThinking: 'Düşünüyor', moodExplaining: 'Anlatıyor', moodSurprised: 'Şaşkın',
  voiceMissing: 'Fish Audio kullanmadan önce bu persona için bir ses kimliği ekle.',
}

export const zh: Record<VoiceTutorKey, string> = {
  open: '语音通话', title: '语音导师', close: '关闭', subtitle: '与学习舞台导师交谈。',
  activeTutor: '当前导师', you: '你', mood: '状态', speaking: '正在说话', idle: '就绪', transcript: '实时转录',
  transcriptPlaceholder: '你的语音和导师字幕会显示在这里。', listenReply: '朗读导师最新回复', pushToTalk: '按下说话',
  holdToTalk: '按住说话', toggleToTalk: '点击开始或停止', mute: '静音麦克风', unmute: '取消麦克风静音',
  settings: '音频设置', sttProvider: '语音识别', whisper: 'Whisper API', browserSpeech: '浏览器语音',
  ttsProvider: '导师语音', fishAudio: 'Fish Audio', openaiTts: '兼容 OpenAI 的 TTS', browserTts: '设备语音',
  endpoint: 'API 端点', apiKey: 'API 密钥', model: '模型', voice: '语音 ID', testVoice: '测试语音',
  testingVoice: '正在测试语音…', save: '保存设置', settingsSaved: '设置已保存。',
  keyPrivacy: 'API 密钥仅在此页面打开期间保存在内存中，并且只会发送到你选择的端点。',
  micDenied: '未获得麦克风访问权限。', recording: '正在聆听…松开即可发送。', transcribing: '正在转录…',
  noTranscript: '未识别到语音。', requestFailed: '语音请求失败。', speechUnavailable: '浏览器语音识别不可用。',
  audioFailed: '音频播放失败。', personaDefault: '学习伙伴',
  moodHappy: '愉快', moodThinking: '思考中', moodExplaining: '讲解中', moodSurprised: '惊讶',
  voiceMissing: '使用 Fish Audio 前，请先为此角色添加语音 ID。',
}
