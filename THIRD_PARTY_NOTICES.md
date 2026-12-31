# 외부 소프트웨어와 글꼴 고지

벼락각의 자체 코드에는 [MIT 라이선스](LICENSE)가 적용됩니다. 아래 구성 요소는 각 저작권자의 라이선스를 따릅니다.

## 배포 형태별로 포함한 파일

| 배포 형태 | 포함한 자료와 고지 |
| --- | --- |
| GitHub 소스와 소스 ZIP | 루트의 [LICENSE](LICENSE)와 이 문서, 예제, 앱 캡처와 편집한 영상이 포함됩니다. 앱과 체험판의 글꼴은 빌드할 때 설치된 패키지에서 가져옵니다. |
| PC에서 실행하는 앱 | `npm run build`가 `dist/`에 두 고지 파일을 복사합니다. **보기 설정**에서 `/LICENSE`와 `/THIRD_PARTY_NOTICES.md`를 열 수 있습니다. |
| 웹 체험판 | `npm run build:demo`가 앱 화면과 안내 코드, 원본 글꼴, 화학 예시와 고지를 `site/index.html` 한 파일로 만듭니다. **보기 설정**에서 MIT 라이선스와 제3자 고지를 내려받을 수 있습니다. |
| 에이전트용 스킬 | `npm run skill`이 `SKILL.md` 옆에 MIT 원문을 `LICENSE.txt`로 복사합니다. 함께 생성되는 `app-path.txt`에는 설치한 PC의 경로가 들어갑니다. 이 파일은 공유하지 마세요. |

책 모양 로고와 분자 모형은 프로젝트에서 제작한 SVG입니다. 예제와 화면 캡처에는 학습 시연용 자료를 사용했습니다. 사용자가 가져온 노트, 문제와 학습 기록의 권리는 각 권리자에게 있습니다.

## 웹 빌드에 포함되는 구성 요소

버전은 `package-lock.json` 기준입니다. 고지 원문은 해당 버전의 설치 패키지에서 가져왔습니다.

### React 19.3.1, React DOM 19.3.1, Scheduler 0.28.0

세 패키지의 `LICENSE` 내용이 같아 한 번만 싣습니다.

~~~text
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~

### KaTeX 0.19.1

수식을 MathML로 변환하는 코드가 포함됩니다. KaTeX 글꼴 파일은 포함되지 않습니다.

~~~text
The MIT License (MIT)

Copyright (c) 2013-2020 Khan Academy and other contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~

### Lucide React 1.90.0과 Feather 아이콘

Lucide의 ISC 고지와 Feather에서 유래한 아이콘의 MIT 고지를 함께 싣습니다. 아래 목록은 패키지 원문에 명시된 아이콘 전체입니다.

~~~text
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~

### Pretendard 1.3.9

앱과 체험판의 `PretendardVariable.woff2`는 `pretendard/dist/web/variable/woff2/`의 원본입니다. 저작권과 [SIL OFL 1.1](https://openfontlicense.org/open-font-license-official-text/) 원문은 `pretendard/dist/LICENSE.txt`에서 가져왔습니다. **보기 설정**의 **외부 소프트웨어·글꼴 고지**에서도 읽을 수 있습니다.

~~~text
Copyright (c) 2021, Kil Hyung-jin (https://github.com/orioncactus/pretendard),
with Reserved Font Name Pretendard.

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
~~~

## 로컬 서버에서 사용하는 패키지

다음 두 패키지는 사용자가 설치할 때 내려받으며 웹 빌드에 들어가지 않습니다. 아래 경로는 설치 후 `node_modules/` 기준입니다.

| 패키지 | 라이선스 | 고지 원문 |
| --- | --- | --- |
| jose 6.3.1 | MIT | `jose/LICENSE.md` |
| pdfjs-dist 6.5.438 | Apache-2.0 | `pdfjs-dist/LICENSE` |

PDF.js의 선택적 의존성인 `@napi-rs/canvas` 1.2.1과 해당 플랫폼 패키지도 설치될 수 있습니다. 설치 패키지를 다시 배포한다면 `@napi-rs/canvas/LICENSE`와 플랫폼별 바이너리의 조건, `pdfjs-dist/` 아래 `cmaps/`, `iccs/`, `standard_fonts/`, `wasm/`의 별도 고지까지 확인하세요.

## 홍보 영상, 앱 시연, 사용법 영상의 음악과 효과음

`docs/videos/`의 영상에 들어간 음악과 효과음은 MIT 적용 대상에서 제외합니다. 음원을 추출해 재배포하지 마세요. 재사용 전 [Mixkit 약관](https://mixkit.co/terms/)과 [음악](https://mixkit.co/free-stock-music/) 및 [효과음](https://mixkit.co/free-sound-effects/)의 사용 범위를 확인하세요.

| 쓰인 곳 | 음원 | 조건 |
| --- | --- | --- |
| `promo.mp4`, `intro.mp4` 배경 음악 | G Eazy NBA type — Arulo, Mixkit | [Mixkit Stock Music Free License](https://mixkit.co/license/#musicFree) |
| `guide.mp4` 배경 음악 | Night Sky Hip Hop — Michael Ramir C., Mixkit | [Mixkit Stock Music Free License](https://mixkit.co/license/#musicFree) |
| `promo.mp4` 효과음 | Mixkit · 스위치, 마커, 바람, 충격음, 종이 넘기는 소리 | [Mixkit Sound Effects Free License](https://mixkit.co/license/#sfxFree) |
| `intro.mp4` 효과음 | Mixkit · 스위치, 마커로 선을 긋는 소리, 종이를 미는 소리 | [Mixkit Sound Effects Free License](https://mixkit.co/license/#sfxFree) |
| `guide.mp4` 효과음 | Mixkit · 스위치, 종이를 미는 소리 | [Mixkit Sound Effects Free License](https://mixkit.co/license/#sfxFree) |
