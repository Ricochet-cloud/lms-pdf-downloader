# LMS 강의자료 PDF 다운로더

코스모스(Coursemos) 기반 대학 LMS의 **문서 뷰어**(`…/local/ubdoc/?id=…`)로만 볼 수 있는 강의자료를
페이지 이미지로 모아 **PDF 한 파일**로 저장해 주는 Windows용 GUI 도구입니다.

두 가지 버전이 있어요.

| | GUI 프로그램 (`lms_pdf_downloader.pyw`) | 브라우저 확장 (`extension/`) |
|---|---|---|
| 설치 | Python + 패키지 | zip 풀고 Edge/Chrome에 로드 |
| 로그인 | 프로그램이 연 브라우저에서 다시 로그인 | 평소 쓰던 브라우저 그대로 |
| 여러 자료 한 번에 | ✅ | 탭마다 한 번씩 |
| 페이지 이미지 따로 저장 | ✅ | — |

## 브라우저 확장 (Edge / Chrome)
1. [Releases](../../releases) 또는 받은 `lms-pdf-extension.zip`을 아무 폴더에 압축 해제
2. Edge: `edge://extensions` → 왼쪽 **개발자 모드** 켜기 → **압축 풀린 확장 로드** → 푼 폴더 선택
   (Chrome은 `chrome://extensions` → 오른쪽 위 개발자 모드 → **압축해제된 확장 프로그램을 로드합니다**)
3. LMS에서 강의자료 뷰어를 열고 아래 중 하나
   - **`Alt+Shift+P`** — 뷰어가 툴바 없는 팝업 창으로 떠도 됨 (단축키 변경: `edge://extensions/shortcuts`)
   - 뷰어에서 **우클릭 → 이 강의자료 PDF로 받기**
   - 일반 탭이면 툴바의 확장 아이콘 → **⬇ PDF로 받기**
4. 페이지를 차례로 넘기며 모은 뒤 `다운로드` 폴더에 `자료제목.pdf`로 저장 — 팝업을 닫아도 화면 오른쪽 위에 진행 상황이 보여요

- 외부 라이브러리 없이 PDF를 직접 만듭니다. JPEG 페이지는 **재압축 없이 그대로**, PNG 등은 무손실로 넣어요.
- 권한은 `activeTab`(아이콘을 누른 탭만)과 `scripting`뿐. 뷰어가 다른 주소(문서 서버)에 있으면 그 주소만 한 번 허용을 물어봐요.
- zip 직접 만들기: `Compress-Archive -Path extension\* -DestinationPath lms-pdf-extension.zip -Force`

## GUI 프로그램 기능
- 버튼 3번으로 끝: **브라우저 열기 → 자료 추가 → PDF로 받기**
- Edge / Chrome 선택 (드라이버는 Selenium이 자동 설치)
- 열린 탭에서 강의자료 주소를 자동으로 가져오는 **＋ 지금 열어둔 자료 추가**
- 여러 자료 한 번에 받기, 진행률 표시, 중지
- 로그인은 브라우저에서 직접 → **비밀번호를 프로그램이 다루지 않음**
- LMS 주소·저장 폴더 기억
- 페이지 이미지 받기 실패 시 자동 재시도(3번), 같은 제목은 `제목 (2).pdf`로 저장해 덮어쓰지 않음
- 끝나면 성공한 자료는 목록에서 빠지고 **실패한 것만 남아** 바로 다시 받기 가능
- 목록 중복 자동 제거, `#`으로 시작하는 줄은 메모로 무시

## 설치
Python 3.9 이상이 필요합니다.

```powershell
pip install -r requirements.txt
```

## 사용법
1. `lms_pdf_downloader.pyw` 더블클릭
2. **① 브라우저 열기** — LMS 주소 입력 후 열린 창에서 로그인
3. 그 브라우저에서 강의자료 뷰어를 열고 **② ＋ 지금 열어둔 자료 추가** (주소를 직접 붙여넣어도 됨)
4. **③ ⬇ PDF로 받기** → 완료 후 **폴더 열기**

기본 저장 위치: `다운로드\LMS강의자료`

## 주의
- 본인이 열람 권한을 가진 강의자료를 **개인 학습용**으로 보관하는 용도로만 사용하세요.
  받은 자료를 재배포하지 마세요.
- LMS 화면 구조가 바뀌면 동작하지 않을 수 있습니다.

## 참고
[Leekm0912/cosmosLMS_pdf_downloader](https://github.com/Leekm0912/cosmosLMS_pdf_downloader)의 아이디어(썸네일 클릭 → 페이지 이미지 수집 → img2pdf)를
바탕으로 Selenium 4 + 로그인 세션 + GUI로 새로 작성했습니다.
