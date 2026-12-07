"use strict";
const $ = (id) => document.getElementById(id);
let tabId = null;
let viewerFrame = null; // 뷰어가 들어 있는 프레임 id

function show(id, on) { $(id).classList.toggle("hidden", !on); }
function setMsg(text, isErr) { $("msg").textContent = text; $("msg").className = "msg" + (isErr ? " err" : ""); }

// 모든 프레임에서 실행: 뷰어인지, 뷰어 iframe 을 품고 있는지
function probe() {
  const embedded = [];
  for (const f of document.querySelectorAll("iframe")) {
    const s = f.src || "";
    if (f.id === "docFrame" || f.name === "docFrame" || s.includes("ubdoc")) embedded.push(s);
  }
  return { url: location.href, isViewer: !!document.getElementById("thumb0"), embedded };
}

function viewerInfo() {
  const r = window.__lmsPdfRunner;
  return r ? { ...r.info(), state: { ...r.state } } : null;
}

async function findViewer() {
  viewerFrame = null;
  ["doc", "go", "stop", "allow"].forEach((id) => show(id, false));
  setMsg("강의자료 뷰어를 찾는 중…");

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab && tab.id;
  if (!tab || !/^https?:/.test(tab.url || "")) {
    setMsg("LMS 강의자료 뷰어 탭에서 눌러주세요.");
    return;
  }

  let results = [];
  try {
    results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: probe });
  } catch (e) {
    setMsg("이 페이지에는 접근할 수 없어요. (" + e.message + ")", true);
    return;
  }

  const hit = results.find((r) => r.result && r.result.isViewer);
  if (hit) {
    viewerFrame = hit.frameId;
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [viewerFrame] }, files: ["pdf.js", "content.js"] });
    const [{ result: info }] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [viewerFrame] }, func: viewerInfo });
    renderDoc(info);
    return;
  }

  // 뷰어 iframe 이 다른 주소(문서 서버)에 있어서 못 들어간 경우 → 권한 요청
  const embedded = results.flatMap((r) => (r.result && r.result.embedded) || []).filter((s) => /^https?:/.test(s));
  if (embedded.length) {
    const origin = new URL(embedded[0]).origin + "/*";
    const has = await chrome.permissions.contains({ origins: [origin] });
    if (!has) {
      setMsg(`뷰어가 ${new URL(embedded[0]).host} 에 있어요. 한 번만 접근을 허용해 주세요.`);
      show("allow", true);
      $("allow").onclick = async () => {
        const ok = await chrome.permissions.request({ origins: [origin] });
        if (ok) findViewer(); else setMsg("허용하지 않으면 이 자료는 받을 수 없어요.", true);
      };
      return;
    }
    setMsg("뷰어가 아직 로딩 중인 것 같아요. 페이지가 다 뜬 뒤 [다시 찾기]를 눌러주세요.");
    return;
  }

  if ((tab.url || "").includes("ubdoc")) setMsg("뷰어가 아직 로딩 중이에요. 잠시 후 [다시 찾기]를 눌러주세요.");
  else setMsg("이 탭에서 강의자료 뷰어를 못 찾았어요. LMS에서 강의자료를 연 뒤 다시 눌러주세요.");
}

function renderDoc(info) {
  if (!info) return;
  show("doc", true);
  $("docTitle").textContent = info.title;
  $("docPages").textContent = info.total ? `${info.total}페이지` : "페이지 수 확인 중";
  renderState(info.state);
}

function renderState(s) {
  if (!s) return;
  const running = s.running;
  show("go", !running);
  show("stop", running);
  const started = running || s.done > 0 || s.error;
  show("progWrap", !!started);
  if (started) {
    const pct = s.total ? (s.done / s.total) * 100 : running ? 50 : 100;
    $("bar").style.width = pct + "%";
    $("progText").textContent = s.message || "";
  }
  if (s.error) setMsg(s.error, true);
  else if (running) setMsg("받는 동안 팝업을 닫아도 돼요. 화면 오른쪽 위에 진행 상황이 보여요.");
  else if (s.done > 0) setMsg("다운로드 폴더를 확인하세요. 다시 받으려면 버튼을 누르세요.");
  else setMsg("버튼을 누르면 페이지를 차례로 넘기며 모아서 PDF로 저장해요.");
}

$("go").onclick = async () => {
  if (viewerFrame == null) return;
  $("go").disabled = true;
  await chrome.scripting.executeScript({
    target: { tabId, frameIds: [viewerFrame] },
    func: () => { window.__lmsPdfRunner.start(); },
  });
  $("go").disabled = false;
};

$("stop").onclick = () => {
  if (viewerFrame == null) return;
  chrome.tabs.sendMessage(tabId, { type: "lms-stop" }, { frameId: viewerFrame }).catch(() => {});
};

$("retry").onclick = findViewer;

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === "lms-progress" && sender.tab && sender.tab.id === tabId) renderState(msg.state);
});

findViewer();
