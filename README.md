# 바른문자 플러그인

AI 도구에서 말로 부탁해 문자와 카카오 알림톡을 보내는 플러그인입니다. 받는 분 수와 금액, 나갈 글을 먼저 보여 드리고, 보내라고 답하신 뒤에만 보냅니다.

## 준비하실 것

1. [바른문자](https://barunsms.com)에 가입하고 발신번호를 등록해 주세요.
2. 홈페이지의 「API 연동」에서 「새 API 키」를 만들어 주세요. 「허용 IP」에는 AI 도구를 쓰는 컴퓨터의 인터넷 IP를 넣어 주세요.

## 한 번에 연결하기

터미널에서 아래 한 줄을 실행해 주세요. 컴퓨터에 있는 AI 도구를 찾아 보여 주고, 고르신 도구에 모두 연결합니다. API 키는 한 번만 넣으시면 됩니다.

```bash
npx github:neoix-kr/barunsms-plugin
```

AI 도구를 새로 열고 「바른문자 잔액 알려 줘」라고 말했을 때 잔액이 나오면 연결된 것입니다. 이 방법에는 Node.js 18 이상과 Git이 필요합니다. npm 12를 쓰신다면 `npx --allow-git=all github:neoix-kr/barunsms-plugin`으로 실행해 주세요.

| AI 도구 | 확인한 것 |
|---|---|
| 클로드 코드, 코덱스, 제미나이 CLI | 실제로 연결해 보았습니다. |
| VS Code, 깃허브 코파일럿 CLI, 커서, 윈드서프, 안티그래비티, 키로, 오픈코드 | 도구마다 쓰는 설정 파일에 맞춰 넣습니다. 실제 연결은 아직 확인하지 못했습니다. |

- 이미 있던 설정은 그대로 두고 바른문자만 더합니다. 고치기 전의 파일은 옆에 사본으로 남깁니다.
- API 키는 고르신 도구의 설정 파일에 저장됩니다. 여러 사람이 함께 쓰는 컴퓨터에서는 연결하지 말아 주세요.
- 연결을 끊으려면 `npx github:neoix-kr/barunsms-plugin --remove`를 실행해 주세요.

## 플러그인으로 따로 설치하기

아래 방법으로 설치하면 문자를 보내는 순서를 적은 안내도 함께 들어갑니다.

### 클로드 코드

```bash
claude plugin marketplace add neoix-kr/barunsms-plugin
claude plugin install barunsms@barunsms
```

클로드 코드를 열고 아래 명령을 입력한 뒤 API 키를 넣어 주세요. 대화창에는 키를 적지 말아 주세요.

```
/plugin configure barunsms@barunsms
```

### 코덱스

```bash
codex plugin marketplace add neoix-kr/barunsms-plugin
codex plugin add barunsms@barunsms
```

API 키는 환경 변수 `BARUNSMS_API_KEY`에 넣고 코덱스를 새로 열어 주세요.

### 제미나이 CLI

```bash
gemini extensions install https://github.com/neoix-kr/barunsms-plugin
```

설치하는 동안 API 키를 물으면 넣어 주세요. 제미나이 CLI가 믿을 수 있는 폴더로 등록하지 않은 곳에서는 연결되지 않습니다.

## 이렇게 말해 보세요

- 바른문자 잔액이랑 쓸 수 있는 발신번호 알려 줘
- 010-0000-0000으로 「내일 오후 2시에 방문하겠습니다」라고 보내 줘
- 어제 보낸 문자가 모두 도착했는지 봐 줘
- 우리 쇼핑몰에 주문 완료 문자를 붙여 줘

## 알아 두실 것

- 요금은 홈페이지에서 보낼 때와 같습니다.
- 인터넷 주소가 든 문자는 아직 보낼 수 없습니다. 광고 문자를 보낼 수 있는지는 미리보기에서 알려 드립니다.
- 해외에서 접속하거나 VPN을 켜면 연결되지 않습니다. 챗지피티와 클로드의 웹, 휴대폰 앱은 해외에 있는 서버가 대신 접속하기 때문에 아직 쓸 수 없습니다.
- 플러그인으로 보낸 문자는 30일 안에 홈페이지의 「API 연동」에서 「발송 후 승인」을 해 주세요.
- 받는 분 번호와 문자 내용은 쓰시는 AI 도구를 운영하는 회사에도 전달됩니다. 고객 정보를 다루어도 되는지 회사 규정을 먼저 확인해 주세요.

자세한 안내는 [플러그인 안내](https://barunsms.com/docs/plugin)에 있습니다. 문의는 help@barunsms.com으로 보내 주세요.
