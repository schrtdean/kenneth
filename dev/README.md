# 개발용 원본

이 폴더는 리치를 고치고 다시 만들 때 쓰는 원본입니다. 사이트를 설치하거나 운영하는 데는 필요하지 않습니다.

| 폴더 | 내용 |
| --- | --- |
| `src/` | 화면 원본(`JavaScript.html`, `Index.html`, `Stylesheet.html`)과 리치 lite 서버(`Code.gs`, `appsscript.json`), 리치 lite 설명서(`README.md`). 화면 원본은 GitHub판과 리치 lite가 함께 씁니다 |
| `tools/` | 화면 원본으로 사이트 파일을 만드는 도구(`build-site.js`, 크기 줄이기 `minify.js`), 버전 번호를 올리는 `version.mjs`, 아이콘 원본 |
| `test/` | GitHub판 시험(API, 화면) |
| `lite-harness/` | 리치 lite 시험 환경(앱스 스크립트 흉내)과 시험 |

플러그인 모음(카탈로그 `index.json`과 플러그인)은 [별도 저장소](https://github.com/dong-su-kim/LYCHEE-PLUGIN)에 있습니다.

## 화면 다시 만들기

화면 원본을 고친 뒤 저장소 맨 위에서 실행합니다.

```
npm run site                               # GitHub판 화면(public/)을 만들고 버전 번호(src/version.js)를 올림
node dev/tools/build-site.js               # 리치 lite 화면(dev/site/)
```

`public/`의 화면 파일은 직접 고치지 말고 `dev/src/`를 고친 뒤 다시 만드세요. 다시 만들지 않으면 다음에 만들 때 직접 고친 내용이 사라집니다.

`src/`, `migrations/`, `tools/`만 고쳤을 때도 `npm run site`를 실행합니다. 설치한 사이트는 버전 번호로 새 버전을 확인하므로, 번호를 올리지 않으면 새 버전 알림이 나타나지 않습니다. 본체 파일이 그대로면 번호도 그대로입니다. 병합 충돌로 `src/version.js`에 번호가 둘 남았으면 그대로 두고 `npm run site`를 실행하면 됩니다. 번호를 올렸는지는 `node dev/tools/version.mjs --check`로 확인합니다.

만들 때 `app.js`와 `style.css`는 공백·주석을 빼고 크기를 줄입니다. 줄이는 데 쓰는 esbuild는 저장소 맨 위에서 `npm install`을 하면 wrangler와 함께 설치됩니다. esbuild가 없으면 줄이지 않고 원본 그대로 만듭니다(동작은 같음).

## 리치 lite 묶음

리치 lite는 zip으로 나눠 줍니다. 묶음에는 다음 파일이 들어갑니다.

- `apps-script/`: `dev/src`의 `Code.gs`, `Index.html`, `Stylesheet.html`, `JavaScript.html`, `appsscript.json`. `Stylesheet.html`과 `JavaScript.html`은 `node dev/tools/minify.js <파일>`로 줄인 것을 넣습니다
- `site/`: 위 명령으로 만든 `dev/site/`
- `README.md`: `dev/src/README.md`

## 시험

시험 파일은 처음 만든 환경의 경로(`/home/claude/…`)를 그대로 씁니다. 다른 곳에서 실행하려면 각 파일 위쪽의 경로를 바꿔야 합니다.

용량이 큰 시험 자료(글꼴, 마스토돈 아카이브 예시, 화면 캡처)는 넣지 않았습니다. 아카이브 예시는 `lite-harness/make_fixtures.py`로 다시 만들 수 있습니다.
