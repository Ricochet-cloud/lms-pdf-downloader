// 툴바가 없는 팝업 창(LMS 뷰어)에서도 쓸 수 있게: 단축키 · 우클릭 메뉴로 바로 시작
"use strict";

const MENU_ID = "lms-pdf-start";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: "이 강의자료 PDF로 받기",
    contexts: ["page", "frame", "image"],
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID && tab) startInTab(tab.id, info.frameUrl || info.pageUrl);
});

chrome.commands.onCommand.addListener(async (cmd, tab) => {
  if (cmd !== "start-download") return;
  if (!tab) [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab) startInTab(tab.id, tab.url);
});

function probe() {
  const embedded = [];
  for (const f of document.querySelectorAll("iframe")) {
    const s = f.src || "";
    if (f.id === "docFrame" || f.name === "docFrame" || s.includes("ubdoc")) embedded.push(s);
  }
  return { isViewer: !!document.getElementById("thumb0"), embedded };
}

// 맨 위 프레임에 짧은 안내 띄우기 (뷰어를 못 찾았을 때)
function toast(text) {
  const id = "__lms_pdf_toast";
  document.getElementById(id)?.remove();
  const d = document.createElement("div");
  d.id = id;
  d.textContent = text;
  d.style.cssText = "position:fixed;top:12px;right:12px;z-index:2147483647;max-width:300px;" +
    "background:#1f2328;color:#fff;padding:10px 14px;border-radius:10px;" +
    "font:13px/1.5 'Malgun Gothic',sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25)";
  document.documentElement.appendChild(d);
  setTimeout(() => d.remove(), 6000);
}

async function say(tabId, text) {
  try { await chrome.scripting.executeScript({ target: { tabId }, func: toast, args: [text] }); } catch (_) {}
}

async function startInTab(tabId) {
  let results;
  try {
    results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: probe });
  } catch (e) {
    return; // chrome:// 같은 페이지
  }

  const hit = results.find((r) => r.result && r.result.isViewer);
  if (hit) {
    const target = { tabId, frameIds: [hit.frameId] };
    await chrome.scripting.executeScript({ target, files: ["pdf.js", "content.js"] });
    await chrome.scripting.executeScript({ target, func: () => window.__lmsPdfRunner.start() });
    return;
  }

  const embedded = results.flatMap((r) => (r.result && r.result.embedded) || []).filter((s) => /^https?:/.test(s));
  if (embedded.length) {
    const origin = new URL(embedded[0]).origin + "/*";
    if (!(await chrome.permissions.contains({ origins: [origin] }))) {
      let ok = false;
      try { ok = await chrome.permissions.request({ origins: [origin] }); } catch (_) {}
      if (ok) return startInTab(tabId);
      await say(tabId, `뷰어가 ${new URL(embedded[0]).host}에 있어요. 접근을 허용해야 받을 수 있어요.`);
      return;
    }
  }
  await say(tabId, "강의자료 뷰어를 못 찾았어요. 페이지가 다 뜬 뒤 다시 해보세요.");
}
