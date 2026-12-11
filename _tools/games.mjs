#!/usr/bin/env node
// 이노버스게임즈 홈페이지 게임 목록 관리 도구 (Node 18 이상, 따로 설치할 것 없음)
//
//   node _tools/games.mjs list                         게임 목록 보기
//   node _tools/games.mjs info <링크>                  스토어 정보 · 규정 경고만 보기 (아무것도 바꾸지 않음)
//   node _tools/games.mjs add <링크> [옵션]            게임 추가 (스토어에서 이름 · 아이콘 · 소개를 자동으로 가져옴)
//        홍보 신청 게임은 구글 플레이 링크만 됨. 대형 게임사 · 사전 등록 게임은 경고 (운영 규정 2026-12-06)
//        --official            이노버스게임즈 게임 (맨 위 구역)
//        --title "이름" --developer "개발사" --genre "장르" --summary "한 줄 소개"   자동 값 대신 쓰기
//        --icon <파일>         아이콘을 스토어 대신 이 파일로
//        --note "메모"         검토 기록에 남길 메모 (예: 설문 3번째 신청)
//        --force               규정 경고가 있어도 추가
//   node _tools/games.mjs edit <id> --summary "..." [--title --developer --genre --link --icon --stage --official true|false]
//        --stage released|prereg|beta|soon|closed   게임 상태 (출시 · 사전 등록 · 베타 테스트 · 출시 예정 · 비공개 테스트). add 에서도 쓸 수 있고, 안 쓰면 자동으로 추정
//        soon(출시 예정)은 링크 없이 보이고, 누르면 '곧 출시 예정' 안내가 뜸. 출시하면 edit <id> --link <스토어 링크> --stage released
//        closed(비공개 테스트 진행 중, 이노버스 게임)는 카드를 누르면 구글 플레이로 가고, 아래 '테스트 신청하기' 버튼을 누르면 테스트 신청 창이 뜨고, 구글 이메일을 테스트 신청 설문으로 보냄
//   node _tools/games.mjs remove <id> --reason "이유"   게임 삭제 (아이콘도 지움, 검토 기록에 남김)
//   node _tools/games.mjs check                        모든 링크 검사 (스토어에서 내려갔는지, 규정 경고)
//   node _tools/games.mjs set-form submit|report <설문 링크>   홍보 신청 · 신고 설문 링크 정하기
//   node _tools/games.mjs set-form report-entry <entry 번호>  신고 설문에 게임 이름을 미리 채울 칸 번호
//   node _tools/games.mjs set-form tester <설문 링크> <게임 entry> <이메일 entry>  비공개 테스트 신청 설문 (create-forms.gs 의 createTesterForm 결과)
//   node _tools/games.mjs build                        games.json 으로 index.html 게임 목록 다시 만들기

import { readFile, writeFile, mkdir, unlink, copyFile, appendFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "games.json");
const INDEX = join(ROOT, "index.html");
const ICON_DIR = join(ROOT, "img", "games");
const LOG = join(ROOT, "_moderation", "log.md");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";

// ───────── 공통 ─────────

function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) opt[key] = true;
      else { opt[key] = next; i++; }
    } else pos.push(a);
  }
  return { pos, opt };
}

async function load() {
  return JSON.parse(await readFile(DATA, "utf8"));
}

async function save(data) {
  await writeFile(DATA, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function today() {
  const d = new Date(Date.now() + 9 * 3600 * 1000); // 한국 시간
  return d.toISOString().slice(0, 10);
}

async function log(action, game, text = "") {
  await mkdir(dirname(LOG), { recursive: true });
  if (!existsSync(LOG)) {
    await writeFile(LOG, "# 검토 기록\n\n| 날짜 | 처리 | 게임 | 링크 | 이유 · 메모 |\n|---|---|---|---|---|\n", "utf8");
  }
  const cell = (s) => String(s ?? "").replace(/\|/g, "/").replace(/\n/g, " ");
  await appendFile(LOG, `| ${today()} | ${action} | ${cell(game.title)} (${game.id}) | ${cell(game.link)} | ${cell(text)} |\n`, "utf8");
}

function die(msg) {
  console.error("오류: " + msg);
  process.exit(1);
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function decodeEntities(s) {
  return String(s ?? "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

// ───────── 링크 규정 ─────────

const STORES = [
  { name: "구글 플레이", test: (h, p) => h === "play.google.com" && p.startsWith("/store/apps/details") },
  { name: "앱스토어", test: (h) => h === "apps.apple.com" },
  { name: "원스토어", test: (h) => ["onestore.co.kr", "m.onestore.co.kr", "www.onestore.co.kr"].includes(h) },
  { name: "갤럭시 스토어", test: (h) => h === "galaxystore.samsung.com" },
  { name: "스팀", test: (h) => h === "store.steampowered.com" },
  { name: "itch.io", test: (h) => h === "itch.io" || h.endsWith(".itch.io") },
];

function checkLink(raw, official) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return { ok: false, error: "링크 주소가 올바르지 않습니다." }; }
  if (u.protocol !== "https:") return { ok: false, error: "https:// 링크만 받습니다." };
  const host = u.hostname.toLowerCase();
  // 구글 플레이 테스트 참여 페이지 (베타 테스터 모집)
  const testing = host === "play.google.com" && /^\/apps\/(?:internaltest\/)?testing\/([\w.]+)\/?$/.exec(u.pathname);
  if (testing) {
    return { ok: true, url: `https://play.google.com/apps/testing/${testing[1]}`, platform: "구글 플레이", pkg: testing[1], testing: true };
  }
  const store = STORES.find((s) => s.test(host, u.pathname));
  if (host === "play.google.com") {
    const id = u.searchParams.get("id");
    if (!id) return { ok: false, error: "구글 플레이 링크에 id 가 없습니다." };
    u = new URL(`https://play.google.com/store/apps/details?id=${id}`); // 추적용 값 등 떼어 냄
  }
  // 운영 규정(2026-12-06): 홍보 신청 게임은 구글 플레이 게임만. 이노버스 게임(--official)은 어느 링크든 됨
  if (official) return { ok: true, url: u.toString(), platform: store ? store.name : "웹" };
  if (store && store.name === "구글 플레이") return { ok: true, url: u.toString(), platform: store.name };
  return { ok: false, error: "구글 플레이 링크(게임 페이지 play.google.com/store/apps/details?id=... 또는 테스트 참여 페이지 play.google.com/apps/testing/...)만 받습니다." };
}

// 게임 상태 (운영 규정 2026-12-06: 출시 · 사전 등록 · 베타 테스터 모집)
const STAGES = {
  released: { label: "", button: (p) => `${p}에서 받기` },
  prereg: { label: "사전 등록", button: () => "사전 등록하기" },
  beta: { label: "베타 테스트", button: () => "베타 참여하기" },
  soon: { label: "출시 예정", button: () => "곧 출시 예정" }, // 아직 스토어에 없는 이노버스 게임
  closed: { label: "비공개 테스트 진행 중", button: () => "테스트 신청하기" }, // 이노버스 게임 비공개 테스트. 카드는 구글 플레이, 이 버튼은 신청 창
};

// 운영 규정(2026-12-06): 개인 · 인디 · 소규모 개발사만. 아래 이름이 개발사에 들어 있으면 경고 (최종 판단은 사람 눈으로)
const BIG_PUBLISHERS = [
  "nexon", "넥슨", "netmarble", "넷마블", "ncsoft", "엔씨소프트", "krafton", "크래프톤", "pubg", "com2us", "컴투스",
  "gamevil", "게임빌", "smilegate", "스마일게이트", "kakao games", "카카오게임즈", "webzen", "웹젠", "pearl abyss", "펄어비스",
  "neowiz", "네오위즈", "wemade", "위메이드", "devsisters", "데브시스터즈", "gravity", "그라비티", "nhn", "line games", "라인게임즈",
  "shift up", "시프트업", "joycity", "조이시티", "supercell", "tencent", "netease", "mihoyo", "hoyoverse", "cognosphere",
  "king.com", "activision", "blizzard", "electronic arts", "ea swiss", "ubisoft", "playrix", "zynga", "rovio", "moon active",
  "playtika", "scopely", "square enix", "bandai namco", "sega", "konami", "capcom", "nintendo", "sony", "lilith", "moonton",
  "garena", "sea limited", "habby", "voodoo", "supersonic", "azur games", "miniclip", "gameloft", "niantic", "roblox",
  "epic games", "take-two", "warner bros", "netflix", "google llc", "microsoft", "samsung",
];

// 단어 단위로 비교한다 (InnoverseGames 안의 'sega' 같은 글자 일부는 무시).
// 한글 이름은 뒤에 '코리아' 등이 붙을 수 있어 앞쪽 경계만 본다.
function bigPublisher(name) {
  const n = String(name || "").toLowerCase();
  const edge = "[^a-z0-9가-힣]";
  return BIG_PUBLISHERS.find((p) => {
    const q = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const right = /[가-힣]/.test(p) ? "" : `(?=$|${edge})`;
    return new RegExp(`(?:^|${edge})${q}${right}`).test(n);
  }) || "";
}

// ───────── 스토어 정보 가져오기 ─────────

const PLAY_GENRES = {
  GAME_ACTION: "액션", GAME_ADVENTURE: "어드벤처", GAME_ARCADE: "아케이드", GAME_BOARD: "보드", GAME_CARD: "카드",
  GAME_CASINO: "카지노", GAME_CASUAL: "캐주얼", GAME_EDUCATIONAL: "교육", GAME_MUSIC: "음악", GAME_PUZZLE: "퍼즐",
  GAME_RACING: "레이싱", GAME_ROLE_PLAYING: "롤플레잉", GAME_SIMULATION: "시뮬레이션", GAME_SPORTS: "스포츠",
  GAME_STRATEGY: "전략", GAME_TRIVIA: "퀴즈", GAME_WORD: "단어",
};

function meta(html, name) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']`, "i");
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`, "i");
  const m = re.exec(html) || re2.exec(html);
  return m ? decodeEntities(m[1]) : "";
}

function ldJson(html) {
  const out = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    try { out.push(JSON.parse(m[1])); } catch { /* 무시 */ }
  }
  return out;
}

async function fetchPage(url) {
  const u = new URL(url);
  if (u.hostname === "play.google.com") { u.searchParams.set("hl", "ko"); u.searchParams.set("gl", "KR"); }
  const res = await fetch(u, { headers: { "user-agent": UA, "accept-language": "ko-KR,ko;q=0.9" }, redirect: "follow" });
  const html = res.ok ? await res.text() : "";
  return { status: res.status, html };
}

// 스토어 페이지에서 정보와 규정 경고를 뽑는다
async function storeInfo(url) {
  // 테스트 참여 페이지는 로그인해야 보이므로, 같은 패키지의 게임 페이지에서 정보를 읽는다
  const testing = /^https:\/\/play\.google\.com\/apps\/testing\/([\w.]+)$/.exec(url);
  if (testing) url = `https://play.google.com/store/apps/details?id=${testing[1]}`;
  const { status, html } = await fetchPage(url);
  const info = { status, alive: status >= 200 && status < 300, warnings: [], testing: !!testing };
  if (!info.alive) {
    if (testing) {
      info.warnings.push(`구글 플레이에 공개된 게임 페이지가 없는 비공개 테스트입니다 (응답 ${status}). 게임인지 · 개발사 규모를 직접 확인하고, --title --developer --icon 으로 정보를 써 주세요.`);
    } else {
      info.warnings.push(`링크가 열리지 않습니다 (응답 ${status}). 스토어에서 내려갔거나 비공개일 수 있습니다.`);
    }
    return info;
  }
  info.title = meta(html, "og:title");
  info.description = meta(html, "og:description") || meta(html, "description");
  info.image = meta(html, "og:image");

  const host = new URL(url).hostname;
  if (host === "play.google.com") {
    const app = ldJson(html).find((j) => j["@type"] === "SoftwareApplication");
    if (app) {
      info.title = app.name || info.title;
      info.description = app.description || info.description;
      info.image = app.image || info.image;
      info.developer = app.author?.name || "";
      info.category = app.applicationCategory || "";
      info.rating = app.contentRating || "";
      info.genre = PLAY_GENRES[info.category] || "";
      if (!String(info.category).startsWith("GAME")) info.warnings.push(`게임이 아닙니다 (구글 플레이 분류: ${info.category || "알 수 없음"}).`);
      if (info.category === "GAME_CASINO") info.warnings.push("카지노 분류입니다. 사행성 · 도박 규정을 확인해야 합니다.");
      if (/청소년\s*이용\s*불가|18세|성인/.test(info.rating)) info.warnings.push(`이용 등급이 '${info.rating}' 입니다. 성인 게임은 받지 않습니다.`);
      const big = bigPublisher(info.developer);
      if (big) info.warnings.push(`개발사 '${info.developer}' 가 대형 게임사 · 퍼블리셔로 보입니다 ('${big}'). 개인 · 인디 · 소규모 개발사만 받습니다.`);
    }
    // 사전 등록 페이지에는 가격(offers) 정보가 없고 '사전 등록' 버튼이 있다 (추정이라 --stage 로 바꿀 수 있음)
    info.prereg = !/"offers"\s*:/.test(html) && /사전\s*등록|pre-?regist/i.test(html);
    if (info.image) info.image = info.image.replace(/=[^=/]*$/, "") + "=s256";
    info.title = (info.title || "").replace(/\s*-\s*Google Play[^-]*$/i, "");
  } else if (host === "apps.apple.com") {
    info.title = (info.title || "").replace(/\s+(?:on the App Store|-?\s*App Store)$/i, "").replace(/^App Store에서 제공하는\s*/, "");
  }
  info.title = (info.title || "").trim();
  if (!info.title) info.warnings.push("스토어 페이지에서 게임 이름을 찾지 못했습니다.");
  const text = `${info.title} ${info.description}`;
  if (/카지노|바카라|슬롯머신|토토|도박|베팅|홀덤|성인|19금|야한/i.test(text)) {
    info.warnings.push("이름이나 설명에 사행성 · 성인 관련 단어가 있습니다. 직접 확인이 필요합니다.");
  }
  return info;
}

function shortText(s, n) {
  s = String(s || "").replace(/\s+/g, " ").trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("! "));
  return (stop > n * 0.5 ? cut.slice(0, stop + 1) : cut.slice(0, n - 1) + "…").trim();
}

// 구글 플레이 링크에서 패키지 이름 (게임 페이지 · 테스트 참여 페이지 둘 다)
function pkgOf(link) {
  try {
    const u = new URL(link);
    if (u.hostname !== "play.google.com") return "";
    const t = /^\/apps\/(?:internaltest\/)?testing\/([\w.]+)/.exec(u.pathname);
    return t ? t[1] : u.searchParams.get("id") || "";
  } catch { return ""; }
}

function makeId(link, title, games) {
  let base = "";
  try {
    const u = new URL(link);
    const pkg = pkgOf(link);
    if (pkg) base = pkg.split(".").pop();
  } catch { /* 무시 */ }
  if (!base) base = String(title).normalize("NFKD").replace(/[^\w]+/g, "-");
  base = base.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "game";
  let id = base, n = 2;
  while (games.some((g) => g.id === id)) id = `${base}-${n++}`;
  return id;
}

async function saveIcon(id, { file, url }) {
  await mkdir(ICON_DIR, { recursive: true });
  if (file && /^https:\/\//.test(file)) { url = file; file = null; } // --icon 에 그림 주소를 줘도 됨
  if (file) {
    const ext = extname(file).toLowerCase() || ".png";
    if (![".png", ".jpg", ".jpeg", ".webp"].includes(ext)) die("아이콘은 png · jpg · webp 파일만 됩니다.");
    if (!existsSync(file)) die(`아이콘 파일이 없습니다: ${file}`);
    const abs = resolve(file);
    if (abs.startsWith(join(ROOT, "img") + (process.platform === "win32" ? "\\" : "/"))) {
      return abs.slice(ROOT.length + 1).replace(/\\/g, "/"); // 홈페이지 안에 이미 있는 그림은 그대로 씀
    }
    const dest = join(ICON_DIR, id + ext);
    await copyFile(file, dest);
    return `img/games/${id}${ext}`;
  }
  const res = await fetch(url, { headers: { "user-agent": UA } });
  if (!res.ok) die(`아이콘을 내려받지 못했습니다 (응답 ${res.status}).`);
  const type = res.headers.get("content-type") || "";
  const ext = type.includes("webp") ? ".webp" : type.includes("jpeg") ? ".jpg" : type.includes("png") ? ".png" : "";
  if (!ext) die(`아이콘 형식이 이미지가 아닙니다 (${type}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 1024 * 1024) die("아이콘 파일이 1MB 보다 큽니다.");
  await writeFile(join(ICON_DIR, id + ext), buf);
  return `img/games/${id}${ext}`;
}

// ───────── index.html 만들기 ─────────

function reportUrl(forms, game) {
  if (!forms.report) return "";
  if (!forms.reportEntry) return forms.report;
  const u = new URL(forms.report);
  u.searchParams.set("usp", "pp_url");
  u.searchParams.set(`entry.${forms.reportEntry}`, `${game.title} (${game.id})`);
  return u.toString();
}

function card(g, forms) {
  const sub = [g.developer, g.genre].filter(Boolean).map(esc).join(" · ");
  const rel = g.official ? "noopener" : "noopener nofollow ugc";
  const soon = g.stage === "soon";
  const closed = g.stage === "closed"; // 카드는 구글 플레이로, 아래 '테스트 신청하기' 버튼만 신청 창
  const report = soon || closed ? "" : reportUrl(forms, g);
  const stage = STAGES[g.stage] || STAGES.released;
  const stageKey = STAGES[g.stage] ? g.stage : "released";
  return `      <li class="game${g.official ? " official" : ""}" data-genre="${esc(g.genre)}" data-stage="${stageKey}" data-search="${esc(`${g.title} ${g.developer} ${g.genre} ${stage.label} ${g.summary}`.toLowerCase())}">
        ${soon ? `<button type="button" class="main">` : `<a class="main" href="${esc(g.link)}" target="_blank" rel="${rel}">`}
          <img src="${esc(g.icon)}" alt="" data-name="${esc(g.title)}" width="72" height="72" loading="lazy">
          <span class="txt">
            <strong>${stage.label ? `<em class="stage ${stageKey}">${stage.label}</em> ` : ""}${esc(g.title)}</strong>
            ${sub ? `<small>${sub}</small>` : ""}
            ${g.summary ? `<span class="sum">${esc(g.summary)}</span>` : ""}
            ${closed ? "" : `<span class="store">${esc(stage.button(g.platform))}</span>`}
          </span>
        ${soon ? "</button>" : "</a>"}${closed ? `
        <button type="button" class="apply" data-game="${esc(g.title)}" data-link="${esc(g.link)}">${esc(stage.button(g.platform))}</button>` : ""}${report ? `
        <a class="report" href="${esc(report)}" target="_blank" rel="noopener" title="규정에 맞지 않는 게임 신고" aria-label="${esc(g.title)} 신고">신고</a>` : ""}
      </li>`;
}

// 비공개 테스트 신청 창. 입력한 구글 이메일 · 게임 이름은 테스트 신청 설문(응답 시트)으로 보낸다
function testerDialog(forms) {
  const t = forms.tester || {};
  const ready = t.action && t.gameEntry && t.emailEntry;
  return `
    <dialog class="tester" aria-labelledby="tester-title"${ready ? ` data-action="${esc(t.action)}" data-game-entry="${esc(t.gameEntry)}" data-email-entry="${esc(t.emailEntry)}"` : ""}>
      <form method="dialog" class="ask">
        <h2 id="tester-title"><span class="g"></span> 테스트 신청</h2>
        <p>비공개 테스트 중인 게임입니다. 게임을 받을 <b>구글 계정 이메일</b>(플레이 스토어에 로그인한 계정)을 적어 주세요. 테스터로 등록되면 받을 수 있어요.</p>
        <input type="email" name="email" required maxlength="100" autocomplete="email" placeholder="example@gmail.com" aria-label="구글 계정 이메일">
        <label class="agree"><input type="checkbox" name="agree" required> 테스터 등록을 위해 이메일을 모으는 것에 동의합니다</label>
        <p class="fine">모으는 것: 구글 계정 이메일 · 신청한 게임 / 쓰는 곳: 구글 플레이 비공개 테스터 등록 / 보관: 테스트가 끝나면 지웁니다. 동의하지 않으면 신청할 수 없습니다. <a href="privacy.html" target="_blank" rel="noopener">개인정보 처리방침</a></p>
        <p class="err" role="alert" hidden></p>
        <div class="row"><button type="submit" class="btn" value="send">신청하기</button><button type="button" class="btn ghost" data-close>닫기</button></div>
      </form>
      <div class="done" hidden>
        <h2>신청했어요!</h2>
        <p>테스터 등록에는 시간이 조금 걸립니다. 등록되면 아래 버튼에서 받을 수 있어요.</p>
        <div class="row"><a class="btn" target="_blank" rel="noopener">구글 플레이에서 보기</a><button type="button" class="btn ghost" data-close>닫기</button></div>
      </div>
    </dialog>
`;
}

async function build() {
  const data = await load();
  const forms = data.forms || {};
  const official = data.games.filter((g) => g.official);
  const others = data.games.filter((g) => !g.official);
  const genres = [...new Set(data.games.map((g) => g.genre).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko"));
  const stages = ["closed", "soon", "prereg", "beta"].filter((s) => data.games.some((g) => g.stage === s));
  const chip = (filter, label) => `
        <button type="button" class="chip" aria-pressed="false" data-filter="${esc(filter)}">${esc(label)}</button>`;

  const submitBtn = forms.submit
    ? `<a class="btn" href="${esc(forms.submit)}" target="_blank" rel="noopener">내 게임 홍보 신청하기</a>`
    : `<span class="btn off" aria-disabled="true">홍보 신청 준비 중</span>`;

  const block = `<!-- GAMES:START (이 사이는 _tools/games.mjs build 가 만든다. 직접 고치지 말 것) -->
    <div class="tools">
      <input class="search" type="search" placeholder="게임 이름 · 장르 찾기" aria-label="게임 찾기">
      <div class="chips" role="group" aria-label="게임 고르기">
        <button type="button" class="chip" aria-pressed="true" data-filter="">전체</button>${stages.map((s) => chip(`stage:${s}`, STAGES[s].label)).join("")}${genres.map((g) => chip(`genre:${g}`, g)).join("")}
      </div>
    </div>

    <section class="group" aria-labelledby="h-official">
      <h2 id="h-official">이노버스게임즈 게임</h2>
      <ul class="games">
${official.map((g) => card(g, forms)).join("\n")}
      </ul>
    </section>

    <section class="group" aria-labelledby="h-others">
      <h2 id="h-others">함께하는 게임 <small>개인 · 인디 개발자들의 게임</small></h2>
      ${others.length ? `<ul class="games">
${others.map((g) => card(g, forms)).join("\n")}
      </ul>` : `<p class="empty">아직 신청된 게임이 없습니다. 첫 번째로 게임을 알려 주세요!</p>`}
    </section>

    <p class="none" hidden>찾는 게임이 없습니다.</p>
${data.games.some((g) => g.stage === "closed") ? testerDialog(forms) : ""}
    <section class="promo">
      <h2>내 게임도 알리고 싶다면</h2>
      <p>게임은 만들었지만 광고할 비용이 없어 알리기 어려운 개발자를 위해 만든 자리입니다. 이노버스게임즈도 같은 고민에서 시작했어요.</p>
      <p>구글 플레이에 게임을 올린 개인 · 인디 · 소규모 개발자라면 무료로 홍보할 수 있습니다. 출시한 게임은 물론 사전 등록 · 베타 테스터 모집도 알릴 수 있어요. 아래 신청 버튼을 눌러 설문 항목에 맞게 적어 보내 주시면, <a href="rules.html">운영 규정</a>에 맞는지 검토한 뒤 올라갑니다.</p>
      <div class="row">${submitBtn}<a class="btn ghost" href="rules.html">운영 규정 보기</a></div>
    </section>
    <!-- GAMES:END -->`;

  const html = await readFile(INDEX, "utf8");
  const re = /<!-- GAMES:START[\s\S]*?<!-- GAMES:END -->/;
  if (!re.test(html)) die("index.html 에 GAMES:START / GAMES:END 표시가 없습니다.");
  await writeFile(INDEX, html.replace(re, block), "utf8");
  console.log(`index.html 을 다시 만들었습니다 (이노버스 ${official.length}개 · 함께하는 게임 ${others.length}개).`);
}

// ───────── 명령 ─────────

function printInfo(info) {
  console.log(`  응답: ${info.status}`);
  if (info.title) console.log(`  이름: ${info.title}`);
  if (info.developer) console.log(`  개발사: ${info.developer}`);
  if (info.genre || info.category) console.log(`  장르: ${info.genre || "-"} (${info.category || "-"})`);
  if (info.rating) console.log(`  등급: ${info.rating}`);
  if (info.description) console.log(`  설명: ${shortText(info.description, 120)}`);
  if (info.image) console.log(`  아이콘: ${info.image}`);
  console.log(`  게임 상태 (추정): ${info.testing ? "베타 테스트" : info.prereg ? "사전 등록" : "출시"}`);
  for (const w of info.warnings) console.log(`  ⚠ ${w}`);
  if (!info.warnings.length) console.log("  규정 경고 없음");
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, opt } = parseArgs(rest);

  switch (cmd) {
    case "list": {
      const data = await load();
      for (const g of data.games) {
        console.log(`${g.official ? "★" : " "} ${g.id.padEnd(18)} ${g.title} | ${g.developer} | ${g.genre} | ${(STAGES[g.stage] || STAGES.released).label || "출시"} | ${g.link}`);
      }
      console.log(`모두 ${data.games.length}개`);
      break;
    }

    case "info": {
      const link = checkLink(pos[0] || "", !!opt.official);
      if (!link.ok) die(link.error);
      console.log(link.url);
      printInfo(await storeInfo(link.url));
      break;
    }

    case "add": {
      const data = await load();
      const official = !!opt.official;
      const link = checkLink(pos[0] || "", official);
      if (!link.ok) die(link.error);
      const pkg = pkgOf(link.url);
      const dup = data.games.find((g) => g.link === link.url || (pkg && pkgOf(g.link) === pkg));
      if (dup) die(`이미 있는 게임입니다: ${dup.title} (${dup.id})`);

      const info = await storeInfo(link.url);
      printInfo(info);
      if (info.warnings.length && !opt.force) die("규정 경고가 있어 추가하지 않았습니다. 확인 후에도 올릴 거라면 --force 를 붙이세요.");

      const title = (opt.title || info.title || "").trim();
      if (!title) die("게임 이름을 알 수 없습니다. --title 로 써 주세요.");
      const id = makeId(link.url, title, data.games);
      if (opt.stage && !STAGES[opt.stage]) die("--stage 는 released(출시) · prereg(사전 등록) · beta(베타 테스트) · soon(출시 예정) · closed(비공개 테스트) 중 하나입니다.");
      const stage = opt.stage || (info.testing ? "beta" : info.prereg ? "prereg" : "released");
      if (!opt.icon && !info.image) die("스토어에서 아이콘을 찾지 못했습니다. --icon 으로 파일을 주세요.");
      const icon = await saveIcon(id, { file: opt.icon, url: info.image });

      const game = {
        id,
        title: shortText(title, 40),
        developer: shortText(opt.developer || info.developer || "", 40),
        genre: shortText(opt.genre || info.genre || "", 20),
        summary: shortText(opt.summary || info.description || "", 60),
        link: link.url,
        platform: link.platform,
        icon,
        official,
        stage,
        added: today(),
      };
      data.games.push(game);
      await save(data);
      await log("추가", game, [opt.note, info.warnings.length ? "경고 확인 후 추가: " + info.warnings.join(" / ") : ""].filter(Boolean).join(" · "));
      console.log(`추가했습니다: ${game.title} (${game.id})`);
      await build();
      break;
    }

    case "edit": {
      const data = await load();
      const g = data.games.find((x) => x.id === pos[0]);
      if (!g) die(`게임을 찾을 수 없습니다: ${pos[0]}`);
      const changes = [];
      for (const [k, n] of [["title", 40], ["developer", 40], ["genre", 20], ["summary", 60]]) {
        if (typeof opt[k] === "string") { g[k] = shortText(opt[k], n); changes.push(k); }
      }
      if (typeof opt.official === "string") { g.official = opt.official === "true"; changes.push("official"); }
      if (typeof opt.stage === "string") {
        if (!STAGES[opt.stage]) die("--stage 는 released(출시) · prereg(사전 등록) · beta(베타 테스트) · soon(출시 예정) · closed(비공개 테스트) 중 하나입니다.");
        g.stage = opt.stage; changes.push("stage");
      }
      if (typeof opt.link === "string") {
        const link = checkLink(opt.link, g.official);
        if (!link.ok) die(link.error);
        g.link = link.url; g.platform = link.platform; changes.push("link");
      }
      if (typeof opt.icon === "string") { g.icon = await saveIcon(g.id, { file: opt.icon }); changes.push("icon"); }
      if (!changes.length) die("바꿀 내용이 없습니다.");
      await save(data);
      await log("수정", g, changes.join(", ") + (opt.note ? " · " + opt.note : ""));
      console.log(`고쳤습니다: ${g.title} (${changes.join(", ")})`);
      await build();
      break;
    }

    case "remove": {
      const data = await load();
      const i = data.games.findIndex((x) => x.id === pos[0]);
      if (i < 0) die(`게임을 찾을 수 없습니다: ${pos[0]}`);
      if (typeof opt.reason !== "string" || !opt.reason.trim()) die('삭제 이유가 필요합니다: --reason "이유"');
      const [g] = data.games.splice(i, 1);
      if (g.icon.startsWith("img/games/")) {
        const p = join(ROOT, g.icon);
        if (existsSync(p)) await unlink(p);
      }
      await save(data);
      await log("삭제", g, opt.reason);
      console.log(`삭제했습니다: ${g.title} (${g.id})`);
      await build();
      break;
    }

    case "check": {
      const data = await load();
      let bad = 0;
      for (const g of data.games) {
        if (g.stage === "soon") { console.log(`- ${g.title} (${g.id}) — 출시 예정 (검사할 링크 없음)`); continue; }
        if (g.stage === "closed") { console.log(`- ${g.title} (${g.id}) — 비공개 테스트 (테스터만 열리는 링크라 검사하지 않음)`); continue; }
        const info = await storeInfo(g.link);
        const ws = [...info.warnings];
        if (!g.official && g.platform !== "구글 플레이") ws.push("구글 플레이 게임이 아닙니다 (운영 규정: 구글 플레이 게임만).");
        const core = (s) => String(s).split(/[:：]|\s-\s/)[0].replace(/\s+/g, "").toLowerCase();
        if (info.alive && info.title && g.platform !== "웹" && core(info.title) !== core(g.title)) {
          ws.push(`스토어의 게임 이름이 바뀌었습니다: '${g.title}' → '${info.title}'`);
        }
        if (g.stage === "prereg" && info.alive && !info.prereg) ws.push(`정식 출시된 것 같습니다 → edit ${g.id} --stage released`);
        if ((g.stage || "released") === "released" && info.prereg) ws.push(`사전 등록 페이지로 보입니다 → edit ${g.id} --stage prereg`);
        if (ws.length) bad++;
        console.log(`${ws.length ? "⚠" : "✓"} ${g.title} (${g.id}) — 응답 ${info.status}`);
        for (const w of ws) console.log(`    ${w}`);
      }
      console.log(`\n검사 끝: ${data.games.length}개 중 확인 필요 ${bad}개`);
      break;
    }

    case "set-form": {
      const data = await load();
      data.forms ||= {};
      const [which, value] = pos;
      if (which === "submit" || which === "report") {
        if (value && !/^https:\/\/(docs\.google\.com\/forms|forms\.gle)\//.test(value)) die("구글 설문지 링크만 넣을 수 있습니다.");
        data.forms[which] = value || "";
      } else if (which === "report-entry") {
        if (value && !/^\d+$/.test(value)) die("entry 번호는 숫자만 씁니다.");
        data.forms.reportEntry = value || "";
      } else if (which === "tester") {
        const [, url, gameEntry, emailEntry] = pos;
        if (!url) { delete data.forms.tester; }
        else {
          const m = /^https:\/\/docs\.google\.com\/forms\/d\/e\/([\w-]+)\//.exec(url);
          if (!m) die("테스트 신청 설문의 공개 링크(https://docs.google.com/forms/d/e/.../viewform)를 넣어 주세요.");
          if (!/^\d+$/.test(gameEntry || "") || !/^\d+$/.test(emailEntry || "")) die("set-form tester <설문 링크> <게임 entry 번호> <이메일 entry 번호>");
          data.forms.tester = { action: `https://docs.google.com/forms/d/e/${m[1]}/formResponse`, gameEntry, emailEntry };
        }
      } else die("set-form submit|report|report-entry|tester <값>");
      await save(data);
      console.log(`설문 설정을 바꿨습니다: ${which} = ${value || "(비움)"}`);
      await build();
      break;
    }

    case "build":
      await build();
      break;

    default:
      console.log(await readFile(fileURLToPath(import.meta.url), "utf8").then((s) => s.split("\n").slice(1, 19).join("\n")));
  }
}

main().catch((e) => die(e.message));
