// 의존성 없는 정적 파일 서버: node server.js → http://localhost:5173
// 같은 포트에서 레이드 중계(WebSocket)도 받는다: ws://localhost:5173 (relay/relay.js)
const http = require('http');
const { attachRelay } = require('./relay/relay.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const port = process.env.PORT || 5173;
// 같은 와이파이의 휴대폰·태블릿이 열 주소: 이 PC 의 지금 IPv4 (가상 어댑터는 빼고, 사설 주소 먼저). 방 화면의 QR 코드가 쓴다
function lanAddresses() {
  const skip = /vEthernet|VirtualBox|VMware|Hyper-V|Loopback|WSL|docker|Tailscale|ZeroTier|vpn|utun|bridge/i;
  const privateFirst = (address) => (/^(192\.168|10\.)/.test(address) ? 0 : /^172\.(1[6-9]|2\d|3[01])\./.test(address) ? 1 : 2);
  return Object.entries(os.networkInterfaces())
    .filter(([name]) => !skip.test(name))
    .flatMap(([, list]) => list.filter((item) => item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.')).map((item) => item.address))
    .sort((a, b) => privateFirst(a) - privateFirst(b));
}

const server = http.createServer((request, response) => {
  const url = decodeURIComponent(request.url.split('?')[0]);
  if (url === '/lan') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return response.end(JSON.stringify({ port: Number(port), addresses: lanAddresses() }));
  }
  // GitHub Pages 처럼 폴더 주소(/, /app/)는 그 안의 index.html 을 연다
  const file = path.join(__dirname, url.endsWith('/') ? url + 'index.html' : url);
  if (!file.startsWith(__dirname)) return response.writeHead(403).end();
  fs.readFile(file, (error, data) => {
    if (error) return response.writeHead(404).end('not found');
    response.writeHead(200, { 'Content-Type': (types[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8' });
    response.end(data);
  });
});
attachRelay(server).listen(port, () => {
  console.log(`http://localhost:${port}  (레이드 중계: ws://localhost:${port})`);
  for (const address of lanAddresses()) console.log(`같은 와이파이의 휴대폰·태블릿: http://${address}:${port}`);
});
