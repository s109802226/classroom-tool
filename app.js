// ═══════════════════════════════════════════════════════════
// 英語說故事比賽練習站 — 主程式
// 學生：免登入（姓名+班級+座號）｜老師：Google 登入
// 即時回饋：Web Speech API 即時字幕逐字比對 + 錄音音量/停頓/語速偵測
// 保存後（選配）：呼叫 Supabase Edge Function 做 Whisper 逐字分析
// 資料庫未建好時：自動切換本機模式（localStorage），練習不中斷
// ═══════════════════════════════════════════════════════════
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const cfg = window.APP_CONFIG || {};
const configured = Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_URL.includes("你的"));
if (!configured) document.getElementById("config-warning")?.classList.remove("hidden");
const sb = configured ? createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

// ── 工具 ──
const $ = (id) => document.getElementById(id);
const show = (el) => el?.classList.remove("hidden");
const hide = (el) => el?.classList.add("hidden");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => (crypto?.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const todayTaipei = () => new Date().toLocaleDateString("sv", { timeZone: "Asia/Taipei" });
const fmtClock = (sec) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

function tokenize(text) {
  return String(text ?? "")
    .toLowerCase().replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
}

// ── 指定練習故事（老師提供文稿：The Wind and the Sun；資料庫還沒有故事時顯示這篇）──
const SEED_STORIES = [
  {
    id: "seed-wind-sun", title: "The Wind and the Sun", category: "寓言故事", difficulty: "中級", target_seconds: 240,
    // endMarker：每段結尾的句子，用它從全文切出各段（確保各段加起來剛好等於全文）
    segments: [
      { title: "第1段・風和太陽吵架", endMarker: "is the real champion!”" },
      { title: "第2段・風來挑戰", endMarker: "he sighed." },
      { title: "第3段・太陽的溫暖與結尾", endMarker: "greatest powers of all." },
    ],
    tips: "💡 表演小祕訣：演風時大聲、鼓起臉頰、用力吹氣（Whoosh!）；演太陽時微笑、聲音溫暖輕柔。關鍵動作都要做：puffing out his cheeks、zipped his jacket、pulled his big hood、took off his hood、unzipped his jacket、took off his heavy winter jacket。結尾放慢速度、低下頭，慢慢說出 lesson。",
    reference_text: "Good morning everybody. I am number ___. Today I am going to tell you a story: The Wind and the Sun. Once upon a time, high up in the blue sky, lived two friends: the Wind and the Sun. Usually, they were happy. But one day, they had a giant argument! “Listen to me!” yelled the Wind, puffing out his cheeks. “I am the strongest in the world! I can blow giant trees right down to the ground! Whoosh! I can push big ships across the ocean!” The Sun smiled warmly and said, “Oh, silly Wind! You are wrong. I am the one who is truly strong! I can melt all the snow on the mountains. I can dry up a whole lake!” They argued and argued: “I am stronger!” “No, I am stronger!” Suddenly, they looked down at the earth. They saw a man walking on a dirt road. He was wearing a thick, warm winter jacket. The Wind laughed, “Haha! Let’s have a game! Whoever can make that man take off his jacket is the real champion!” The Sun clapped her hands. “Wonderful! You can go first, Mr. Wind.” The Wind took a super-deep breath. His chest got bigger and bigger. Then, he blew a freezing blast of air at the man—“Hoooooo-woooooooo!” Down on the road, the man started to shake. “Brrr!” he said. He wrapped his arms around himself and zipped his jacket all the way up to his chin. The Wind got angry and blew even harder. “Whoosh! Whoosh!” Flying white snow began to fall! “Oh no, it’s snowing!” said the man. He pulled his big hood over his head. The Wind used all his power for one last giant blast! But the harder he blew, the tighter the man held his coat. Finally, the Wind was too tired. “Pant, pant. Ugh! This is impossible!” he sighed. “My turn!” said the Sun with a big smile. She did not scream. She did not push. She just shined her lovely, warm light. First, the snow melted, and the sky became blue again. The man stopped shaking and took off his hood. Then, the Sun poured her golden warmth onto the man. Birds started to sing. “What lovely weather!” the man smiled, and unzipped his jacket. The Sun made it a little warmer. Suddenly, it felt like summer! The man started to sweat. “Oh boy, it is so hot!” he said. So, he took off his heavy winter jacket, rolled it up like a pillow, lay down on the grass, and fell fast asleep. “Zzz… Zzz…” The Sun beamed with joy and whispered to the Wind, “See? I win!” The Wind lowered his head. He finally learned an important lesson: You do not need to be loud or angry to be strong. Sometimes, kindness and gentleness are the greatest powers of all.",
  },
];

// ── 自我評分項目 ──
const RATING_DEFS = [
  { key: "expression", label: "😊 表情豐富", hint: "開心/驚訝/難過的表情有做出來嗎？" },
  { key: "gesture", label: "🙌 動作手勢", hint: "手有跟著故事動嗎？" },
  { key: "eye_contact", label: "👀 眼神台風", hint: "有看著觀眾（鏡頭）嗎？" },
  { key: "emotion", label: "💖 情感投入", hint: "聽的人感覺得到情緒嗎？" },
  { key: "confidence", label: "💪 自信度", hint: "聲音夠大、不怯場嗎？" },
];
const MOODS = [
  { emoji: "🤩", label: "超有信心" }, { emoji: "😄", label: "開心" },
  { emoji: "🙂", label: "平靜" }, { emoji: "😟", label: "有點緊張" }, { emoji: "😵", label: "累了" },
];

// ── 狀態 ──
let mode = null; // 'student' | 'teacher'
let session = null;
let profile = null;
let studentInfo = null;
let stories = [];
let currentStory = null;
let currentSegments = [];       // 目前故事的分段 [{title, text}]
let currentSegment = null;      // 目前選擇的分段（null = 完整故事）
let currentPracticeText = "";   // 目前正在練的全文（完整或單一段）
let allLogs = [];        // 雲端 + 本機合併後的紀錄
let useRemoteLogs = false;
let storageReady = false;

let mediaRecorder = null, mediaStream = null, recordChunks = [];
let currentRecording = null; // { blob, ext, source }
let recordStartedAt = 0, recordTimerId = null, recordSeconds = 0;
let audioCtx = null, analyser = null, volumeRaf = null;

// 即時辨識狀態
let recognition = null, wantRecognition = false, recognitionSupported = false;
let refTokens = [], tokenOwner = [], displayWords = [];
let tokenStatus = [], pointer = 0;
let finalWords = [], extraCount = 0;
let pauseCount = 0, inPause = false, lastSpeechAt = 0, longestPauseSec = 0;
let lastCurrentDisplayIdx = -1;
let savedCurrentAttempt = false;

// 示範朗讀（瀏覽器內建 TTS，逐句播放並在提詞機亮字）
let demoVoices = [];
let demoPlaying = false;
let demoPaused = false;
let demoRunId = 0;
let demoTimers = [];

let selfRatings = { expression: 0, gesture: 0, eye_contact: 0, emotion: 0, confidence: 0 };
let selectedMood = "";
let teleprompterFontSize = 26;
let teacherLogsCache = [];

// ── 本機儲存 ──
const LS_LOGS = "storytelling_local_logs_v1";
const LS_STORIES = "storytelling_local_stories_v1";
const LS_STUDENT = "storytelling_student_info";
function loadLocalLogs() {
  try { return JSON.parse(localStorage.getItem(LS_LOGS) || "[]"); } catch { return []; }
}
function saveLocalLogs(logs) {
  try { localStorage.setItem(LS_LOGS, JSON.stringify(logs)); } catch { /* 容量滿了就略過 */ }
}
function loadLocalStories() {
  try { return JSON.parse(localStorage.getItem(LS_STORIES) || "[]"); } catch { return []; }
}
function myName() {
  return mode === "student" ? studentInfo?.name : (profile?.full_name || profile?.email || "老師");
}
function myLogs() {
  const name = myName();
  return allLogs.filter((l) => l.student_name === name);
}

// ═══════════════════════════════════════════════════════════
// 初始化
// ═══════════════════════════════════════════════════════════
async function init() {
  recognitionSupported = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  bindEvents();
  buildRatingUI();
  buildMoodUI();
  populateDemoVoices();
  renderContestCountdown();

  if (!sb) { stories = [...loadLocalStories(), ...SEED_STORIES]; allLogs = loadLocalLogs(); afterDataReady(); return; }

  const { data: { session: s } } = await sb.auth.getSession();
  if (s) { session = s; mode = "teacher"; await enterApp(); }
  else {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_STUDENT) || "null");
      if (saved?.name) {
        $("st-name").value = saved.name;
        $("st-class").value = saved.className || "";
        $("st-number").value = saved.number || "";
      }
    } catch { /* ignore */ }
    // 未登入先嘗試讀故事/自己的本機紀錄，方便學生進來直接看到（雲端紀錄要等輸入姓名後才查）
    await loadStories();
    allLogs = loadLocalLogs();
    afterDataReady();
  }
  sb.auth.onAuthStateChange(async (_e, s2) => {
    session = s2;
    if (s2) { mode = "teacher"; await enterApp(); }
    else if (mode === "teacher") showAuth();
  });
}

function showAuth() {
  mode = null; profile = null;
  show($("view-auth")); hide($("view-app"));
}

async function enterApp() {
  hide($("view-auth")); show($("view-app"));
  if (mode === "teacher") await loadProfile();
  renderTopbar();
  await loadStories();
  await loadLogs();
  afterDataReady();
  switchTab("practice");
}

async function loadProfile() {
  const user = session.user;
  let { data } = await sb.from("profiles").select("*").eq("id", user.id).single();
  if (!data) {
    const ins = await sb.from("profiles")
      .insert({ id: user.id, email: user.email, full_name: user.user_metadata?.full_name || user.email })
      .select().single();
    data = ins.data;
  }
  profile = data;
}

function renderTopbar() {
  if (mode === "teacher") {
    $("user-badge").textContent = "🧑‍🏫 老師";
    $("user-name").textContent = profile?.full_name || session?.user?.email || "老師";
  } else {
    $("user-badge").textContent = "🎒 學生";
    const c = studentInfo?.className ? `（${studentInfo.className}${studentInfo.number ? " 號 " + studentInfo.number : ""}）` : "";
    $("user-name").textContent = (studentInfo?.name || "") + c;
  }
  document.querySelectorAll(".tab.teacher-only").forEach((t) => (mode === "teacher" ? show(t) : hide(t)));
}

// ═══════════════════════════════════════════════════════════
// 資料載入（雲端優先，失敗自動本機模式）
// ═══════════════════════════════════════════════════════════
async function loadStories() {
  if (!sb) return;
  const { data, error } = await sb.from("stories").select("*").eq("is_active", true).order("created_at", { ascending: false });
  if (error) {
    console.warn("[storytelling] stories 載入失敗，改用本機模式", error.message);
    stories = [...loadLocalStories(), ...SEED_STORIES];
    show($("local-mode-banner"));
    return;
  }
  storageReady = true;
  stories = (data && data.length ? data : [...loadLocalStories(), ...SEED_STORIES]);
}

async function loadLogs() {
  const local = loadLocalLogs();
  if (!sb) { allLogs = local; return; }
  let query = sb.from("practice_logs").select("*").order("created_at", { ascending: false }).limit(500);
  if (mode === "student") {
    query = query.eq("student_name", studentInfo.name);
    if (studentInfo?.className) query = query.eq("class_name", studentInfo.className);
  }
  let { data, error } = await query;
  if (!error && mode === "student" && studentInfo?.className && !(data || []).length) {
    // 班級填錯也會查不到歷程，退回只用姓名查一次
    const retry = await sb.from("practice_logs").select("*").eq("student_name", studentInfo.name)
      .order("created_at", { ascending: false }).limit(500);
    if (!retry.error && retry.data?.length) data = retry.data;
  }
  if (error) {
    console.warn("[storytelling] practice_logs 載入失敗，改用本機模式", error.message);
    useRemoteLogs = false;
    allLogs = local;
    show($("local-mode-banner"));
    return;
  }
  useRemoteLogs = true;
  const remoteIds = new Set((data || []).map((r) => r.id));
  const localOnly = local.filter((l) => !remoteIds.has(l.id));
  allLogs = [...(data || []), ...localOnly];
  teacherLogsCache = mode === "teacher" ? allLogs : teacherLogsCache;
}

function afterDataReady() {
  if (!stories.length) stories = [...loadLocalStories(), ...SEED_STORIES];
  renderStorySelects();
  renderStoryList();
  const first = stories[0];
  if (first) loadStoryToPractice(first.id, false);
  renderPracticeStats();
  renderHistoryStoryFilter();
}

function renderStorySelects() {
  const opts = stories.map((s) => `<option value="${esc(s.id)}">${esc(s.title)}（${esc(s.difficulty || "未定")}・約 ${Math.round((s.target_seconds || 120) / 60)} 分鐘）</option>`).join("");
  $("story-select").innerHTML = opts || `<option value="">目前沒有故事</option>`;
  $("teacher-story-select").innerHTML = `<option value="">全部故事</option>` + opts;
  renderHistoryStoryFilter();
}
function renderHistoryStoryFilter() {
  const el = $("history-story-filter");
  if (!el) return;
  const cur = el.value;
  el.innerHTML = `<option value="">全部故事</option>` + stories.map((s) => `<option value="${esc(s.title)}">${esc(s.title)}</option>`).join("");
  if (cur) el.value = cur;
}

// ═══════════════════════════════════════════════════════════
// 事件綁定
// ═══════════════════════════════════════════════════════════
function bindEvents() {
  $("btn-student-enter").addEventListener("click", enterAsStudent);
  $("st-name").addEventListener("keydown", (e) => { if (e.key === "Enter") enterAsStudent(); });
  $("btn-google-login").addEventListener("click", async () => {
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin + window.location.pathname },
    });
    if (error) $("auth-error").textContent = "登入失敗：" + error.message;
  });
  $("btn-signout").addEventListener("click", async () => {
    if (mode === "teacher" && sb) await sb.auth.signOut();
    mode = null; showAuth();
  });

  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));

  $("story-select").addEventListener("change", () => loadStoryToPractice($("story-select").value));
  $("segment-select").addEventListener("change", () => loadSegmentFromSelect());
  $("demo-segment").addEventListener("change", () => loadSegmentFromSelect("demo-segment"));
  $("btn-demo-play").addEventListener("click", playDemo);
  $("btn-demo-pause").addEventListener("click", toggleDemoPause);
  $("btn-demo-stop").addEventListener("click", () => stopDemo("示範已停止。想再聽一次就按播放。"));
  // 錄音完還沒保存就想關頁面/重新整理時，先攔截提醒（學生最常忘記按保存）
  window.addEventListener("beforeunload", (e) => {
    const unsaved = mediaRecorder?.state === "recording" || (currentRecording && !savedCurrentAttempt);
    if (unsaved) { e.preventDefault(); e.returnValue = ""; }
  });
  $("btn-font-plus").addEventListener("click", () => setTeleprompterFont(teleprompterFontSize + 3));
  $("btn-font-minus").addEventListener("click", () => setTeleprompterFont(Math.max(17, teleprompterFontSize - 3)));
  $("btn-record").addEventListener("click", toggleRecord);
  $("file-input").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (f) onUploadFile(f);
  });
  $("btn-save-practice").addEventListener("click", savePractice);
  $("btn-save-contest-date").addEventListener("click", () => {
    const v = $("contest-date").value;
    if (v) localStorage.setItem("storytelling_contest_date", v);
    else localStorage.removeItem("storytelling_contest_date");
    renderContestCountdown();
  });

  $("history-story-filter").addEventListener("change", renderHistory);
  $("history-range").addEventListener("change", renderHistory);
  $("btn-export-history").addEventListener("click", () => exportCSV(filteredMyLogs(), "我的練習歷程"));

  $("btn-create-story").addEventListener("click", createStory);
  $("teacher-story-select").addEventListener("change", renderTeacher);
  $("teacher-search").addEventListener("input", renderTeacher);
  $("btn-export-csv").addEventListener("click", () => exportCSV(filteredTeacherLogs(), "學生練習情形"));
  $("teacher-list").addEventListener("click", onTeacherListClick);
  $("teacher-list").addEventListener("change", () => { /* 評分 select 不需即時存 */ });
}

function enterAsStudent() {
  const name = $("st-name").value.trim();
  if (!name) { $("auth-error").textContent = "請先輸入你的名字再進入喔！"; return; }
  $("auth-error").textContent = "";
  studentInfo = { name, className: $("st-class").value.trim(), number: $("st-number").value.trim() };
  localStorage.setItem(LS_STUDENT, JSON.stringify(studentInfo));
  mode = "student";
  enterApp();
}

function switchTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  document.querySelectorAll(".tab-panel").forEach((p) => hide(p));
 show($(`tab-${name}`));
  if (name === "history") requestAnimationFrame(renderHistory);
  if (name === "teacher") renderTeacher();
  if (name === "stories") renderStoryList();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ═══════════════════════════════════════════════════════════
// 分段練習：把一篇故事切成幾段，一次練一段
// ① 故事有 segments(endMarker) → 依結尾句從全文切段
// ② 老師建立的故事全文有空行分段 → 依段落切
// ③ 都沒有 → 不顯示分段選單，只練完整故事
// ═══════════════════════════════════════════════════════════
function getStorySegments(story) {
  if (!story?.reference_text) return [];
  const full = story.reference_text.trim();
  if (Array.isArray(story.segments) && story.segments.length > 1) {
    const out = [];
    let cursor = 0;
    for (const seg of story.segments) {
      const idx = full.indexOf(seg.endMarker, cursor);
      if (idx < 0) return [];
      const end = idx + seg.endMarker.length;
      out.push({ title: seg.title, text: full.slice(cursor, end).trim() });
      cursor = end;
    }
    if (full.slice(cursor).trim()) return [];
    return out.filter((s) => s.text);
  }
  const parts = full.split(/\n\s*\n/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (parts.length > 1) return parts.map((text, i) => ({ title: `第${i + 1}段`, text }));
  return [];
}

function currentTargetSeconds() {
  if (!currentStory) return 120;
  const fullTarget = currentStory.target_seconds || 120;
  if (!currentSegment) return fullTarget;
  const total = Math.max(1, tokenize(currentStory.reference_text).length);
  const segWords = Math.max(1, tokenize(currentSegment.text).length);
  return Math.max(20, Math.round((fullTarget * segWords) / total));
}

function setupSegmentUI() {
  currentSegments = getStorySegments(currentStory);
  currentSegment = null;
  const wrap = $("segment-wrap");
  const sel = $("segment-select");
  const demoSel = $("demo-segment");
  if (currentSegments.length < 2) {
    hide(wrap);
    hide($("demo-segment-wrap"));
    sel.innerHTML = "";
    if (demoSel) demoSel.innerHTML = "";
    return;
  }
  show(wrap);
  show($("demo-segment-wrap"));
  const opts =
    `<option value="all">📖 完整故事（全部）</option>` +
    currentSegments.map((s, i) => `<option value="${i}">${esc(s.title)}（${tokenize(s.text).length} 字）</option>`).join("");
  sel.innerHTML = opts;
  sel.value = "all";
  if (demoSel) { demoSel.innerHTML = opts; demoSel.value = "all"; }
  $("segment-note").textContent = "先選一段練熟，再挑戰下一段，最後把三段連起來講完整故事！";
  renderSegmentProgress();
}

function loadSegmentFromSelect(sourceId = "segment-select") {
  const v = $(sourceId).value;
  currentSegment = v === "all" ? null : (currentSegments[Number(v)] || null);
  // 練習段落與示範段落雙向同步：改任何一個，另一個跟著改，提詞機也切到該段
  $("segment-select").value = v;
  const demoSel = $("demo-segment");
  if (demoSel) demoSel.value = v;
  setPracticeText(currentSegment ? currentSegment.text : currentStory.reference_text);
  if (currentSegment) {
    $("segment-note").textContent = `本段 ${tokenize(currentSegment.text).length} 字・建議約 ${fmtClock(currentTargetSeconds())} 講完。練完按「開始練習」錄音，AI 只分析這一段喔。`;
  } else {
    $("segment-note").textContent = "先選一段練熟，再挑戰下一段，最後把三段連起來講完整故事！";
  }
  renderSegmentProgress();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderSegmentProgress() {
  const box = $("segment-progress");
  if (!box || !currentStory || currentSegments.length < 2) { if (box) box.innerHTML = ""; return; }
  const mine = myLogs().filter((l) => l.story_title === currentStory.title);
  box.innerHTML = currentSegments.map((s, i) => {
    const segLogs = mine.filter((l) => l.words_detail?.segment === s.title);
    const scores = segLogs.map(scoreOf).filter((v) => v != null);
    const best = scores.length ? Math.max(...scores) : null;
    const active = currentSegment?.title === s.title;
    return `<button type="button" class="segment-chip ${segLogs.length ? "done" : ""} ${active ? "active" : ""}" data-seg="${i}" title="點我練這一段">${segLogs.length ? "✓" : "◯"} ${esc(s.title)}${best != null ? `・最佳 ${best} 分` : segLogs.length ? `・${segLogs.length} 次` : "・尚未練習"}</button>`;
  }).join("");
  box.querySelectorAll("[data-seg]").forEach((btn) =>
    btn.addEventListener("click", () => {
      $("segment-select").value = btn.dataset.seg;
      loadSegmentFromSelect();
    }));
}

// ═══════════════════════════════════════════════════════════
// 故事載入 / 提詞機
// ═══════════════════════════════════════════════════════════
function loadStoryToPractice(id, announce = true) {
  currentStory = stories.find((s) => String(s.id) === String(id)) || stories[0] || null;
  if (!currentStory) return;
  $("story-select").value = String(currentStory.id);

  const words = Math.max(1, tokenize(currentStory.reference_text).length);
  const mins = Math.round(((currentStory.target_seconds || 120) / 60) * 10) / 10;
  $("story-meta").innerHTML = `
    <span class="meta-chip">🏷️ ${esc(currentStory.category || "未分類")}</span>
    <span class="meta-chip">難度：${esc(currentStory.difficulty || "未定")}</span>
    <span class="meta-chip">⏱️ 目標約 ${mins} 分鐘（${currentStory.target_seconds || 120} 秒）</span>
    <span class="meta-chip">🔤 ${words} 字（英文單字）</span>`;
  if (currentStory.tips) { $("story-tips").textContent = currentStory.tips; show($("story-tips")); }
  else hide($("story-tips"));

  setupSegmentUI();
  setPracticeText(currentStory.reference_text);
  $("teleprompter").scrollTop = 0;
  if (announce) window.scrollTo({ top: 0, behavior: "smooth" });
}

// 把要練的文字（完整故事或單一段）建到提詞機上，並清空上次錄音狀態
function setPracticeText(text) {
  stopDemo("");
  setSaveAttention(false);
  currentPracticeText = (text || "").trim();
  displayWords = currentPracticeText.split(/\s+/).filter(Boolean);
  refTokens = []; tokenOwner = [];
  displayWords.forEach((w, i) => { for (const t of tokenize(w)) { refTokens.push(t); tokenOwner.push(i); } });
  resetLiveState();
  renderTeleprompter(true);
  setTeleprompterFont(teleprompterFontSize);
  hide($("feedback-card"));
  hide($("upload-words-wrap"));
  $("btn-save-practice").disabled = true;
  currentRecording = null;
  hide($("preview-audio"));
  $("file-name").textContent = "";
  const preselect = $("preview-audio");
  preselect.src = "";
  savedCurrentAttempt = false;
  $("save-status").textContent = "";
  $("btn-save-practice").textContent = "💾 保存這次練習到我的歷程";
  updateDemoPlayLabel();
}

function setTeleprompterFont(px) {
  teleprompterFontSize = px;
  $("teleprompter").style.fontSize = px + "px";
}

function resetLiveState() {
  tokenStatus = new Array(refTokens.length).fill("pending");
  pointer = 0;
  finalWords = []; extraCount = 0;
  pauseCount = 0; inPause = false; longestPauseSec = 0;
  lastSpeechAt = Date.now();
  lastCurrentDisplayIdx = -1;
  $("live-transcript").innerHTML = recognitionSupported
    ? `<span class="muted-note">按下「開始練習」後，你說的英文會即時出現在這裡。</span>`
    : `<span class="muted-note">這個瀏覽器不支援即時字幕，沒關係——錄完保存時系統會用 AI 分析幫你打分數。想看即時字幕請用 Chrome。</span>`;
  updateLiveBadges();
}

function renderTeleprompter(scroll = false) {
  // 依 token 狀態聚合每個顯示單字的狀態
  const perDisplay = displayWords.map(() => []);
  tokenStatus.forEach((st, ti) => perDisplay[tokenOwner[ti]]?.push(st));
  const currentDisplay = pointer < refTokens.length ? tokenOwner[pointer] : -1;

  $("teleprompter").innerHTML = displayWords.map((w, i) => {
    const sts = perDisplay[i];
    let cls = "w";
    if (sts.length && sts.every((s) => s === "ok")) cls += " w-ok";
    else if (i === currentDisplay) cls += " w-current";
    else if (sts.length && sts.every((s) => s === "missed")) cls += " w-missed";
    else if (sts.some((s) => s === "missed")) cls += " w-done-wrong";
    return `<span class="${cls}" data-wi="${i}">${esc(w)}</span>`;
  }).join(" ");

  if (scroll && currentDisplay >= 0 && currentDisplay !== lastCurrentDisplayIdx) {
    lastCurrentDisplayIdx = currentDisplay;
    const box = $("teleprompter");
    const el = box.querySelector(`[data-wi="${currentDisplay}"]`);
    if (el) box.scrollTop = Math.max(0, el.offsetTop - box.clientHeight / 2 + 40);
  }
}

function renderStoryList() {
  const box = $("story-list");
  if (!stories.length) { box.innerHTML = `<div class="card">目前沒有故事，請等老師建立 📭</div>`; return; }
  box.innerHTML = stories.map((s) => {
    const words = tokenize(s.reference_text).length;
    const mins = Math.round(((s.target_seconds || 120) / 60) * 10) / 10;
    const mine = myLogs().filter((l) => l.story_title === s.title);
    const best = mine.reduce((m, l) => Math.max(m, scoreOf(l) ?? -1), -1);
    return `
    <div class="story-card">
      <div><span class="diff-badge ${esc(s.difficulty || "")}">${esc(s.difficulty || "未定")}</span>
           <span class="meta-chip">${esc(s.category || "未分類")}</span></div>
      <h3>${esc(s.title)}</h3>
      <p class="preview">${esc(s.reference_text.slice(0, 130))}${s.reference_text.length > 130 ? "…" : ""}</p>
      <p class="muted-note">⏱️ 目標約 ${mins} 分鐘・🔤 ${words} 字${getStorySegments(s).length > 1 ? `・🎯 可分 ${getStorySegments(s).length} 段練習` : ""}${mine.length ? `・🎤 我練過 ${mine.length} 次${best >= 0 ? `・最佳 ${best} 分` : ""}` : ""}</p>
      ${s.tips ? `<p class="muted-note">${esc(s.tips)}</p>` : ""}
      <button class="btn btn-demo" data-demo-story="${esc(s.id)}">🔊 先聽示範朗讀</button>
      <button class="btn btn-primary" data-open-story="${esc(s.id)}">🎤 開始練習這篇 →</button>
    </div>`;
  }).join("");
  box.querySelectorAll("[data-open-story]").forEach((b) =>
    b.addEventListener("click", () => { loadStoryToPractice(b.dataset.openStory); switchTab("practice"); }));
  box.querySelectorAll("[data-demo-story]").forEach((b) =>
    b.addEventListener("click", () => {
      loadStoryToPractice(b.dataset.demoStory, false);
      switchTab("practice");
      setTimeout(playDemo, 350);
    }));
}

// ═══════════════════════════════════════════════════════════
// 統計（今日/連續/週/最佳/倒數）
// ═══════════════════════════════════════════════════════════
function scoreOf(log) {
  if (log.accuracy_score != null) return Number(log.accuracy_score);
  const live = log.words_detail?.live?.score;
  return live != null ? Number(live) : null;
}
function dateKeyAddDays(baseKey, delta) {
  const d = new Date(baseKey + "T12:00:00");
  d.setDate(d.getDate() + delta);
  return d.toLocaleDateString("sv");
}
function calcStreak(logs) {
  const days = new Set(logs.map((l) => l.practice_date).filter(Boolean));
  if (!days.size) return 0;
  let cursor = todayTaipei();
  if (!days.has(cursor)) cursor = dateKeyAddDays(cursor, -1); // 昨天練也算連續未斷
  let streak = 0;
  while (days.has(cursor)) { streak++; cursor = dateKeyAddDays(cursor, -1); }
  return streak;
}
function renderPracticeStats() {
  const mine = myLogs();
  const today = todayTaipei();
  $("stat-today").textContent = mine.filter((l) => l.practice_date === today).length;
  $("stat-streak").textContent = calcStreak(mine) + " 🔥";
  const weekAgo = dateKeyAddDays(today, -6);
  $("stat-week").textContent = mine.filter((l) => l.practice_date >= weekAgo).length;
  const scores = mine.map(scoreOf).filter((v) => v != null);
  $("stat-best").textContent = scores.length ? Math.max(...scores) + " 分" : "—";
  renderContestCountdown();
}
function renderContestCountdown() {
  const saved = localStorage.getItem("storytelling_contest_date") || "";
  const input = $("contest-date");
  if (input && saved && !input.value) input.value = saved;
  const el = $("stat-countdown");
  if (!el) return;
  if (!saved) { el.textContent = "還沒設定"; return; }
  const diff = Math.ceil((new Date(saved + "T23:59:59") - new Date()) / 86400000);
  el.textContent = diff < 0 ? "已結束" : diff === 0 ? "就是今天！🎉" : `只剩 ${diff} 天`;
}

// ═══════════════════════════════════════════════════════════
// 示範朗讀（瀏覽器 SpeechSynthesis 英文語音，逐句播放、提詞機跟著亮字）
// 播放範圍 = 目前選的分段（或完整故事）。開頭 number ___ 示範以 one 代替，
// 學生跟讀時要換成自己的號碼。
// ═══════════════════════════════════════════════════════════
function populateDemoVoices() {
  if (!("speechSynthesis" in window)) return;
  const all = window.speechSynthesis.getVoices();
  demoVoices = all
    .filter((v) => /^en/i.test(v.lang))
    .sort((a, b) => Number(b.lang?.startsWith("en-US")) - Number(a.lang?.startsWith("en-US")));
  const sel = $("demo-voice");
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML =
    `<option value="">預設英文</option>` +
    demoVoices.map((v, i) => `<option value="${i}">${esc(v.name)} (${esc(v.lang)})</option>`).join("");
  if (prev) sel.value = prev;
}
try { window.speechSynthesis?.addEventListener?.("voiceschanged", populateDemoVoices); } catch { /* ignore */ }

function buildDemoSentences(text) {
  // Mr./Mrs. 的句號不要被當成句子結束
  const prepared = (text || "").replace(/\b(Mr|Mrs|Ms|Dr)\./g, "$1");
  const rawList = [];
  const re = /[^.!?]+[.!?]+["”]?/g;
  let m, last = 0;
  while ((m = re.exec(prepared)) !== null) {
    rawList.push(prepared.slice(last, m.index + m[0].length));
    last = m.index + m[0].length;
  }
  if (prepared.slice(last).trim()) rawList.push(prepared.slice(last));

  const out = [];
  let wordCursor = 0;
  for (const raw of rawList) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
    const speech = trimmed
      .replace(/_+/g, " one")      // 示範開場的號碼填空，用 one 代替
      .replace(/[“”]/g, "")
      .replace(/…/g, " ")
      .replace(/—/g, " ")
      .trim();
    if (speech) out.push({ speech, wordStart: wordCursor, wordEnd: wordCursor + wordCount });
    wordCursor += wordCount;
  }
  return out;
}

// 播完整故事時，讓段落進度標籤跟著目前唸到的段落移動
function updateDemoSegmentChip(wordIdx) {
  const chips = document.querySelectorAll(".segment-chip");
  if (!chips.length || !currentSegments.length) return;
  let activeIdx = -1;
  if (currentSegment) {
    activeIdx = currentSegments.findIndex((s) => s.title === currentSegment.title);
  } else {
    let start = 0;
    currentSegments.forEach((s, i) => {
      const count = s.text.split(/\s+/).filter(Boolean).length;
      if (wordIdx >= start && wordIdx < start + count) activeIdx = i;
      start += count;
    });
  }
  chips.forEach((ch, i) => ch.classList.toggle("active", i === activeIdx));
}

function applyDemoHighlight(sentenceIdx, sentences) {
  const s = sentences[sentenceIdx];
  if (!s) return;
  const box = $("teleprompter");
  box.querySelectorAll(".w-demo").forEach((el) => el.classList.remove("w-demo"));
  for (let wi = s.wordStart; wi < s.wordEnd; wi++) {
    box.querySelector(`[data-wi="${wi}"]`)?.classList.add("w-demo");
  }
  const first = box.querySelector(`[data-wi="${s.wordStart}"]`);
  if (first) box.scrollTop = Math.max(0, first.offsetTop - box.clientHeight / 2 + 40);
  updateDemoSegmentChip(s.wordStart);
}
function clearDemoHighlight() {
  $("teleprompter")?.querySelectorAll(".w-demo").forEach((el) => el.classList.remove("w-demo"));
}
function updateDemoButtons() {
  $("btn-demo-play").disabled = demoPlaying;
  $("btn-demo-play").classList.toggle("playing", demoPlaying);
  $("btn-demo-pause").disabled = !demoPlaying;
  $("btn-demo-pause").textContent = demoPaused ? "▶️ 繼續" : "⏸️ 暫停";
  $("btn-demo-stop").disabled = !demoPlaying;
}
function updateDemoPlayLabel() {
  const dv = $("demo-segment")?.value;
  if (currentSegments.length > 1 && dv && dv !== "all") {
    const seg = currentSegments[Number(dv)];
    $("btn-demo-play").textContent = seg ? `🔊 聽示範（${seg.title}）` : "🔊 聽示範朗讀（完整故事）";
    return;
  }
  $("btn-demo-play").textContent = currentSegment
    ? `🔊 聽示範（${currentSegment.title}）`
    : "🔊 聽示範朗讀（完整故事）";
}

function finishDemo(statusText) {
  demoTimers.forEach(clearTimeout);
  demoTimers = [];
  demoPlaying = false;
  demoPaused = false;
  updateDemoButtons();
  clearDemoHighlight();
  if (statusText) $("demo-status").textContent = statusText;
}

function playDemo() {
  if (!("speechSynthesis" in window)) {
    $("demo-status").textContent = "⚠️ 這個瀏覽器沒有語音功能，請換 Chrome 再聽示範。";
    return;
  }
  if (mediaRecorder?.state === "recording") { alert("錄音中不能播放示範，請先按停止錄音。"); return; }
  if (!currentPracticeText) { alert("請先選一個故事"); return; }

  // 示範段落以「示範段落」選單為準；若跟目前練習段落不同，先把提詞機切到該段再播，亮字才對得上
  if (currentSegments.length > 1) {
    const dv = $("demo-segment").value;
    const desired = dv === "all" ? null : (currentSegments[Number(dv)] || null);
    if ((desired?.title || null) !== (currentSegment?.title || null)) loadSegmentFromSelect("demo-segment");
  }

  stopDemo(""); // 停掉上一輪（換段/重播）
  const sentences = buildDemoSentences(currentPracticeText);
  if (!sentences.length) return;

  const voiceIdx = Number($("demo-voice").value);
  const voice = demoVoices[voiceIdx] || null;
  const rate = Number($("demo-rate").value || 1);
  const run = ++demoRunId;
  demoPlaying = true;
  demoPaused = false;
  updateDemoButtons();
  $("demo-status").textContent = `🔊 示範播放中（${currentSegment ? currentSegment.title : "完整故事"}・${rate}×）— 跟著紫色亮字慢慢唸看看。開場的號碼示範用 one 代替，你自己那句要換成你的號碼喔。`;

  sentences.forEach((s, i) => {
    const utt = new SpeechSynthesisUtterance(s.speech);
    utt.lang = voice?.lang || "en-US";
    if (voice) utt.voice = voice;
    utt.rate = rate;
    utt.pitch = 1;
    utt.onstart = () => { if (run === demoRunId) applyDemoHighlight(i, sentences); };
    utt.onend = () => {
      if (run === demoRunId && i === sentences.length - 1) {
        finishDemo("✅ 示範播完了。換你按紅色「開始練習」錄音，錄完記得按綠色「保存」喔！");
      }
    };
    utt.onerror = (e) => {
      if (run === demoRunId && i === sentences.length - 1 && e.error !== "interrupted" && e.error !== "canceled") {
        finishDemo("⚠️ 示範播放中斷了，換個瀏覽器（建議 Chrome）再試，或直接看提詞機自己念念看。");
      }
    };
    window.speechSynthesis.speak(utt);
  });

  // 備用亮字排程：有些瀏覽器（尤其無頭/省電模式）不會觸發 onstart，
  // 依每句字數與語速估計每句秒數先亮字；真實瀏覽器的 onstart 觸發時會再校正一次。
  let delayMs = 350;
  sentences.forEach((s, i) => {
    const words = Math.max(1, s.speech.split(/\s+/).filter(Boolean).length);
    const durMs = Math.max(900, (words * 400) / rate + 250);
    const timer = setTimeout(() => {
      if (run === demoRunId && demoPlaying && !demoPaused) applyDemoHighlight(i, sentences);
    }, delayMs);
    demoTimers.push(timer);
    delayMs += durMs;
  });
  const endTimer = setTimeout(() => {
    if (run === demoRunId && demoPlaying) {
      finishDemo("✅ 示範播完了。換你按紅色「開始練習」錄音，錄完記得按綠色「保存」喔！");
    }
  }, delayMs + 1200);
  demoTimers.push(endTimer);
}

function toggleDemoPause() {
  if (!("speechSynthesis" in window) || !demoPlaying) return;
  if (demoPaused) { window.speechSynthesis.resume(); demoPaused = false; }
  else {
    window.speechSynthesis.pause(); demoPaused = true;
    demoTimers.forEach(clearTimeout); demoTimers = []; // 暫停時停掉備用亮字排程，繼續後靠瀏覽器事件推進
  }
  updateDemoButtons();
}

function stopDemo(statusText) {
  demoTimers.forEach(clearTimeout);
  demoTimers = [];
  demoRunId++;
  try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
  demoPlaying = false;
  demoPaused = false;
  updateDemoButtons();
  clearDemoHighlight();
  if (statusText) $("demo-status").textContent = statusText;
}

// 錄完沒保存的醒目提醒（學生最常忘記按保存）
function setSaveAttention(on) {
  $("btn-save-practice")?.classList.toggle("attention", on);
  if (on) show($("save-reminder")); else hide($("save-reminder"));
}

// ═══════════════════════════════════════════════════════════
// 錄音 + 即時字幕 + 音量 + 停頓偵測
// ═══════════════════════════════════════════════════════════
function updateSpeechBadge() {
  const b = $("badge-speech");
  if (!recognitionSupported) { b.textContent = "🎧 即時字幕：此瀏覽器不支援"; b.className = "live-badge warn"; return; }
  if (mediaRecorder?.state === "recording") { b.textContent = "🎧 即時字幕：辨識中…"; b.className = "live-badge ok"; }
  else { b.textContent = "🎧 即時字幕：就緒（建議 Chrome）"; b.className = "live-badge"; }
}
function liveStats() {
  const okCount = tokenStatus.filter((s) => s === "ok").length;
  const total = Math.max(1, refTokens.length);
  const passed = Math.max(pointer, 1);
  const elapsedMin = Math.max(recordSeconds, 1) / 60;
  return {
    okCount, total: refTokens.length, passed: pointer,
    completionPct: Math.round((pointer / total) * 100),
    accuracyPct: pointer ? Math.round((okCount / passed) * 100) : 0,
    heardCount: finalWords.length,
    wpm: finalWords.length && recordSeconds >= 3 ? Math.round(finalWords.length / elapsedMin) : null,
    pauseCount, longestPauseSec: Math.round(longestPauseSec),
  };
}
function updateLiveBadges() {
  const st = liveStats();
  $("badge-wpm").textContent = `語速 ${st.wpm ?? "—"} 字/分`;
  $("badge-wpm").className = "live-badge" + (st.wpm != null && (st.wpm < 70 || st.wpm > 180) ? " warn" : "");
  $("badge-progress").textContent = `完成度 ${st.completionPct}%・正確率 ${st.accuracyPct}%`;
  $("badge-pause").textContent = `停頓 ${pauseCount} 次`;
  $("badge-pause").className = "live-badge" + (pauseCount >= 4 ? " warn" : "");
  const target = currentTargetSeconds();
  const pct = Math.min(100, (recordSeconds / target) * 100);
  const bar = $("target-progress");
  bar.style.width = pct + "%";
  bar.classList.toggle("over", recordSeconds > target * 1.15);
  $("live-target-note").textContent = `/ 目標 ${fmtClock(target)}${recordSeconds > target * 1.15 ? "（超時囉）" : ""}`;
}

async function toggleRecord() {
  if (mediaRecorder && mediaRecorder.state === "recording") { mediaRecorder.stop(); return; }
  if (!currentStory) { alert("請先選一個故事"); return; }

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    alert("無法存取麥克風，請確認瀏覽器權限（網址列左邊的鎖頭圖示）：" + e.message);
    return;
  }

  recordSeconds = 0;
  resetLiveState();
  resetSelfEval(); // 新一錄，從頭自評（避免沿用上一次的分數）
  savedCurrentAttempt = false;
  hide($("feedback-card"));
  $("btn-save-practice").disabled = true;
  $("save-status").textContent = "";
  currentRecording = null;
  hide($("preview-audio"));
  $("story-select").disabled = true;
  $("segment-select").disabled = true;
  $("demo-segment").disabled = true;
  stopDemo(""); // 開始錄音前先停掉示範，避免自己的聲音跟示範混在一起
  setSaveAttention(false);

  try {
  let mimeType = "";
  if (MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) mimeType = "audio/webm;codecs=opus";
  else if (MediaRecorder.isTypeSupported("audio/mp4")) mimeType = "audio/mp4";
  mediaRecorder = new MediaRecorder(mediaStream, mimeType ? { mimeType } : undefined);
  recordChunks = [];
  mediaRecorder.ondataavailable = (e) => { if (e.data.size) recordChunks.push(e.data); };
  mediaRecorder.onstop = onRecordingStopped;
  mediaRecorder.start(300);

  recordStartedAt = Date.now();
  recordSeconds = 0;
  lastSpeechAt = Date.now() + 2500; // 給第一句話一點準備時間
  $("record-timer").textContent = "00:00";
  $("btn-record").textContent = "⏹️ 停止（看即時回饋）";
  $("btn-record").classList.add("recording");

  clearInterval(recordTimerId);
  recordTimerId = setInterval(() => {
    recordSeconds = Math.floor((Date.now() - recordStartedAt) / 1000);
    $("record-timer").textContent = fmtClock(recordSeconds);
    // 停頓偵測（超過 3 秒沒聽到新字，算一次停頓）
    const now = Date.now();
    const silentMs = now - lastSpeechAt;
    if (silentMs > 3000 && !inPause) { inPause = true; pauseCount++; }
    if (inPause) longestPauseSec = Math.max(longestPauseSec, silentMs / 1000 - 3);
    updateLiveBadges();
  }, 500);

  startVolumeMeter(mediaStream);
  startRecognition();
  updateSpeechBadge();
  } catch (e) {
    // 錄音啟動失敗時完整復原，避免麥克風卡著、按鈕沒反應
    console.error("[storytelling] 錄音啟動失敗", e);
    clearInterval(recordTimerId);
    stopRecognition();
    stopVolumeMeter();
    mediaStream?.getTracks().forEach((t) => t.stop());
    $("story-select").disabled = false;
    $("segment-select").disabled = false;
    $("demo-segment").disabled = false;
    $("btn-record").textContent = "🔴 開始練習（錄音）";
    $("btn-record").classList.remove("recording");
    alert("錄音啟動失敗：" + (e?.message || e) + "。請換 Chrome 瀏覽器再試，或改用「上傳錄音檔」。");
  }
}

function onRecordingStopped() {
  clearInterval(recordTimerId);
  stopRecognition();
  stopVolumeMeter();
  mediaStream?.getTracks().forEach((t) => t.stop());
  $("story-select").disabled = false;
  $("segment-select").disabled = false;
  $("demo-segment").disabled = false;
  $("btn-record").textContent = "🔴 開始練習（錄音）";
  $("btn-record").classList.remove("recording");
  $("volume-bar").style.width = "0%";

  const type = mediaRecorder?.mimeType || "audio/webm";
  const ext = type.includes("mp4") ? "m4a" : "webm";
  const blob = new Blob(recordChunks, { type });
  recordSeconds = Math.max(1, Math.round((Date.now() - recordStartedAt) / 1000));
  $("record-timer").textContent = fmtClock(recordSeconds);
  setRecording(blob, ext, "record");
  setSaveAttention(true);
  showLiveFeedback();
  updateLiveBadges();
  updateSpeechBadge();
}

function setRecording(blob, ext, source) {
  currentRecording = { blob, ext, source };
  const preview = $("preview-audio");
  preview.src = URL.createObjectURL(blob);
  show(preview);
  $("file-name").textContent = source === "upload" ? `已上傳：${blob.name || ""}` : `已錄音（${fmtClock(recordSeconds)}）`;
  $("btn-save-practice").disabled = false;
  savedCurrentAttempt = false;
}

function onUploadFile(file) {
  if (mediaRecorder?.state === "recording") mediaRecorder.stop();
  recordSeconds = 0;
  const ext = (file.name.split(".").pop() || "webm").toLowerCase().replace(/[^a-z0-9]/g, "") || "webm";
  setRecording(file, ext === "mp4" ? "m4a" : ext, "upload");
  $("file-name").textContent = `已上傳：${file.name}（保存時將以 AI 逐字分析）`;
  setSaveAttention(true);
  // 讀時長
  const probe = new Audio();
  probe.preload = "metadata";
  probe.src = URL.createObjectURL(file);
  probe.onloadedmetadata = () => {
    if (isFinite(probe.duration)) {
      recordSeconds = Math.round(probe.duration);
      $("record-timer").textContent = fmtClock(recordSeconds);
      updateLiveBadges();
    }
  };
  // 上傳模式的回饋卡：先說明，AI 分數在保存時產生
  show($("feedback-card"));
  $("fb-score-value").textContent = "--";
  $("fb-score-note").textContent = "AI 分析中（保存時計算）";
  $("fb-bars").innerHTML = "";
  $("feedback-suggestions").innerHTML = `<li>📁 已收到錄音檔！按下面「保存這次練習」，系統會用 AI 逐字比對你的發音與內容，告訴你哪幾個字要加強。</li>`;
  hide($("upload-words-wrap"));
}

function startVolumeMeter(stream) {
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = audioCtx.createMediaStreamSource(stream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    const tick = () => {
      if (!analyser) return;
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / data.length);
      const pct = Math.min(100, Math.round(rms * 320));
      $("volume-bar").style.width = pct + "%";
      $("volume-hint").textContent = pct < 4 ? "還聽不到聲音…靠近一點、大聲一點" : pct < 22 ? "聲音有點小聲，可以再大一點" : "聲音大小剛剛好 👍";
      volumeRaf = requestAnimationFrame(tick);
    };
    tick();
  } catch { /* 音量條是輔助功能，失敗不影響錄音 */ }
}
function stopVolumeMeter() {
  cancelAnimationFrame(volumeRaf);
  analyser = null;
  audioCtx?.close().catch(() => {});
  audioCtx = null;
}

// ── 即時字幕（Web Speech API）──
function startRecognition() {
  if (!recognitionSupported) return;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognition = new SR();
  recognition.lang = "en-US";
  recognition.continuous = true;
  recognition.interimResults = true;
  wantRecognition = true;

  recognition.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      const text = res[0]?.transcript || "";
      if (res.isFinal) {
        for (const tok of tokenize(text)) feedToken(tok);
      } else {
        interim += text;
      }
    }
    renderLiveTranscript(interim);
  };
  recognition.onerror = (e) => {
    const b = $("badge-speech");
    if (e.error === "not-allowed" || e.error === "service-not-allowed") {
      b.textContent = "🎧 即時字幕：麥克風權限被拒絕（錄音仍可保存）";
      b.className = "live-badge warn";
      wantRecognition = false;
    } else if (e.error === "network") {
      b.textContent = "🎧 即時字幕：需要網路連線";
      b.className = "live-badge warn";
    } else if (e.error === "no-speech") {
      // 還沒講話很正常，不用提示
    }
  };
  recognition.onend = () => {
    if (wantRecognition && mediaRecorder?.state === "recording") {
      setTimeout(() => { if (wantRecognition && mediaRecorder?.state === "recording") { try { recognition.start(); } catch { /* ignore */ } } }, 250);
    }
  };
  try { recognition.start(); } catch { /* ignore */ }
}
function stopRecognition() {
  wantRecognition = false;
  try { recognition?.stop(); } catch { /* ignore */ }
  recognition = null;
}
function feedToken(tok) {
  lastSpeechAt = Date.now();
  inPause = false;
  finalWords.push(tok);
  // 在接下來 3 個參考單字內找符合的（容許小跳字/聽錯）
  const limit = Math.min(refTokens.length, pointer + 3);
  for (let k = pointer; k < limit; k++) {
    if (refTokens[k] === tok) {
      for (let m = pointer; m < k; m++) tokenStatus[m] = "missed";
      tokenStatus[k] = "ok";
      pointer = k + 1;
      renderTeleprompter(true);
      return;
    }
  }
  extraCount++;
}
function renderLiveTranscript(interim) {
  const finalText = finalWords.join(" ");
  $("live-transcript").innerHTML =
    esc(finalText) + (interim ? ` <span class="interim">${esc(interim)}…</span>` : "");
  updateLiveBadges();
}

// ═══════════════════════════════════════════════════════════
// 即時回饋卡（本地計算，不用等 AI）
// ═══════════════════════════════════════════════════════════
function computeLiveFeedback() {
  const st = liveStats();
  const target = currentTargetSeconds();
  const score = recognitionSupported && finalWords.length
    ? Math.round(st.accuracyPct * 0.6 + st.completionPct * 0.4)
    : null;

  const fluencyPct = Math.max(0, 100 - pauseCount * 9 - (st.wpm != null && (st.wpm < 80 || st.wpm > 175) ? 18 : 0));
  const ratio = recordSeconds / Math.max(1, target);
  const timePct = ratio >= 0.65 && ratio <= 1.1 ? 100 : ratio < 0.65 ? Math.round((ratio / 0.65) * 80) : Math.max(20, 100 - Math.round((ratio - 1.1) * 90));

  const bars = [
    { label: "完成度", pct: st.completionPct, text: `${st.completionPct}%`, cls: st.completionPct >= 85 ? "good" : "" },
    { label: "正確率", pct: st.accuracyPct, text: `${st.accuracyPct}%`, cls: st.accuracyPct >= 80 ? "good" : st.accuracyPct < 55 && pointer ? "bad" : "" },
    { label: "流暢度", pct: fluencyPct, text: `${pauseCount} 次停頓`, cls: fluencyPct >= 70 ? "good" : "" },
    { label: "時間控制", pct: timePct, text: `${fmtClock(recordSeconds)} / ${fmtClock(target)}`, cls: timePct >= 80 ? "good" : "bad" },
  ];

  const suggestions = [];
  if (!recognitionSupported) {
    suggestions.push("🎧 這個瀏覽器沒有即時字幕，保存後系統會用 AI 幫你逐字分析（建議下次用 Chrome 練習，即時回饋更完整）。");
  } else if (!finalWords.length) {
    suggestions.push("🤔 還沒有聽到英文內容——麥克風靠近一點、聲音大一點再試一次？保存後仍可用 AI 分析錄音喔。");
  }
  if (st.completionPct < 80 && finalWords.length) suggestions.push(`📖 完成度 ${st.completionPct}%：故事只講到一部分。試試把故事切成 3 段，一段一段練熟再連起來。`);
  if (st.accuracyPct > 0 && st.accuracyPct < 70 && pointer >= 10) suggestions.push(`🔤 正確率 ${st.accuracyPct}%：有些字被跳過或唸錯了。保存後看「逐字檢查」的紅字，針對那幾句重練兩次。`);
  if (pauseCount >= 3) suggestions.push(`⏸️ 這次停頓了 ${pauseCount} 次（最久約 ${st.longestPauseSec} 秒）。小祕訣：只在句號處停頓換氣，其他地方一口氣說完，會順很多。`);
  if (st.wpm != null && st.wpm < 75) suggestions.push(`🐢 語速比較慢（${st.wpm} 字/分）：可以再快一點點、有精神一點，聽起來會更有自信。`);
  if (st.wpm != null && st.wpm > 175) suggestions.push(`🚀 語速比較快（${st.wpm} 字/分）：慢一點點，讓每個字都清楚，評審會聽得更明白。`);
  if (ratio > 1.15) suggestions.push(`⏰ 超過目標時間了（${fmtClock(recordSeconds)}）。比賽通常有時間限制，可以刪減一點重複的句子，或把講得太慢的地方加快。`);
  if (ratio < 0.6 && st.completionPct >= 85) suggestions.push(`✨ 講完了卻比目標時間短很多：可以加入表情和動作、把角色的聲音演得更活潑，故事會更精采。`);
  if (st.completionPct >= 85 && st.accuracyPct >= 80) suggestions.push(`🎉 太棒了！完整度與正確率都很好。接下來挑戰：把動作和情感做得更豐富，準備比賽吧！`);
  if (!suggestions.length) suggestions.push("👍 整體很不錯！把這次的錄音保存下來，和上次的練習比較看看有沒有進步。");

  return { score, bars, suggestions, stats: st };
}

function showLiveFeedback() {
  if (currentRecording?.source === "upload") return; // 上傳模式已顯示說明卡
  const fb = computeLiveFeedback();
  $("fb-score-value").textContent = fb.score ?? "--";
  $("fb-score-note").textContent = fb.score != null ? "即時估分（保存後 AI 還會再分析一次）" : "尚無法即時估分";
  $("fb-bars").innerHTML = fb.bars.map((b) => `
    <div class="fb-bar-row">
      <span>${esc(b.label)}</span>
      <div class="fb-bar-track"><div class="fb-bar-fill ${b.cls}" style="width:${b.pct}%"></div></div>
      <span>${esc(b.text)}</span>
    </div>`).join("");
  $("feedback-suggestions").innerHTML = fb.suggestions.map((s) => `<li>${s}</li>`).join("");
  show($("feedback-card"));
  renderTeleprompter(false);
}

// ═══════════════════════════════════════════════════════════
// 自我評分 UI
// ═══════════════════════════════════════════════════════════
function buildRatingUI() {
  $("self-ratings").innerHTML = RATING_DEFS.map((d) => `
    <div class="rating-item">
      <div class="rating-label">${d.label}<span class="rating-hint">${d.hint}</span></div>
      <div class="stars" data-rating="${d.key}">
        ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-btn" data-key="${d.key}" data-val="${n}" title="${n} 星">⭐</button>`).join("")}
      </div>
    </div>`).join("");
  $("self-ratings").addEventListener("click", (e) => {
    const btn = e.target.closest(".star-btn");
    if (!btn) return;
    selfRatings[btn.dataset.key] = Number(btn.dataset.val);
    document.querySelectorAll(`.star-btn[data-key="${btn.dataset.key}"]`).forEach((b) =>
      b.classList.toggle("on", Number(b.dataset.val) <= selfRatings[btn.dataset.key]));
  });
}
function buildMoodUI() {
  $("mood-row").innerHTML = MOODS.map((m) => `<button type="button" class="mood-btn" data-mood="${esc(m.label)}" data-emoji="${m.emoji}" title="${m.label}">${m.emoji}</button>`).join("");
  $("mood-row").addEventListener("click", (e) => {
    const btn = e.target.closest(".mood-btn");
    if (!btn) return;
    selectedMood = `${btn.dataset.emoji} ${btn.dataset.mood}`;
    document.querySelectorAll(".mood-btn").forEach((b) => b.classList.toggle("on", b === btn));
  });
}
function resetSelfEval() {
  selfRatings = { expression: 0, gesture: 0, eye_contact: 0, emotion: 0, confidence: 0 };
  selectedMood = "";
  document.querySelectorAll(".star-btn").forEach((b) => b.classList.remove("on"));
  document.querySelectorAll(".mood-btn").forEach((b) => b.classList.remove("on"));
  $("self-note").value = "";
}

// ═══════════════════════════════════════════════════════════
// AI 逐字分析（選配：Edge Function story-feedback / feedback）
// ═══════════════════════════════════════════════════════════
async function analyzeAudio(blob, ext, text) {
  if (!sb) return null;
  const endpoints = [
    `${cfg.SUPABASE_URL}/functions/v1/story-feedback`,
    `${cfg.SUPABASE_URL}/functions/v1/feedback`,
  ];
  for (const url of endpoints) {
    try {
      const fd = new FormData();
      fd.append("audio", blob, `audio.${ext}`);
      fd.append("text", text);
      const res = await fetch(url, {
        method: "POST",
        headers: { apikey: cfg.SUPABASE_ANON_KEY, Authorization: `Bearer ${cfg.SUPABASE_ANON_KEY}` },
        body: fd,
      });
      const result = await res.json().catch(() => ({}));
      if (res.ok && result && (result.score != null || result.transcript != null)) return result;
      if (res.status === 404 || res.status === 405) continue; // 函式還沒部署，試下一個
      console.warn("[storytelling] AI 分析回傳錯誤", res.status, result);
      return null;
    } catch (e) {
      console.warn("[storytelling] AI 分析連線失敗", e);
      return null;
    }
  }
  return null;
}

function renderAiWords(result) {
  const words = result.words || [];
  if (!words.length) { hide($("upload-words-wrap")); return; }
  $("upload-words").innerHTML = words.map((w) => {
    const cls = w.status === "ok" ? "chip-ok" : w.status === "wrong" ? "chip-wrong" : "chip-missed";
    const tip = w.status === "wrong" && w.hyp ? ` title="AI 聽到：${esc(w.hyp)}"` : "";
    return `<span class="${cls}"${tip}>${esc(w.ref)}</span>`;
  }).join("");
  const ok = result.okCount ?? words.filter((w) => w.status === "ok").length;
  const wrong = result.wrongCount ?? words.filter((w) => w.status === "wrong").length;
  const missed = result.missedCount ?? words.filter((w) => w.status === "missed").length;
  show($("upload-words-wrap"));
  $("ai-summary").textContent = `AI 分析：✅ 正確 ${ok}・⚠️ 待加強 ${wrong}・❌ 漏讀 ${missed}${result.fluency_wps != null ? `・語速 ${result.fluency_wps} 字/秒` : ""}`;
}

// ═══════════════════════════════════════════════════════════
// 保存這次練習
// ═══════════════════════════════════════════════════════════
async function savePractice() {
  const statusEl = $("save-status");
  statusEl.className = "save-status";
  if (!currentRecording || !currentStory) { statusEl.textContent = "請先錄一段音再保存喔！"; statusEl.classList.add("error"); return; }
  if (savedCurrentAttempt) { statusEl.textContent = "這次已經保存過了，想再練一次請重新錄音 🎤"; return; }

  const btn = $("btn-save-practice");
  btn.disabled = true;
  const { blob, ext } = currentRecording;
  const dateStr = todayTaipei();
  const name = myName();
  statusEl.textContent = "⏳ 上傳錄音中…";

  let audioPath = null;
  if (sb && useRemoteLogs) {
    try {
      audioPath = `anon/storytelling/${dateStr}/${encodeURIComponent(name)}-${Date.now()}.${ext}`;
      const { error } = await sb.storage.from("recordings").upload(audioPath, blob, { contentType: blob.type || "audio/webm", upsert: false });
      if (error) { console.warn("[storytelling] 上傳失敗", error.message); audioPath = null; }
    } catch (e) { console.warn(e); audioPath = null; }
  }

  // AI 逐字分析（沒設定金鑰/沒部署時會略過，用即時分數）
  statusEl.textContent = "⏳ AI 逐字分析中…（約 10–30 秒，沒有設定也會繼續保存）";
  const ai = await analyzeAudio(blob, ext, currentPracticeText || currentStory.reference_text);

  const live = computeLiveFeedback();
  const segmentLabel = currentSegment?.title || "完整故事";
  const wordsDetail = ai
    ? { source: "ai", segment: segmentLabel, words: ai.words || [], extras: ai.extras || [], live: { score: live.score, ...live.stats } }
    : {
        source: "live", segment: segmentLabel,
        words: displayWords.map((w, i) => {
          const sts = tokenStatus.filter((_, ti) => tokenOwner[ti] === i);
          const status = sts.length && sts.every((s) => s === "ok") ? "ok" : sts.every((s) => s === "missed") ? "missed" : sts.some((s) => s === "missed") ? "wrong" : "missed";
          return { ref: w, status };
        }),
        live: { score: live.score, ...live.stats },
      };

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(currentStory.id));
  const log = {
    id: uid(),
    story_id: isUuid ? currentStory.id : null,
    story_title: currentStory.title,
    student_name: name,
    class_name: mode === "student" ? (studentInfo?.className || null) : null,
    student_number: mode === "student" ? (studentInfo?.number || null) : null,
    practice_date: dateStr,
    audio_path: audioPath,
    duration_seconds: recordSeconds || null,
    transcript: ai?.transcript || finalWords.join(" ") || null,
    accuracy_score: ai?.score ?? live.score,
    fluency_wps: ai?.fluency_wps ?? (live.stats.wpm ? Number((live.stats.wpm / 60).toFixed(2)) : null),
    words_detail: wordsDetail,
    self_ratings: Object.values(selfRatings).some((v) => v > 0) ? { ...selfRatings } : null,
    self_note: $("self-note").value.trim() || null,
    mood: selectedMood || null,
    status: ai ? "graded" : "local",
    error_message: null,
    teacher_comment: null,
    teacher_score: null,
    criteria_scores: null,
    created_at: new Date().toISOString(),
    _localOnly: false,
  };

  let savedWhere = "";
  if (sb && useRemoteLogs) {
    statusEl.textContent = "⏳ 儲存練習紀錄中…";
    const { error } = await sb.from("practice_logs").insert({ ...log, _localOnly: undefined });
    if (error) {
      console.warn("[storytelling] 雲端儲存失敗，改存本機", error.message);
      log._localOnly = true;
      savedWhere = "local";
      show($("local-mode-banner"));
    } else savedWhere = "remote";
  } else {
    log._localOnly = true;
    savedWhere = "local";
  }

  // 本機備份（同一 id，之後雲端可用時不會重複顯示）
  const locals = loadLocalLogs().filter((l) => l.id !== log.id);
  locals.unshift(log);
  saveLocalLogs(locals);
  allLogs = [log, ...allLogs.filter((l) => l.id !== log.id)];
  if (mode === "teacher") teacherLogsCache = allLogs;

  savedCurrentAttempt = true;
  setSaveAttention(false);
  btn.disabled = true;
  btn.textContent = "✅ 已保存！再練一次請重新錄音";
  statusEl.classList.add("ok");
  statusEl.textContent = savedWhere === "remote"
    ? `✅ 已保存到雲端！這是今天第 ${myLogs().filter((l) => l.practice_date === dateStr).length} 次練習${log.accuracy_score != null ? `・分數 ${log.accuracy_score}` : ""}`
    : `✅ 已保存到這台裝置（本機模式）。分數 ${log.accuracy_score ?? "--"}，老師建好資料庫後紀錄就會同步到雲端。`;

  if (ai) renderAiWords(ai);
  if (log.accuracy_score != null && log.accuracy_score >= 85 && typeof confetti === "function") {
    confetti({ particleCount: 110, spread: 70, origin: { y: 0.75 } });
  }
  renderPracticeStats();
  renderSegmentProgress();
  renderStoryList();
  setTimeout(() => { btn.textContent = "💾 保存這次練習到我的歷程"; }, 4000);
}

// ═══════════════════════════════════════════════════════════
// 我的歷程：日曆 + 成長曲線 + 時間軸
// ═══════════════════════════════════════════════════════════
function filteredMyLogs() {
  const mine = [...myLogs()].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const story = $("history-story-filter")?.value || "";
  const range = $("history-range")?.value || "all";
  let out = mine;
  if (story) out = out.filter((l) => l.story_title === story);
  if (range !== "all") {
    const from = dateKeyAddDays(todayTaipei(), -(Number(range) - 1));
    out = out.filter((l) => l.practice_date >= from);
  }
  return out;
}

function renderHistory() {
  renderPracticeStats();
  renderCalendar();
  drawScoreChart();
  renderHistoryList();
}

function renderCalendar() {
  const box = $("history-calendar");
  const mine = myLogs();
  const byDate = {};
  for (const l of mine) (byDate[l.practice_date] ||= []).push(l);
  const today = todayTaipei();
  let html = ["一", "二", "三", "四", "五", "六", "日"].map((d) => `<div class="cal-head">${d}</div>`).join("");
  // 最近 35 天，週一起始
  const end = new Date(today + "T12:00:00");
  const start = new Date(end); start.setDate(start.getDate() - 34);
  const mondayOffset = (start.getDay() + 6) % 7;
  for (let i = 0; i < mondayOffset; i++) html += `<div class="cal-cell empty"></div>`;
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const key = d.toLocaleDateString("sv");
    const dayLogs = byDate[key] || [];
    const n = dayLogs.length;
    const lv = n === 0 ? "" : n === 1 ? "lv1" : n === 2 ? "lv2" : n === 3 ? "lv3" : "lv4";
    const scores = dayLogs.map(scoreOf).filter((v) => v != null);
    const best = scores.length ? Math.max(...scores) : null;
    html += `<div class="cal-cell ${lv} ${key === today ? "today" : ""}" title="${key}：練習 ${n} 次${best != null ? `・最佳 ${best} 分` : ""}">
      ${d.getDate()}${n ? `<small>${n} 次</small>` : ""}
    </div>`;
  }
  box.innerHTML = html;
}

function drawScoreChart() {
  const canvas = $("score-chart");
  const data = filteredMyLogs().filter((l) => scoreOf(l) != null);
  const note = $("chart-note");
  const ctx = canvas.getContext("2d");
  const W = canvas.clientWidth || 600;
  const H = 220;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = W * dpr; canvas.height = H * dpr;
  canvas.style.height = H + "px";
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, W, H);

  if (!data.length) {
    note.textContent = "還沒有分數資料——練完一次並保存後，這裡就會畫出你的成長曲線！";
    ctx.fillStyle = "#78716c"; ctx.font = "16px sans-serif"; ctx.textAlign = "center";
    ctx.fillText("📈 練習一次，曲線就開始囉", W / 2, H / 2);
    return;
  }
  note.textContent = `共 ${data.length} 次有分數的練習・平均 ${Math.round(data.reduce((a, l) => a + scoreOf(l), 0) / data.length)} 分・最佳 ${Math.max(...data.map(scoreOf))} 分`;
  const pad = { l: 38, r: 16, t: 18, b: 30 };
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
  // 網格 (0/25/50/75/100)
  ctx.font = "11px sans-serif"; ctx.textAlign = "right";
  for (let v = 0; v <= 100; v += 25) {
    const y = pad.t + ih - (v / 100) * ih;
    ctx.strokeStyle = "#e7ddd0"; ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillStyle = "#78716c"; ctx.fillText(String(v), pad.l - 6, y + 4);
  }
  const x = (i) => pad.l + (data.length === 1 ? iw / 2 : (i / (data.length - 1)) * iw);
  const y = (v) => pad.t + ih - (v / 100) * ih;
  // 線
  ctx.strokeStyle = "#7c3aed"; ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.beginPath();
  data.forEach((l, i) => { const px = x(i), py = y(scoreOf(l)); i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py); });
  ctx.stroke();
  // 點 + 數值
  ctx.textAlign = "center";
  data.forEach((l, i) => {
    const px = x(i), py = y(scoreOf(l));
    ctx.fillStyle = "#f59e0b"; ctx.strokeStyle = "#292524"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#5b21b6"; ctx.font = "bold 11px sans-serif";
    ctx.fillText(String(scoreOf(l)), px, py - 10);
    if (i === 0 || i === data.length - 1 || data.length <= 8) {
      ctx.fillStyle = "#78716c"; ctx.font = "10px sans-serif";
      ctx.fillText((l.practice_date || "").slice(5), px, H - 10);
    }
  });
}

function starsText(ratings, keys = null) {
  if (!ratings) return "";
  const defs = keys ? RATING_DEFS.filter((d) => keys.includes(d.key)) : RATING_DEFS;
  return defs.filter((d) => ratings[d.key]).map((d) => `${d.label.split(" ")[0]} ${"★".repeat(ratings[d.key])}${"☆".repeat(5 - ratings[d.key])}`).join("　");
}

function logCardHtml(log, { showStudent = false, audioUrl = null } = {}) {
  const score = scoreOf(log);
  const badgeCls = score == null ? "score-none" : score >= 85 ? "score-high" : score >= 60 ? "score-mid" : "score-low";
  const words = log.words_detail?.words || [];
  const isLive = log.words_detail?.source === "live";
  const wordsHtml = words.length ? `<div class="word-chips" style="margin-top:8px">${words.map((w) => {
    const cls = w.status === "ok" ? "chip-ok" : w.status === "wrong" ? "chip-wrong" : "chip-missed";
    const tip = w.hyp ? ` title="AI 聽到：${esc(w.hyp)}"` : "";
    return `<span class="${cls}"${tip}>${esc(w.ref)}</span>`;
  }).join("")}</div>` : "";
  const dur = log.duration_seconds ? `・⏱️ ${fmtClock(Math.round(log.duration_seconds))}` : "";
  const wpm = log.fluency_wps ? `・語速 ${Math.round(log.fluency_wps * 60)} 字/分` : "";
  const ti = new Date(log.created_at).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" });
  return `
    <div class="submission-item">
      ${showStudent ? `<span class="stu-name">${esc(log.student_name || "")}</span> ` : ""}
      <strong>${esc(log.story_title || "練習")}${log.words_detail?.segment && log.words_detail.segment !== "完整故事" ? `・${esc(log.words_detail.segment)}` : ""}</strong>
      <span class="score-badge ${badgeCls}">${score != null ? score + " 分" : log.status === "error" ? "分析失敗" : "無分數"}</span>
      ${log.mood ? `<span class="score-badge" style="background:#fef3c7">${esc(log.mood)}</span>` : ""}
      ${log._localOnly ? `<span class="score-badge score-none" title="只存在這台裝置">📴 本機紀錄</span>` : ""}
      <div class="meta">📅 ${esc(log.practice_date || "")} ${ti}${dur}${wpm}・${isLive ? "即時估分" : "AI 分析"}</div>
      ${audioUrl ? `<audio controls src="${esc(audioUrl)}"></audio>` : ""}
      ${log.self_ratings ? `<div class="rating-mini">⭐ 我的自評：${starsText(log.self_ratings)}</div>` : ""}
      ${log.self_note ? `<div class="self-note-block">✍️ 我的心得：${esc(log.self_note)}</div>` : ""}
      ${wordsHtml}
      ${log.transcript ? `<p class="muted-note" style="margin-top:6px">🤖 聽到的內容：${esc(log.transcript)}</p>` : ""}
      ${log.teacher_comment ? `<div class="teacher-comment-block">📝 老師回饋：${esc(log.teacher_comment)}</div>` : ""}
      ${log.teacher_score != null ? `<div style="margin-top:6px"><span class="score-badge score-high">老師評分 ${esc(log.teacher_score)}</span></div>` : ""}
    </div>`;
}

async function signedUrl(path) {
  if (!path || !sb) return null;
  const { data } = await sb.storage.from("recordings").createSignedUrl(path, 3600);
  return data?.signedUrl || null;
}

async function renderHistoryList() {
  const box = $("history-list");
  const logs = filteredMyLogs().slice().reverse(); // 新→舊
  if (!logs.length) {
    box.innerHTML = `<div class="card">還沒有練習紀錄 📭<br />到「🏠 今日練習」選一個故事，錄第一次就好囉！</div>`;
    return;
  }
  box.innerHTML = `<h3>🕘 每次練習紀錄（共 ${logs.length} 次）</h3>`;
  for (const log of logs) {
    const url = mode === "teacher" ? await signedUrl(log.audio_path) : null;
    box.insertAdjacentHTML("beforeend", logCardHtml(log, { audioUrl: url }));
  }
}

// ═══════════════════════════════════════════════════════════
// 老師專區
// ═══════════════════════════════════════════════════════════
async function createStory() {
  const el = $("ta-status");
  const title = $("ta-title").value.trim();
  const text = $("ta-text").value.trim();
  if (!title || !text) { el.textContent = "請填寫標題和故事全文"; el.className = "save-status error"; return; }
  const payload = {
    title,
    category: $("ta-category").value.trim() || null,
    difficulty: $("ta-difficulty").value,
    target_seconds: Math.min(600, Math.max(30, Number($("ta-target").value) || 120)),
    reference_text: text,
    tips: $("ta-tips").value.trim() || null,
  };
  if (sb && storageReady && session?.user) {
    const { error } = await sb.from("stories").insert({ ...payload, teacher_id: session.user.id });
    if (error) { el.textContent = "❌ " + error.message + "（若提示找不到資料表，請先執行 SETUP 的 SQL）"; el.className = "save-status error"; return; }
    el.textContent = "✅ 故事已建立，學生馬上看得到！";
  } else {
    const local = { id: `local-${uid()}`, ...payload, is_active: true, created_at: new Date().toISOString() };
    const all = loadLocalStories(); all.unshift(local); localStorage.setItem(LS_STORIES, JSON.stringify(all));
    stories = [local, ...stories];
    el.textContent = "✅ 已建立（本機模式）。連上 Supabase 後可同步給全班。";
  }
  el.className = "save-status ok";
  ["ta-title", "ta-category", "ta-text", "ta-tips"].forEach((id) => ($(id).value = ""));
  renderStorySelects(); renderStoryList();
  if (!currentStory) loadStoryToPractice(stories[0].id);
  setTimeout(() => (el.textContent = ""), 4000);
}

function filteredTeacherLogs() {
  let logs = [...teacherLogsCache];
  const storyId = $("teacher-story-select")?.value || "";
  if (storyId) {
    const st = stories.find((s) => String(s.id) === String(storyId));
    if (st) logs = logs.filter((l) => l.story_title === st.title);
  }
  const kw = ($("teacher-search")?.value || "").trim().toLowerCase();
  if (kw) logs = logs.filter((l) => (l.student_name || "").toLowerCase().includes(kw));
  return logs.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

function renderLeaderboard(logs) {
  const box = $("leaderboard");
  const byStu = {};
  for (const l of logs) {
    const key = `${l.student_name || "未命名"}｜${l.class_name || ""}`;
    (byStu[key] ||= { label: key, name: l.student_name, cls: l.class_name, n: 0, days: new Set(), scores: [], last: "" });
    const g = byStu[key];
    g.n++; if (l.practice_date) { g.days.add(l.practice_date); g.last = Math.max(g.last, l.practice_date); }
    const s = scoreOf(l); if (s != null) g.scores.push(s);
  }
  const rows = Object.values(byStu).sort((a, b) => b.n - a.n || (avg(b.scores) - avg(a.scores)));
  if (!rows.length) { box.innerHTML = `<p class="muted">還沒有任何學生的練習紀錄 📭</p>`; return; }
  box.innerHTML = `
    <table class="leaderboard-table">
      <tr><th>學生</th><th>練習次數</th><th>練習天數</th><th>平均分</th><th>最佳</th><th>最近練習</th></tr>
      ${rows.slice(0, 25).map((g, i) => `<tr>
        <td>${i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `${i + 1}.`} ${esc(g.label)}</td>
        <td>${g.n} 次</td><td>${g.days.size} 天</td>
        <td>${g.scores.length ? Math.round(avg(g.scores)) : "—"}</td>
        <td>${g.scores.length ? Math.max(...g.scores) : "—"}</td>
        <td>${esc(g.last)}</td></tr>`).join("")}
    </table>
    <p class="muted-note" style="margin-top:8px">排序：練習次數多→平均分高。鼓勵「多練習」比一次高分更重要喔！</p>`;
  function avg(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }
}

async function renderTeacher() {
  if (mode !== "teacher") return;
  if (sb && useRemoteLogs) {
    const { data } = await sb.from("practice_logs").select("*").order("created_at", { ascending: false }).limit(500);
    if (data) {
      teacherLogsCache = data;
      const remoteIds = new Set(data.map((r) => r.id));
      allLogs = [...data, ...loadLocalLogs().filter((l) => !remoteIds.has(l.id))];
    }
  } else {
    teacherLogsCache = allLogs;
  }
  renderLeaderboard(teacherLogsCache);
  const logs = filteredTeacherLogs().slice(0, 120);
  const box = $("teacher-list");
  if (!logs.length) { box.innerHTML = `<div class="card">尚無符合條件的練習紀錄 📭</div>`; return; }

  const byStu = {};
  for (const l of logs) {
    const key = `${l.student_name || "未命名"}｜${l.class_name || ""}${l.student_number ? "・" + l.student_number + "號" : ""}`;
    (byStu[key] ||= []).push(l);
  }
  box.innerHTML = "";
  for (const [label, group] of Object.entries(byStu)) {
    const head = document.createElement("div");
    head.className = "stu-group-head";
    head.innerHTML = `<span class="stu-name">${esc(label)}</span><span class="muted-note">共 ${group.length} 次練習</span>`;
    box.appendChild(head);
    for (const log of group) {
      const url = await signedUrl(log.audio_path);
      const wrap = document.createElement("div");
      wrap.innerHTML = logCardHtml(log, { audioUrl: url });
      const item = wrap.firstElementChild;
      const score = scoreOf(log);
      item.insertAdjacentHTML("beforeend", `
        <div style="border-top:1.5px dashed var(--border); margin-top:10px; padding-top:8px">
          <div class="tag-btns">
            ${["發音清楚 👍", "表情很豐富 😊", "動作很自然 🙌", "再大聲一點 📣", "慢一點、咬字清楚一點 🐢", "眼睛看觀眾 👀"].map((t) => `<button type="button" class="tag-btn" data-tag="${t}" data-for="${log.id}">+ ${t}</button>`).join("")}
          </div>
          <div class="teacher-comment-editor">
            <textarea data-comment="${log.id}" placeholder="寫一句具體回饋給 ${esc(log.student_name || "學生")}…（例如：第二段語速太快，慢一點點會更好）">${esc(log.teacher_comment || "")}</textarea>
            <input type="number" min="0" max="100" data-tscore="${log.id}" value="${log.teacher_score ?? ""}" placeholder="老師分數" />
            <button class="btn btn-primary btn-sm" data-save="${log.id}">儲存回饋</button>
          </div>
          <div class="teacher-editor-row">
            <span>老師評表現/動作/眼神/流暢（1-5）：</span>
            ${RATING_DEFS.slice(0, 4).map((d) => `
              <label>${d.label.split(" ")[0]} <select data-criteria="${d.key}" data-log="${log.id}">
                <option value="">—</option>
                ${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${(log.criteria_scores?.[d.key] ?? "") === n ? "selected" : ""}>${n}</option>`).join("")}
              </select></label>`).join("")}
            <span class="muted-note">${score != null ? `AI/即時分數 ${score}` : ""}</span>
          </div>
        </div>`);
      box.appendChild(item);
    }
  }
}

async function onTeacherListClick(e) {
  const tagBtn = e.target.closest("[data-tag]");
  if (tagBtn) {
    const ta = document.querySelector(`[data-comment="${tagBtn.dataset.for}"]`);
    if (ta) {
      ta.value = (ta.value ? ta.value.replace(/。?\s*$/, "。") + " " : "") + tagBtn.dataset.tag + "。";
      ta.focus();
    }
    return;
  }
  const btn = e.target.closest("[data-save]");
  if (!btn) return;
  const id = btn.dataset.save;
  const comment = document.querySelector(`[data-comment="${id}"]`)?.value.trim() || "";
  const tsRaw = document.querySelector(`[data-tscore="${id}"]`)?.value;
  const criteria = {};
  document.querySelectorAll(`[data-criteria][data-log="${id}"]`).forEach((sel) => {
    if (sel.value) criteria[sel.dataset.criteria] = Number(sel.value);
  });
  const patch = { teacher_comment: comment || null, teacher_score: tsRaw === "" || tsRaw == null ? null : Number(tsRaw), criteria_scores: Object.keys(criteria).length ? criteria : null };

  // 先更新畫面上的快照
  const cached = (mode === "teacher" ? teacherLogsCache : allLogs).find((l) => l.id === id);
  if (cached) Object.assign(cached, patch);
  const local = loadLocalLogs().find((l) => l.id === id);
  if (local) { Object.assign(local, patch); saveLocalLogs(loadLocalLogs().map((l) => (l.id === id ? local : l))); }

  if (!sb || !useRemoteLogs || cached?._localOnly) { btn.textContent = "✅ 已存（本機）"; setTimeout(() => (btn.textContent = "儲存回饋"), 2000); return; }
  btn.textContent = "儲存中…";
  const { error } = await sb.from("practice_logs").update(patch).eq("id", id);
  btn.textContent = error ? "❌ 失敗：" + error.message.slice(0, 30) : "✅ 已儲存，學生看得到了！";
  setTimeout(() => (btn.textContent = "儲存回饋"), 2500);
}

// ═══════════════════════════════════════════════════════════
// CSV 匯出
// ═══════════════════════════════════════════════════════════
function exportCSV(logs, label) {
  if (!logs.length) { alert("沒有可匯出的紀錄"); return; }
  const rows = [["學生", "班級", "座號", "故事", "分段", "練習日期", "時間", "秒數", "分數", "老師評分", "心情", "我的心得", "老師回饋", "AI/即時聽到的內容"]];
  for (const l of logs) {
    rows.push([
      l.student_name || "", l.class_name || "", l.student_number || "",
      l.story_title || "", l.words_detail?.segment || "完整故事", l.practice_date || "",
      new Date(l.created_at).toLocaleString("zh-TW"),
      l.duration_seconds ?? "", scoreOf(l) ?? "", l.teacher_score ?? "",
      l.mood || "", (l.self_note || "").replace(/\n/g, " "),
      (l.teacher_comment || "").replace(/\n/g, " "),
      (l.transcript || "").replace(/\n/g, " "),
    ]);
  }
  const csv = "\uFEFF" + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `${label}_${todayTaipei()}.csv`;
  a.click();
}

init();
