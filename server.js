// 의존성 없는 정적 파일 서버: node server.js → http://localhost:5173
// 같은 포트에서 레이드 중계(WebSocket)도 받는다: ws://localhost:5173 (relay/relay.js)
// 휴대폰 페달(phone.html)용 HTTPS 도 연다: https://PC주소:5174. 휴대폰의 움직임 센서는 HTTPS 페이지에서만 열린다.
// 인증서는 스스로 서명한 것 (openssl 로 .relay/dev-cert/ 에 만든다). 휴대폰마다 처음 한 번 경고를 넘어가야 한다
const http = require('http');
const https = require('https');
const { execFileSync } = require('child_process');
const { attachRelay, adminKey, DATA_DIR } = require('./relay/relay.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const port = process.env.PORT || 5173;
const httpsPort = Number(process.env.HTTPS_PORT) || Number(port) + 1;
// 같은 와이파이의 휴대폰·태블릿이 열 주소: 이 PC 의 지금 IPv4 (가상 어댑터는 빼고, 사설 주소 먼저). 시작할 때 찍어 준다
function lanAddresses() {
  const skip = /vEthernet|VirtualBox|VMware|Hyper-V|Loopback|WSL|docker|Tailscale|ZeroTier|vpn|utun|bridge/i;
  const privateFirst = (address) => (/^(192\.168|10\.)/.test(address) ? 0 : /^172\.(1[6-9]|2\d|3[01])\./.test(address) ? 1 : 2);
  return Object.entries(os.networkInterfaces())
    .filter(([name]) => !skip.test(name))
    .flatMap(([, list]) => list.filter((item) => item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.')).map((item) => item.address))
    .sort((a, b) => privateFirst(a) - privateFirst(b));
}

// 스스로 서명한 인증서: 없거나 지금 와이파이 주소가 빠져 있으면 새로 만든다. openssl 이 없으면 HTTPS 없이 간다
function devCertificate() {
  const dir = path.join(DATA_DIR, 'dev-cert');
  const files = { key: path.join(dir, 'key.pem'), cert: path.join(dir, 'cert.pem'), ips: path.join(dir, 'ips.json') };
  const want = ['127.0.0.1', ...lanAddresses()];
  let have = [];
  try { have = JSON.parse(fs.readFileSync(files.ips, 'utf8')); } catch { /* 처음 */ }
  if (!want.every((ip) => have.includes(ip)) || !fs.existsSync(files.key) || !fs.existsSync(files.cert)) {
    const ips = [...new Set([...have, ...want])];
    const args = ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', files.key, '-out', files.cert, '-days', '3650',
      '-subj', '/CN=pedal-blocks-dev', '-addext', `subjectAltName=DNS:localhost,${ips.map((ip) => `IP:${ip}`).join(',')}`];
    fs.mkdirSync(dir, { recursive: true });
    const tools = ['openssl', 'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'];
    const made = tools.some((tool) => {
      try { execFileSync(tool, args, { stdio: 'ignore' }); return true; } catch { return false; }
    });
    if (!made) return null;
    fs.writeFileSync(files.ips, JSON.stringify(ips));
  }
  return { key: fs.readFileSync(files.key), cert: fs.readFileSync(files.cert) };
}

function serve(request, response) {
  const url = decodeURIComponent(request.url.split('?')[0]);
  // 휴대폰 페달 (phone.html): localhost 로 연 게임이 휴대폰에 보여 줄 이 PC 의 와이파이 주소
  if (url === '/lan.json') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return response.end(JSON.stringify({ addresses: lanAddresses(), port: Number(port), httpsPort: tls ? httpsPort : null }));
  }
  // GitHub Pages 처럼 폴더 주소(/, /app/)는 그 안의 index.html 을 연다
  const file = path.join(__dirname, url.endsWith('/') ? url + 'index.html' : url);
  if (!file.startsWith(__dirname)) return response.writeHead(403).end();
  if (url.split('/').some((part) => part.startsWith('.'))) return response.writeHead(403).end(); // .relay (관리 열쇠), .git, .claude
  fs.readFile(file, (error, data) => {
    if (error) return response.writeHead(404).end('not found');
    // no-cache: 고친 코드가 바로 보이게 (특히 휴대폰 페달 페이지와 그 모듈)
    response.writeHead(200, { 'Content-Type': (types[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8', 'Cache-Control': 'no-cache' });
    response.end(data);
  });
}

const server = http.createServer(serve);
const tls = devCertificate();
if (tls) {
  // 같은 중계로: HTTPS 쪽 WebSocket(wss) 연결도 http 서버의 중계가 받는다 (방이 하나로 이어진다)
  const secure = https.createServer(tls, serve);
  secure.on('upgrade', (request, socket, head) => server.emit('upgrade', request, socket, head));
  secure.listen(httpsPort, () => {
    for (const address of lanAddresses()) console.log(`휴대폰 페달 (HTTPS, 처음 한 번 경고를 넘어가요): https://${address}:${httpsPort}/phone.html`);
  });
} else {
  console.log('openssl 이 없어 HTTPS 를 열지 않았어요: 휴대폰 페달은 GitHub Pages 에서만 돼요');
}
attachRelay(server).listen(port, () => {
  console.log(`http://localhost:${port}  (레이드 중계: ws://localhost:${port})`);
  for (const address of lanAddresses()) console.log(`같은 와이파이의 휴대폰·태블릿: http://${address}:${port}`);
  console.log(`서버 난이도 관리 화면: http://localhost:${port}/admin.html#key=${adminKey()}`);
});
