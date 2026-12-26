# 코드 플러그인 폴더

여기에 코드 플러그인을 하나씩 폴더로 넣습니다(`plugins/<id>/plugin.json`, `server.js`, `client.js`, `style.css`).
배포할 때 `tools/build-plugins.mjs`가 이 폴더의 코드 플러그인을 사이트에 함께 묶습니다.

- 설치: 저장소의 [Actions] > [플러그인 설치]에 카탈로그 id(예: `poll`)나 플러그인 폴더 주소를 넣고 [Run workflow]를 누릅니다.
- 모두 설치: [Actions] > [공식 플러그인 모두 설치]를 실행합니다.
- 업데이트: [Actions] > [플러그인 모두 업데이트]를 실행합니다.
- 빼기: [Actions] > [플러그인 지우기]에 id를 넣고 실행합니다.
- 설정형 플러그인(봇 명령·테마)은 여기에 넣지 않고 사이트의 [더보기] > [플러그인]에서 설치합니다.

자세한 내용은 [설명서](../README.md) 7장에, 플러그인을 만드는 방법은 [리치 플러그인 모음](https://github.com/dong-su-kim/LYCHEE-PLUGIN)에 있습니다.
