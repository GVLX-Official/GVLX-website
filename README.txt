GVLX 기존 홈페이지 + Discord 로그인/관리자 키 통합본

파일 구성: public/index.html(기존 홈페이지 디자인), server.js(Node 서버), package.json, .env.example

중요: 이 프로젝트는 Netlify에 통째로 업로드하는 정적 웹사이트가 아닙니다. Discord OAuth와 관리자 키는 Node.js 서버에서 동작합니다. Render 같은 Node 호스팅에 배포해야 합니다. Netlify에는 현재 정적 홈페이지를 그대로 둘 수 있지만, 이 통합본의 public 폴더를 Netlify에 올리기만 해서는 로그인이 작동하지 않습니다.

배포 전 필수 설정:
1) GitHub 저장소에는 이 압축파일을 푼 내용 전체를 업로드합니다. public 폴더, server.js, package.json이 저장소 최상위에 있어야 합니다.
2) Render에서 Node Web Service를 만들고 Build Command: npm install, Start Command: npm start로 설정합니다.
3) Render 환경변수에 DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_REDIRECT_URI, MASTER_DISCORD_ID, SESSION_SECRET, NODE_ENV=production을 설정합니다. SESSION_SECRET은 32자 이상의 무작위 문자열이어야 합니다.
4) Discord Developer Portal > OAuth2 > Redirects에 DISCORD_REDIRECT_URI와 동일한 콜백 주소를 등록합니다. 예: https://<render-service>.onrender.com/auth/discord/callback
5) 로그인 버튼을 사용할 홈페이지는 이 Node 서버에서 제공하는 사이트 주소로 접속해야 합니다. Netlify 주소에서 버튼만 눌러 별도 서버로 이동시키는 구성은 추가 설정이 필요합니다.

최고 관리자: MASTER_DISCORD_ID에는 최고 관리자의 Discord 사용자 ID를 넣습니다. Client Secret과 SESSION_SECRET은 GitHub에 절대 올리지 마세요. .env.example을 .env로 복사해 로컬 테스트할 때만 사용하고, 배포 시에는 호스팅 서비스의 환경변수에 입력합니다.

현재 기능: Discord identify OAuth 로그인, 개인 1회용 관리자 키 발급, 키 등록, 키 폐기 및 해당 키로 부여된 관리자 권한 회수.

아직 미구현: 공지사항/법률 편집 저장, 민원 DB 저장 및 Discord 봇 채널 전송. 기존 홈페이지의 공지/법률 문구는 샘플/정적 콘텐츠입니다.
