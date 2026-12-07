# -*- coding: utf-8 -*-
"""
LMS 강의자료 PDF 다운로더 (GUI)
코스모스(Coursemos) LMS 문서 뷰어(…/local/ubdoc/?id=…)의 페이지 이미지를 모아 PDF로 저장합니다.
원본 아이디어: Leekm0912/cosmosLMS_pdf_downloader

필요 패키지: pip install selenium img2pdf pillow
실행: 이 파일 더블클릭 (또는 pythonw lms_pdf_downloader.pyw)
"""
import base64
import io
import json
import os
import queue
import re
import subprocess
import sys
import threading
import time
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

try:
    import img2pdf
    from PIL import Image
    from selenium import webdriver
    from selenium.common.exceptions import NoSuchElementException, TimeoutException
    from selenium.webdriver.common.by import By
    from selenium.webdriver.support import expected_conditions as EC
    from selenium.webdriver.support.ui import WebDriverWait
except ImportError as _e:
    _r = tk.Tk(); _r.withdraw()
    messagebox.showerror(
        "패키지 필요",
        f"필요한 패키지가 없습니다: {_e.name}\n\nPowerShell에서 아래를 실행한 뒤 다시 열어주세요.\n\n"
        "pip install selenium img2pdf pillow")
    sys.exit(1)

APP_DIR = os.path.dirname(os.path.abspath(__file__))
SETTINGS = os.path.join(APP_DIR, "lms_downloader_settings.json")
DEFAULT_SAVE = os.path.join(os.path.expanduser("~"), "Downloads", "LMS강의자료")

FETCH_JS = """
const src = arguments[0], done = arguments[arguments.length - 1];
fetch(src, {credentials: 'include'})
  .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
  .then(b => { const fr = new FileReader(); fr.onload = () => done(fr.result); fr.readAsDataURL(b); })
  .catch(e => done('ERR:' + e));
"""


# ───────────────────────── 다운로드 로직 ─────────────────────────
def safe_name(name):
    name = re.sub(r'[\\/:*?"<>|\r\n\t]', "_", name).strip().rstrip(".")
    return name[:120] or "untitled"


def to_pdf_ready(raw):
    try:
        img2pdf.convert(raw)
        return raw
    except Exception:
        im = Image.open(io.BytesIO(raw)).convert("RGB")
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=95)
        return buf.getvalue()


def enter_doc_frame(driver):
    driver.switch_to.default_content()
    for by in (By.ID, By.NAME):
        try:
            WebDriverWait(driver, 10).until(EC.frame_to_be_available_and_switch_to_it((by, "docFrame")))
            return True
        except TimeoutException:
            pass
    return False


def get_title(driver, fallback):
    for sel in (".fnm", ".file-name"):
        try:
            t = driver.find_element(By.CSS_SELECTOR, sel).get_attribute("textContent").strip()
            if t:
                t = re.sub(r"\.(pdf|pptx?|docx?|hwp)$", "", t, flags=re.I)
                return safe_name(t)
        except NoSuchElementException:
            pass
    return safe_name(fallback)


def page_src(driver, i, timeout=15):
    try:
        thumb = driver.find_element(By.ID, f"thumb{i}")
    except NoSuchElementException:
        return None
    driver.execute_script("arguments[0].scrollIntoView({block:'center'});", thumb)
    try:
        thumb.click()
    except Exception:
        driver.execute_script("arguments[0].click();", thumb)
    end = time.time() + timeout
    while time.time() < end:
        try:
            el = driver.find_element(By.ID, f"page{i}")
            src = el.get_property("src") or el.get_attribute("src")
            if src and not src.startswith("data:image/gif") and "blank" not in src:
                return src
        except NoSuchElementException:
            pass
        time.sleep(0.3)
    raise TimeoutException(f"{i + 1}페이지 로딩 시간 초과")


def fetch_image(driver, src, tries=3):
    driver.set_script_timeout(60)
    last = None
    for t in range(tries):
        res = driver.execute_async_script(FETCH_JS, src)
        if res and not res.startswith("ERR:"):
            return base64.b64decode(res.split(",", 1)[1])
        last = res
        time.sleep(1 + t)  # 잠깐 쉬었다가 다시
    raise RuntimeError(f"이미지 받기 실패({tries}번 시도): {last}")


def count_pages(driver):
    ids = driver.execute_script(
        "return Array.from(document.querySelectorAll('[id^=\"thumb\"]')).map(e => e.id);")
    return sum(1 for i in ids if re.fullmatch(r"thumb\d+", i))


def unique_path(path):
    """같은 이름 파일이 있으면 '이름 (2).pdf'처럼 번호를 붙임"""
    if not os.path.exists(path):
        return path
    base, ext = os.path.splitext(path)
    k = 2
    while os.path.exists(f"{base} ({k}){ext}"):
        k += 1
    return f"{base} ({k}){ext}"


def normalize_urls(text):
    """줄 단위 주소 정리: 공백 제거, 중복 제거, http 붙이기"""
    out = []
    for line in text.splitlines():
        u = line.strip()
        if not u or u.startswith("#"):
            continue
        if not u.startswith("http"):
            u = "https://" + u
        if u not in out:
            out.append(u)
    return out


def download_one(driver, url, save_root, n, log, progress, stop_flag, keep_images):
    driver.switch_to.default_content()
    driver.get(url)
    time.sleep(2)
    enter_doc_frame(driver)
    try:
        WebDriverWait(driver, 20).until(EC.presence_of_element_located((By.ID, "thumb0")))
    except TimeoutException:
        log("  ✗ 문서 뷰어를 찾지 못했어요. 로그인 상태나 주소를 확인하세요.")
        return None
    title = get_title(driver, f"강의자료_{n}")
    total = count_pages(driver)
    log(f"  제목: {title}" + (f"  ({total}페이지)" if total else ""))

    out_dir = os.path.join(save_root, title) if keep_images else save_root
    os.makedirs(out_dir, exist_ok=True)

    pages, i = [], 0
    while not stop_flag.is_set():
        try:
            src = page_src(driver, i)
        except TimeoutException as e:
            log(f"  ! {e} — 여기까지 저장합니다.")
            break
        if src is None:
            break
        raw = to_pdf_ready(fetch_image(driver, src))
        if keep_images:
            ext = ".jpg" if raw[:3] == b"\xff\xd8\xff" else ".png"
            with open(os.path.join(out_dir, f"{i + 1:03d}{ext}"), "wb") as f:
                f.write(raw)
        pages.append(raw)
        i += 1
        progress(i, total)

    if not pages:
        log("  ✗ 받은 페이지가 없어요.")
        return None
    if total and len(pages) < total:
        log(f"  ! {total}페이지 중 {len(pages)}페이지만 받았어요. (부분 저장)")
    pdf_path = unique_path(os.path.join(out_dir, f"{title}.pdf"))
    with open(pdf_path, "wb") as f:
        f.write(img2pdf.convert(pages))
    log(f"  ✓ 완료: {len(pages)}페이지 → {pdf_path}")
    return pdf_path


# ───────────────────────── GUI ─────────────────────────
class App:
    def __init__(self, root):
        self.root = root
        self.driver = None
        self.busy = False
        self.stop_flag = threading.Event()
        self.q = queue.Queue()
        s = self.load_settings()

        root.title("LMS 강의자료 PDF 다운로더")
        root.geometry("720x640")
        root.minsize(600, 540)
        font = ("맑은 고딕", 10)
        root.option_add("*Font", font)
        st = ttk.Style()
        try:
            st.theme_use("vista")
        except tk.TclError:
            pass
        st.configure("H.TLabel", font=("맑은 고딕", 11, "bold"))
        st.configure("Big.TButton", font=("맑은 고딕", 10, "bold"), padding=6)

        pad = dict(padx=12, pady=(10, 4))

        # ① 로그인
        f1 = ttk.Frame(root); f1.pack(fill="x", **pad)
        ttk.Label(f1, text="① 브라우저 열고 LMS 로그인", style="H.TLabel").pack(anchor="w")
        r1 = ttk.Frame(f1); r1.pack(fill="x", pady=4)
        ttk.Label(r1, text="LMS 주소").pack(side="left")
        self.lms_url = tk.StringVar(value=s.get("lms_url", ""))
        ttk.Entry(r1, textvariable=self.lms_url).pack(side="left", fill="x", expand=True, padx=6)
        self.browser = tk.StringVar(value=s.get("browser", "Edge"))
        ttk.Combobox(r1, textvariable=self.browser, values=["Edge", "Chrome"], width=7,
                     state="readonly").pack(side="left")
        self.btn_open = ttk.Button(r1, text="브라우저 열기", style="Big.TButton", command=self.open_browser)
        self.btn_open.pack(side="left", padx=(6, 0))

        # ② 자료 목록
        f2 = ttk.Frame(root); f2.pack(fill="both", expand=True, **pad)
        h2 = ttk.Frame(f2); h2.pack(fill="x")
        ttk.Label(h2, text="② 받을 강의자료", style="H.TLabel").pack(side="left")
        ttk.Button(h2, text="목록 비우기", command=lambda: self.urls.delete("1.0", "end")).pack(side="right")
        self.btn_grab = ttk.Button(h2, text="＋ 지금 열어둔 자료 추가", command=self.grab_tabs)
        self.btn_grab.pack(side="right", padx=6)
        ttk.Label(f2, text="열린 브라우저에서 강의자료를 열고 [＋ 지금 열어둔 자료 추가]를 누르거나, "
                           "주소를 한 줄에 하나씩 붙여넣으세요.", foreground="#666",
                  wraplength=680).pack(anchor="w", pady=(2, 4))
        self.urls = tk.Text(f2, height=7, wrap="none", relief="solid", bd=1)
        self.urls.pack(fill="both", expand=True)

        # ③ 저장
        f3 = ttk.Frame(root); f3.pack(fill="x", **pad)
        ttk.Label(f3, text="③ 저장하고 받기", style="H.TLabel").pack(anchor="w")
        r3 = ttk.Frame(f3); r3.pack(fill="x", pady=4)
        ttk.Label(r3, text="저장 폴더").pack(side="left")
        self.save_dir = tk.StringVar(value=s.get("save_dir", DEFAULT_SAVE))
        ttk.Entry(r3, textvariable=self.save_dir).pack(side="left", fill="x", expand=True, padx=6)
        ttk.Button(r3, text="변경", command=self.pick_dir).pack(side="left")
        ttk.Button(r3, text="폴더 열기", command=self.open_dir).pack(side="left", padx=(6, 0))
        r4 = ttk.Frame(f3); r4.pack(fill="x", pady=(2, 0))
        self.keep_images = tk.BooleanVar(value=s.get("keep_images", False))
        ttk.Checkbutton(r4, text="페이지 이미지도 따로 저장 (자료별 폴더)", variable=self.keep_images).pack(side="left")
        self.btn_stop = ttk.Button(r4, text="중지", command=self.stop, state="disabled")
        self.btn_stop.pack(side="right")
        self.btn_go = ttk.Button(r4, text="⬇  PDF로 받기", style="Big.TButton", command=self.start)
        self.btn_go.pack(side="right", padx=6)

        self.pbar = ttk.Progressbar(root, mode="determinate")
        self.pbar.pack(fill="x", padx=12, pady=(8, 2))
        self.status = tk.StringVar(value="브라우저를 열고 LMS에 로그인하세요.")
        ttk.Label(root, textvariable=self.status, foreground="#2b5fb4").pack(anchor="w", padx=12)

        self.logbox = tk.Text(root, height=9, state="disabled", bg="#f6f6f6", relief="flat",
                              font=("Consolas", 9))
        self.logbox.pack(fill="both", expand=False, padx=12, pady=(4, 12))

        root.protocol("WM_DELETE_WINDOW", self.on_close)
        root.after(100, self.poll)

    # ── 설정
    def load_settings(self):
        try:
            with open(SETTINGS, encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}

    def save_settings(self):
        try:
            with open(SETTINGS, "w", encoding="utf-8") as f:
                json.dump({"lms_url": self.lms_url.get().strip(), "browser": self.browser.get(),
                           "save_dir": self.save_dir.get().strip(),
                           "keep_images": self.keep_images.get()}, f, ensure_ascii=False, indent=2)
        except Exception:
            pass

    # ── 스레드 → UI
    def log(self, msg):
        self.q.put(("log", msg))

    def poll(self):
        try:
            while True:
                kind, val = self.q.get_nowait()
                if kind == "log":
                    self.logbox.configure(state="normal")
                    self.logbox.insert("end", val + "\n")
                    self.logbox.see("end")
                    self.logbox.configure(state="disabled")
                elif kind == "status":
                    self.status.set(val)
                elif kind == "prog":
                    done, total = val
                    if total:
                        self.pbar.configure(mode="determinate", maximum=total, value=done)
                    else:
                        self.pbar.configure(mode="determinate", maximum=max(done, 1), value=done)
                elif kind == "addurls":
                    cur = [l.strip() for l in self.urls.get("1.0", "end").splitlines() if l.strip()]
                    for u in val:
                        if u not in cur:
                            cur.append(u)
                    self.urls.delete("1.0", "end")
                    self.urls.insert("1.0", "\n".join(cur))
                elif kind == "seturls":
                    self.urls.delete("1.0", "end")
                    self.urls.insert("1.0", "\n".join(val))
                elif kind == "done":
                    self.root.bell()
                    try:  # 다른 창 보고 있어도 끝난 걸 알 수 있게 앞으로
                        self.root.deiconify(); self.root.lift()
                        self.root.attributes("-topmost", True)
                        self.root.after(300, lambda: self.root.attributes("-topmost", False))
                    except tk.TclError:
                        pass
                elif kind == "idle":
                    self.set_busy(False)
                elif kind == "error":
                    messagebox.showerror("오류", val)
        except queue.Empty:
            pass
        self.root.after(100, self.poll)

    def set_busy(self, b):
        self.busy = b
        st = "disabled" if b else "normal"
        for w in (self.btn_open, self.btn_grab, self.btn_go):
            w.configure(state=st)
        self.btn_stop.configure(state="normal" if b else "disabled")

    def run_bg(self, fn):
        if self.busy:
            return
        self.set_busy(True)

        def wrap():
            try:
                fn()
            except Exception as e:
                self.log(f"✗ 오류: {e}")
                self.q.put(("status", "오류가 났어요. 아래 기록을 확인하세요."))
            finally:
                self.q.put(("idle", None))
        threading.Thread(target=wrap, daemon=True).start()

    def driver_alive(self):
        if not self.driver:
            return False
        try:
            _ = self.driver.window_handles
            return True
        except Exception:
            self.driver = None
            return False

    # ── ① 브라우저
    def open_browser(self):
        self.save_settings()
        url = self.lms_url.get().strip()
        if url and not url.startswith("http"):
            url = "https://" + url
        which = self.browser.get()

        def job():
            if not self.driver_alive():
                self.q.put(("status", f"{which} 여는 중… (처음엔 드라이버를 받느라 조금 걸려요)"))
                if which == "Edge":
                    o = webdriver.EdgeOptions(); o.add_argument("--start-maximized")
                    self.driver = webdriver.Edge(options=o)
                else:
                    o = webdriver.ChromeOptions(); o.add_argument("--start-maximized")
                    self.driver = webdriver.Chrome(options=o)
                self.log(f"{which} 브라우저를 열었어요.")
            if url:
                self.driver.switch_to.window(self.driver.window_handles[-1])
                self.driver.switch_to.default_content()
                self.driver.get(url)
            self.q.put(("status", "열린 브라우저에서 로그인 → 강의자료를 열고 [＋ 지금 열어둔 자료 추가]"))
        self.run_bg(job)

    # ── ② 열린 탭에서 자료 주소 가져오기
    def grab_tabs(self):
        if not self.driver_alive():
            messagebox.showinfo("안내", "먼저 [브라우저 열기]로 브라우저를 열어주세요.")
            return

        def job():
            found, last = [], None
            try:
                cur_handle = self.driver.current_window_handle
            except Exception:
                cur_handle = None
            for h in self.driver.window_handles:
                self.driver.switch_to.window(h)
                self.driver.switch_to.default_content()
                u = self.driver.current_url
                last = u
                if "ubdoc" in u or "docFrame" in self.driver.page_source:
                    found.append(u)
                else:
                    # 강의실 페이지 안에 iframe으로 뷰어가 들어 있는 경우
                    for fr in self.driver.find_elements(By.TAG_NAME, "iframe"):
                        s = fr.get_attribute("src") or ""
                        if "ubdoc" in s:
                            found.append(s)
            if cur_handle in self.driver.window_handles:
                self.driver.switch_to.window(cur_handle)  # 보던 탭으로 돌아가기
            found = list(dict.fromkeys(found))
            if found:
                self.q.put(("addurls", found))
                self.log(f"자료 {len(found)}개를 목록에 추가했어요.")
                self.q.put(("status", f"{len(found)}개 추가됨. 더 열어서 추가하거나 [PDF로 받기]를 누르세요."))
            else:
                self.log(f"강의자료 뷰어 탭을 못 찾았어요. (현재 탭: {last})")
                self.q.put(("status", "강의자료 뷰어를 연 상태에서 다시 눌러주세요."))
        self.run_bg(job)

    # ── ③ 다운로드
    def pick_dir(self):
        d = filedialog.askdirectory(initialdir=self.save_dir.get() or APP_DIR)
        if d:
            self.save_dir.set(d)

    def open_dir(self):
        d = self.save_dir.get().strip() or DEFAULT_SAVE
        os.makedirs(d, exist_ok=True)
        if sys.platform.startswith("win"):
            os.startfile(d)
        else:
            subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", d])

    def start(self):
        urls = normalize_urls(self.urls.get("1.0", "end"))
        if not urls:
            messagebox.showinfo("안내", "받을 강의자료가 없어요. ②에 자료를 추가해주세요.")
            return
        if not self.driver_alive():
            messagebox.showinfo("안내", "먼저 [브라우저 열기]로 브라우저를 열고 로그인해주세요.")
            return
        save_root = self.save_dir.get().strip() or DEFAULT_SAVE
        os.makedirs(save_root, exist_ok=True)
        self.save_settings()
        self.stop_flag.clear()
        keep = self.keep_images.get()

        bad = [u for u in urls if "ubdoc" not in u]
        if bad and not messagebox.askyesno(
                "확인", f"강의자료 뷰어 주소(ubdoc)가 아닌 줄이 {len(bad)}개 있어요.\n그래도 받을까요?"):
            return

        def job():
            ok, failed = 0, []
            self.driver.switch_to.window(self.driver.window_handles[-1])
            for n, u in enumerate(urls, 1):
                if self.stop_flag.is_set():
                    self.log("중지했어요.")
                    failed.extend(urls[n - 1:])
                    break
                self.q.put(("status", f"[{n}/{len(urls)}] 받는 중…"))
                self.log(f"[{n}/{len(urls)}] {u}")
                self.q.put(("prog", (0, 0)))

                def prog(done, total, n=n):
                    self.q.put(("prog", (done, total)))
                    self.q.put(("status", f"[{n}/{len(urls)}] {done}" + (f"/{total}" if total else "") + "페이지"))
                try:
                    if download_one(self.driver, u, save_root, n, self.log, prog, self.stop_flag, keep):
                        ok += 1
                    else:
                        failed.append(u)
                except Exception as e:
                    failed.append(u)
                    if not self.driver_alive():
                        self.log("  ✗ 브라우저가 닫혔어요. [브라우저 열기]로 다시 열고 로그인하세요.")
                        failed.extend(urls[n:])
                        break
                    self.log(f"  ✗ 실패: {e}")
            # 성공한 건 목록에서 빼고, 실패·남은 것만 남겨서 바로 다시 받을 수 있게
            self.q.put(("seturls", failed))
            msg = f"끝! {ok}/{len(urls)}개 PDF 저장 완료 → [폴더 열기]"
            if failed:
                msg += f"  (실패 {len(failed)}개는 목록에 남겨뒀어요)"
            self.q.put(("status", msg))
            self.q.put(("done", None))
        self.run_bg(job)

    def stop(self):
        self.stop_flag.set()
        self.status.set("현재 페이지까지 받고 멈출게요…")

    def on_close(self):
        self.save_settings()
        self.stop_flag.set()
        if self.driver:
            try:
                self.driver.quit()
            except Exception:
                pass
        self.root.destroy()


if __name__ == "__main__":
    if sys.platform.startswith("win"):
        try:
            import ctypes
            ctypes.windll.shcore.SetProcessDpiAwareness(1)  # 고해상도 화면에서 글씨 선명하게
        except Exception:
            pass
    root = tk.Tk()
    App(root)
    root.mainloop()
