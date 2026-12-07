// 강의자료 뷰어 프레임 안에서 실행: 썸네일을 차례로 눌러 페이지 이미지를 모으고 PDF로 저장
(function () {
  "use strict";
  if (window.__lmsPdfRunner) return; // 두 번 주입 방지

  const lib = window.__lmsPdfLib;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const state = { running: false, done: 0, total: 0, title: "", message: "", error: "", stop: false };

  function send(extra) {
    Object.assign(state, extra || {});
    try {
      chrome.runtime.sendMessage({ type: "lms-progress", state: { ...state } }).catch(() => {});
    } catch (_) { /* 팝업이 닫혀 있으면 무시 */ }
    overlay.render();
  }

  // ───── 문서 정보
  function countPages() {
    return Array.from(document.querySelectorAll('[id^="thumb"]'))
      .filter((e) => /^thumb\d+$/.test(e.id)).length;
  }

  function getTitle() {
    const pick = (doc) => {
      for (const sel of [".fnm", ".file-name"]) {
        const el = doc.querySelector(sel);
        const t = el && el.textContent.trim();
        if (t) return t;
      }
      return "";
    };
    let t = pick(document);
    if (!t) { try { t = pick(window.top.document); } catch (_) { /* 다른 출처면 접근 불가 */ } }
    if (!t) t = document.title || "강의자료";
    t = t.replace(/\.(pdf|pptx?|docx?|hwp)$/i, "");
    return t.replace(/[\\/:*?"<>|\r\n\t]/g, "_").trim().replace(/\.+$/, "").slice(0, 120) || "강의자료";
  }

  // ───── 페이지 이미지
  async function pageSrc(i, timeout) {
    const thumb = document.getElementById("thumb" + i);
    if (!thumb) return null;
    thumb.scrollIntoView({ block: "center" });
    thumb.click();
    const end = Date.now() + (timeout || 15000);
    while (Date.now() < end) {
      const el = document.getElementById("page" + i);
      const src = el && (el.currentSrc || el.src || el.getAttribute("src"));
      if (src && !src.startsWith("data:image/gif") && !src.includes("blank")) return src;
      await sleep(300);
    }
    throw new Error(`${i + 1}페이지 로딩 시간 초과`);
  }

  async function fetchBlob(src, tries) {
    let last;
    for (let t = 0; t < (tries || 3); t++) {
      try {
        const r = await fetch(src, { credentials: "include" });
        if (!r.ok) throw new Error("HTTP " + r.status);
        return await r.blob();
      } catch (e) {
        last = e;
        await sleep(1000 * (t + 1));
      }
    }
    throw new Error("이미지 받기 실패: " + (last && last.message));
  }

  async function deflate(bytes) {
    const cs = new CompressionStream("deflate"); // zlib 형식 = PDF FlateDecode
    const out = new Blob([bytes]).stream().pipeThrough(cs);
    return new Uint8Array(await new Response(out).arrayBuffer());
  }

  // 받은 이미지를 PDF 페이지용 데이터로 변환
  async function toPage(blob) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const info = lib.jpegInfo(buf);
    if (info && (info.comps === 3 || info.comps === 1)) {
      return { w: info.w, h: info.h, data: buf, filter: "DCTDecode",
               cs: info.comps === 1 ? "DeviceGray" : "DeviceRGB" };
    }
    // PNG·WebP·CMYK JPEG 등 → 흰 배경에 그려서 RGB 무손실로
    const bmp = await createImageBitmap(blob);
    const w = bmp.width, h = bmp.height;
    const cv = new OffscreenCanvas(w, h);
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0);
    bmp.close && bmp.close();
    const px = ctx.getImageData(0, 0, w, h).data;
    const rgb = new Uint8Array(w * h * 3);
    for (let s = 0, d = 0; s < px.length; s += 4, d += 3) {
      rgb[d] = px[s]; rgb[d + 1] = px[s + 1]; rgb[d + 2] = px[s + 2];
    }
    return { w, h, data: await deflate(rgb), filter: "FlateDecode", cs: "DeviceRGB" };
  }

  function saveFile(parts, name) {
    const url = URL.createObjectURL(new Blob(parts, { type: "application/pdf" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function start() {
    if (state.running) return;
    const total = countPages();
    const title = getTitle();
    Object.assign(state, { running: true, stop: false, done: 0, total, title, error: "",
                           message: "받는 중…" });
    overlay.show();
    send();
    const pages = [];
    try {
      for (let i = 0; !state.stop; i++) {
        let src;
        try {
          src = await pageSrc(i);
        } catch (e) {
          send({ message: `${e.message} — 여기까지 저장할게요.` });
          break;
        }
        if (src == null) break;
        pages.push(await toPage(await fetchBlob(src)));
        send({ done: pages.length, message: `${pages.length}${total ? "/" + total : ""}페이지` });
      }
      if (!pages.length) throw new Error("받은 페이지가 없어요. 뷰어가 다 뜬 뒤 다시 해보세요.");
      send({ message: "PDF 만드는 중…" });
      saveFile(lib.buildPdf(pages, { title }), title + ".pdf");
      const partial = total && pages.length < total;
      send({ running: false, message: (state.stop ? "중지 — " : "") +
             `${pages.length}페이지 저장 완료` + (partial ? ` (전체 ${total}페이지 중 일부)` : "") });
    } catch (e) {
      send({ running: false, error: e.message || String(e), message: "실패" });
    }
  }

  function stop() {
    if (!state.running) return;
    state.stop = true;
    send({ message: "현재 페이지까지 받고 멈출게요…" });
  }

  // ───── 화면 오른쪽 위 진행 상황 표시 (팝업을 닫아도 보이게)
  const overlay = (() => {
    let host, box;
    function show() {
      if (host) { host.style.display = ""; return; }
      host = document.createElement("div");
      host.style.cssText = "position:fixed;top:12px;right:12px;z-index:2147483647;";
      const sh = host.attachShadow({ mode: "open" });
      sh.innerHTML = `
        <style>
          .b{font:13px/1.45 "Malgun Gothic","Apple SD Gothic Neo",sans-serif;width:260px;background:#fff;
             color:#1f2328;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.18);padding:12px 14px;
             border:1px solid #e5e7eb}
          .t{font-weight:700;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
          .m{color:#555;margin:6px 0} .e{color:#c62828}
          .bar{height:6px;background:#eef1f5;border-radius:99px;overflow:hidden}
          .bar i{display:block;height:100%;width:0;background:#2b6cdf;transition:width .2s}
          .r{display:flex;gap:6px;justify-content:flex-end;margin-top:8px}
          button{font:inherit;border:1px solid #d0d7de;background:#f6f8fa;border-radius:8px;
                 padding:3px 10px;cursor:pointer}
        </style>
        <div class="b"><div class="t"></div><div class="bar"><i></i></div>
          <div class="m"></div><div class="r">
            <button class="s">중지</button><button class="x">닫기</button></div></div>`;
      box = sh.querySelector(".b");
      sh.querySelector(".s").onclick = stop;
      sh.querySelector(".x").onclick = () => { host.style.display = "none"; };
      document.documentElement.appendChild(host);
    }
    function render() {
      if (!box) return;
      box.querySelector(".t").textContent = "📄 " + (state.title || "강의자료");
      const pct = state.total ? (state.done / state.total) * 100 : (state.running ? 50 : 100);
      box.querySelector(".bar i").style.width = pct + "%";
      const m = box.querySelector(".m");
      m.textContent = state.error || state.message;
      m.className = state.error ? "m e" : "m";
      box.querySelector(".s").style.display = state.running ? "" : "none";
    }
    return { show, render };
  })();

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg && msg.type === "lms-stop") { stop(); reply({ ok: true }); }
  });

  window.__lmsPdfRunner = { start, stop, state, info: () => ({ total: countPages(), title: getTitle() }) };
})();
