// 의존성 없는 정적 파일 서버: node server.js → http://localhost:5173
// 같은 포트에서 레이드 중계(WebSocket)도 받는다: ws://localhost:5173 (relay/relay.js)
const http = require('http');
const { attachRelay } = require('./relay/relay.js');
const fs = require('fs');
const path = require('path');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const port = process.env.PORT || 5173;
const server = http.createServer((request, response) => {
  const url = decodeURIComponent(request.url.split('?')[0]);
  // GitHub Pages 처럼 폴더 주소(/, /app/)는 그 안의 index.html 을 연다
  const file = path.join(__dirname, url.endsWith('/') ? url + 'index.html' : url);
  if (!file.startsWith(__dirname)) return response.writeHead(403).end();
  fs.readFile(file, (error, data) => {
    if (error) return response.writeHead(404).end('not found');
    response.writeHead(200, { 'Content-Type': (types[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8' });
    response.end(data);
  });
});
attachRelay(server).listen(port, () => console.log(`http://localhost:${port}  (레이드 중계: ws://localhost:${port})`));
